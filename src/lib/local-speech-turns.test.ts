import { describe, expect, it, vi } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { parseLocalTranscriptSegments } from "@contracts/local-transcript";
import { waveformAlignedSpeechCaptions } from "@contracts/speech-cut-boundaries";
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";
import { recoverSeparatedTurns } from "./local-speech-turns";

const rate = LOCAL_SPEECH_MODEL.sampleRate;
const audio = new Float32Array(10 * rate);
audio.fill(0.1, rate, 3 * rate);
audio.fill(-0.2, 5 * rate, 7 * rate);
const first: LocalSpeechOutput = {
  text: " Any changes?",
  chunks: [
    { text: " Any", timestamp: [0.3, 1] },
    { text: " changes?", timestamp: [1, 2.2] },
  ],
};
const second: LocalSpeechOutput = {
  text: " Non oggi.",
  chunks: [
    { text: " Non", timestamp: [0.4, 0.95] },
    { text: " oggi.", timestamp: [0.95, 2] },
  ],
};
const collapsed: LocalSpeechOutput = {
  text: first.text,
  chunks: first.chunks!.map(c => ({ ...c, timestamp: [19.98, 19.98] })),
};
const detect = async (samples: Float32Array) =>
  samples.some(v => v > 0) ? "en" : "it";
const recognize = async (_samples: Float32Array, language: string) =>
  language === "en" ? first : second;

describe("isolated language recovery for collapsed local speech timings", () => {
  it("tries one longer quiet margin only on a mismatched corroborating turn", async () => {
    const read = vi.fn(async (samples: Float32Array, lang: string) =>
      lang === "en" && samples.length === 2.64 * rate
        ? { ...first, text: " Anychange?" }
        : recognize(samples, lang)
    );
    const languages = vi.fn(detect);
    const recovered = await recoverSeparatedTurns(
      audio,
      collapsed,
      "en",
      languages,
      read
    );
    expect(read.mock.calls.map(([s, lang]) => [s.length / rate, lang])).toEqual(
      [
        [2.64, "en"],
        [2.96, "en"],
        [2.64, "it"],
      ]
    );
    expect(languages).toHaveBeenCalledTimes(3);
    expect(recovered?.text).toBe("Any changes? Non oggi.");
    const words = parseLocalTranscriptSegments(
      localSpeechSegments(recovered!, 10),
      10
    ).flatMap(s => s.words!);
    expect(words[0].start).toBeCloseTo(0.82);
    expect(words[1].end).toBeCloseTo(2.72);
    expect(words[2].start).toBeCloseTo(5.08);
    expect(words[3].end).toBeCloseTo(6.68);
  });
  it("requires the same language, exact original words and valid clocks after widening", async () => {
    const different = { ...first, text: " A different answer" };
    const changed = vi.fn(async () => different);
    const languageChange = (samples: Float32Array) =>
      samples.length === 2.96 * rate ? Promise.resolve("it") : detect(samples);
    expect(
      await recoverSeparatedTurns(
        audio,
        collapsed,
        "en",
        languageChange,
        changed
      )
    ).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(1);
    changed.mockClear();
    expect(
      await recoverSeparatedTurns(audio, collapsed, "en", detect, changed)
    ).toBeUndefined();
    expect(changed).toHaveBeenCalledTimes(2);
    const badClock = async (samples: Float32Array) =>
      samples.length === 2.96 * rate ? collapsed : different;
    await expect(
      recoverSeparatedTurns(audio, collapsed, "en", detect, badClock)
    ).rejects.toThrow();
  });
  it("preserves the first turn and offsets a confirmed second turn from its own crop", async () => {
    const again = { ...collapsed, text: second.text };
    const result = await recoverSeparatedTurns(
      audio,
      again,
      "it",
      detect,
      (samples, lang) =>
        lang === "it" && samples.length === 2.64 * rate
          ? Promise.resolve({ ...second, text: " Oggi." })
          : recognize(samples, lang)
    );
    expect(result?.text).toBe("Any changes? Non oggi.");
    const words = localSpeechSegments(result!, 10).flatMap(s => s.words!);
    expect(words[0].start).toBeCloseTo(0.98);
    expect(words[2].start).toBeCloseTo(4.92);
  });
  it("keeps the original question, reply and negation and offsets only measured word times", async () => {
    expect(() => localSpeechSegments(collapsed, 10)).toThrow();
    const read = vi.fn(recognize);
    const result = await recoverSeparatedTurns(
      audio,
      collapsed,
      "en",
      detect,
      read
    );
    expect(
      read.mock.calls.map(([samples, language]) => [samples.length, language])
    ).toEqual([
      [2.64 * rate, "en"],
      [2.64 * rate, "it"],
    ]);
    expect(result?.text).toBe("Any changes? Non oggi.");
    const words = parseLocalTranscriptSegments(
      localSpeechSegments(result!, 10),
      10
    ).flatMap(s => s.words!);
    expect(words.map(w => w.text)).toEqual(["Any", "changes?", "Non", "oggi."]);
    expect(words[0].start).toBeCloseTo(0.98);
    expect(words[1].end).toBeCloseTo(2.88);
    expect(words[2].start).toBeCloseTo(5.08);
    expect(words[3].end).toBeCloseTo(6.68);
  });
  it("keeps a measured pause visible without changing the registered word timings", async () => {
    const paused = audio.slice().fill(0, 5.5 * rate, 6.26 * rate);
    const output = await recoverSeparatedTurns(
      paused,
      collapsed,
      "en",
      detect,
      recognize
    );
    const segments = localSpeechSegments(output!, 10);
    const words = segments.flatMap(row => row.words!);
    expect(segments.map(row => row.text)).toEqual([
      "Any changes?",
      "Non",
      "oggi.",
    ]);
    expect(words[3].start).toBeCloseTo(5.63);
    const peaks = Float32Array.from({ length: 500 }, (_, i) =>
      Math.abs(paused[i * 320])
    );
    const display = waveformAlignedSpeechCaptions("recording", segments, {
      peaks,
      duration: 10,
    });
    expect(display.at(-1)?.start).toBeCloseTo(6.2);
    expect(segments.at(-1)?.start).toBeCloseTo(5.63);
    expect(display.flatMap(row => row.words!).map(w => w.text)).toEqual(
      words.map(w => w.text)
    );
  });
  it("avoids a one-word flash in recovered dialogue and leaves ordinary grouping intact", () => {
    const text = "Did you catch that change in the light?";
    const chunks: LocalSpeechOutput["chunks"] = text
      .split(" ")
      .map((word, i) => ({
        text: word,
        timestamp: [i / 4, (i + 1) / 4],
      }));
    const original = localSpeechSegments({ text, chunks }, 2);
    const recovered = localSpeechSegments(
      { text, chunks, phraseStarts: [0] },
      2
    );
    expect(original.map(row => row.words?.length)).toEqual([7, 1]);
    expect(recovered.map(row => row.words?.length)).toEqual([4, 4]);
    expect(recovered.flatMap(row => row.words!)).toEqual(
      original.flatMap(row => row.words!)
    );
  });
  it("does not rerun valid speech, partial timestamps, ambiguous gaps or long sources", async () => {
    const identify = vi.fn(detect);
    const read = vi.fn(recognize);
    for (const original of [
      first,
      { text: "", chunks: [] },
      { text: "missing" },
      {
        text: first.text,
        chunks: [first.chunks![0], collapsed.chunks![1]],
      },
    ])
      expect(
        await recoverSeparatedTurns(audio, original, "en", identify, read)
      ).toBeUndefined();
    for (const input of [
      new Float32Array(31 * rate),
      audio.slice(0, 4 * rate),
      audio.slice().fill(0.1, 3 * rate, 4 * rate),
      audio.slice().fill(0.2, 9 * rate),
      audio.slice().fill(0, rate, 2.5 * rate),
      audio.slice().fill(0.01, 3 * rate, 5 * rate),
    ])
      expect(
        await recoverSeparatedTurns(input, collapsed, "en", identify, read)
      ).toBeUndefined();
    expect(identify).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });
  it("requires distinct languages, confirmation of the original text, and a complete second timing pass", async () => {
    const read = vi.fn(recognize);
    expect(
      await recoverSeparatedTurns(
        audio,
        collapsed,
        "en",
        async () => "en",
        read
      )
    ).toBeUndefined();
    expect(
      await recoverSeparatedTurns(audio, collapsed, "fr", detect, read)
    ).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
    expect(
      await recoverSeparatedTurns(
        audio,
        { ...collapsed, text: "Other words" },
        "en",
        detect,
        read
      )
    ).toBeUndefined();
    for (const alternate of [
      { text: "", chunks: [] },
      {
        text: " Non oggi.",
        chunks: [
          { text: " Non oggi.", timestamp: [0.1, 4] as [number, number] },
        ],
      },
    ])
      expect(
        await recoverSeparatedTurns(
          audio,
          collapsed,
          "en",
          detect,
          async (_, lang) => (lang === "it" ? alternate : first)
        )
      ).toBeUndefined();
    await expect(
      recoverSeparatedTurns(audio, collapsed, "en", detect, async (_, lang) =>
        lang === "it" ? { ...second, chunks: second.chunks!.slice(1) } : first
      )
    ).rejects.toThrow("incomplete");
  });
});
