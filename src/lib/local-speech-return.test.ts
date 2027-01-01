import { describe, expect, it, vi } from "vitest";
import { confirmLanguageReturn } from "./local-speech-return";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";
import { needsMultilingualReview, sourceRecognitionStamp } from "@contracts/analyzer-speech";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const rate = 16000;
function source() {
  const audio = new Float32Array(60 * rate);
  for (const [from, to] of [[56, 57], [57.55, 58.2], [58.44, 58.97]])
    audio.fill(.1, Math.round(from * rate), Math.round(to * rate));
  return audio;
}
function output(chunks: Chunk[]): LocalSpeechOutput {
  return { text: chunks.map(c => c.text).join("").trim(), chunks };
}
const original = (): LocalSpeechOutput => ({
  ...output([
    { text: " История.", timestamp: [56, 57] },
    { text: " Привет.", timestamp: [57.4, 58.2] },
    { text: " Спасибо.", timestamp: [58.5, 58.96] },
  ]),
  phraseStarts: [56],
});
async function check(options: {
  audio?: Float32Array; input?: LocalSpeechOutput; languages?: string[];
  winners?: string[]; weaker?: number; fail?: number;
  alter?: (words: Chunk[], index: number) => void;
} = {}) {
  const audio = options.audio ?? source(), full = options.input ?? original();
  const prior = structuredClone(full);
  let i = 0, j = 0;
  const detect = vi.fn<(samples: Float32Array) => Promise<{ share: number; language: string }>>(async () => ({
    share: i === options.weaker ? .71 : .97,
    language: (options.winners ?? ["it", "it", "fr", "fr"])[i++],
  }));
  const read = vi.fn(async (samples: Float32Array, language: string) => {
    const n = j++;
    if (n === options.fail) throw new Error("local model unavailable");
    const start = samples.byteOffset / 4 / rate;
    const words: Chunk[] = language === "it"
      ? [{ text: " Ciao.", timestamp: [57.4 - start, 58.12 - start] }]
      : [{ text: " À", timestamp: [58.4 - start, 58.58 - start] },
         { text: " bientôt.", timestamp: [58.58 - start, 59 - start] }];
    options.alter?.(words, n);
    return output(words);
  });
  const result = await confirmLanguageReturn(audio, full, options.languages ?? ["fr", "it", "ru"], detect, read);
  expect(full).toEqual(prior);
  return { audio, result, full, detect, read };
}

describe("two isolated returning languages in a recovered closing", () => {
  it("uses previous languages and both checks, preserving prior units and a real second split", async () => {
    const { audio, result, detect, read, full } = await check();
    expect(result.text.trim()).toBe("История. Ciao. À bientôt.");
    expect(result.chunks![0]).toEqual(full.chunks![0]);
    expect(result.chunks![1].timestamp).toEqual([57.4, 58.2]);
    expect(result.chunks![2].timestamp).toEqual([58.4, 58.58]);
    expect(result.chunks![3].timestamp).toEqual([58.58, 59]);
    expect(result.phraseStarts).toEqual([56, 57.4, 58.4]);
    expect(localSpeechSegments(result, 60).map(s => s.text)).toEqual(["История.", "Ciao.", "À bientôt."]);
    expect(read.mock.calls.map(([clip, lang]) => [lang, clip.buffer === audio.buffer]))
      .toEqual([["it", true], ["it", true], ["fr", true], ["fr", true]]);
    expect(detect).toHaveBeenCalledTimes(4);
    for (const [i, [clip]] of read.mock.calls.entries()) {
      expect(detect.mock.calls[i][0]).toBe(clip);
    }
  });
  it("does not probe ordinary speech, a quiet tail, a missing pause or more of one language", async () => {
    for (const options of [
      { languages: ["it", "ru"] }, { languages: ["it", "it", "ru"] },
      { audio: new Float32Array(60 * rate) }, { audio: source().fill(.1, 58 * rate) },
      { audio: source().fill(0, 58 * rate) }, { audio: source().fill(.1, 57 * rate, 58 * rate) },
      { input: { ...original(), phraseStarts: [56, 57.4] } },
    ]) {
      const { result, full, detect } = await check(options);
      expect(result).toBe(full);
      expect(detect).not.toHaveBeenCalled();
    }
    for (const text of [" Merci.", " Μη.", " Нет.", " €12.", " Русский текст.", " Спасибо?"]) {
      const input = original();
      input.chunks![1].text = text;
      input.text = output(input.chunks!).text;
      const { full, result, detect } = await check({ input });
      expect(result).toBe(full);
      expect(detect).not.toHaveBeenCalled();
    }
  });
  it("retains the entire initial ending on weak, competing, unsupported or failed evidence", async () => {
    for (const winners of [
      ["it", "it", "fr", "ru"], ["fr", "it", "fr", "fr"],
      ["it", "it", "de", "de"], ["it", "it", "it", "it"],
    ]) {
      const { full, result } = await check({ winners });
      expect(result).toBe(full);
    }
    for (const k of [0, 1, 2, 3]) {
      for (const options of [{ weaker: k }, { fail: k }]) {
        const { full, result } = await check(options);
        expect(result).toBe(full);
      }
    }
  });
  it("never inserts repeated, negative, mistimed or differently translated words", async () => {
    for (const alter of [
      (w: Chunk[], i: number) => { if (i === 3) w[0].text = " Plus"; },
      (w: Chunk[], i: number) => { if (i === 3) w[0].timestamp[0] = 0; },
      (w: Chunk[], i: number) => { if (i === 3) w[1].timestamp[1] = null; },
      (w: Chunk[], i: number) => { if (i >= 2) w[0].text = " Bientôt"; },
      (w: Chunk[], i: number) => { if (i >= 2) w[0].text = " Non"; },
      (w: Chunk[], i: number) => { if (!i) w[0].text = " Никогда"; },
      (w: Chunk[], i: number) => { if (i === 2) w[1].timestamp[1] = 30; },
      (w: Chunk[], i: number) => { if (i >= 2) w[0].text = " 6"; },
    ]) {
      const { result, full } = await check({ alter });
      expect(result).toBe(full);
    }
  });
  it("retains the review requirement and accepts prior and fresh saved versions", () => {
    for (const revision of ["speech-passages-v1", "speech-passages-v2"]) {
      const row = {
        assetId: "source", segments: [], localRecognition: { language: "mul", revision },
        provenance: {
          provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, marking: {status: "verified"},
          origin: "ai-assisted", operation: "transcription", recordId: "example",
        },
      } as unknown as SourceSpeech;
      expect(sourceRecognitionStamp(row)).toEqual({ localRecognition: row.localRecognition });
      expect(needsMultilingualReview(row)).toBe(true);
      expect(sourceRecognitionStamp({ ...row, localRecognition: { language: "en", revision } })).toEqual({});
    }
  });
});
