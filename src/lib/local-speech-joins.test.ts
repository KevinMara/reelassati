import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import type { LocalSpeechOutput } from "./local-speech-segments";
import { sourceRecognitionStamp } from "@contracts/analyzer-speech";
import { LOCAL_SPEECH_MODEL, LOCAL_WINDOW_RECOGNITION } from "@contracts/local-speech-model";
import { sourceSpeechCache } from "./local-speech-cache";
import type { Asset, EditProject } from "@contracts/workspace";
import type { SourceSpeech } from "@contracts/source-speech";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Read = Parameters<typeof transcribeWithSpeechConsensus>[2];
const rate = 16000;
const movie = new Float32Array(43 * rate);
function transcript(chunks: Chunk[]): LocalSpeechOutput {
  return { text: chunks.map(x => x.text).join(""), chunks };
}
const recording = () => "you see it in and carry by the door now".split(" ")
  .map((text, i): Chunk => ({
    text: " " + text, timestamp: [18.98 + i / 4, 18.98 + (i + 1) / 4],
  }));
async function check(options: {
  language?: string;
  source?: Chunk[];
  alternatives?: string[];
  margins?: number[];
  next?: string[];
  change?: (row: Chunk[], seconds: number) => void;
  failed?: boolean;
  absent?: boolean;
  prefix?: number;
} = {}) {
  const full = transcript(options.source ?? recording());
  const before = structuredClone(full);
  const target = options.alternatives ?? [" a", " cart"];
  const tokens: string[] = [];
  const read = vi.fn<Read>(async (samples, inspect) => {
    if (samples === movie) {
      if (!inspect || options.absent) return full;
      const second = options.next ?? [...target, " by", " the", " door"];
      for (const [j, window] of [full.chunks!.map(c => c.text), second].entries()) {
        for (const [k, word] of window.entries()) {
          tokens[0] = word;
          tokens[1] = !j && target[k - 4] || " else";
          const delta = !j && k >= 4 && k <= 5 ? (options.margins?.[k - 4] ?? .2) : 1;
          const values = { data: new Float32Array([delta, 0, -5]) };
          const prior = values.data.slice();
          expect(inspect([Array((options.prefix ?? 4) + k).fill(0n)], values)).toBe(values);
          expect(values.data).toEqual(prior);
        }
      }
      return full;
    }
    if (options.failed) throw new Error("worker unavailable");
    expect(inspect).toBeUndefined();
    const offset = samples.byteOffset / (4 * rate);
    const words = structuredClone(full.chunks!);
    for (const [index, word] of words.entries()) {
      if (target[index - 4]) word.text = target[index - 4];
      word.timestamp = word.timestamp.map(t => t! - offset) as [number, number];
    }
    options.change?.(words, 20 - offset);
    return transcript(words);
  });
  const result = await transcribeWithSpeechConsensus(movie, options.language ?? "en", read, n => tokens[n]);
  expect(full).toEqual(before);
  return { before, result, read, full };
}

describe("independent English window conflict", () => {
  it("uses the same audio and retains every original interval when both alternatives agree", async () => {
    const { result, read, before } = await check();
    expect(result.text).toBe(" you see it in a cart by the door now");
    expect(result.chunks!.map(x => x.timestamp)).toEqual(before.chunks!.map(x => x.timestamp));
    expect(read.mock.calls.map(([x]) => [x.byteOffset / 4 / rate, x.length / rate])).toEqual([
      [0, 43], [14, 12], [10, 20],
    ]);
    for (const [samples] of read.mock.calls) expect(samples.buffer).toBe(movie.buffer);
  });
  it("does not mistake a tie, a word in another language or altered context for joint support", async () => {
    for (const options of [
      { language: "es" }, { language: "hi" }, { absent: true }, { prefix: 5 },
      { margins: [.7, .1] }, { margins: [.1, .7] }, { margins: [0, .1] },
      { next: [" a", " cart", " at", " the", " door"] },
      { next: [" and", " carry", " by", " the", " door"] },
      { alternatives: [" the", " cart"] }, { alternatives: [" a", " case"] },
      { alternatives: [" a", " Carrie"] }, { alternatives: [" a", " car"] },
      { alternatives: [" a", " carried"] }, { alternatives: [" a", " 45"] },
    ]) {
      const { result, full, read } = await check(options);
      expect(result).toBe(full);
      expect(read).toHaveBeenCalledOnce();
    }
  });
  it("leaves negation, numbers, names, joined punctuation and off-boundary speech alone", async () => {
    for (const word of [" not", " never", " without", " Can't", " no", " 2", " Rose", " all,"]) {
      const source = recording();
      source[1].text = word;
      const { result, full, read } = await check({ source });
      expect(result).toBe(full);
      expect(read).toHaveBeenCalledOnce();
    }
    const source = recording();
    for (const w of source) w.timestamp = w.timestamp.map(t => t! + 1) as [number, number];
    const { result, full, read } = await check({ source });
    expect(result).toBe(full);
    expect(read).toHaveBeenCalledOnce();
  });
  it("keeps the first reading on a failed, repeated, inconsistent or mistimed crop", async () => {
    for (const change of [
      (w: Chunk[]) => { w[4].text = " and"; },
      (w: Chunk[]) => { w[5].text = " carry"; },
      (w: Chunk[]) => { w[3].text = " off"; },
      (w: Chunk[]) => { w[7].text = " these"; },
      (w: Chunk[]) => { w[4].timestamp[1] = w[5].timestamp[0] = w[4].timestamp[1]! + .02; },
      (w: Chunk[]) => { w[5].timestamp[1] = null; },
      (w: Chunk[]) => { w.push(...structuredClone(w)); },
    ]) {
      const { result, full, read } = await check({
        change: (w, n) => { if (n === 10) change(w); },
      });
      expect(result).toBe(full);
      expect(read).toHaveBeenCalledTimes(3);
    }
    const { result, full } = await check({ failed: true });
    expect(result).toBe(full);
  });
  it("does not invalidate current, reviewed or older saved English speech", () => {
    const project = { id: "new", clips: [], transcript: [] } as unknown as EditProject;
    const asset = { id: "original", status: "ready", duration: 43 } as Asset;
    for (const revision of ["word-overlap-v1", "word-overlap-v2", "word-overlap-v3", LOCAL_WINDOW_RECOGNITION.revision]) {
      const saved = {
        assetId: asset.id, localRecognition: { language: "en", revision },
        segments: [{ id: "a", start: 19, end: 21, text: "Manually retained" }],
        provenance: {
          provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, recordId: "test",
          origin: "ai-assisted", operation: "transcription",
        },
      } as SourceSpeech;
      expect(sourceRecognitionStamp(saved)).toEqual({ localRecognition: saved.localRecognition });
      const attached = { ...project, id: "existing", sourceSpeech: [saved] };
      expect(sourceSpeechCache(attached, asset)).toEqual({ saved, refresh: false });
      expect(sourceSpeechCache(project, asset, [attached])).toEqual({ saved, refresh: false });
    }
  });
});
