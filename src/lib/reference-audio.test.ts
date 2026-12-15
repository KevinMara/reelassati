import { afterEach, describe, expect, it, vi } from "vitest";
import { directSoundReference, encodeReferenceBrief } from "@contracts/reference-brief";
import type { Asset } from "@contracts/workspace";
import { buildReferenceEvidence, referenceEvidenceBrief } from "./reference-evidence";
import { inspectReferenceAudio, measureReferenceAudio } from "./reference-audio";

const download = vi.hoisted(() => vi.fn());
vi.mock("./platform-api", () => ({ platformApi: { downloadAssetBlob: download } }));
const scope = { ownerId: "owner", ownerEmail: "owner@example.com", brandId: "brand" };
const asset = { id: "reference", kind: "video", status: "ready", duration: 2, size: 3 } as Asset;
const source = { assetId: asset.id, duration: 2 };
const review = { audio: "unknown", audioNote: "Audio track could not be verified." };
const sound = ["Music mood and sound placement"];
const signal = () => new AbortController().signal;
const channel = (width = 2) => new Float32Array(8000 * width);
const buffer = (...tracks: Float32Array[]) => ({
  length: tracks[0].length, duration: tracks[0].length / 8000, sampleRate: 8000,
  numberOfChannels: tracks.length, getChannelData: (i: number) => tracks[i],
}) as AudioBuffer;
const first = channel().fill(.25, 4000, 8000).fill(.5, 12000);
async function local(samples = first) {
  const measured = await inspectReferenceAudio(buffer(samples), 2, signal());
  return { assetId: asset.id, sourceDuration: 2, measured: measured! };
}

describe("reference mix evidence", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
  it("uses each decoded channel and records signal returns, not sound identities", async () => {
    const measured = await inspectReferenceAudio(buffer(first, first.map(x => -x)), 2, signal());
    expect(measured).toMatchObject({
      channels: 2, peakDbfs: -6, quiet: [[0, .5], [1, 1.5]], accents: [.5, 1.5],
    });
    const data = await local();
    const evidence = buildReferenceEvidence({ ...source, localAudio: data }, { review }, sound);
    expect(evidence.audio).toMatchObject({
      presence: "present", reviewPresence: "unknown", note: review.audioNote, technicalParameters: "unknown",
    });
    expect(evidence.source).toEqual({ ...source, clock: "source" });
    expect(directSoundReference(referenceEvidenceBrief(evidence))).toBe(asset.id);
    expect(directSoundReference(encodeReferenceBrief({
      ...evidence, audio: { ...evidence.audio, measured: { ...data.measured, accents: [3] } },
    }))).toBeUndefined();
  });

  it("keeps script, deselected, cross-source and provider-supplied measurements out", async () => {
    const data = await local();
    const base = buildReferenceEvidence(source, { review }, sound);
    for (const localAudio of [{ ...data, assetId: "another" }, { ...data, sourceDuration: 4 }])
      expect(buildReferenceEvidence({ ...source, localAudio }, { review }, sound)).toEqual(base);
    expect(buildReferenceEvidence(source, { review: { ...review, measured: data } }, sound)).toEqual(base);
    for (const purpose of ["edit", "script"] as const) {
      const aspects = purpose === "edit" ? ["Cut pacing"] : ["Story beats"];
      const evidence = buildReferenceEvidence({ ...source, localAudio: data }, { review }, aspects, purpose);
      expect(evidence.audio.presence).toBe("unknown");
      expect(evidence.audio.measured).toBeUndefined();
    }
    const tainted = { ...data, measured: { ...data.measured, url: "untrusted", raw: [1, 2, 3] } };
    expect(referenceEvidenceBrief(buildReferenceEvidence(
      { ...source, localAudio: tainted }, { review }, sound
    ))).not.toMatch(/"url"|"raw"/);
  });

  it("declines digital silence, contradictory reviews, a steady drone and very quiet noise for strike timing", async () => {
    for (const [samples, provider, presence] of [
      [channel(), "unknown", "absent"], [channel(), "present", "unknown"],
      [first, "absent", "unknown"], [channel().fill(.1), "unknown", "present"],
      [channel().fill(1e-10), "unknown", "unknown"],
    ] as const) {
      const evidence = buildReferenceEvidence({ ...source, localAudio: await local(samples) },
        { review: { ...review, audio: provider } }, sound);
      expect(evidence.audio.presence).toBe(presence);
      expect(directSoundReference(referenceEvidenceBrief(evidence))).toBeUndefined();
    }
  });

  it("rejects incomplete or malformed audio and bounds frame padding", async () => {
    for (const decoded of [buffer(channel(1)), buffer(channel(1.98)),
      buffer(channel().fill(NaN)), buffer(first, channel(1))])
      expect(await inspectReferenceAudio(decoded, 2, signal())).toBeUndefined();
    const padded = channel(2.02);
    padded.set(first);
    const measured = await inspectReferenceAudio(buffer(padded), 2, signal());
    expect(measured?.duration).toBe(2);
    expect(measured?.accents).toEqual([.5, 1.5]);
  });

  it("limits the number of intervals without pushing a usable brief over the editor limit", async () => {
    const pulses = channel(10);
    for (let i = 0; i < 20; i++) pulses.fill(.1, i * 4000 + 2400, (i + 1) * 4000);
    const measured = await inspectReferenceAudio(buffer(pulses), 10, signal());
    expect(measured?.quiet).toHaveLength(8);
    expect(measured?.accents).toHaveLength(8);
    const analysis = { review, retention: Array.from({ length: 10 }, (_, i) =>
      ({ start: i / 10, end: (i + 1) / 10, note: "x".repeat(1020) })) };
    const previous = buildReferenceEvidence(source, analysis, sound);
    const priorSize = referenceEvidenceBrief(previous).length;
    analysis.retention[0].note += "x".repeat(Math.max(0, Math.min(470, 11980 - priorSize)));
    const evidence = buildReferenceEvidence({ ...source, localAudio: await local() }, analysis, sound);
    expect(referenceEvidenceBrief(evidence).length).toBeLessThanOrEqual(12000);
    expect(evidence.audio.measured).toBeUndefined();
  });

  it("checks the foreground scope, byte count and cancellation without starting speech recognition", async () => {
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    const close = vi.fn();
    const decode = vi.fn().mockResolvedValue(buffer(first));
    vi.stubGlobal("AudioContext", class { decodeAudioData = decode; close = close; });
    const worker = vi.fn();
    vi.stubGlobal("Worker", worker);
    download.mockResolvedValue(new Blob(["abc"]));
    expect((await measureReferenceAudio(asset, signal(), scope))?.measured.accents).toEqual([.5, 1.5]);
    expect(download).toHaveBeenCalledExactlyOnceWith(asset.id, expect.anything(), { scope, maxBytes: 3 });
    expect(close).toHaveBeenCalledTimes(1);
    download.mockResolvedValueOnce(new Blob(["ab"]));
    expect(await measureReferenceAudio(asset, signal(), scope)).toBeUndefined();
    expect(decode).toHaveBeenCalledTimes(1);
    decode.mockRejectedValueOnce(new Error("Missing audio"));
    expect(await measureReferenceAudio(asset, signal(), scope)).toBeUndefined();
    const cancel = new AbortController();
    decode.mockImplementationOnce(async () => { cancel.abort(); return buffer(first); });
    await expect(measureReferenceAudio(asset, cancel.signal, scope)).rejects.toMatchObject({ name: "AbortError" });
    expect(worker).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(3);
  });
});
