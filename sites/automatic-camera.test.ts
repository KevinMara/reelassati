import { describe, expect, it } from "vitest";
import { buildEditPlanningContext } from "../contracts/edit-planning-context";
import { editPlanQualityAssets } from "../contracts/edit-plan-quality";
import { compileDeclaredScaleMotion } from "../contracts/edit-effect-evidence";
import { executeAutonomousPlan } from "../contracts/autonomous-execution";
import { MARGIN_NOTE, ORIGINAL_FRAME_NOTE } from "../contracts/editorial-repair-notes";
import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import { cameraCues, compareAutomaticCamera } from "./automatic-camera";

const detail = "the dial turns red";
const choice = { sceneId: "scene:1", observationIndex: 0, detail };
const duration = 10;
const project = {
  id: "p", duration, aspectRatio: "16:9", frameRate: 30, playhead: 0,
  clips: [{
    id: "shot", assetId: "take", track: "video", start: 0, inPoint: 0, outPoint: duration,
    duration, speed: 1, locked: false, volume: 1, label: "Gauge", color: "#222222",
  }],
  sourceReviews: [{
    assetId: "take", reviewedAt: "2026-11-07", summary: "Gauge test", captions: "absent",
    captionNote: "", audio: "unknown", audioNote: "", moments: [],
    observations: ["Wide view of the lab", "Inside a small window, the dial turns red."].map((visualEvidence, i) => ({
      start: i * 5, end: i * 5 + 5, visualEvidence, audioEvidence: "", confidence: 0.9,
    })),
  }],
  transcript: [], proposedChanges: [], revisions: [], qualitySignals: [],
} as unknown as EditProject;
const assets = [{
  id: "take", kind: "video", name: "Lab", status: "ready", width: 1280, height: 720, duration,
}] as Asset[];
const qualityAssets = editPlanQualityAssets(assets, []);
const context = buildEditPlanningContext(project, assets);
const push = compileDeclaredScaleMotion({
  type: "style", id: "move", start: 0, end: duration, label: "Push-in",
  reason: "When the dial turns red, enlarging the dial makes the needle easier to read.",
  targetClipIds: ["shot"], intensity: "light", confidence: 0.9, status: "proposed",
  parameters: { scaleMove: { from: 1, to: 1.07 } },
}, project.clips);
const grade: EditOperation = {
  ...push, id: "color", label: "Grade", reason: "Preserve contrast.", parameters: { contrast: 1.06 },
};
const music = context.freeSounds.filter(s => s.type === "music" && s.duration > duration);
const bed: EditOperation = {
  ...push, type: "sound", id: "score", label: "Music", targetClipIds: [], reason: "Lift the pulse.",
  parameters: { sourceIn: 0, volume: 0.12, assetId: music[0].assetId, fadeOut: 0.8 },
};
const plan = {
  changes: [push, grade, bed], summary: "Zoom across the shot",
  editorialNotes: [
    { kind: "decision", text: "Zoom into the dial." },
    { kind: "limitation", text: "Source audio unverified." },
  ],
} satisfies Parameters<typeof compareAutomaticCamera>[5];
const compare = (citation?: unknown, changes = plan.changes, p = project, request = "") =>
  compareAutomaticCamera(p, qualityAssets, context, request, citation, { ...plan, changes }, () => {});

describe("a full-shot camera choice on a fresh automatic edit", () => {
  it("holds the original frame and keeps independent grade and sound, without mutating the draft", () => {
    const original = structuredClone(plan);
    const result = compare();
    expect(result.changes).toEqual([grade, bed]);
    expect(result.summary).toBe("Prepared 2 changes. " + ORIGINAL_FRAME_NOTE);
    expect(result.editorialNotes).toEqual([plan.editorialNotes[1]]);
    expect(result.qualityReview?.repairedOperationIds).toEqual([]);
    const executed = executeAutonomousPlan({ ...project, proposedChanges: result.changes }, result.changes, qualityAssets);
    expect(executed.clips[0].visual?.keyframes?.length ?? 0).toBe(0);
    expect(executed.clips[0].contrast).toBe(1.06);
    expect(executed.clips.some(c => c.assetId === bed.parameters?.assetId && c.volume === 0.12)).toBe(true);
    expect(plan).toEqual(original);
  });
  it("preserves the combined grade, independent dissolve and another track, including its offset", () => {
    const exit = { kind: "dissolve" as const, duration: 0.7 };
    const combined = { ...push, parameters: {
      ...push.parameters, saturation: 0.94, visual: { ...push.parameters!.visual, exit },
    }};
    const another = { ...bed, parameters: { ...bed.parameters, assetId: music[1].assetId, sourceIn: 0.8 } };
    const result = compare(undefined, [combined, another]);
    expect(result.changes).toEqual([
      { ...push, label: "Style", reason: ORIGINAL_FRAME_NOTE, parameters: { saturation: 0.94, visual: { exit } } },
      another,
    ]);
    expect(result.qualityReview?.repairedOperationIds).toEqual([push.id]);
  });
  it("permits a repeated look with an exact detail tied to this move and this occurrence", () => {
    expect(compare(choice).changes).toBe(plan.changes);
    const localized = { ...push, reason: "Når “the dial turns red”, blir den lille viseren lettere å lese." };
    const proposal = [localized, grade, bed];
    expect(compare(choice, proposal).changes).toBe(proposal);
  });
  it("checks the frame edge throughout a cited move, including a later object", () => {
    const region = { id: "dial", kind: "demonstration" as const, confidence: .9, start: 8, end: 10,
      // The unshifted push leaves ~2.4% on the right, a 1% left
      // offset restores ~3.4% and clears the margin.
      rect: { x: .695, y: .5, width: .25, height: .3 } };
    const guarded = (item = region, sourceDuration = duration, end = duration) => ({
      ...project, sourceReviews: [{ ...project.sourceReviews![0], visualProtection: {
        version: 1 as const, coverage: "partial" as const, sourceDuration,
        reviewedRanges: [{ start: 0, end }], regions: [item], observedText: [],
      } }],
    });
    const base = guarded();
    const held = compare(choice, plan.changes, base);
    expect(held.summary).toBe("Prepared 2 changes. " + MARGIN_NOTE);
    expect(held.changes).toEqual([grade, bed]);
    expect(compare(null, plan.changes, base).summary).toContain(ORIGINAL_FRAME_NOTE);
    for (const other of [
      guarded({ ...region, rect: { ...region.rect, x: .5 } }),
      guarded({ ...region, confidence: .6 }),
      guarded({ ...region, start: 0, end: 1 }),
      guarded({ ...region, start: 9.9 }),
      guarded(region, duration + 1), guarded(region, duration, 7),
      // The top and bottom have space when this wide take is fitted into portrait.
      { ...guarded({ ...region, rect: { x: .25, y: .01, width: .3, height: .2 } }), aspectRatio: "9:16" as const },
    ]) expect(compare(choice, plan.changes, other).changes).toBe(plan.changes);
    expect(compare(choice, plan.changes, base, "Zoom in on the dial.").changes).toBe(plan.changes);
    const endKeys = push.parameters!.visual!.keyframes!;
    const offset = (x: number) => ({ ...push, parameters: { ...push.parameters, visual: {
      keyframes: [endKeys[0], { ...endKeys[1], x }],
    } } });
    expect(compare(choice, [offset(1), grade, bed], base).summary).toContain(MARGIN_NOTE);
    const away = [offset(-1), grade, bed];
    expect(compare(choice, away, base).changes).toBe(away);
  });

  it("protects the exposed edge of a fitted shot without treating a padded edge as cropped", () => {
    const run = (aspectRatio: EditProject["aspectRatio"], width: number, height: number,
      x: number, y: number, fit?: "contain" | "cover", request = "",
      rect = { x, y, width: .2, height: .2 }) => {
      const p: EditProject = { ...project, aspectRatio, clips: [{ ...project.clips[0], fit }],
        sourceReviews: [{ ...project.sourceReviews![0], visualProtection: {
          version: 1, coverage: "partial", sourceDuration: duration, reviewedRanges: [{ start: 5, end: 10 }],
          regions: [{ id: "late", kind: "demonstration", confidence: .9, start: 8, end: 10,
            rect }], observedText: [],
        } }],
      };
      const incoming = [{ ...assets[0], width, height }];
      return compareAutomaticCamera(p, editPlanQualityAssets(incoming, []), buildEditPlanningContext(p, incoming),
        request, choice, plan, () => {}).changes;
    };
    for (const x of [.01, .79]) {
      expect(run("9:16", 854, 480, x, .4)).toEqual([grade, bed]);
      expect(run("1:1", 854, 480, x, .4)).toEqual([grade, bed]);
      expect(run("16:9", 480, 854, x, .4)).toBe(plan.changes);
      expect(run("1:1", 480, 854, x, .4)).toBe(plan.changes);
      expect(run("16:9", 480, 854, .4, x)).toEqual([grade, bed]);
      expect(run("1:1", 480, 854, .4, x)).toEqual([grade, bed]);
      expect(run("9:16", 854, 480, .4, x)).toBe(plan.changes);
      expect(run("1:1", 854, 480, .4, x)).toBe(plan.changes);
    }
    // Geometry from a real camera label. Its top edge has a bar, the left edge does not.
    const label = { x: 40 / 1280, y: 41 / 720, width: 96 / 1280, height: 24 / 720 };
    expect(run("9:16", 1280, 720, 0, 0, undefined, "", label)).toEqual([grade, bed]);
    expect(run("9:16", 1280, 720, 0, 0, undefined, "", { ...label, x: .45 })).toBe(plan.changes);
    // Existing framing, missing geometry and directed moves remain outside this comparison.
    for (const fit of ["contain", "cover"] as const)
      expect(run("9:16", 854, 480, .01, .4, fit)).toBe(plan.changes);
    expect(run("9:16", 0, 480, .01, .4)).toBe(plan.changes);
    expect(run("9:16", 854, 480, .01, .4, undefined, "Zoom in on the dial.")).toBe(plan.changes);
  });

  it("rejects stale scene, conflicting citation types, unrelated reasons and quote-only explanations", () => {
    for (const bad of [null, {}, { ...choice, sceneId: "scene:0" }, { ...choice, observationIndex: 1 },
      { ...choice, speechId: "speech:0" }, { ...choice, detail: "steady red car" }, { ...choice, detail: "dial" }])
      expect(compare(bad).changes).toEqual([grade, bed]);
    for (const reason of ["Hold the scene", detail, detail + " " + detail, "A green car overtakes the bus."])
      expect(compare(choice, [{ ...push, reason }, grade, bed]).changes).toEqual([grade, bed]);
  });
  it("can cite complete spoken words when there is no visual observation, never partial or displaced words", () => {
    const spoken = { ...project, sourceReviews: [], sourceSpeech: [{ assetId: "take", segments: [
      { id: "s1", start: 5, end: 7, text: detail },
      { id: "s2", start: 8, end: 9, text: "release the lever" },
    ] }] };
    const packet = buildEditPlanningContext(spoken, assets);
    const cite = { sceneId: "scene:0", speechId: "speech:0", detail };
    const run = () => compareAutomaticCamera(spoken, qualityAssets, packet, "", cite, plan, () => {});
    expect(cameraCues(spoken, "", packet)).toHaveLength(2);
    expect(run()).toBe(plan);
    packet.speechEvidence[0].partial = true;
    expect(run().changes).toEqual([grade, bed]);
    packet.speechEvidence[0].partial = false;
    packet.speechEvidence[0].clipId = "other";
    expect(run().changes).toEqual([grade, bed]);
    expect(compare(cite).changes).toEqual([grade, bed]);
  });
  it("leaves reference, saved style, prior edits, Analyzer, locks, manual framing and narrow commands alone", () => {
    for (const extra of [
      { referenceStyleBrief: "Example with a gradual zoom" }, { editStyleTemplate: {} },
      { analyzerOptimization: {} }, { lastCommand: "Use my opening" }, { proposedChanges: [grade] },
      ...[{ locked: true }, { fit: "contain" }, { contrast: 1.05 }, { visual: push.parameters!.visual }].map(change =>
        ({ clips: [{ ...project.clips[0], ...change }] })),
    ]) expect(compare(undefined, plan.changes, { ...project, ...extra } as EditProject).changes).toBe(plan.changes);
    for (const direction of ["Push in throughout", "Color only", "Only adjust the music"])
      expect(compare(undefined, plan.changes, project, direction).changes).toBe(plan.changes);
    expect(compare(undefined, plan.changes, project, "Fai tu").changes).toEqual([grade, bed]);
  });
  it("does not generalize to a partial move, timed music, pan, reviewed work or incomplete package", () => {
    const [a, b] = push.parameters!.visual!.keyframes!;
    const pan = { ...push, parameters: { visual: { keyframes: [a, { ...b, x: 5 }] } } };
    for (const changes of [
      [pan, grade, bed], [{ ...push, end: 7 }, grade, bed], [push, grade, { ...bed, start: 2 }],
      [{ ...push, reviewedAt: "today" }, grade, bed], [{ ...push, status: "accepted" as const }, grade, bed],
      [push, grade], [push, bed], [bed], [push, grade, bed, { ...bed, id: "accent" }],
    ]) expect(compare(undefined, changes).changes).toBe(changes);
  });
  it("does not force a decision without usable evidence or cover up prior omissions", () => {
    const unknown = { ...project, sourceReviews: [] };
    const packet = buildEditPlanningContext(unknown, assets);
    expect(compareAutomaticCamera(unknown, qualityAssets, packet, "", null, plan, () => {})).toBe(plan);
    const prior = { ...plan, qualityReview: { repairedOperationIds: ["color"], withdrawn: [] } };
    expect(compareAutomaticCamera(project, qualityAssets, context, "", null, prior, () => {})).toBe(prior);
  });
  it("reports a missing improvement and never leaves the old camera claim on the affected scene", () => {
    const coverage = { version: 1, status: "partial", scenes: [{
      sceneId: "scene:1", start: 5, end: 10, decision: "improve", purpose: "Read the dial", reason: push.reason,
      observationIndexes: [0], speechIds: [], operationIds: [push.id], issues: ["cosmetic-only"],
    }] } satisfies NonNullable<Parameters<typeof compareAutomaticCamera>[5]["editorialCoverage"]>;
    const reviewed = compareAutomaticCamera(project, qualityAssets, context, "", null,
      { ...plan, editorialCoverage: coverage }, () => {});
    expect(reviewed.summary).toContain(ORIGINAL_FRAME_NOTE);
    expect(reviewed.editorialCoverage?.scenes[0].reason).not.toBe(push.reason);
    expect(reviewed.editorialCoverage?.scenes[0].retainedOperations).toEqual([]);
    expect(reviewed.editorialCoverage?.scenes[0].issues).toContain("missing-operation");
    expect(reviewed.editorialCoverage?.status).toBe("partial");
  });
  it("propagates cancellation through the second preflight", () => {
    expect(() => compareAutomaticCamera(project, qualityAssets, context, "", null, plan,
      () => { throw new Error("cancel"); })).toThrow("cancel");
  });
});
