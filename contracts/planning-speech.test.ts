import { describe, expect, it } from "vitest";
import {
  buildEditPlanningContext,
  resolveEditPlanningReferences,
} from "./edit-planning-context";
import { encodeEditRequest } from "./planning-footage";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import { measureSpeechRestarts, restartCandidates } from "./planning-speech";
import type { SourceSpeech } from "./source-speech";
import type { EditProject } from "./workspace";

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
