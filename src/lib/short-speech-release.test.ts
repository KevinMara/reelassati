import { describe, expect, it } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { ShortClipCandidate } from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset } from "@contracts/workspace";
import { compareShortRelease, decayingShortEnd, shortBoundaryEnd, shortReleaseTarget, shortReleaseTargets, stereoShortEnd } from "./short-speech-release";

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
  it("uses a sustained quiet gap after a connected voiced ending, without following a new attack", () => {
    const marker = { id: "interior", record: "take", start: .7, end: 1 };
    const utterance = Float32Array.from({ length: 16000 }, (_, i) => {
      const t = (i - 8000) / 8000;
      const p = 2 * Math.PI * (128 * t + 240 * t * t);
      return .09 * Math.exp(-Math.max(0, t) * 24) *
        (Math.sin(p) + .36 * Math.sin(3 * p) + .44 * Math.sin(6 * p));
    });
    const check = (v: Float32Array) => compareShortRelease(v, v, marker);
    const choice = check(utterance)!;
    expect(choice.until).toBeGreaterThan(1.16);
    expect(choice.until).toBeLessThan(1.3);
    const changed = utterance.slice();
    changed.set(utterance.subarray(6400, 8000), 9600);
    const pause = utterance.slice();
    pause.fill(0, 8000, 8080);
    const noise = utterance.map((v, i) => i >= 8000 ? .02 * Math.sin(i * i) : v);
    const silent = utterance.map((v, i) => i >= 8000 ? 0 : v);
    const click = silent.slice();
    click[8050] = .45;
    for (const [label, bad] of Object.entries({ changed, pause, noise, silent, click, muted: new Float32Array(16000) }))
      expect(check(bad), label).toBeUndefined();
    for (const guard of [{ nearNext: true }, { terminal: true }, { atEnd: true }] as const)
      expect(compareShortRelease(utterance, utterance, { ...marker, ...guard })).toBeUndefined();
    expect(compareShortRelease(utterance, utterance.map(v => -v), marker)).toBeUndefined();
  });

  it("requires listening for a faint consonant, with no automatic extension", () => {
    let n = 23;
    const voice = Float32Array.from({ length: 16000 }, (_, i) => {
      const t = i / 8000 - 1;
      n = (n * 16807) % 2147483647;
      const noise = (n / 2147483647 - .5);
      if (i < 7520) return .1 * Math.sin(t * 720) + .05 * noise;
      if (t < .02 || (t >= .06 && t < .1)) return .007 * noise;
      return 0;
    });
    const marker = { id: "soft", record: "take", start: .7, end: 1 };
    expect(compareShortRelease(voice, voice, marker)).toEqual(marker);
    const second = voice.map((v, i) => i >= 8480 ? v * 20 : v);
    expect(compareShortRelease(second, second, marker)).toBeUndefined();
  });

  it("grants the video size limit only to video exports and retains the audio limit", () => {
    const source = { ...asset, kind: "export" as const, contentType: "video/mp4", size: 64 * 1024 * 1024 };
    const eligible = (a: Asset) => shortReleaseTargets(a, speech, [clip], "general");
    expect(eligible(source)).toHaveLength(1);
    expect(eligible({ ...source, size: source.size + 1 })).toEqual([]);
    expect(eligible({ ...source, size: 1024, contentType: "audio/mp4" })).toEqual([]);
    expect(eligible({ ...source, size: 1024, contentType: "" })).toEqual([]);
    const audio = { ...source, kind: "audio" as const, contentType: "audio/mp4", size: 16 * 1024 * 1024 };
    expect(eligible(audio)).toHaveLength(1);
    expect(eligible({ ...audio, size: audio.size + 1 })).toEqual([]);
  });
  it("finds the release before the next breath and the final sound before EOF", () => {
    const second = { id: "last", text: "Two", start: 6.4, end: 9.75 };
    const source = { ...speech, segments: [...speech.segments, {
      ...second, words: [{ text: "Two", start: 9.3, end: second.end }]
    }] };
    const video = { ...asset, kind: "video" as const, size: 20 * 1024 * 1024 };
    const items = [clip, { ...clip, start: 6.4, end: 9.75, id: "other" }];
    const [pause, tail] = shortReleaseTargets(video, source, items, "general");
    expect(pause.nearNext).toBe(true);
    expect(tail.atEnd).toBe(true);
    expect(shortReleaseTargets({ ...video, size: 65 * 1024 * 1024 }, source, items, "general")).toEqual([]);
    expect(shortReleaseTargets({ ...video, kind: "audio" }, source, items, "general")).toEqual([]);
    const channel = new Float32Array(80000);
    const put = (t: number, gains: number[]) => {
      const base = Math.round(t * 8000);
      for (let j = 0; j < gains.length * 160; j++)
        channel[base + j] = gains[Math.floor(j / 160)] * Math.sin(Math.PI * j / 20);
    };
    put(5.9, [.1, .1, .1, .1, .1, .1, .065, .04, .025, .014, .009, .006, .01, .02, .02]);
    put(9.65, [.04, .03, .04, .02, .02, .01, .01, .01, .01, .009, .008, .007, .005, .005, .003, .002, .001]);
    expect(shortBoundaryEnd(channel, channel, pause, 10)).toBe(6.14);
    expect(shortBoundaryEnd(channel, channel, tail, 10)).toBe(10);
    for (const sample of [NaN, 1, 0.25]) {
      const damaged = channel.slice();
      damaged.fill(sample, -40);
      expect(shortBoundaryEnd(channel, damaged, tail, 10)).toBeUndefined();
    }
    expect(shortBoundaryEnd(channel, channel, tail, 10.1)).toBeUndefined();
    put(6.04, [.01, .04]);
    put(9.85, [.03]);
    for (const t of [pause, tail]) {
      expect(shortBoundaryEnd(channel, channel, t, 10)).toBeUndefined();
      expect(shortBoundaryEnd(channel, channel.map(v => -v), t, 10)).toBeUndefined();
    }
  });

  it("measures earlier ends only at verified word boundaries before a clear gap", () => {
    const first = { text: "Two", start: 2.86, end: 3 };
    const row = { ...first, id: "two", words: [first] };
    const source = { ...speech, segments: [row, ...speech.segments] };
    const choices = [{ ...clip, end: 3 }, { ...clip, id: "last", start: 4 }];
    const targets = shortReleaseTargets(asset, source, choices, "interview");
    expect(targets.map(t => [t.id, t.terminal])).toEqual([["speech", undefined], ["last", true]]);
    for (const other of [
      { ...source, range: { start: 0, end: 7 } },
      { ...source, provenance: undefined },
      { ...source, assetId: "unrelated" },
      { ...source, provenance: { ...speech.provenance!, humanReview: { status: "approved" as const } } },
    ]) expect(shortReleaseTargets(asset, other, choices, "interview")).toEqual([]);
    for (const extra of [
      { ...row, start: 3.3, end: 4, words: undefined },
      { ...row, start: 2, end: 3.1, words: undefined },
      { ...row, start: 3.8, end: 4.2, words: [{ ...first, start: 3.5, end: 3.9 }] },
    ]) expect(shortReleaseTargets(asset, { ...source, segments: [row, extra] }, [choices[0]], "general")).toEqual([]);
    expect(shortReleaseTargets(asset, source, [{...choices[0], evidence: "time-range"}], "general")).toEqual([]);
    expect(shortReleaseTargets(asset, source, [{...choices[0], end: 2.99}], "general")).toEqual([]);
  });

  it("keeps an audible decay, ignoring silence, music-like sustain, reattacks and conflicting channels", () => {
    const edge = 8000;
    const sound = Float32Array.from({ length: 16000 }, (_, i) => {
      const t = (i - edge) / 8000;
      const p = 2 * Math.PI * (112 * t + 85 * t * t);
      return 0.1 * Math.exp(-Math.max(0, t) * 28) *
        (Math.sin(p) + 0.36 * Math.sin(3 * p) + 0.44 * Math.sin(6 * p)) +
        0.001 * Math.cos(2 * Math.PI * 208 * t);
    });
    const stop = decayingShortEnd(sound, sound, 1);
    expect(stop).toBeGreaterThan(1.14);
    expect(stop).toBeLessThan(1.28);
    const mute = new Float32Array(sound.length);
    const constant = sound.map((_, i) => 0.1 * Math.sin(i / 10));
    const rebound = sound.slice();
    rebound.set(sound.subarray(7100, 7980), edge + 1800);
    const gap = sound.slice();
    gap.fill(0, edge, edge + 160);
    for (const bad of [mute, constant, rebound, gap, sound.map(v => v / 100), sound.subarray(0, 11000)])
      expect(decayingShortEnd(bad, bad, 1)).toBeUndefined();
    expect(decayingShortEnd(sound, mute, 1)).toBeUndefined();
    expect(decayingShortEnd(sound, sound.map(v => -v), 1)).toBeUndefined();
  });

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
