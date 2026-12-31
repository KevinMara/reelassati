import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import type { ShortClipCandidate } from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import { openingPicture, openingVoice, readShortOpening, shortOpening } from "./short-speech-opening";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { clippingUi } from "./i18n/locales/ui-clipping";

const asset = { kind: "video", status: "ready", id: "original", size: 13000, duration: 70, createdAt: "first",
  width: 1080, height: 1920, contentType: "video/mp4", url: "blob:local" } as Asset;
const first = { id: "first", start: .52, end: 2, text: "My sister was there." };
const speech: SourceSpeech = { assetId: asset.id, segments: [first] };
const clip: ShortClipCandidate = { id: "c", evidence: "speech", start: .52, end: 17, excerpt: first.text };
const preview = (a = asset, s = speech, c = clip, project?: Partial<EditProject>) =>
  shortOpening(a, s, c, "general", { projects: project ? [project as EditProject] : [] });

describe("a possible subtitle cut inside the first word", () => {
  it("only offers comparison on the original, independent first cue", () => {
    expect(preview()).toEqual({ start: .52, previewEnd: 2.25 });
    for (const change of [{ id: "other" }, { size: 17 * 1024 * 1024 }, { duration: 400 },
      { parentAssetId: "source" }, { timelineExport: true as const }]) expect(preview({ ...asset, ...change })).toBeUndefined();
    for (const change of [{ needsContext: true as const }, { start: .6 }, { end: 60.1 }])
      expect(preview(asset, speech, { ...clip, ...change })).toBeUndefined();
    expect(shortOpening(asset, speech, { ...clip, end: 61 }, "interview", { projects: [] })).toBeDefined();
    for (const text of ["[Music]", "3, 2, 1", "Three, two, one.", "Opening title"]) {
      expect(preview(asset, { ...speech, segments: [{ ...first, text }] })).toBeUndefined();
    }
    const other = { ...first, start: 0, end: .26, speaker: "visitor" };
    for (const change of [
      { range: { start: .5, end: 16 } }, { provenance: {} as never },
      { segments: [first, other] }, { segments: [{ ...first, words: [first] }] },
    ]) expect(preview(asset, { ...speech, ...change })).toBeUndefined();
    for (const row of [{ locked: true }, { inPoint: .1 }, { outPoint: .42 }])
      expect(preview(asset, speech, clip, { clips: [{ assetId: asset.id, ...row }] as never })).toBeUndefined();
    expect(preview(asset, speech, clip, { sourceSpeech: [{ ...speech, segments: [other] }] })).toBeUndefined();
    expect(preview(asset, speech, clip, { sourceReviews: [{ assetId: asset.id, audio: "absent" }] as never })).toBeUndefined();
    const card = { assetId: asset.id, observations: [{ start: .1, visualEvidence: "The title appears." }] };
    expect(preview(asset, speech, clip, { sourceReviews: [card] as never })).toBeUndefined();
    expect(preview(asset, speech, clip, { sourceReviews: [{ ...card, assetId: "other" }] as never })).toBeDefined();
  });

  it("requires connected voicing across the cue, a quiet onset and agreeing channels", () => {
    let n = 21;
    const voice = Float32Array.from({ length: 8000 }, (_, i) => {
      if (i < 2400) return 0;
      n = (n * 16807) % 2147483647;
      return .06 * Math.sin(i * Math.PI / 20) + .046 * (n / 2147483647 - .5);
    });
    expect(openingVoice(voice, voice, .52)).toBe(true);
    for (const x of [
      new Float32Array(8000), voice.map((v, i) => i >= 3900 && i < 4160 ? 0 : v),
      voice.map((v, i) => i < 4160 ? 0 : v), voice.map((v, i) => i < 1300 ? .08 : v),
      voice.map((_, i) => i < 2400 ? 0 : .06 * Math.sin(i * Math.PI / 20)),
      voice.map((v, i) => i === 4200 ? 1 : v),
    ]) expect(openingVoice(x, x, .52)).toBe(false);
    expect(openingVoice(voice, voice.map(v => -v), .52)).toBe(false);
    expect(openingVoice(voice, voice.subarray(1), .52)).toBe(false);
  });

  it("tolerates a fade of one shot and rejects a different shot, missing sample or flat opening card", () => {
    const frame = Uint8Array.from({ length: 64 * 36 }, (_, i) => i % 200 + 12);
    const faded = frame.map(v => v / 3);
    const shot = [faded, frame, frame, frame, frame];
    expect(openingPicture(shot)).toBe(true);
    expect(openingPicture(shot.slice(1))).toBe(false);
    for (const other of [frame.map(v => 255 - v), new Uint8Array(frame.length), frame.map((v, i) => i < 1680 ? 17 : v)])
      expect(openingPicture([faded, other, ...shot.slice(2)])).toBe(false);
  });

  it("skips an aborted job and never decodes a partial or oversized upload", async () => {
    const file = new File(["partial"], "source.mp4");
    const upload = { id: asset.id, createdAt: asset.createdAt, file };
    const stop = new AbortController();
    const read = vi.spyOn(file, "arrayBuffer");
    expect(await readShortOpening(asset, .52, upload, stop.signal)).toBe(false);
    expect(await readShortOpening({ ...asset, size: 30e6 }, .52, upload, stop.signal)).toBe(false);
    stop.abort();
    await expect(readShortOpening(asset, .52, upload, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(read).not.toHaveBeenCalled();
  });

  it("provides both opening controls for every supported interface language", () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      for (const key of ["Preview from the start", "Include the original opening"]) {
        expect(clippingUi[code][key]).toBeTruthy();
        expect(clippingUi[code][key]).not.toBe(key);
      }
    }
  });
});
