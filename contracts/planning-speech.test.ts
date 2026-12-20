import { editPlanGraphicFeedback, reviewEditPlanGraphics } from "./edit-plan-quality";
import { normalizeGraphic } from "./motion-graphics";
import { preflightAutonomousPlan } from "./autonomous-execution";
import { describe, expect, it } from "vitest";
import {
  buildEditPlanningContext,
  resolveEditPlanningReferences,
} from "./edit-planning-context";
import { encodeEditRequest } from "./planning-footage";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import { cueSpeechPayload, measureSpeechRestarts, restartCandidates } from "./planning-speech";
import { creativeDirection } from "./creative-direction";
import { reviewAppliedEditorialCoverage, reviewEditorialCoverage } from "./editorial-coverage";
import type { SourceSpeech } from "./source-speech";
import type { Asset, EditOperation, EditProject } from "./workspace";

function fixture() {
  const source = {
    assetId: "source",
    provenance: {
      model: LOCAL_SPEECH_MODEL.id,
      provider: "Local browser",
      recordId: "receipt",
      operation: "transcription",
      origin: "ai-assisted",
    },
    segments: [
      {
        id: "a",
        start: 0.3,
        end: 1,
        text: "Earlier.",
        words: [{ start: 0.3, end: 1, text: "Earlier." }],
      },
      {
        id: "b",
        start: 1,
        end: 2.4,
        text: "Board now.",
        words: [
          { start: 1, end: 2.1, text: "Board" },
          { start: 2.1, end: 2.4, text: "now." },
        ],
      },
    ],
  } as SourceSpeech;
  const picture = {
    assetId: "source",
    track: "video" as const,
    label: "Picture",
    color: "#222222",
    locked: false,
    volume: 1,
  };
  const project: EditProject = {
    id: "p",
    title: "Test",
    template: "",
    status: "draft",
    platform: "instagram",
    aspectRatio: "16:9",
    playhead: 0,
    createdAt: "",
    updatedAt: "",
    proposedChanges: [],
    qualitySignals: [],
    revisions: [],
    duration: 7,
    transcript: [],
    sourceSpeech: [source],
    clips: [
      {
        ...picture,
        id: "full",
        inPoint: 0,
        outPoint: 3,
        start: 0,
        duration: 3,
        speed: 1,
      },
      {
        ...picture,
        id: "fast",
        inPoint: 0.4,
        outPoint: 2.8,
        start: 4,
        duration: 1.2,
        speed: 2,
      },
      {
        ...picture,
        id: "partial",
        inPoint: 1.3,
        outPoint: 2.3,
        start: 6,
        duration: 1,
        speed: 1,
      },
    ],
  };
  const wave = {
    peaks: new Float32Array(300).fill(0.12, 38, 94).fill(0.3, 180, 236),
    duration: 3,
  };
  const candidates = restartCandidates(source);
  const hints = measureSpeechRestarts(candidates, wave);
  const context = (raw?: unknown) =>
    buildEditPlanningContext(project, [], [], [], {}, [], raw);
  return { source, project, wave, candidates, hints, context };
}

describe("measured restarts for Auto-edit cues", () => {
  it("moves only a complete phrase and its first word for each occurrence, preserving signed source times", () => {
    const { project, hints, context } = fixture();
    const original = structuredClone(project);
    const prior = context();
    const revised = context(hints);
    expect(hints).toHaveLength(1);
    const replies = revised.speechEvidence.filter(s => s.text === "Board now.");
    expect(replies.map(r => r.start)).toEqual([1.8, 4.7, 6]);
    expect(replies[0].words.map(w => w.start)).toEqual([1.8, 2.1]);
    expect(replies[2]).toEqual(prior.speechEvidence.at(-1));
    const cue = { speechId: replies[0].id, duration: 0.15 };
    const style = {
      type: "style",
      label: "Measured",
      reason: "Emphasis",
      parameters: { brightness: 0.02 },
    };
    const changes = resolveEditPlanningReferences(
      [
        { ...style, cue },
        { ...style, cue: { ...cue, wordIndex: 0 } },
        { ...style, start: 1, end: 1.15, targetClipIds: ["full"] },
      ],
      revised,
      7
    );
    expect(changes).toMatchObject([
      { start: 1.8 },
      { start: 1.8 },
      { start: 1 },
    ]);
    expect(project).toEqual(original);
  });
  it("leaves quiet continuations, plosives, clicks, low speech and masked starts alone", () => {
    const { wave, candidates } = fixture();
    for (const peaks of [
      new Float32Array(300),
      wave.peaks.slice().fill(0.0007, 100, 180),
      wave.peaks.slice().fill(0.004, 100, 140),
      wave.peaks.slice().fill(0.12, 134, 135),
      wave.peaks.slice().fill(0.04, 100, 180),
      wave.peaks.slice().fill(0, 181),
      wave.peaks.slice().fill(0, 0, 100),
      wave.peaks.slice().fill(NaN, 130, 131),
    ])
      expect(measureSpeechRestarts(candidates, { peaks, duration: 3 })).toEqual(
        []
      );
    expect(
      measureSpeechRestarts(candidates, {
        peaks: new Float32Array(30),
        duration: 3,
      })
    ).toEqual([]);
  });
  it("ignores stale, duplicate, excessive, unbound and human-reviewed observations", () => {
    const {
      hints: [hint],
      context,
      source,
    } = fixture();
    const expected = context().speechEvidence;
    for (const raw of [
      [hint, hint],
      Array(13).fill(hint),
      [null],
      [{ ...hint, recordId: "other" }],
      [{ ...hint, wordStart: 0.97 }],
      [{ ...hint, onset: 2.09 }],
      [{ ...hint, onset: 1.1 }],
      [{ ...hint, onset: NaN }],
      [{ ...hint, assetId: "other" }],
    ])
      expect(context(raw).speechEvidence).toEqual(expected);
    source.provenance!.humanReview = { status: "approved" };
    expect(context([hint]).speechEvidence).toEqual(expected);
  });
  it("protects the existing frame packet if a speech hint would exhaust the body limit", () => {
    const { hints } = fixture();
    const sourceStills = [
      { clipId: "full", sourceTime: 1, url: "x".repeat(200) },
    ];
    const body = { sourceStills, command: "x".repeat(1_999_600) };
    const original = encodeEditRequest(body, "request");
    expect(original).toContain("sourceStills");
    expect(
      encodeEditRequest({ ...body, speechRestarts: hints }, "request")
    ).toEqual(original);
  });
});

function stretchedFixture() {
  const { project, source } = fixture();
  const word = (text: string, start: number, end: number) => ({ text, start, end });
  const segment = (id: string, ...words: ReturnType<typeof word>[]) => ({
    id, words, text: words.map(w => w.text).join(" "),
    start: words[0].start, end: words.at(-1)!.end,
  });
  source.localRecognition = { revision: "word-split-v1", language: "en" };
  Object.assign(source.provenance!, { marking: { status: "verified" } });
  source.segments = [
    segment("first", word("Go.", 0, 0.7)),
    segment("second", word("If", 0.7, 3.2)),
    segment("third", word("you", 3.2, 5.4), word("turn", 5.4, 5.7), word("here.", 5.7, 6)),
    segment("fourth", word("Hold", 6, 6.5), word("on.", 6.5, 6.9)),
  ];
  project.clips = [{ ...project.clips[0], duration: 7, outPoint: 7 }];
  const assets = [{ id: "source", status: "ready", kind: "video", duration: 7 }] as Asset[];
  const context = (automatic = true, restarts?: unknown) =>
    buildEditPlanningContext(project, assets, [project], [], {}, [], restarts, automatic);
  return { project, source, assets, context };
}

describe("precision of automatic word cues", () => {
  it("marks recovered multilingual recordings only while unreviewed and relevant to an automatic choice", () => {
    const { source, context } = stretchedFixture();
    source.localRecognition = { language:"mul",revision:"speech-passages-v1" };
    expect(context().multilingualClips).toEqual(["full"]);
    expect(context(false).multilingualClips).toBeUndefined();
    source.provenance!.humanReview = {status:"approved"};
    expect(context().multilingualClips).toBeUndefined();
  });
  it("keeps facts, sparse IDs and word positions through the provider, resolver and local coverage review", () => {
    const { project, assets, context } = stretchedFixture();
    const before = structuredClone(project);
    const plan = context();
    const rows = cueSpeechPayload(plan.speechEvidence);
    expect(rows.map(r => r.id)).toEqual(["speech:0", "speech:2", "speech:3"]);
    expect(rows[1]).toMatchObject({
      partial: true, start: 5.4, end: 6, words: [null, { text: "turn" }, { text: "here." }],
    });
    expect(plan.speechCaution?.wording.map(w => w.text)).toEqual(["If", "you turn here."]);
    const resolve = (speechId: string, type: string, wordIndex?: number) =>
      resolveEditPlanningReferences([{
        type, cue: { speechId, wordIndex, duration: 0.2 },
        parameters: type === "sound" ? { assetId: "catalog:swish-01" } : {},
      }], plan, 7)[0];
    for (const type of ["graphic", "style", "sound", "broll"]) {
      expect(() => resolve("speech:1", type, 0)).toThrow(/incomplete timing/);
      expect(() => resolve("speech:2", type)).toThrow(/incomplete timing/);
      expect(() => resolve("speech:2", type, 0)).toThrow(/incomplete timing/);
    }
    expect(resolve("speech:2", "sound", 1)).toMatchObject({ start: 5.4 });
    expect(resolve("speech:3", "graphic", 0)).toMatchObject({ start: 6 });
    const direct = { type: "style", start: 0.7, end: 1.1, targetClipIds: ["full"], parameters: {} };
    expect(resolveEditPlanningReferences([direct], plan, 7)).toEqual([direct]);
    const direction = creativeDirection(project, undefined, plan.speechEvidence);
    expect(direction.continuity.closingSpeech?.segment).toBe("speech:3");
    const coverage = reviewEditorialCoverage([{
      sceneId: plan.scenes[0].id, purpose: "Show the complete turn", decision: "preserve",
      reason: "Keep both instructions audible", operationIndexes: [],
      evidence: { speechIds: ["speech:2", "speech:3"], observationIndexes: [] },
    }], project, plan, [], assets);
    expect(coverage.status).toBe("accounted");
    expect(reviewAppliedEditorialCoverage(coverage, project, context(false), [], assets).status)
      .toBe("accounted");
    expect(project).toEqual(before);
  });

  it("uses the recording clock, and accepts a matching independently measured restart", () => {
    const { source, project, context } = stretchedFixture();
    project.clips.push({ ...project.clips[0], id: "repeat", start: 7, speed: 2, duration: 3.5 });
    project.duration = 10.5;
    expect(context().speechEvidence.map(r => r.id)).not.toContain("speech:5");
    const binding = restartCandidates(source).find(c => c.segmentId === "third")!;
    expect(binding).toBeDefined();
    const rows = context(true, [{ ...binding, onset: 5.1 }]).speechEvidence;
    expect(rows.find(r => r.id === "speech:2")).toMatchObject({ partial: false, start: 5.1 });
    expect(rows.find(r => r.id === "speech:6")).toMatchObject({ partial: false, start: 9.55 });
    project.clips = [{ ...project.clips[0], speed: 0.2, duration: 35 }];
    project.duration = 35;
    expect(context().speechEvidence[0]).toMatchObject({ start: 0, text: "Go." });
    expect(context().speechEvidence[0].end).toBeCloseTo(3.5);
  });

  it("keeps original, reviewed, partial-source, unstamped and other language evidence unchanged", () => {
    const { source, context } = stretchedFixture();
    expect(context(false).speechEvidence).toHaveLength(4);
    const same = () => expect(context()).toEqual(context(false));
    source.provenance!.humanReview = { status: "approved" };
    same();
    delete source.provenance!.humanReview;
    source.range = { start: 0, end: 7 };
    same();
    delete source.range;
    source.parentSpeechRecordId = "reviewed-original";
    same();
    delete source.parentSpeechRecordId;
    source.localRecognition!.language = "fr";
    same();
    delete source.localRecognition;
    same();
  });

  it("keeps uncertain-only dialogue as text and removes only generated timing echoes from planner facts", () => {
    const { source, project, context } = stretchedFixture();
    const word = source.segments[1];
    source.segments = [word];
    const echo = { ...word, id: "chat-caption-full-second", sourceClipId: "full" };
    project.transcript = [
      echo, { ...echo, id: "manual" }, { ...echo, text: "If?" },
      { ...echo, id: "chat-caption-full-other" },
      { ...echo, words: [{ ...word.words![0], start: 3 }] },
    ];
    project.sourceReviews = [{
      assetId: source.assetId, reviewedAt: "2026-01-01", summary: "", moments: [],
      audio: "present", captions: "unknown", audioNote: "", captionNote: "",
      observations: [{
        start: 0, end: 7, visualEvidence: "The sign turns.", confidence: 1,
        audioEvidence: 'Bell. Measured source speech (0.7–3.2s): "If". Measured source speech (6–6.9s): "Hold on.".',
      }],
    }];
    const before = structuredClone(project);
    const plan = context();
    expect(plan.speechEvidence).toEqual([]);
    expect(plan.speechCaution?.wording).toEqual([{ clipId: "full", order: 0, text: "If" }]);
    expect(plan.speechCaution?.transcript).toEqual(project.transcript.slice(1));
    for (const facts of [plan.scenes, plan.speechCaution?.sourceReviews, plan.libraryMedia]) {
      const body = JSON.stringify(facts);
      expect(body).not.toContain("0.7–3.2s");
      expect(body).toContain("6–6.9s");
      expect(body).toContain("Bell.");
      expect(body).toContain("The sign turns.");
    }
    expect(project).toEqual(before);
  });

  it("keeps a later full thought without joining across a withheld condition", () => {
    const { source, project, context } = stretchedFixture();
    const row = (text: string, start: number, end: number) => ({
      text, start, end, id: String(start), words: [{ text, start, end }],
    });
    source.segments = [
      row("Begin.", 0, 0.5), row("If", 0.5, 3.2), row("dry,", 3.2, 3.8),
      row("wait.", 3.8, 4), row("Hold", 4, 4.5), row("on.", 4.5, 5),
    ];
    const direction = creativeDirection(project, undefined, context().speechEvidence, [], undefined, undefined, true);
    expect(direction.options[0].anchors.map(({ at, until }) => [at, until]))
      .toEqual([[0, 0.5], [3.8, 4], [4, 5]]);
    expect(direction.continuity.closingSpeech?.segment).toBe("speech:5");
  });

  it("blocks an automatic numeric title and its linked accent without erasing the true continuation", () => {
    const { source, project, assets } = stretchedFixture();
    Object.assign(assets[0], { width: 1280, height: 720 });
    project.sourceReviews = [{
      assetId: source.assetId, reviewedAt: "", summary: "", moments: [],
      audio: "present", captions: "absent", audioNote: "", captionNote: "",
      visualProtection: {
        version: 1, sourceDuration: 7, coverage: "complete", reviewedRanges: [{ start: 0, end: 7 }],
        regions: [], observedText: [],
      },
    }];
    const title: EditOperation = {
      id: "title", label: "Proposed cue", type: "graphic", status: "proposed", intensity: "light",
      start: 0.8, end: 3, targetClipIds: ["full"], confidence: 1, reason: "Emphasis",
      parameters: { graphicMode: "create", graphic: normalizeGraphic({
        kind: "callout", text: "If", animation: "none", x: 50, y: 40, size: 5,
      }) },
    };
    const effect: EditOperation = {
      ...title, id: "effect", label: "Accent", type: "sound", end: 1,
      parameters: { assetId: "cue", syncGraphicLabel: title.label },
    };
    assets.push({ ...assets[0], kind: "audio", id: "cue" });
    const check = () => undefined;
    const review = () => reviewEditPlanGraphics(project, [title], assets, "", check);
    const unsupported = () => review().omitted.flatMap(d => d.issues.map(i => i.reason));
    const before = structuredClone(project);
    expect(unsupported()).toContain("unsupported-source-copy");
    const result = preflightAutonomousPlan(project, [title, effect], assets, check, "automatic");
    expect(result.changes).toEqual([]);
    expect(result.omittedSounds?.[0]?.missingGraphic).toBe(true);
    expect(editPlanGraphicFeedback(project, [title], assets, review(), check)
      .rejected[0]?.scene[0]?.spokenSourcePhrases).toEqual([]);
    expect(preflightAutonomousPlan(project, [title], assets, check, "requested").omitted).toEqual([]);
    expect(project).toEqual(before);
    project.transcript = [{ ...source.segments[1], id: "chat-caption-full-second", sourceClipId: "full" }];
    expect(unsupported()).toContain("unsupported-source-copy");
    project.transcript = [];
    source.provenance!.humanReview = { status: "approved" };
    expect(review().omitted).toEqual([]);
    delete source.provenance!.humanReview;
    Object.assign(title, { start: 3.2, end: 6 });
    title.parameters!.graphic!.text = "turn here";
    expect(review().omitted).toEqual([]);
    title.parameters!.graphic!.text = "you turn";
    expect(unsupported()).toContain("unsupported-source-copy");
    source.segments[2].words![0].text = "not";
    source.segments[2].text = "not turn here.";
    title.parameters!.graphic!.text = "turn here";
    expect(unsupported()).toContain("unsupported-source-copy");
  });
});
