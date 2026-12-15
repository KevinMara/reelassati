import { describe, expect, it } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { ShortClipCandidate } from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset } from "@contracts/workspace";
import { shortReleaseTarget, stereoShortEnd } from "./short-speech-release";

const asset = { id: "original", status: "ready", duration: 10, size: 90000 } as Asset;
const word = { text: "Last.", start: 5.6, end: 6 };
const speech: SourceSpeech = {
  assetId: asset.id,
  segments: [{ ...word, id: "last", words: [word] }],
  provenance: {
    origin: "ai-assisted", model: LOCAL_SPEECH_MODEL.id, provider: "Local browser",
    operation: "transcription", recordId: "local", policyVersion: "test", generatedAt: "",
    marking: {
      status: "verified", scheme: "reelassati-provenance-v1",
      method: "signed-record+sha256-fingerprint",
    },
  },
};
const clip: ShortClipCandidate = {
  start: 0, end: 6, id: "speech", evidence: "speech", excerpt: word.text,
};
const target = (s = speech, c = [clip]) => shortReleaseTarget(asset, s, c, "general");

describe("automatic short endings", () => {
  it("finds a fading continuation over a stable stereo bed and needs the intervening burst", () => {
    // Two harmonic bursts over opposite stereo ambience, rendered at 8 kHz.
    // One quiet block between the attacks contains the stop release.
    const l = new Float32Array(8000), r = new Float32Array(8000);
    const amplitudes = [0.06, 0.105, 0.13, 0.11, 0.085, 0.04];
    const decay = [0.021, 0.056, 0.075, 0.064, 0.05, 0.038, 0.029];
    const marker = { start: 0.04, end: 0.4 };
    for (let i = 0; i < l.length; i++) {
      const bin = Math.floor(i / 160) - 20;
      const p = (2 * Math.PI * i) / 8000;
      const phase = p * 160;
      const amp = amplitudes[bin + 10] ?? decay[bin - 2] ?? 0;
      const voice = Math.sin(phase) + 0.6 * Math.sin(2 * phase) +
        0.5 * Math.sin(5 * phase) + 0.25 * Math.sin(8 * phase);
      const center = 0.012 * Math.cos(90 * p) + amp * voice;
      const side = 0.01 * Math.cos(360 * p);
      l[i] = center + side;
      r[i] = center - side;
    }
    expect(stereoShortEnd(l, r, marker)).toBeUndefined();
    l[3470] += 0.05;
    r[3470] += 0.05;
    expect(stereoShortEnd(l, r, marker)).toBeCloseTo(0.64, 5);
  });

  it("only measures the last word of a complete local speech suggestion", () => {
    expect(target()).toEqual({ start: 5.6, end: 6, id: "speech", record: "local" });
    expect(target({ ...speech, range: { start: 0, end: 8 } })).toBeUndefined();
    expect(target({ ...speech, assetId: "other" })).toBeUndefined();
    expect(target({ ...speech, provenance: undefined })).toBeUndefined();
    expect(target({ ...speech, provenance: { ...speech.provenance!, provider: "other" } })).toBeUndefined();
    expect(target({ ...speech, provenance: {
      ...speech.provenance!, humanReview: { status: "approved" },
    } })).toBeUndefined();
  });

  it("does not claim manual, observation, interior or overlapping edges", () => {
    expect(target(speech, [{ ...clip, evidence: "time-range" }])).toBeUndefined();
    expect(target(speech, [{ ...clip, evidence: "observation" }])).toBeUndefined();
    expect(target(speech, [{ ...clip, end: 5.9 }])).toBeUndefined();
    expect(target(speech, [clip, { ...clip, id: "later", start: 6.1, end: 8 }])).toBeUndefined();
  });

  it("abstains on short buffers, quiet audio, identical channels and isolated effects", () => {
    const x = new Float32Array(56000);
    expect(stereoShortEnd(x, x, word)).toBeUndefined();
    const y = x.map((_, i) => 0.1 * Math.sin(i / 10));
    expect(stereoShortEnd(y, y, word)).toBeUndefined();
    expect(stereoShortEnd(y.subarray(0, 48000), y, word)).toBeUndefined();
    x[48500] = 0.8;
    expect(stereoShortEnd(x, y, word)).toBeUndefined();
  });
});
