import { describe, expect, it } from "vitest";
import { measureRecordedRhythm, recordedRhythm } from "../contracts/source-rhythm";
import { encodeEditRequest } from "../contracts/planning-footage";
import { buildEditPlanningContext } from "../contracts/edit-planning-context";
import { creativeDirection } from "../contracts/creative-direction";
import { editPlanQualityAssets } from "../contracts/edit-plan-quality";
import { executeAutonomousPlan } from "../contracts/autonomous-execution";
import { SCORE_ROOM_NOTE } from "../contracts/editorial-repair-notes";
import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import { compareScoreOptions, leaveRoomForRecording } from "./score-comparison";

const duration = 28;
const p = {
  id: "p", duration, aspectRatio: "16:9", frameRate: 30, playhead: 0,
  clips: [{
    id: "shot", assetId: "take", track: "video", start: 0, inPoint: 0, outPoint: duration,
    duration, speed: 1, locked: false, volume: 1, label: "Recording", color: "#222222",
  }],
  transcript: [], proposedChanges: [], revisions: [], qualitySignals: [],
} as unknown as EditProject;
const assets: Asset[] = [{
  id: "take", kind: "video", name: "Original", status: "ready", width: 1280, height: 720, duration,
  size: 10000, url: "", createdAt: "", contentType: "video/mp4",
}];
const quality = editPlanQualityAssets(assets, []);
const packet = [{ assetId: "take", input: "original" as const }];
function wave(times = [2, 2.5, 3, 3.5, 4, 4.5]) {
  const peaks = new Float32Array(60 * duration).fill(0.13);
  for (const time of [...times, 20, 24]) peaks[Math.round(60 * time)] = 0.87;
  peaks.fill(0.037, 21 * 60, 22 * 60);
  peaks.fill(0.032, 22 * 60, 23 * 60);
  return { duration, peaks };
}
const proof = measureRecordedRhythm(p, assets, "", () => wave())!;
const rhythm = recordedRhythm(p, assets, "", packet, proof)!;
const bed: EditOperation = {
  type: "sound", id: "bed", start: 0, end: duration, label: "Music", targetClipIds: ["shot"],
  reason: "Let the melody take over while the worker turns the part.", intensity: "light",
  confidence: 0.9, status: "proposed", parameters: {
    assetId: "catalog:enchanted-tiki-86", sourceIn: 0, volume: 0.15, fadeIn: 0.2, fadeOut: 1,
  },
};
const decision = { assetId: bed.parameters!.assetId, role: "counterpoint", quietAt: 21, reason: bed.reason };
const plan = {
  changes: [bed], summary: "Score the turn.",
  editorialNotes: [{ kind: "decision", text: "Planned score." }, { kind: "limitation", text: "Check source." }],
} satisfies Parameters<typeof leaveRoomForRecording>[5];
function mix(item = bed, choice?: unknown, request = "", project = p) {
  return leaveRoomForRecording(project, quality, request, rhythm, choice,
    { ...plan, changes: [item] }, () => {});
}

describe("score comparison from the current recording", () => {
  it("measures a phrase and a quieter interval without naming sounds or permitting a cut", () => {
    expect(rhythm).toEqual({ risesAt: [2, 2.5, 3, 3.5, 4, 4.5], quietAt: 21, quietUntil: 23,
      medianPeakDb: [-28.6, -29.9], returnsBy: 24 });
    const ctx = buildEditPlanningContext(p, assets);
    const order = ctx.freeSounds.map(x => x.assetId);
    const result = compareScoreOptions(p, assets, "Fai tu", packet, ctx, creativeDirection(p), false, proof);
    expect(result?.rhythm).toEqual(rhythm);
    expect(result?.zeroOffsetTest?.some(t => t.difference.every(n => n > 0))).toBe(true);
    expect(result?.zeroOffsetTest?.some(t => t.difference.every(n => n < 0))).toBe(true);
    expect(ctx.freeSounds.map(x => x.assetId)).toEqual(order);
    expect(result?.recording).toContain("No sound identity");
  });
  it("represents uncertainty, registered silence and measured speech separately", () => {
    const ctx = buildEditPlanningContext(p, assets);
    const direction = creativeDirection(p);
    expect(compareScoreOptions(p, assets, "", packet, ctx, direction, false, undefined)?.recording).toContain("unverified");
    const silent = compareScoreOptions(p, assets, "", packet, ctx, direction, true, proof);
    expect(silent?.recording).toContain("Measured silence");
    expect(silent?.rhythm).toBeUndefined();
    const spoken = { ...p, sourceSpeech: [{ assetId: "take", segments: [{ id: "a", start: 2, end: 4, text: "Now listen." }] }] };
    const result = compareScoreOptions(spoken, assets, "", packet, ctx, direction, false, proof);
    expect(result?.recording).toContain("recorded words");
    expect(result?.rhythm).toBeUndefined();
    expect(compareScoreOptions(p, assets, "", [], ctx, direction, false, proof)).toBeUndefined();
    expect(compareScoreOptions(p, assets, "Music only", packet, ctx, direction, false, proof)).toBeUndefined();
  });
  it("does not mistake silence, one loud event, an irregular rhythm, a missing return or invalid bins for a phrase", () => {
    const flat = wave(), broken = wave(), single = wave([3]), absent = wave();
    flat.peaks.fill(0);
    broken.peaks[0] = NaN;
    absent.peaks[24 * 60] = 0.13;
    for (const candidate of [undefined, flat, broken, single, absent, wave([1, 1.5, 2, 2.2, 4, 5]),
      { ...wave(), duration: 26 }, { ...wave(), peaks: new Float32Array(18001) }])
      expect(measureRecordedRhythm(p, assets, "", () => candidate)).toBeUndefined();
  });
  it("rejects stale assets, placements, packets and forged or malformed measurement fields", () => {
    for (const patch of [
      { bytes: 42 }, { duration: 27 }, { bins: 1 }, { clipId: "previous" }, { assetId: "other" },
      { rises: [[30, 0, -22]] }, { quietAt: -2 }, { quietDb: [-34, NaN] }, { quietDb: [0, 0] },
      { return: [2000, -2] }, { lead: [1000, -2] }, { rises: null }, { return: {} },
    ]) expect(recordedRhythm(p, assets, "", packet, { ...proof, ...patch })).toBeUndefined();
    for (const candidate of [[], [...packet, ...packet], [{ ...packet[0], input: "indirect" as const }],
      [{ ...packet[0], input: "stills" as const, times: [2, 21] }]])
      expect(recordedRhythm(p, assets, "", candidate, proof)).toBeUndefined();
  });
  it("never displaces the original request or existing observation fields", () => {
    const original = { command: "x".repeat(1999840), contactPeaks: [1], sourceStills: [] };
    const prior = encodeEditRequest(original, "id");
    expect(encodeEditRequest({ ...original, recordedRhythm: proof }, "id")).toBe(prior);
    expect(JSON.parse(encodeEditRequest({ recordedRhythm: proof }, "id")).recordedRhythm).toEqual(proof);
  });
  it("makes room only when the chosen master would dominate both seconds of the dip", () => {
    const original = structuredClone(plan);
    const result = mix(), op = result.changes[0], volume = op.parameters!.volume!;
    expect(volume).toBeGreaterThanOrEqual(0.075);
    expect(volume).toBeLessThan(0.15);
    expect(op).toEqual({ ...bed, reason: SCORE_ROOM_NOTE, parameters: { ...bed.parameters, volume } });
    expect(result.summary).toContain(SCORE_ROOM_NOTE);
    expect(result.editorialNotes).toEqual([plan.editorialNotes[1]]);
    expect(result.qualityReview?.repairedOperationIds).toEqual(["bed"]);
    expect(plan).toEqual(original);
    const done = executeAutonomousPlan({ ...p, proposedChanges: result.changes }, result.changes, quality);
    expect(done.clips[0].volume).toBe(1);
    expect(done.clips.some(c => c.assetId === bed.parameters?.assetId && c.volume === volume)).toBe(true);
    const second = leaveRoomForRecording(p, quality, "", rhythm, null, result, () => {});
    expect(second).toBe(result);
  });
  it("leaves a chosen counterpoint, custom excerpts, quiet tracks, SFX and deliberate mixes untouched", () => {
    expect(mix(bed, decision).changes[0]).toBe(bed);
    expect(mix(bed, null, "Keep this music at 15%").changes[0]).toBe(bed);
    for (const patch of [
      { sourceIn: 0.25 }, { assetId: "catalog:lofi-hip-hop" }, { assetId: "catalog:check" },
      { assetId: "shared:unmeasured" }, { fadeOut: 6 }, { volume: 0.04 }, { volume: 0.4 },
      { styleSource: { exampleId: "a", layerId: "b" } },
    ]) {
      const proposed = { ...bed, parameters: { ...bed.parameters, ...patch } };
      expect(mix(proposed).changes[0]).toBe(proposed);
    }
    for (const change of [{ reviewedAt: "today" }, { end: 14 }, { start: 5 }]) {
      const proposed = { ...bed, ...change };
      expect(mix(proposed).changes[0]).toBe(proposed);
    }
    for (const patch of [{ quietAt: 19 }, { assetId: "different" }, { reason: "unrelated" }])
      expect(mix(bed, { ...decision, ...patch }).changes[0]).not.toBe(bed);
  });
  it("does not inspect a waveform for authored, displaced, muted, selected style or Analyzer projects", () => {
    for (const extra of [
      { referenceStyleBrief: "Example" }, { editStyleTemplate: {} }, { analyzerOptimization: {} },
      { proposedChanges: [bed] }, { lastCommand: "Turn it down" },
      ...[{ muted: true }, { volume: 0.4 }, { audioMix: {} }, { locked: true }, { speed: 2 }, { inPoint: 2 }]
        .map(change => ({ clips: [{ ...p.clips[0], ...change }] })),
    ]) {
      const project = { ...p, ...extra } as EditProject;
      expect(measureRecordedRhythm(project, assets, "", () => { throw Error("unexpected read"); })).toBeUndefined();
      expect(mix(bed, null, "", project).changes[0]).toBe(bed);
    }
  });
  it("keeps all material when another edit changes timing, or cancellation interrupts preflight", () => {
    const cut = { ...bed, type: "trim" as const, id: "cut", parameters: { sourceIn: 0 }, end: 18 };
    const changing = { ...plan, changes: [bed, cut] };
    expect(leaveRoomForRecording(p, quality, "", rhythm, null, changing, () => {})).toBe(changing);
    expect(() => leaveRoomForRecording(p, quality, "", rhythm, null, plan, () => {
      throw new Error("cancel");
    })).toThrow("cancel");
  });
});
