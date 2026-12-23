import { answerWindow } from "@contracts/answer-hold";
import { AI_PROVENANCE_SCHEME } from "@contracts/compliance";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { expect, it } from "vitest";
import { preflightAutonomousPlan } from "@contracts/autonomous-execution";
import { buildEditPlanningContext } from "@contracts/edit-planning-context";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { createAutonomousPlanCache, type AutonomousPlanResult } from "./autonomous-plan-cache";
import { clientStatementPairs } from "./client-spoken-context";
import { reviewPauseCuts } from "./editor-pause-cuts";

const assets = [{ id: "a", kind: "video", duration: 19, status: "ready" }] as Asset[];
function original() {
  return {
    id: "original", duration: 19, transcript: [], proposedChanges: [], revisions: [], aspectRatio: "9:16",
    clips: [{ id: "take", assetId: "a", track: "video", start: 0, duration: 19, inPoint: 0, outPoint: 19 }],
    sourceSpeech: [{ assetId: "a", segments: [
      { id: "s0", start: 4.38, end: 9.28, text: "I used to say the road was open." },
      { id: "s1", start: 9.44, end: 11.2, text: "But now I say," },
      { id: "s2", start: 11.2, end: 17.74, text: "The road is closed." },
    ] }],
  } as unknown as EditProject;
}

const mute: EditOperation = {
  id: "mute", type: "audio", label: "Reduce noise", reason: "Clean up dialogue",
  confidence: 1, intensity: "light", targetClipIds: ["take"], status: "proposed",
  start: 13, end: 13.25, parameters: { volume: 0 },
};

it.each(["mute", "ripple and mute", "ripple and trim"])(
  "rechecks an old response after local speech review (%s)", async mode => {
    const cache = createAutonomousPlanCache();
    const earlier = { ...mute, id: "earlier", type: "silence", start: 4.38, end: 9.44, parameters: {} };
    const later = mode.endsWith("trim")
      ? { ...mute, type: "trim", start: 0, end: 11.2, parameters: { sourceIn: 0 } }
      : mute;
    const changes = mode === "mute" ? [later] : [earlier, later];
    const plan = { changes, summary: "Shorten interview" } as AutonomousPlanResult;
    cache.write("same", original(), plan);
    const { working, result } = cache.read("same")!;
    const review = await reviewPauseCuts(working, result.changes, assets,
      new AbortController().signal, "", async () => ({ duration: 19, peaks: new Float32Array(1900).fill(.1) }));
    expect(review.changes).toEqual([later]);
    expect(review.held).toHaveLength(mode === "mute" ? 0 : 1);
    const context = buildEditPlanningContext(working, assets);
    const pairs = clientStatementPairs(working, review.changes, context, "Fai tu", true);
    expect(() => preflightAutonomousPlan(working, review.changes, assets, undefined,
      { request: "Fai tu" }, [], true, pairs)).toThrowError(expect.objectContaining({ reason: "audit_spoken_context_lost" }));
    expect(cache.read("same")?.result).toEqual(plan);
  }
);

it.each(["", "Fai tu"])("rechecks a cached cut when only the earlier quote returns (%s)", async request => {
  const project = original();
  const source = project.sourceSpeech![0];
  source.provenance = {
    recordId: "local", provider: "Local browser", model: LOCAL_SPEECH_MODEL.id,
    operation: "transcription", origin: "ai-assisted", generatedAt: "", policyVersion: "",
    marking: { scheme: AI_PROVENANCE_SCHEME, method: "signed-record+sha256-fingerprint", status: "verified" },
  };
  source.segments.unshift({ id: "q", start: .04, end: 2.1, text: "What did you recommend?" });
  source.segments = source.segments.map(row => {
    const words = row.text.split(" ");
    const edge = (i: number) => row.start + (row.end - row.start) * (i / words.length);
    return { ...row, words: words.map((text, i) => ({
      text, start: edge(i), end: i + 1 === words.length ? row.end : edge(i + 1),
    })) };
  });
  // This is only an eligible question pause. It does not authorize deleting a later word.
  expect(answerWindow(project)).toBeDefined();
  const old: EditOperation = { ...mute, id: "earlier", type: "silence", start: 4.38, end: 9.44, parameters: {} };
  const word = { ...old, id: "road", start: 12.835, end: 14.47 };
  const cache = createAutonomousPlanCache();
  cache.write("same", project, { changes: [old, word], summary: "Shorten interview" } as AutonomousPlanResult);
  const { working, result } = cache.read("same")!;
  const peaks = new Float32Array(1900).fill(.1).fill(.005, 1190, 1480);
  const review = await reviewPauseCuts(working, result.changes, assets,
    new AbortController().signal, request, async () => ({ duration: 19, peaks }));
  expect(review.held).toEqual([old]);
  expect(review.changes).toEqual([word]);
  const context = buildEditPlanningContext(working, assets);
  const pairs = clientStatementPairs(working, review.changes, context, request, true);
  expect(() => preflightAutonomousPlan(working, review.changes, assets, undefined,
    { request }, [], true, pairs)).toThrowError(expect.objectContaining({ reason: "audit_spoken_context_lost" }));
  expect(clientStatementPairs(working, review.changes, context, "Remove 12.835 to 14.47.", true)).toBeUndefined();
  expect(cache.read("same")?.result.changes).toEqual([old, word]);
});

it("checks a comparison between the planner's sampled examples", () => {
  const project = original();
  project.sourceSpeech![0].segments = ["bridge", "road", "port", "station"].flatMap((place, i) => [
    { id: "s" + i, start: 4*i + .1, end: 4*i + 1.3, text: "I used to say the " + place + " was open." },
    { id: "p" + i, start: 4*i + 1.4, end: 4*i + 2, text: "But now I say," },
    { id: "a" + i, start: 4*i + 2, end: 4*i + 3.4, text: "The " + place + " is closed." },
  ]);
  const context = buildEditPlanningContext(project, assets);
  const check = (start: number) => {
    const changes = [{ ...mute, start, end: start + .25 }];
    const pairs = clientStatementPairs(project, changes, context, "", true);
    return preflightAutonomousPlan(project, changes, assets, undefined, { request: "" }, [], true, pairs);
  };
  expect(() => check(6.5)).toThrowError(expect.objectContaining({ reason: "audit_spoken_context_lost" }));
  expect(() => check(7.5)).not.toThrow();
});

it("preserves explicit directions, other review modes and existing style choices", () => {
  const p = original();
  const context = buildEditPlanningContext(p, assets);
  const pairs = (request = "", fullReview = true, project = p) =>
    clientStatementPairs(project, [mute], context, request, fullReview);
  expect(pairs()).toEqual([{ clipId: "take", at: 4.38, pivot: 9.44, until: 17.74 }]);
  expect(pairs("Mute 13 to 13.25 seconds")).toBeUndefined();
  expect(pairs("", false)).toBeUndefined();
  expect(pairs("", true, { ...p, referenceStyleBrief: "Keep the pace" })).toBeUndefined();
  expect(pairs("", true, { ...p, clips: [...p.clips, ...p.clips] })).toBeUndefined();
  expect(clientStatementPairs(p, [{ ...mute, type: "style" }], context, "", true)).toBeUndefined();
  expect(clientStatementPairs(p, [mute], { ...context, speechEvidence:
    context.speechEvidence.map(s => ({ ...s, partial: true })) }, "", true)).toBeUndefined();
});
