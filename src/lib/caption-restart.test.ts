import { describe, expect, it, vi } from "vitest";
import { LOCAL_SPEECH_MODEL, LOCAL_WORD_RECOGNITION } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject, TranscriptSegment } from "@contracts/workspace";
import { captionRestarts } from "./caption-restart";
import { createAutonomousPreparationCache, prepareAutonomousSources } from "./autonomous-preparation";
import { decodedWaveform } from "./timeline-media";

function row(text: string, ...times: number[]): TranscriptSegment {
  return {
    id: "s" + times[0], text, start: times[0], end: times.at(-1)!,
    words: text.split(" ").map((text, i) => ({ text, start: times[i], end: times[i + 1] })),
  };
}
function example(): SourceSpeech {
  return {
    assetId: "asset",
    localRecognition: { language: "en", revision: LOCAL_WORD_RECOGNITION.revision },
    provenance: {
      origin: "ai-assisted", model: LOCAL_SPEECH_MODEL.id, provider: "Local browser",
      recordId: "record", operation: "transcription", marking: { status: "verified" },
    } as SourceSpeech["provenance"],
    segments: [
      row("Done.", 0, 0.6), row("But", 1.4, 3.6), row("you", 3.6, 6),
      row("can try again.", 6, 6.3, 6.6, 6.9),
    ],
  };
}
function measured() {
  const peaks = new Float32Array(480).fill(0.18);
  const periodicity = new Uint8Array(480).fill(23);
  peaks.fill(0.035, 310, 336);
  periodicity.fill(92, 338, 377);
  return { peaks, periodicity, duration: 8 };
}
describe("measured display onsets for new automatic captions", () => {
  it("uses a single lead-in unit and keeps the recording, words and following boundary", () => {
    const source = example(), saved = structuredClone(source);
    const display = captionRestarts(source, measured());
    expect(display).toHaveLength(2);
    expect(display[1].text).toBe("But you can try again.");
    expect(display[1].words![0]).toEqual({ text: "But you", start: 5.567, end: 6 });
    expect(display[1].words!.slice(1)).toEqual(source.segments[3].words);
    expect(source).toEqual(saved);
  });
  it("does not retime a pitched hold, no dip, isolated click, ambiguous gap, or tone without continuation", () => {
    const source = example();
    for (const edit of [
      (w: ReturnType<typeof measured>) => w.periodicity.fill(87, 100, 152),
      (w: ReturnType<typeof measured>) => w.peaks.fill(0.2),
      (w: ReturnType<typeof measured>) => w.periodicity.fill(10, 340),
      (w: ReturnType<typeof measured>) => w.periodicity.fill(0, 360),
      (w: ReturnType<typeof measured>) => w.peaks.fill(0.035, 337),
    ]) {
      const w = measured();
      edit(w);
      expect(captionRestarts(source, w)).toBe(source.segments);
    }
    expect(captionRestarts(source)).toBe(source.segments);
    expect(captionRestarts(source, { duration: 8, peaks: measured().peaks })).toBe(source.segments);
  });
  it("honors review, provenance, explicit intervals, repetitions, pauses and other languages", () => {
    for (const edit of [
      (s: SourceSpeech) => Object.assign(s.provenance!, { humanReview: { status: "approved" } }),
      (s: SourceSpeech) => Object.assign(s.provenance!, { marking: { status: "unknown" } }),
      (s: SourceSpeech) => { s.provenance = undefined; },
      (s: SourceSpeech) => { s.localRecognition!.language = "es"; },
      (s: SourceSpeech) => { s.segments[1].start -= 0.1; },
      (s: SourceSpeech) => { s.segments[2] = row("but", 3.6, 6); },
      (s: SourceSpeech) => { s.segments[2] = row("you", 4, 6); },
      (s: SourceSpeech) => { s.segments[1].speaker = "other"; },
      (s: SourceSpeech) => { s.parentSpeechRecordId = "cropped"; },
    ]) {
      const source = example();
      edit(source);
      expect(captionRestarts(source, measured())).toBe(source.segments);
    }
  });
  it("only retimes multiple corroborated number onsets using actual decoded PCM", async () => {
    const pcm = new Float32Array(8000 * 4);
    for (const t of [0, 1, 2]) {
      for (let i = 0; i < 2200; i++)
        pcm[t * 8000 + i] = 0.3 * Math.sin(2 * Math.PI * i / 40);
    }
    const audio = { sampleRate: 8000, numberOfChannels: 1, getChannelData: () => pcm } as unknown as AudioBuffer;
    const wave = await decodedWaveform(audio, new AbortController().signal);
    const source = example();
    source.segments = [row("6, 7, 8.", 0, 0.3, 1.3, 2.35)];
    const words = source.segments[0].words!;
    words[1].start = 0.6;
    words[2].start = 1.6;
    const timed = captionRestarts(source, wave)[0].words!;
    expect(timed.map(w => w.start)).toEqual([0, 0.967, 1.967]);
    expect(timed.map(w => w.end)).toEqual(words.map(w => w.end));
    wave.peaks[40] = 0.2;
    expect(captionRestarts(source, wave)).toBe(source.segments);
    wave.peaks[40] = 0;
    source.segments[0].text = "6, 6, 8.";
    words[1].text = "6,";
    expect(captionRestarts(source, wave)).toBe(source.segments);
  });
  it("only moves an overlong phrase start after a long quiet handle", () => {
    const source = example(), wave = measured();
    source.segments = [row("Done.", 0, 0.6), row("Now take care.", 1.4, 4, 4.3, 4.6)];
    wave.peaks.fill(0.005, 84, 220);
    wave.periodicity.fill(90, 231, 248);
    expect(captionRestarts(source, wave)[1].start).toBe(3.783);
    wave.peaks.fill(0.2, 100, 110);
    expect(captionRestarts(source, wave)).toBe(source.segments);
  });
  it("keeps all text per placement, including crops, and does not change an authored cue", async () => {
    const source = example();
    const asset = { id: "asset", kind: "video", duration: 8, size: 100, contentType: "video/mp4" } as Asset;
    const clip = { id: "clip", assetId: "asset", start: 0, inPoint: 0, outPoint: 8, duration: 8, speed: 1 };
    const locked = { ...row("Original.", 0, 0.5), sourceClipId: "clip" };
    const project = {
      platform: "instagram", duration: 10, transcript: [locked], sourceSpeech: [source],
      clips: [clip, { ...clip, id: "second", start: 8, inPoint: 1.4, outPoint: 3.4, duration: 2 }],
    } as unknown as EditProject;
    const transcribe = vi.fn(async () => { throw Error("unexpected recognition"); });
    const { working } = await prepareAutonomousSources({
      project, sources: [asset], captions: true, context: "qa", cache: createAutonomousPreparationCache(),
      checkpoint: () => {}, waveform: async () => measured(), transcribe,
      review: async () => ({
        summary: "Source", review: { captions: "absent", audio: "present" },
        retention: [{ start: 0, end: 8, score: 50, note: "Observed" }],
      }) as never,
    });
    expect(transcribe).not.toHaveBeenCalled();
    expect(working.transcript).toContainEqual(locked);
    expect(working.transcript.some(row => row.sourceClipId === "second" && row.text === "But")).toBe(true);
    expect(working.sourceSpeech).toEqual(project.sourceSpeech);
  });
});
