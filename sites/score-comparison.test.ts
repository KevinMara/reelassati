import { describe, expect, it } from "vitest";
import { measureRecordedDetails, recordedDetails, measureRecordedRhythm, recordedRhythm } from "../contracts/source-rhythm";
import { encodeEditRequest } from "../contracts/planning-footage";
import { buildEditPlanningContext } from "../contracts/edit-planning-context";
import { creativeDirection } from "../contracts/creative-direction";
import { editPlanQualityAssets } from "../contracts/edit-plan-quality";
import { executeAutonomousPlan } from "../contracts/autonomous-execution";
import { compareAutomaticCamera } from "./automatic-camera";
import { compileDeclaredScaleMotion } from "../contracts/edit-effect-evidence";
import { FRAME_AND_QUIET_NOTE, QUIET_ROOM_NOTE, FRAME_AND_SCORE_NOTE, ORIGINAL_FRAME_NOTE, SCORE_ROOM_NOTE } from "../contracts/editorial-repair-notes";
import {
  MARGIN_NOTE, MARGIN_AND_QUIET_NOTE, MARGIN_AND_SCORE_NOTE,
  TRAVEL_NOTE, TRAVEL_AND_QUIET_NOTE, TRAVEL_AND_SCORE_NOTE,
} from "../contracts/editorial-repair-notes";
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

describe("a camera comparison and a music comparison on the same fresh shot", () => {
  const project = {
    ...p, sourceReviews: [{
      assetId: "take", reviewedAt: "2026-12-20", captions: "unknown" as const, captionNote: "",
      audio: "unknown" as const, audioNote: "", summary: "A rotation", moments: [],
      observations: [{ start: 20, end: 23, visualEvidence: "The worker turns the part toward the viewer.",
        audioEvidence: "", confidence: 0.9 }],
    }],
  };
  const ctx = buildEditPlanningContext(project, assets);
  const push = compileDeclaredScaleMotion({
    ...bed, type: "style", id: "move", label: "Push-in",
    reason: "While the worker turns the part, the push makes its shape legible.",
    parameters: { scaleMove: { from: 1, to: 1.08 } },
  }, project.clips);
  const exit = { kind: "dissolve" as const, duration: 1.2 };
  const combined = { ...push, parameters: {
    ...push.parameters, contrast: 1.04, visual: { ...push.parameters!.visual, exit },
  }};
  const grade = { ...push, id: "grade", label: "Grade", parameters: { contrast: 1.04 } };
  const citation = { sceneId: "scene:1", observationIndex: 0, detail: "turns the part" };
  const compare = (ops: EditOperation[], camera?: unknown) =>
    compareAutomaticCamera(project, quality, ctx, "", camera, { ...plan, changes: ops }, () => {});
  const trial = (current: ReturnType<typeof compare>, intent?: unknown, held = true) =>
    leaveRoomForRecording(project, quality, "", rhythm, intent, current, () => {}, held);

  it("retains the independent grade, exit and both repair IDs without suppressing a supported music adjustment", () => {
    const current = compare([combined, bed]);
    const result = trial(current);
    expect(current.changes[0].reason).toBe(ORIGINAL_FRAME_NOTE);
    expect(result.summary).toBe("Prepared 2 changes. " + FRAME_AND_SCORE_NOTE);
    expect(result.changes[0].parameters).toEqual({ contrast: 1.04, visual: { exit } });
    expect(result.changes[1]).toEqual(mix().changes[0]);
    expect(result.qualityReview?.repairedOperationIds).toEqual(["move", "bed"]);
    expect(result.editorialNotes).toEqual([plan.editorialNotes[1]]);
    expect(trial(result)).toBe(result);
    expect(trial(current, decision)).toBe(current);
    expect(trial(current, undefined, false)).toBe(current);
    const coverage = { version: 1, status: "partial", scenes: [{
      sceneId: "scene:1", start: 20, end: 23, decision: "improve", purpose: "Show the turn",
      reason: ORIGINAL_FRAME_NOTE, speechIds: [], observationIndexes: [0], operationIds: ["move", "bed"],
      issues: ["cosmetic-only"],
    }] } satisfies NonNullable<typeof current.editorialCoverage>;
    const reviewed = trial({ ...current, editorialCoverage: coverage });
    expect(reviewed.editorialCoverage?.scenes[0].reason).toBe(FRAME_AND_SCORE_NOTE);
    expect(reviewed.editorialCoverage?.status).toBe("partial");
  });

  it("keeps both disclosures when the separate camera operation was removed", () => {
    const current = compare([push, grade, bed]);
    const result = trial(current);
    expect(current.changes).toEqual([grade, bed]);
    expect(result.summary).toBe("Prepared 2 changes. " + FRAME_AND_SCORE_NOTE);
    expect(result.changes).toEqual([grade, mix().changes[0]]);
    expect(result.qualityReview?.repairedOperationIds).toEqual(["bed"]);
    expect(trial(current, decision)).toBe(current);
  });

  it("keeps a second framing decision distinct from an absent citation when music is adjusted", () => {
    const atEdge = { ...project, sourceReviews: [{ ...project.sourceReviews[0], visualProtection: {
      version: 1 as const, coverage: "complete" as const, sourceDuration: duration,
      reviewedRanges: [{ start: 0, end: duration }], observedText: [],
      regions: [{ id: "part", kind: "demonstration" as const, confidence: .95,
        start: duration - 2, end: duration, rect: { x: 0, y: .3, width: .25, height: .25 } }],
    } }] };
    const current = compareAutomaticCamera(atEdge, quality, ctx, "", citation,
      { ...plan, changes: [combined, bed] }, () => {});
    expect(current.changes[0].reason).toBe(MARGIN_NOTE);
    expect(trial(current).summary).toContain(MARGIN_AND_SCORE_NOTE);
    const moving = { ...current, summary: "Prepared 2 changes. " + TRAVEL_NOTE,
      changes: [{ ...combined, reason: TRAVEL_NOTE }, bed] };
    const result = trial(moving);
    expect(result.summary).toContain(TRAVEL_AND_SCORE_NOTE);
    expect(result.changes[0]).toBe(moving.changes[0]);
    const conflict = { ...moving, changes: current.changes };
    expect(trial(conflict)).toBe(conflict);
    expect(trial(moving, undefined, false)).toBe(moving);
  });

  it("keeps grounded motion and deliberate music independently", () => {
    const current = compare([combined, bed], citation);
    expect(current.changes).toEqual([combined, bed]);
    const mixed = trial(current, undefined, false);
    expect(mixed.changes).toEqual([combined, mix().changes[0]]);
    expect(mixed.summary).toBe("Prepared 2 changes. " + SCORE_ROOM_NOTE);
    expect(mixed.qualityReview?.repairedOperationIds).toEqual(["bed"]);
    expect(trial(current, decision, false)).toBe(current);
  });

  it("does not bypass prior unrelated repairs, withdrawals, omitted sounds or later notices", () => {
    const current = compare([combined, bed]);
    const prior = current.qualityReview!;
    for (const other of [
      { ...current, summary: "A separate limitation." },
      { ...current, qualityReview: { ...prior, repairedOperationIds: ["bed"] } },
      { ...current, qualityReview: { ...prior, repairedOperationIds: ["move", "unknown"] } },
      { ...current, qualityReview: { ...prior, omittedSounds: [{ operationId: "omitted", label: "Sound", reason: "Unavailable" }] } },
      { ...current, qualityReview: { ...prior, withdrawn: [{}] } } as typeof current,
    ]) expect(trial(other)).toBe(other);
    expect(trial({ ...current, changes: [combined, bed] }).changes[1]).toBe(bed);
  });
});

describe("quiet recordings with isolated peaks", () => {
  const times = [3, 6, 8, 10, 16, 18, 21, 24];
  function recording(seconds = times, width = 2, floor = 0.006, level = 0.025) {
    const peaks = new Float32Array(duration * 60).fill(floor);
    for (const t of seconds) peaks.fill(level, t * 60 + 10, t * 60 + 10 + width);
    return { peaks, duration };
  }
  const measure = (v = recording()) => measureRecordedDetails(p, assets, "", () => v);
  const proof = measure()!;
  const evidence = recordedDetails(p, assets, "", packet, proof)!;
  const trial = (item = bed, choice?: unknown, request = "") =>
    leaveRoomForRecording(p, quality, request, evidence, choice, { ...plan, changes: [item] }, () => {});

  it("measures an isolated crest against its own second, preserves the cached waveform and limits the packet", () => {
    const cached = recording(), before = cached.peaks.slice();
    expect(measure(cached)).toEqual(proof);
    expect(cached.peaks).toEqual(before);
    expect(evidence.events).toEqual(times.map(second => ({ second, peakDb: -32 })));
    expect(measure(recording(Array.from({ length: 22 }, (_, i) => i + 1)))?.events).toHaveLength(8);
    const original = { command: "x".repeat(1999840), contactPeaks: [1], sourceStills: [] };
    expect(encodeEditRequest({ ...original, recordedDetails: proof }, "id")).toBe(encodeEditRequest(original, "id"));
    expect(JSON.parse(encodeEditRequest({ recordedDetails: proof }, "id")).recordedDetails).toEqual(proof);
    expect(JSON.parse(encodeEditRequest({ recordedDetails: proof, recordedRhythm: waveRhythm() }, "id")).recordedDetails).toBeUndefined();
    function waveRhythm() { return measureRecordedRhythm(p, assets, "", () => wave()); }
  });

  it("ignores silence, steady hum, sustained changes, isolated accidents, hiss and the loud phrase", () => {
    const noise = recording([]);
    for (let i = 0; i < noise.peaks.length; i++) noise.peaks[i] *= 1 + 0.3 * Math.sin(i * 7);
    for (const v of [
      recording([], 1, 0), recording([], 1, 0.009), recording(times, 8), recording([4]),
      recording([4, 5, 6, 7]), recording(times, 1, 0), recording(times, 2, 0.006, 0.11),
      recording(times, 2, 0.02), noise, wave(), { ...recording(), duration: 10 },
    ]) expect(measure(v)).toBeUndefined();
  });

  it("rejects stale inputs, invalid shapes, alternate clocks and ungrounded packets", () => {
    for (const patch of [
      { bytes: 42 }, { duration: 27 }, { bins: 1 }, { clipId: "previous" }, { assetId: "other" },
      { events: null }, { events: [null, ...proof.events.slice(1)] }, { events: proof.events.slice(0, 3) },
      { events: proof.events.slice().reverse() }, { events: [...proof.events, proof.events[0]] },
      { events: proof.events.map(e => [e[0], e[1], e[2], e[1], e[4]]) }, { p90Db: -20 },
      { medianDb: -90 }, { events: proof.events.map(e => [e[0], e[1], e[2], e[3], NaN]) },
    ]) expect(recordedDetails(p, assets, "", packet, { ...proof, ...patch })).toBeUndefined();
    for (const input of [[], [...packet, ...packet], [{ assetId: "take", input: "stills" as const, times: [1] }]])
      expect(recordedDetails(p, assets, "", input, proof)).toBeUndefined();
    for (const edited of [
      { ...p, referenceStyleBrief: "Keep it exact" }, { ...p, clips: [{ ...p.clips[0], inPoint: 1 }] },
      { ...p, transcript: [{ id: "a", start: 5, end: 7, text: "A voice." }] },
    ]) expect(measureRecordedDetails(edited, assets, "", () => { throw Error("unexpected"); })).toBeUndefined();
  });

  it("supplies second-specific trial estimates, never overriding speech, silence or other recordings", () => {
    const ctx = buildEditPlanningContext(p, assets);
    const compare = (silent = false, context = ctx) =>
      compareScoreOptions(p, assets, "", packet, context, creativeDirection(p), silent, undefined, proof);
    const result = compare();
    expect(result?.details).toEqual(evidence);
    expect(result?.rhythm).toBeUndefined();
    expect(result?.units).toContain("trial gain 0.15");
    expect(result?.zeroOffsetTest?.find(t => t.assetId === bed.parameters?.assetId)?.difference).toHaveLength(8);
    expect(compare(true)?.details).toBeUndefined();
    expect(compare(false, { ...ctx, speechCaution: { wording: [], sourceReviews: [], transcript: [] } })?.details).toBeUndefined();
  });

  it("respects the selected master, actual gain, offset, fade and intentional foreground music", () => {
    const result = trial(), op = result.changes[0], volume = op.parameters!.volume!;
    expect(volume).toBeGreaterThanOrEqual(0.0376);
    expect(volume).toBeLessThan(0.075);
    expect(op).toEqual({ ...bed, reason: QUIET_ROOM_NOTE, parameters: { ...bed.parameters, volume } });
    expect(result.summary).toContain(QUIET_ROOM_NOTE);
    expect(trial(bed, { ...decision, quietAt: evidence.quietAt }).changes[0]).toBe(bed);
    expect(trial(bed, null, "Keep this music at 15%").changes[0]).toBe(bed);
    for (const changes of [{ sourceIn: 1 }, { volume: 0.05 }, { fadeOut: 5 }, { fadeIn: 4 },
      { assetId: "catalog:lofi-hip-hop" }, { assetId: "catalog:check" }, { assetId: "unmeasured" }]) {
      const proposed = { ...bed, parameters: { ...bed.parameters, ...changes } };
      expect(trial(proposed).changes[0]).toBe(proposed);
    }
    const held = { ...plan, summary: "Prepared 1 changes. " + ORIGINAL_FRAME_NOTE,
      qualityReview: { repairedOperationIds: [], withdrawn: [] } };
    expect(leaveRoomForRecording(p, quality, "", evidence, null, held, () => {}, true).summary)
      .toContain(FRAME_AND_QUIET_NOTE);
    const margin = { ...held, summary: "Prepared 1 changes. " + MARGIN_NOTE };
    expect(leaveRoomForRecording(p, quality, "", evidence, null, margin, () => {}, true).summary)
      .toContain(MARGIN_AND_QUIET_NOTE);
    const moved = { ...held, summary: "Prepared 2 changes. " + TRAVEL_NOTE,
      changes: [{ ...compileDeclaredScaleMotion({ ...bed, type: "style", id: "move",
        parameters: { scaleMove: { from: 1, to: 1.02 } } }, p.clips), reason: TRAVEL_NOTE }, bed],
      qualityReview: { ...held.qualityReview, repairedOperationIds: ["move"] } };
    expect(leaveRoomForRecording(p, quality, "", evidence, null, moved, () => {}, true).summary)
      .toContain(TRAVEL_AND_QUIET_NOTE);
  });
});

describe("quiet details from a bandwidth-limited timeline", () => {
  const decoded = 35;
  const samples = (changing = true) => {
    const peaks = new Float32Array(decoded * 60).fill(0.006);
    for (let second = 0; second < decoded; second++) {
      if (changing) peaks.fill(0.0095, second * 60, second * 60 + 12);
      if ([4, 7, 9, 14, 18, 20, 28].includes(second)) peaks[second * 60 + 30] = 0.014;
    }
    return { peaks, duration: decoded };
  };
  function source(duration: number) {
    const project = { ...p, duration, clips: [{ ...p.clips[0], duration, outPoint: duration }] };
    return { project, media: [{ ...assets[0], duration }] };
  }
  it("measures smaller peaks only above a changing background and reserves extra margin", () => {
    const { project, media } = source(decoded + 0.115);
    const proof = measureRecordedDetails(project, media, "", () => samples())!;
    const evidence = recordedDetails(project, media, "", packet, proof)!;
    expect(evidence.smallerRises).toBe(true);
    expect(evidence.events.map(e => e.second)).toEqual([4, 7, 9, 14, 18, 20, 28]);
    expect(measureRecordedDetails(project, media, "", () => samples(false))).toBeUndefined();
    for (const gap of [0, 2, 8, 12])
      expect(recordedDetails(project, media, "", packet, { ...proof, p90Db: proof.medianDb + gap })).toBeUndefined();
    const track = { ...bed, end: project.duration };
    const mix = (smallerRises: boolean, volume: number) =>
      leaveRoomForRecording(project, editPlanQualityAssets(media, []), "", { ...evidence, smallerRises }, null,
        { ...plan, changes: [{ ...track, parameters: { ...track.parameters, volume } }] }, () => {});
    expect(mix(true, 0.15).summary).toContain(QUIET_ROOM_NOTE);
    const soft = { ...evidence, events: evidence.events.map(e => ({ ...e, peakDb: e.peakDb + 10 })) };
    const test = (smallerRises: boolean) => leaveRoomForRecording(project, editPlanQualityAssets(media, []), "",
      { ...soft, smallerRises }, null, { ...plan, changes: [track] }, () => {});
    expect(test(true).changes[0]).toBe(track);
    expect(test(false).changes[0]).not.toBe(track);
  });
  it("never extends the older phrase clock or accepts extra audio, larger offsets or a partial opening", () => {
    const { project, media } = source(decoded);
    const proof = measureRecordedDetails(project, media, "", () => samples())!;
    for (const drift of [-0.115, 0.126, 0.2]) {
      const altered = source(decoded + drift);
      expect(measureRecordedDetails(altered.project, altered.media, "", () => samples())).toBeUndefined();
      expect(recordedDetails(altered.project, altered.media, "", packet, proof)).toBeUndefined();
    }
    const short = source(31.115);
    expect(measureRecordedDetails(short.project, short.media, "", () =>
      ({ duration: 31, peaks: samples().peaks.slice(0, 31 * 60) }))).toBeUndefined();
    const phrase = source(duration + 0.115);
    expect(measureRecordedRhythm(phrase.project, phrase.media, "", () => wave())).toBeUndefined();
  });
});
