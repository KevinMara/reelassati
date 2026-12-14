import { expect, it } from "vitest";
import type { EditOperation, EditProject } from "../contracts/workspace";
import type { EditorialCoverageReview } from "../contracts/editorial-coverage";
import {
  catalogSoundPeakSeconds,
  editorAudioCatalog,
} from "../contracts/editor-audio-catalog";
import { DIRECTION_GUIDANCE } from "../contracts/creative-direction";
import { guardEndingOffer } from "./ending-offer";

function fixture(
  spoken = "A score from forty two to fifty eight indicates a higher risk.",
  caption = "A result from 42 to 58 suggests higher risk."
) {
  const box = {
    id: "card",
    kind: "demonstration",
    start: 0,
    end: 4.1,
    confidence: 0.94,
    rect: { x: 0.2, y: 0.3, width: 0.2, height: 0.3 },
  };
  const band = {
    id: "range",
    regionId: "card",
    text: "42–58",
    start: 1.5,
    end: 4,
    confidence: 0.93,
  };
  const text = {
    ...band,
    id: "sub",
    regionId: "words",
    text: caption,
    start: 0,
  };
  const picture = {
    version: 1,
    sourceDuration: 4.3,
    coverage: "complete",
    reviewedRanges: [{ start: 0, end: 4.3 }],
    regions: [box, { ...box, id: "words", kind: "text" }],
    observedText: [text, band],
  };
  const segment = { id: "spoken", start: 0, end: 4, text: spoken };
  const project = {
    duration: 4.3,
    transcript: [],
    clips: [
      {
        id: "take",
        assetId: "original",
        start: 0,
        duration: 4.3,
        inPoint: 0,
        outPoint: 4.3,
        track: "video",
      },
    ],
    sourceReviews: [
      {
        assetId: "original",
        reviewedAt: "2026-12-15",
        visualProtection: picture,
      },
    ],
    sourceSpeech: [{ assetId: "original", segments: [segment] }],
  } as unknown as EditProject;
  return { project, segment, text, band, picture };
}

function cue(id = "zen-check", at = 1.5): EditOperation {
  const sound = editorAudioCatalog.find(s => s.id === id)!;
  const start = at - catalogSoundPeakSeconds(sound);
  return {
    id,
    start,
    end: start + sound.duration,
    targetClipIds: ["take"],
    status: "proposed",
    type: "sound",
    confidence: 0.8,
    intensity: "light",
    label: "Mark this result",
    reason: "Accentuate 42-58 once",
    parameters: { assetId: "catalog:" + id, sourceIn: 0, volume: 0.1 },
  };
}

function draft(...changes: EditOperation[]) {
  return {
    changes,
    summary: "Added a reward.",
    editorialNotes: [{ kind: "decision" as const, text: "Stale" }],
  };
}

it("limits only automatic confirmation tones on corroborated outcome claims", () => {
  const { project } = fixture();
  for (const id of [
    "zen-check",
    "zen-achievement",
    "zen-checkpoint",
    "zen-complete",
  ]) {
    const sound = cue(id);
    const action = cue("swish-01", 2.3);
    const click = cue("zen-copy", 2.9);
    const saved = {
      ...cue("zen-check", 3.3),
      id: "button",
      reason: "Confirm an actual save",
    };
    const plan = draft(sound, action, click, saved);
    const before = structuredClone({ plan, project });
    const after = guardEndingOffer(undefined, "you decide", plan, project);
    expect(after.changes).toEqual([action, click, saved]);
    expect(after.editorialNotes).toEqual([
      { kind: "limitation", text: after.summary },
    ]);
    expect(after.qualityReview?.omittedSounds?.map(c => c.operationId)).toEqual(
      [id]
    );
    expect({ plan, project }).toEqual(before);
  }
  expect(DIRECTION_GUIDANCE).toContain("first readable result");
});

it("retains the same game reward, another result, negation, and conflicting or missing evidence", () => {
  const plan = draft(cue("zen-achievement"));
  for (const change of [
    (f: ReturnType<typeof fixture>) => {
      f.segment.text =
        "A score from forty two to fifty eight unlocks the next level.";
      f.text.text = "A score from 42 to 58 unlocks the next level.";
    },
    (f: ReturnType<typeof fixture>) => {
      f.text.text = "A score from 42 to 58 means no health risk.";
    },
    (f: ReturnType<typeof fixture>) => {
      f.text.text = "If you score 42 to 58, you have warning signs.";
    },
    (f: ReturnType<typeof fixture>) => {
      f.text.text = "A score of 99 to 100 indicates a risk.";
    },
    (f: ReturnType<typeof fixture>) => {
      f.band.text = "14-22";
    },
    (f: ReturnType<typeof fixture>) => {
      f.band.confidence = 0.5;
    },
    (f: ReturnType<typeof fixture>) => {
      f.picture.coverage = "partial";
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.sourceSpeech = [];
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.clips[0].muted = true;
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.clips[0].locked = true;
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.referenceStyleBrief = "Celebration";
    },
  ]) {
    const f = fixture();
    change(f);
    expect(guardEndingOffer(undefined, "", plan, f.project)).toBe(plan);
  }
});

it("preserves explicit instructions, authored audio, linked cues and non-automatic paths", () => {
  const { project } = fixture();
  const sound = cue();
  const plan = draft(sound);
  expect(guardEndingOffer(undefined, "", plan)).toBe(plan);
  for (const brief of [
    "Add check at 1.5",
    "fai tu ma usa i suoni",
    "keep this edit",
    undefined,
  ])
    expect(guardEndingOffer(undefined, brief, plan, project)).toBe(plan);
  for (const variation of [
    { status: "accepted" as const },
    { reviewedAt: "2026-12-15" },
    { targetClipIds: ["another"] },
    { reason: "Another cue on 2-7" },
    { start: 4, end: 4 + sound.end - sound.start },
    { parameters: { ...sound.parameters, syncGraphicLabel: "Card" } },
    { parameters: { ...sound.parameters, sourceIn: 0.05 } },
    {
      parameters: {
        ...sound.parameters,
        styleSource: { exampleId: "a", layerId: "b" },
      },
    },
  ]) {
    const directed = draft({ ...sound, ...variation });
    expect(guardEndingOffer(undefined, "", directed, project)).toBe(directed);
  }
});

it("reconciles quality and incomplete scene evidence in a different language", () => {
  const { project } = fixture(
    "Se rispondi a più domande, hai segnali di allarme.",
    "Se totalizzi da 42 a 58, hai sintomi."
  );
  const op = cue();
  const editorialCoverage: EditorialCoverageReview = {
    version: 1,
    status: "accounted",
    scenes: [
      {
        sceneId: "scene:0",
        start: 0,
        end: 4.3,
        purpose: "Result",
        reason: "Added confirmation.",
        decision: "improve",
        speechIds: ["speech:0"],
        observationIndexes: [],
        operationIds: [op.id],
        issues: [],
      },
    ],
  };
  const plan = {
    ...draft(op),
    editorialCoverage,
    qualityReview: { repairedOperationIds: ["retained", op.id], withdrawn: [] },
  };
  const after = guardEndingOffer(undefined, "fai tu", plan, project);
  expect(after.summary).toContain("escluso");
  expect(after.changes).toEqual([]);
  expect(after.qualityReview?.repairedOperationIds).toEqual(["retained"]);
  expect(after.editorialCoverage?.status).toBe("partial");
  expect(after.editorialCoverage?.scenes[0].issues).toContain(
    "missing-operation"
  );
  expect(after.editorialCoverage?.scenes[0].reason).not.toContain(
    "Added confirmation"
  );
  expect(after.qualityReview?.omittedSounds?.[0].reason).toBe(after.summary);
});
