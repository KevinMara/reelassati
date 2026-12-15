import { expect, it, vi } from "vitest";
import type { Asset, EditProject, TranscriptSegment } from "@contracts/workspace";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { prepareVerifiedRepeat } from "./verified-repeat";
import { placeLibraryAsset } from "./library-insertion";
import { repeatedSpeechCandidate, repeatedSpeechEvidence } from "./repeated-speech";

const duration = 9;
function sentence(id: string, start: number, end: number, text: string): TranscriptSegment {
  const tokens = text.split(" ");
  const time = (i: number) => i === tokens.length ? end : start + (end - start) * i / tokens.length;
  return { id, start, end, text, words: tokens.map((word, i) => ({
    text: word, start: time(i), end: time(i + 1),
  })) };
}

const phrase = "Lift the camera close to the window.";
function transcript() {
  return [
    sentence("q", .02, .50, "How?"),
    sentence("a", 1.08, 3.24, phrase),
    sentence("b", 3.71, 6.07, phrase),
    sentence("f", 7, 8, "Then press play."),
  ];
}

// Deterministic modulated test signal. Both takes have the same short internal rests.
function samples(rate = 8000, delta = 0) {
  const data = new Float32Array(rate * duration);
  for (const onset of [1.1 + delta, 3.9 + delta]) {
    const start = Math.round(onset * rate);
    for (let i = 0; i < Math.round(2.35 * rate); i++) {
      const t = i / rate;
      if ((t > .68 && t < .76) || (t > 1.58 && t < 1.65)) continue;
      data[start + i] = .15 * Math.sin(2 * Math.PI * (175 * t + 122 * t * t)) +
        .07 * Math.cos(2 * Math.PI * (457 * t + 29 * t * t));
    }
  }
  return data;
}

function source(...channels: Float32Array<ArrayBuffer>[]) {
  return {
    sampleRate: channels[0].length / duration,
    numberOfChannels: channels.length,
    length: channels[0].length,
    getChannelData: (i: number) => channels[i],
  };
}

it("uses true source edges over early ASR starts and ends, including small decode offsets", () => {
  for (const offset of [-.046, 0, .046]) {
    const x = samples(16000, offset);
    const result = repeatedSpeechEvidence(transcript(), source(x, x), duration)!;
    expect(result.correlation).toBeCloseTo(1, 5);
    expect(result.delay).toBeCloseTo(2.8, 4);
    expect(result.first.start).toBeCloseTo(1.1 + offset, 3);
    expect(result.first.end).toBeCloseTo(3.45 + offset, 3);
    expect(result.second.start).toBeCloseTo(3.9 + offset, 3);
    expect(result.second.end).toBeCloseTo(6.25 + offset, 3);
    expect(result.remove.start).toBeGreaterThan(result.first.end + .09);
    expect(result.remove.start).toBeLessThan(3.71 - .09);
    expect(result.remove.end).toBeGreaterThan(result.second.end + .09);
    expect(result.remove.end).toBeLessThan(7 - .09);
    expect(result.remove.end - result.remove.start).toBeCloseTo(2.8, 3);
  }
});

it("requires identical text and timed words, even if PCM is identical", () => {
  expect(repeatedSpeechCandidate(transcript())).toBe(true);
  for (const alternative of ["Do not lift the camera close to the window.",
    "Lift the camera close to a window.", "Lift the camera away from the window."]) {
    const t = transcript();
    t[2] = sentence("b", 3.71, 6.07, alternative);
    expect(repeatedSpeechCandidate(t)).toBe(false);
  }
  const changed = transcript();
  changed[2].words![1].text = "no";
  expect(repeatedSpeechCandidate(changed)).toBe(false);
  const missing = transcript();
  delete missing[1].words;
  expect(repeatedSpeechCandidate(missing)).toBe(false);
});

it("rejects competing clocks, missing word edges, multiple copies or speaker emphasis", () => {
  for (const change of [
    (s: TranscriptSegment[]) => { s[3].words![0].start = 6.30; },
    (s: TranscriptSegment[]) => { s[1].words![0].start += .15; },
    (s: TranscriptSegment[]) => { s[1].speaker = "another"; },
    (s: TranscriptSegment[]) => { s[2].emphasis = true; },
    (s: TranscriptSegment[]) => { s[3] = sentence("c", 6.7, 8.86, phrase); },
    (s: TranscriptSegment[]) => { s[2].end = NaN; },
  ]) {
    const t = transcript();
    change(t);
    expect(repeatedSpeechCandidate(t)).toBe(false);
  }
});

it("rejects changed takes, lost consonants and even one mismatching stereo channel", () => {
  const x = samples();
  for (const [from,to] of [[3.9,3.98], [4.9,4.93], [6.19,6.25]]) {
    const clipped = x.slice();
    clipped.fill(0, Math.round(8000 * from), Math.round(8000 * to));
    expect(repeatedSpeechEvidence(transcript(), source(x,clipped), duration)).toBeUndefined();
  }
  const altered = x.slice();
  for (let i = 4 * 8000; i < 6 * 8000; i++) altered[i] += .035 * Math.sin(i / 11);
  expect(repeatedSpeechEvidence(transcript(), source(altered), duration)).toBeUndefined();
});

it("requires quiet handles on every channel, no music bed, and non-tonal dynamics", () => {
  const x = samples();
  const bed = x.map((sample,i) => sample + .004 * Math.sin(i / 13));
  const other = x.map((sample,i) => sample - .004 * Math.sin(i / 13));
  expect(repeatedSpeechEvidence(transcript(), source(bed,other), duration)).toBeUndefined();
  for (const seconds of [3.58, 6.37, 6.41]) {
    const next = x.slice();
    next[Math.round(8000 * seconds)] = .02;
    expect(repeatedSpeechEvidence(transcript(), source(next), duration)).toBeUndefined();
  }
  const tone = samples().map((_,i) =>
    (i >= 8800 && i < 27600) || (i >= 31200 && i < 50000)
      ? .12 * Math.sin(2 * Math.PI * i / 40) : 0);
  expect(repeatedSpeechEvidence(transcript(), source(tone), duration)).toBeUndefined();
});

it("fails closed on unavailable, invalid, untrusted or weak audio", () => {
  const x = samples();
  for (const audio of [
    source(x.map(s => s * .03)), source(new Float32Array(x.length)), source(x, x.slice(1)),
    source(x, x, x), { ...source(x), getChannelData() { throw Error("detached"); } },
    { ...source(x), sampleRate: NaN }, { ...source(x), length: 0 },
  ]) expect(repeatedSpeechEvidence(transcript(), audio, duration)).toBeUndefined();
  expect(repeatedSpeechEvidence(transcript(), source(x), duration + 2)).toBeUndefined();
  x[32000] = NaN;
  expect(repeatedSpeechEvidence(transcript(), source(x), duration)).toBeUndefined();
});

function staged() {
  const blob = new Blob(["mp4"]);
  const asset = {
    id: "original", kind: "video", status: "ready", size: blob.size,
    duration, contentType: "video/mp4", name: "talk.mp4", url: "/talk",
  } as Asset;
  const input = {
    duration, playhead: 8, clips: [], transcript: [], proposedChanges: [],
    sourceSpeech: [{ assetId: asset.id, segments: transcript(), provenance: {
      operation: "transcription", recordId: "local", model: LOCAL_SPEECH_MODEL.id,
      origin: "ai-assisted", provider: "Local browser",
    } }],
  } as unknown as EditProject;
  input.clips = [placeLibraryAsset(input, asset, "video")];
  const options = { automaticDuration: true, direction: "", reference: false, selectedCaptions: false };
  const cancel = new AbortController();
  const io = {
    source: vi.fn(async () => blob),
    decode: vi.fn(async () => source(samples(16_000)) as AudioBuffer),
    still: vi.fn(async () => true),
  };
  const run = (p = input) =>
    prepareVerifiedRepeat(input, p, [asset], options, cancel.signal, io);
  return { input, options, io, run, cancel, asset, blob };
}

it("retains a single occurrence on the source clock and moves the final caption with the last shot", async () => {
  const { input, io, run, asset, cancel, blob } = staged();
  const prepared = {
    ...input,
    transcript: transcript().map(s => ({ ...s, sourceClipId: "video" })),
  };
  const state = structuredClone(prepared);
  const out = await run(prepared);
  expect(prepared).toEqual(state);
  expect(out.duration).toBeCloseTo(6.2, 3);
  expect(out.clips).toHaveLength(2);
  expect(out.clips[1].inPoint - out.clips[0].outPoint).toBeCloseTo(2.8);
  expect(out.clips[1].start).toBe(out.clips[0].duration);
  expect(out.sourceSpeech).toEqual(prepared.sourceSpeech);
  expect(out.transcript.map(s => s.text)).toEqual(["How?", phrase, "Then press play."]);
  expect(out.transcript[2].sourceClipId).toBe(out.clips[1].id);
  expect(out.transcript[2].start).toBeCloseTo(4.2, 3);
  expect(io.still).toHaveBeenCalledWith(asset, [expect.any(Number), out.clips[1].inPoint], cancel.signal, blob);
  expect(await run(out)).toBe(out);
});

it("preserves directed work, authored tracks and intentional repetition before reading media", async () => {
  for (const change of [{ direction: "Only grade the first shot" }, { reference: true },
    { selectedCaptions: true }, { automaticDuration: false }]) {
    const { input, run, options, io } = staged();
    Object.assign(options, change);
    expect(await run()).toBe(input);
    expect(io.source).not.toHaveBeenCalled();
  }
  for (const patch of [{ locked: true }, { start: 2 }, { inPoint: 1 }, { speed: 2 },
    { hidden: true }, { muted: true }, { volume: 0 }, { linkId: "group" }]) {
    const { input, run, io } = staged();
    Object.assign(input.clips[0], patch);
    expect(await run()).toBe(input);
    expect(io.source).not.toHaveBeenCalled();
  }
  const { input, run, io } = staged();
  input.transcript = transcript();
  expect(await run()).toBe(input);
  input.transcript = [];
  input.sourceSpeech![0].segments[0].text = "Repeat this twice.";
  expect(await run()).toBe(input);
  expect(io.source).not.toHaveBeenCalled();
});

it("preserves a repeated lesson or refrain identified in the matching source interval", async () => {
  for (const [channel, message] of [
    ["label", "LISTEN\nTWICE"],
    ["label", "Ascolta due volte"],
    ["label", "Escucha dos veces"],
    ["label", "Écoutez deux fois"],
    ["label", "Repite después de mí"],
    ["picture", "The card reads “Repeat after me”."],
    ["audio", "The line is repeated for emphasis."],
  ]) {
    const { input, run, io, asset } = staged();
    input.sourceReviews = [{
      assetId: asset.id, reviewedAt: "2026-01-02", summary: "", moments: [],
      audio: "present", audioNote: "Speech.", captions: "absent", captionNote: "",
      observations: [{
        start: 1, end: 6.5, confidence: 0.9,
        visualEvidence: channel === "picture" ? message : "",
        audioEvidence: channel === "audio" ? message : "",
      }],
      visualProtection: {
        version: 1, sourceDuration: duration, coverage: "partial", regions: [], reviewedRanges: [],
        observedText: channel === "label"
          ? [{ id: "instruction", start: 1, end: 6.5, confidence: 1, text: message }]
          : [],
      },
    }];
    expect(await run(), message).toBe(input);
    expect(io.still).not.toHaveBeenCalled();
  }
});

it("does not mistake a neutral observation, an unrelated later title or another asset for intent", async () => {
  const { input, run, asset } = staged();
  input.sourceReviews = ["other", asset.id].map(assetId => ({
    assetId, reviewedAt: "2026-01-02", summary: "", moments: [],
    audio: "present", audioNote: "Speech.", captions: "absent", captionNote: "",
    observations: [{
      start: 1, end: 6.5, confidence: 1, visualEvidence: "Static card.",
      audioEvidence: "The same sentence is repeated twice.",
    }],
    visualProtection: {
      version: 1, sourceDuration: duration, coverage: "partial", regions: [], reviewedRanges: [],
      observedText: [{
        id: "lesson", start: assetId === asset.id ? 7 : 1, end: 8,
        confidence: 1, text: "Repeat after me",
      }],
    },
  }));
  expect((await run()).duration).toBeCloseTo(6.2, 3);
});

it("keeps a changed picture, a failed decode and new layers, and propagates aborts", async () => {
  const { input, io, run, cancel } = staged();
  io.still.mockResolvedValueOnce(false);
  expect(await run()).toBe(input);
  io.decode.mockRejectedValueOnce(Error("no codec"));
  expect(await run()).toBe(input);
  const mix = { ...input, clips: [...input.clips, { ...input.clips[0], id: "second" }] };
  expect(await run(mix)).toBe(mix);
  io.still.mockImplementationOnce(async () => { cancel.abort(); return true; });
  await expect(run()).rejects.toMatchObject({name: "AbortError"});
});
