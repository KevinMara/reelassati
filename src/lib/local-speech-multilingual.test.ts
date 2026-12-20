import { describe, expect, it, vi } from "vitest";
import {
  recoverMultilingualSpeech,
  speechLanguageWindows,
} from "./local-speech-multilingual";
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";
import { parseLocalTranscriptSegments } from "@contracts/local-transcript";

const rate = 16000;
function source(n: number) {
  const audio = new Float32Array(n * 10 * rate);
  for (let i = 0; i < n; i++)
    audio.fill(0.1, (i * 10 + 1) * rate, (i * 10 + 9) * rate);
  return audio;
}
const broken: LocalSpeechOutput = {
  text: "A B",
  chunks: [
    { text: "A", timestamp: [0.5, 1] },
    { text: " B", timestamp: [40, 39.9] },
  ],
};
const audio = source(7);
const languages = ["en", "en", "es", "es", "el", "el"];
function read(lang: string, seconds: number): LocalSpeechOutput {
  const text = lang === "es" ? "hola" : lang === "en" ? "hello" : "γεια";
  const chunks = Array.from({ length: seconds / 2 }, (_, i) => ({
    text: ` ${text}${i}`,
    timestamp: [2 * i + 1, 2 * i + 1.6] as [number, number],
  }));
  return { chunks, text: chunks.map(c => c.text).join("") };
}
function exercise(
  options: {
    audio?: Float32Array;
    codes?: string[];
    shares?: number[];
    baseline?: LocalSpeechOutput;
    failedSpan?: () => LocalSpeechOutput;
  } = {}
) {
  let index = 0;
  const detect = vi.fn(async () => ({
    share: options.shares?.[index] ?? 0.9,
    language: (options.codes ?? languages)[index++],
  }));
  const transcribe = vi.fn(async (samples: Float32Array, lang: string) =>
    lang === "es" && options.failedSpan
      ? options.failedSpan()
      : read(lang, samples.length / rate)
  );
  const result = recoverMultilingualSpeech(
    options.audio ?? audio,
    options.baseline ?? broken,
    "es",
    detect,
    transcribe
  );
  return { detect, transcribe, result };
}
describe("recovery of sustained language changes", () => {
  it("uses measured pauses and maps every word back to its utterance without translating", async () => {
    const { result, transcribe, detect } = exercise();
    const recovered = await result;
    expect(detect).toHaveBeenCalledTimes(6);
    expect(
      transcribe.mock.calls.map(([s, l]) => [
        s.byteOffset / 4 / rate,
        s.length / rate,
        l,
      ])
    ).toEqual([
      [0, 20, "en"],
      [20, 20, "es"],
      [40, 10, "el"],
      [50, 20, "el"],
    ]);
    expect(recovered?.phraseStarts).toEqual([1, 21, 41, 51]);
    const segments = parseLocalTranscriptSegments(
      localSpeechSegments(recovered!, 70),
      70
    );
    expect(segments.flatMap(s => s.words).length).toBe(35);
    for (const [text, start] of [
      ["hello0", 1],
      ["hola0", 21],
      ["γεια0", 41],
      ["γεια0", 51],
    ])
      expect(
        segments.some(s => s.start === start && s.text.startsWith(String(text)))
      ).toBe(true);
    expect(broken.chunks![1].timestamp).toEqual([40, 39.9]);
  });
  it("does not retry healthy, untimed, silent, short or unsegmented recordings", async () => {
    for (const options of [
      { baseline: read("en", 70) },
      { baseline: { text: "not timed" } },
      { audio: source(3) },
      { audio: new Float32Array(60 * rate) },
      { audio: new Float32Array(60 * rate).fill(0.04) },
    ]) {
      const job = exercise(options);
      expect(await job.result).toBeUndefined();
      expect(job.detect).not.toHaveBeenCalled();
      expect(job.transcribe).not.toHaveBeenCalled();
    }
  });
  it("requires a real change and two adjacent majority readings for every language", async () => {
    for (const options of [
      { codes: Array(6).fill("es") },
      { codes: ["en", "es", "es", "es", "el", "el"] },
      { codes: ["en", "en", "es", "es", "es", "el"] },
      { codes: ["en", "en", "en", "el", "el", "el"] },
      { shares: [0.8, 0.9, 0.51, 0.5, 0.9, 0.9] },
      { shares: [0.8, 0.9, 0.9, 0.9, 0.9, NaN] },
    ]) {
      const job = exercise(options);
      expect(await job.result).toBeUndefined();
      expect(job.transcribe).not.toHaveBeenCalled();
    }
  });
  it("rejects partial, looping, invalid or out-of-range crops without leaking a partial result", async () => {
    for (const failedSpan of [
      () => {
        throw Error("unavailable");
      },
      () => ({ text: "", chunks: [] }),
      () => broken,
      () => ({ ...read("es", 20), text: "hola" }),
      () => read("es", 24),
      () => ({
        text: "hola ".repeat(10),
        chunks: read("es", 20).chunks!.map(c => ({ ...c, text: "hola " })),
      }),
    ])
      expect(await exercise({ failedSpan }).result).toBeUndefined();
  });
  it("keeps all samples including an isolated click and the fractional tail", () => {
    const recording = source(7).slice(0, -11);
    recording.fill(0.09, 10 * rate, 10 * rate + 320);
    const windows = speechLanguageWindows(recording)!;
    expect(windows[0].end).toBeGreaterThan(10 * rate);
    expect(windows.at(-1)?.end).toBe(recording.length);
    for (let i = 1; i < windows.length; i++)
      expect(windows[i].start).toBe(windows[i - 1].end);
  });
});
