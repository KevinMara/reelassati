import { describe, expect, it } from "vitest";
import { continuousAutomaticScore } from "./automatic-score";
import { DETECT_ENDING, OPEN_DURATION } from "./automatic-direction";
import { currentVideoReference, encodeReferenceBrief } from "./reference-brief";
import { executeAutonomousPlan, preflightAutonomousPlan } from "./autonomous-execution";
import { assertExecutableEditPlan } from "./edit-planning-context";
import { assertPlannedAutonomousComposition } from "./autonomous-operation-order";
import { editPlanQualityAssets } from "./edit-plan-quality";
import type { Asset, EditOperation, EditProject } from "./workspace";

const picture = {
  id: "p", duration: 12, aspectRatio: "16:9", frameRate: 30, playhead: 0,
  clips: [{ id: "cam", track: "video", assetId: "take", start: 0, inPoint: 0,
    duration: 12, outPoint: 12, volume: 1, locked: false, label: "Talk" }],
  transcript: [], proposedChanges: [], revisions: [], qualitySignals: [],
} as unknown as EditProject;
const assets = editPlanQualityAssets([{
  id: "take", name: "Footage", kind: "video", width: 720, height: 480,
  duration: 12, status: "ready",
} as Asset], []);
const cut: EditOperation = {
  type: "silence", id: "cut", start: 2.015, end: 3.125, label: "Shorten pause",
  reason: "Shorten the hold", targetClipIds: ["cam"], intensity: "light",
  confidence: 0.9, status: "proposed",
};
const late = { ...cut, id: "second", start: 6.05, end: 7.3 };
const music: EditOperation = {
  ...cut, type: "sound", id: "bed", label: "Backing track", start: 0, end: 12,
  parameters: { assetId: "catalog:chill-lofi", sourceIn: 0, volume: 0.15,
    fadeIn: 0.3, fadeOut: 0.8 },
};
const effect: EditOperation = {
  ...music, id: "cue", label: "Step", start: 10.1, end: 10.3,
  parameters: { assetId: "catalog:zen-check", volume: 0.08, fadeIn: 0.01,
    fadeOut: 0.02, sourceIn: 0.02 },
};
const plan = [late, effect, music, cut];
const replay = (ops: EditOperation[], source = picture) => {
  assertExecutableEditPlan(ops);
  assertPlannedAutonomousComposition(source, ops);
  const review = preflightAutonomousPlan(source, ops, assets, undefined, { request: "" }, [], true);
  expect(review.omitted).toEqual([]);
  expect(review.omittedSounds ?? []).toEqual([]);
  return executeAutonomousPlan(
    { ...source, proposedChanges: structuredClone(ops) }, review.changes, assets
  );
};

describe("new automatic continuous music", () => {
  it("plays across multiple actual cuts, retaining graphic-free late effects and fades", () => {
    const original = JSON.stringify(plan);
    const before = replay(plan);
    expect(before.clips.filter(c => c.assetId === music.parameters!.assetId)).toHaveLength(3);
    const adjusted = continuousAutomaticScore(picture, plan, "fai tu")!;
    expect(JSON.stringify(plan)).toBe(original);
    expect(adjusted.filter((op, i) => op !== plan[i]).map(op => op.id)).toEqual(["bed"]);
    expect(adjusted.find(op => op.id === "bed")?.reason).toBe(music.reason);
    expect(continuousAutomaticScore(picture, adjusted, "")).toBeUndefined();
    const after = replay(JSON.parse(JSON.stringify(adjusted)));
    const tracks = after.clips.filter(c => c.assetId === music.parameters!.assetId);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({ start: 0, inPoint: 0, volume: 0.15, fadeIn: 0.3, fadeOut: 0.8 });
    expect(tracks[0].duration).toBeCloseTo(9.64);
    expect(tracks[0].outPoint).toBeCloseTo(9.64);
    expect(after.duration).toBeCloseTo(9.64);
    expect(after.proposedChanges.find(c => c.id === "bed")).toMatchObject({
      start: 0, end: 12, status: "accepted", parameters: { scoreClock: "retained" },
    });
    const rest = (project: EditProject) =>
      project.clips.filter(c => c.assetId !== music.parameters!.assetId);
    expect(rest(after)).toEqual(rest(before));
    const cue = after.clips.find(c => c.id === effect.id)!;
    expect(cue.start).toBeCloseTo(7.74);
    expect(cue.inPoint).toBeCloseTo(0.02);
    expect(cue.outPoint).toBeCloseTo(0.22);
    expect(cue.duration).toBeCloseTo(0.2);
  });

describe("an automatic score selected with a direct video", () => {
  const evidence = {
    version: 1, source: { assetId: "example", duration: 14.866667, clock: "source" },
    selectedAspects: ["Cut pacing", "Framing and color", "Music mood and sound placement"],
    audio: { presence: "present", technicalParameters: "unknown", reviewPresence: "unknown",
      measured: { basis: "local-decoded-channels-v1", duration: 14.85, channels: 2,
        peakDbfs: -5.4, rmsDbfs: -24.3, quiet: [[1.1, 2]], accents: [2] } },
  };
  const brief = encodeReferenceBrief(evidence);
  const cmd = "Reference style evidence: " + brief + ". " + OPEN_DURATION + " " + DETECT_ENDING;
  const original = { assetId: "take", input: "original" as const };
  const video = { ...picture.clips[0], duration: 11.52, outPoint: 11.52 };
  const source = { ...picture, clips: [video], duration: 11.52, referenceStyleBrief: brief };
  const quietBed = { ...music, end: 11.52, parameters: {
    ...music.parameters, volume: .1, fadeIn: .25, fadeOut: .75,
  } };
  const operations = [
    { ...cut, start: 3.3, end: 4.6 }, { ...late, start: 8.7, end: 9.4 },
    quietBed, { ...effect, start: 9.249833, end: 9.886817,
      parameters: { assetId: "catalog:zen-complete", sourceIn: 0, volume: .12 } },
  ];

  it("plays the bed uninterrupted across two pauses without modifying any other layer", () => {
    const active = currentVideoReference(source, cmd, [original]);
    expect(active).toBe(true);
    const adapted = continuousAutomaticScore(source, operations, "", active)!;
    expect(adapted.filter((op, i) => op !== operations[i]).map(op => op.id)).toEqual(["bed"]);
    const before = replay(operations, source);
    const after = replay(JSON.parse(JSON.stringify(adapted)), source);
    const bed = (project: EditProject) => project.clips.filter(c => c.assetId === "catalog:chill-lofi");
    const other = (project: EditProject) => project.clips.filter(c => c.assetId !== "catalog:chill-lofi");
    expect(bed(before)).toHaveLength(3);
    expect(bed(after)).toHaveLength(1);
    expect(bed(after)[0]).toMatchObject({ start: 0, inPoint: 0, volume: .1, fadeIn: .25, fadeOut: .75 });
    expect(bed(after)[0].duration).toBeCloseTo(9.52, 6);
    expect(bed(after)[0].outPoint).toBeCloseTo(9.52, 6);
    expect(other(after)).toEqual(other(before));
  });

  it("requires the selected, current reference and original target footage", () => {
    for (const command of [cmd.replace("example", "other"), cmd.replace(OPEN_DURATION, "10 seconds"),
      cmd.replace(DETECT_ENDING, ""), brief])
      expect(currentVideoReference(source, command, [original])).toBe(false);
    for (const input of ["indirect", "stills"] as const)
      expect(currentVideoReference(source, cmd, [{ ...original, input }])).toBe(false);
    for (const packets of [[], [original, original], [{ ...original, assetId: "other" }]])
      expect(currentVideoReference(source, cmd, packets)).toBe(false);
    for (const diff of [{ assetId: "example" }, { start: 1 }, { inPoint: 1 }, { speed: .5 },
      { hidden: true }, { locked: true }, { outPoint: 9 }])
      expect(currentVideoReference({ ...source, clips: [{ ...video, ...diff }] }, cmd, [original])).toBe(false);
  });

  it("protects user timing, other clips, sound exclusions and ambiguous reference evidence", () => {
    expect(continuousAutomaticScore(source, operations, "")).toBeUndefined();
    expect(continuousAutomaticScore(source, operations, "hit the downbeat at ten", true)).toBeUndefined();
    for (const patch of [{ selectedAspects: ["Cut pacing"] }, { audio: { presence: "unknown" } },
      { audio: { ...evidence.audio, measured: { ...evidence.audio.measured, accents: [] } } }]) {
      const referenceStyleBrief = encodeReferenceBrief({ ...evidence, ...patch });
      expect(continuousAutomaticScore({ ...source, referenceStyleBrief }, operations, "", true)).toBeUndefined();
    }
    for (const diff of [{ targetClipIds: ["other"] }, { parameters: { ...quietBed.parameters, sourceIn: .5 } },
      { parameters: { ...quietBed.parameters, syncGraphicSourceTime: 0 } }])
      expect(continuousAutomaticScore(source, [cut, { ...quietBed, ...diff }], "", true)).toBeUndefined();
  });
});

  it("uses the retained footage if a proposed pause is withheld", () => {
    const adjusted = continuousAutomaticScore(picture, plan, "")!;
    const after = replay(adjusted.filter(op => op !== cut));
    expect(after.clips.find(c => c.id === music.id)?.duration).toBeCloseTo(10.75);
    expect(replay(adjusted.filter(op => op.type !== "silence"))
      .clips.find(c => c.id === music.id)?.duration).toBe(12);
  });

  it("does not mark directed, linked, signed, pre-mixed, short or offset sound", () => {
    expect(continuousAutomaticScore(picture, plan, "cut on the beat")).toBeUndefined();
    for (const patch of [
      { referenceStyleBrief: "Example recording" }, { editStyleTemplate: {} },
      { analyzerOptimization: {} }, { trackSettings: [{}] },
      ...[{ locked: true }, { linkId: "linked" }, { groupId: "group" }, { track: "audio" }].map(diff =>
        ({ clips: [{ ...picture.clips[0], ...diff }] })),
    ]) expect(continuousAutomaticScore({ ...picture, ...patch } as EditProject, plan, "")).toBeUndefined();

    for (const diff of [
      { start: 0.5 }, { end: 11 }, { reviewedAt: "yesterday" },
      { label: "First marker", reason: "Rail follows the first station" },
      { provenance: {} }, { status: "accepted" },
      ...[{ assetId: "catalog:zen-check" }, { assetId: "owned" }, { sourceIn: 0.2 },
        { speed: 1.1 }, { syncGraphicLabel: "step" }, { syncGraphicSourceTime: 0 },
        { styleSource: {} }, { fadeOut: 5.5 }].map(p =>
          ({ parameters: { ...music.parameters, ...p } })),
    ]) expect(continuousAutomaticScore(picture, [cut, { ...music, ...diff } as EditOperation], ""))
      .toBeUndefined();
    for (const ops of [[music], [cut, music, { ...music, id: "other" }],
      [music, { ...cut, start: 0 }], [music, { ...cut, end: 12 }]])
      expect(continuousAutomaticScore(picture, ops, "")).toBeUndefined();
  });
});
