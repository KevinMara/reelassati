import { expect, it } from "vitest";
import { catalogSoundPeakSeconds, editorAudioCatalog } from "./editor-audio-catalog";
import { alignNumberSounds, correctionSoundDirection, numberChanges } from "./number-state";
import type { SharedMediaCatalogItem } from "./shared-media-catalog";
import type { EditOperation, EditProject } from "./workspace";

function fixture(old = "108", next = "24") {
  const shot = { id: "board", assetId: "room", track: "video", inPoint: 3.2,
    outPoint: 10.2, start: 1.2, duration: 7 };
  const label = { regionId: "gate", start: 0, end: 12, confidence: .96 };
  const view = {
    coverage: "complete", sourceDuration: 12, reviewedRanges: [{ start: 0, end: 12 }],
    regions: [{ id: "gate", kind: "text", start: 0, end: 12, confidence: .97,
      rect: { x: .2, y: .4, width: .32, height: .15 } }],
    observedText: [
      { ...label, id: "heading", text: "GATE" },
      { ...label, id: "previous", text: old, end: 7.66 },
      { ...label, id: "corrected", text: next, start: 7.66 },
    ],
  };
  const review = { assetId: "room", visualProtection: view,
    observations: [{ start: 4.88, end: 7.66, visualEvidence: "Gate " + old + " is crossed out." }] };
  const project = {
    duration: 8.2, frameRate: 30, transcript: [], sourceReviews: [review],
    clips: [{ ...shot, id: "intro", start: 0, duration: 1.2, inPoint: 0, outPoint: 1.2 }, shot],
  } as unknown as EditProject;
  // Decoded clocks disagree with the review. The second clip skips two seconds.
  const measured = [
    { clipId: "board", state: "strike", textId: "previous", sourceTime: 5.04, quietUntil: 5.74 },
    { clipId: "board", state: "replace", textId: "corrected", sourceTime: 7.72, quietUntil: 8.52 },
  ];
  const stock = [{ id: "lobby", kind: "audio", duration: 15 }] as SharedMediaCatalogItem[];
  const bed = { id: "bed", type: "sound", start: 0, end: 8, label: "Lobby ambience",
    parameters: { assetId: "shared:lobby", volume: .08 } } as EditOperation;
  const cue = (id: string, label: string, scene: number): EditOperation => {
    const s = editorAudioCatalog.find(v => v.id === id)!;
    const start = scene - catalogSoundPeakSeconds(s);
    return { type: "sound", id, label, reason: label, start, end: start + s.duration,
      targetClipIds: ["board"], parameters: { assetId: "catalog:" + id, sourceIn: 0 } } as EditOperation;
  };
  const ops = [bed, cue("zen-checkpoint", "Strike through " + old, 2.88),
    cue("zen-complete", "Confirm " + next, 5.66)];
  const raw = ops.map(op => ({ cue: { sceneId: op.id, edge: "start", align: "peak" } }));
  const run = (references: unknown = raw) =>
    alignNumberSounds(ops, project, measured, references, "", stock);
  return { run, project, view, review, measured, stock, bed, ops, raw };
}

it.each([
  [25, 3.04, 5.72], [30, 3.066667, 5.733333], [60, 3.05, 5.733333],
] as const)("places attacks on the first presented frames at %i fps", (fps, strike, correction) => {
  const { project, run, ops, bed } = fixture();
  project.frameRate = fps;
  const before = structuredClone(ops);
  for (const result of [run(), run(ops)]) {
    expect(result.map(r => r.start)).toEqual([0, strike, correction]);
    expect(result[0]).toBe(bed);
    result.slice(1).forEach((op, i) => {
      expect(op.parameters).toBe(ops[i + 1].parameters);
      expect(op.end - op.start).toBeCloseTo(ops[i + 1].end - ops[i + 1].start, 6);
    });
  }
  expect(ops).toEqual(before);
});

it("uses the reviewed values and observed stroke without changing the saved text clocks", () => {
  const { project, view, run } = fixture("6", "19");
  const targets = numberChanges(project);
  expect(targets.map(t => [t.text.text, t.text.start])).toEqual([["6", 4.88], ["19", 7.66]]);
  expect(view.observedText[1].start).toBe(0);
  expect(run()[1].start).toBe(3.066667);
});

it("reserves the positive cue for the replacement when the full edit is delegated", () => {
  const { project, measured, ops, raw, stock } = fixture("11", "06");
  for (const request of ["", "Automatic", "auto", " "]) {
    expect(correctionSoundDirection(project, measured, request)).toContain("confirmed number 06");
    const planned = [ops[0], ops[2]];
    const result = alignNumberSounds(planned, project, measured, [raw[0],raw[2]], request, stock);
    expect(result).toHaveLength(2);
    expect(result[0]).toBe(ops[0]);
    expect(result[1].start).toBe(5.733333);
  }
  expect(correctionSoundDirection(project, measured.slice(1), "")).toBe("");
  expect(correctionSoundDirection(project, measured, "Use a chime on both")).toBe("");
});

it("preserves explicit directions, word clocks, requested starts and linked cues", () => {
  const { project, measured, ops, stock, raw, run } = fixture();
  for (const request of ["Only grade", "Sync the peak", "Automatic but no sound", undefined]) {
    expect(alignNumberSounds(ops, project, measured, raw, request, stock)).toEqual(ops);
  }
  for (const cue of [
    { sceneId: "s", align: "start", edge: "start" },
    { sceneId: "s", align: "peak", edge: "end" },
    { sceneId: "s", align: "peak", edge: "start", wordIndex: 0 },
    { speechId: "voice", align: "peak", edge: "start" },
  ]) expect(run(ops.map(() => ({ cue })))).toEqual(ops);
  ops[1].parameters!.syncGraphicLabel = "Graphic";
  ops[2].parameters!.sourceIn = .01;
  expect(run()).toEqual(ops);
});

it("requires a single high-confidence, fully reviewed and visible handoff", () => {
  const vetoes: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => f.view.coverage = "partial",
    f => f.view.reviewedRanges[0].start = 4.7,
    f => f.view.observedText[1].confidence = .3,
    f => f.view.observedText[2].start += .1,
    f => f.view.observedText.push({ ...f.view.observedText[2], id: "another", text: "91" }),
    f => f.view.observedText.push({ ...f.view.observedText[2], id: "other", text: "BOARDING" }),
    f => f.review.observations[0].visualEvidence = "Gate 1088 is crossed out.",
    f => f.review.observations.push({ ...f.review.observations[0] }),
    f => f.project.clips[1].locked = true,
    f => f.project.clips[1].hidden = true,
    f => f.project.clips[1].speed = 2,
    f => f.project.clips[0].assetId = "elsewhere",
    f => f.project.referenceStyleBrief = "Match the example",
    f => f.project.transcript.push({ id: "title", text: "Keep", start: 1, end: 2 }),
  ];
  for (const change of vetoes) {
    const f = fixture();
    change(f);
    expect(numberChanges(f.project)).toEqual([]);
    expect(f.run()).toEqual(f.ops);
  }
});

it("rejects stale, ambiguous, incomplete or misbound measurements", () => {
  for (const change of [{ sourceTime: NaN }, { sourceTime: 5.5 }, { quietUntil: Infinity },
    { quietUntil: 9 }, { clipId: "intro" }, { textId: "corrected" }, { state: "replace" }]) {
    const f = fixture();
    Object.assign(f.measured[0], change);
    expect(f.run()).toEqual(f.ops);
  }
  const f = fixture();
  expect(f.run([])).toEqual(f.ops);
  f.measured.push({ ...f.measured[0] });
  expect(f.run()).toEqual(f.ops);
});

it("holds an effect at the speech boundary including its tail and a guard", () => {
  const { measured, run, ops } = fixture();
  measured[0].quietUntil = 5.505;
  expect(run()[1]).toBe(ops[1]);
  expect(run()[2].start).toBe(5.733333);
  measured[0].quietUntil = 5.52;
  expect(run()[1].start).toBe(3.066667);
});

it("holds duplicate cues and competing sounds without blocking an independent event", () => {
  for (const kind of ["duplicate", "nearby"]) {
    const { run, ops } = fixture();
    const other = { ...ops[1], id: "other" };
    if (kind === "nearby") Object.assign(other, { start: 3.48, end: 3.75, label: "Page turn", reason: "" });
    ops.push(other);
    const result = run(ops);
    expect(result[1]).toBe(ops[1]);
    expect(result[2].start).toBe(5.733333);
    expect(result[3]).toBe(other);
  }
});

it("only exempts quiet shared ambience sustained across the move", () => {
  for (const kind of ["loud", "unknown", "other", "short"]) {
    const { bed, run, stock, ops } = fixture();
    if (kind === "loud") bed.parameters!.volume = .5;
    if (kind === "unknown") stock.length = 0;
    if (kind === "short") stock[0].duration = 1;
    if (kind === "other") bed.label = "Percussion";
    expect(run()).toEqual(ops);
  }
});
