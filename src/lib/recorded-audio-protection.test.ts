import { describe, expect, it } from "vitest";
import { catalogSoundPeakSeconds, editorAudioCatalog } from "@contracts/editor-audio-catalog";
import { executeAutonomousPlan, preflightAutonomousPlan } from "@contracts/autonomous-execution";
import { editPlanQualityAssets } from "@contracts/edit-plan-quality";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { autonomousCreditEstimate } from "./autonomous-credit-estimate";
import { createAutonomousPlanCache, type AutonomousPlanResult } from "./autonomous-plan-cache";
import { autonomousReceiptReview, autonomousResultReceipt } from "./autonomous-result-receipt";
import { recordedAudioHolds } from "./recorded-audio-protection";

// Synthetic unedited stereo peak envelope. Six rises, a resonant event,
// a dip, a quiet detail and a return. No review or picture labels.
const duration = 18;
const project = {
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
function waveform() {
  const peaks = new Float32Array(duration * 60).fill(.04);
  for (const t of [2, 2.5, 3, 3.5, 4, 4.5, 9, 13]) peaks[t * 60] = .86;
  peaks.fill(.29, 9 * 60 + 1, 9 * 60 + 26);
  peaks[9 * 60 + 10] = .05; // a one-bin dip is still part of the decay
  peaks[11 * 60] = .14;
  return { peaks, duration };
}
function cue(id: string, at: number, extra?: EditOperation["parameters"]): EditOperation {
  const s = editorAudioCatalog.find(e => e.id === id)!;
  const start = at - catalogSoundPeakSeconds(s);
  return {
    id, type: "sound", start, end: start + s.duration, label: "Detail", reason: "A cue",
    parameters: { assetId: "catalog:" + id, volume: .12, ...extra },
    targetClipIds: [], status: "proposed", intensity: "light", confidence: .9,
  };
}
const trim = (sourceIn: number, end: number): EditOperation => ({
  id: "keep", type: "trim", start: 0, end: end - sourceIn,
  targetClipIds: ["shot"], status: "proposed", label: "Take", reason: "Opening",
  parameters: { sourceIn }, confidence: .9, intensity: "light",
});
const impact = cue("qubodupimpactmetal", 2.046);
const detail = cue("recorded-clink1", 11);
const ring = cue("recorded-thud2", 9.15);
const review = (...ops: EditOperation[]) =>
  recordedAudioHolds(project, assets, "", ops, waveform);

describe("source sound on an unaltered recording", () => {
  it("uses the retained source edges, keeping the attack and the measured decay together", () => {
    expect(review(trim(2.04, 12))).toEqual(["keep"]);
    expect(review(trim(1, 9.32))).toEqual(["keep"]);
    expect(review(trim(9.38, 12))).toEqual(["keep"]);
    expect(review(trim(1, 9.55))).toEqual([]);
    expect(review(trim(1, 1.8))).toEqual([]);
    expect(review(trim(1, 2.15))).toEqual([]);
    expect(review(trim(6, 8))).toEqual([]);
    expect(review(trim(8, 10))).toEqual([]);
    expect(review({ ...trim(1, 9.32), targetClipIds: ["old"] })).toEqual([]);
  });

  it("protects the recording without asserting that a peak proves a particular visible action", () => {
    expect(review(impact, detail, ring)).toEqual([impact.id, ring.id]);
    expect(review(cue("recorded-clink2", 9.3))).toEqual([]);
    expect(review(cue("recorded-bing1", 2.02))).toEqual([]);
    expect(review(cue("recorded-clink2", 2.02, { syncGraphicLabel: "Now" }))).toEqual([]);
    expect(review(cue("recorded-clink2", 2.02, { sourceIn: .05 }))).toEqual([]);
    expect(review({ ...impact, end: impact.end - .1 })).toEqual([]);
    expect(review({ ...impact, parameters: { assetId: "library:hit" } })).toEqual([]);
    expect(review({ ...impact, parameters: { assetId: "shared:hit" } })).toEqual([]);
    expect(review({ ...impact, status: "accepted" })).toEqual([]);
    expect(review({ ...impact, reviewedAt: "earlier" })).toEqual([]);
    expect(review({ ...impact, targetClipIds: ["other"] })).toEqual([]);
    expect(review(impact, impact)).toEqual([]);
    expect(review(impact, trim(1, 9.32))).toEqual([]);
    expect(review(impact, { ...ring, type: "audio" })).toEqual([]);
    expect(review(impact, { ...ring, type: "broll", parameters: { prompt: "a shot" } })).toEqual([]);
  });

  it("leaves intentional layers, changed source clocks, approved edits and dialogue alone", () => {
    const noRead = () => { throw Error("unexpected media read"); };
    for (const request of ["Layer a hit over each blow.", "Keep 1–9.32", "Fai tu, ma aggiungi un colpo."]) {
      expect(recordedAudioHolds(project, assets, request, [impact], noRead)).toEqual([]);
      expect(recordedAudioHolds(project, assets, request, [trim(1, 9.32)], noRead)).toEqual([]);
    }
    for (const delta of [
      { proposedChanges: [{ ...impact, status: "accepted" }] }, { lastCommand: "done" },
      { referenceStyleBrief: "layered impacts" }, { editStyleTemplate: {} }, { analyzerOptimization: {} },
      { transcript: [{ start: 2, end: 3, text: "spoken" }] },
      { sourceSpeech: [{ assetId: "take", segments: [{ start: 2, end: 3 }] }] },
      { sourceReviews: [{ assetId: "take", audio: "absent" }] },
      { trackSettings: [{ gain: .4 }] }, { clips: [project.clips[0], project.clips[0]] },
      ...[{ speed: 2 }, { inPoint: 3 }, { locked: true }, { muted: true }, { audioMix: {} }, { hidden: true }]
        .map(props => ({ clips: [{ ...project.clips[0], ...props }] })),
    ]) {
      expect(recordedAudioHolds({ ...project, ...delta } as EditProject, assets, "", [impact], noRead)).toEqual([]);
    }
  });

  it("leaves unknown, stale, steady or ambiguous sound to the existing review", () => {
    const bad = waveform();
    bad.peaks[0] = NaN;
    const sustained = waveform();
    sustained.peaks.fill(.85, 9 * 60 + 1, 9 * 60 + 26);
    for (const w of [undefined, bad, { ...waveform(), duration: 17.93 },
      { duration, peaks: new Float32Array(60 * duration).fill(.8) }, sustained]) {
      expect(recordedAudioHolds(project, assets, "", [ring], () => w)).toEqual([]);
    }
    expect(recordedAudioHolds(project, assets, "fai tu", [ring], waveform)).toEqual([ring.id]);
  });

  it("freezes only local holds beside the signed quote, with no replanning, media or new costs", () => {
    const operations = [impact, detail, ring];
    const signed = structuredClone(operations);
    const original = { changes: operations, summary: "Three cues" } as AutonomousPlanResult;
    const holds = review(...operations);
    const cache = createAutonomousPlanCache();
    cache.write("same", project, original, false, holds);
    holds.length = 0;
    cache.read("same")!.recordingHolds!.length = 0;
    const saved = cache.read("same")!;
    expect(saved.result.changes).toEqual(signed);
    expect(saved.recordingHolds).toEqual([impact.id, ring.id]);
    const changes = saved.result.changes.filter(op => !saved.recordingHolds?.includes(op.id));
    const quality = editPlanQualityAssets(assets, []);
    const preflight = preflightAutonomousPlan(saved.working, changes, quality, undefined, { request: "" }, [], true);
    expect(autonomousCreditEstimate(preflight.changes, 0)).toEqual({ minimum: 0, maximum: 0, images: 0, videos: 0 });
    const output = executeAutonomousPlan(saved.working, preflight.changes, quality);
    expect(output.clips.filter(c => c.track === "audio").map(c => c.assetId)).toEqual([detail.parameters!.assetId]);
    const receipt = autonomousReceiptReview({ ...preflight, omittedRecordingChanges: saved.recordingHolds });
    expect(autonomousResultReceipt(original.summary, preflight.changes, receipt, s => s)).toMatchObject({
      status: "partial", planSummary: "", summary: "Partial edit saved. Updated the sound.",
      details: ["Kept the original sound to avoid cutting it off or masking it."],
    });
    expect(autonomousResultReceipt(original.summary, [], receipt, s => s).summary).toBe("No changes made");
    expect(cache.read("new-owner-or-media")).toBeUndefined();
    expect(cache.read("same")).toBeUndefined();
    cache.write("old", project, original);
    expect(cache.read("old")!.recordingHolds).toBeUndefined();
    expect(operations).toEqual(signed);
  });
});
