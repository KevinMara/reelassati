import { describe, expect, it } from "vitest";
import { captionRuns } from "@contracts/caption-runs";
import { captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { parseLocalTranscriptSegments } from "@contracts/local-transcript";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

function transcribe(parts: string[], step = 0.25, phraseStarts?: number[]) {
  return localSpeechSegments({
    text: parts.join(" "),
    chunks: parts.map((text, i) => ({ text, timestamp: [i * step, (i + 1) * step] })),
    phraseStarts,
  }, 30);
}

describe("numeric continuations in fresh local recognition", () => {
  it.each([
    [" 100", "%", 12.78, 13.04, 13.06],
    [" counter", "-flowing", 9.66, 10.7, 11.14],
    [" ٧", "٪", 1, 1.2, 1.5],
    [" prêt", "‑à", 1, 1.2, 1.5],
  ] as const)("respects the exact joined spelling of %s%s and both clocks", (head, tail, a, b, c) => {
    const text = (head + tail).trim();
    const input: LocalSpeechOutput = {
      text,
      chunks: [{ text: head, timestamp: [a, b] }, { text: tail, timestamp: [b, c] }],
    };
    const [cue] = localSpeechSegments(input, 15);
    expect(cue.words).toEqual([{ text, start: a, end: c }]);
    expect(parseLocalTranscriptSegments([cue], 15)).toEqual([cue]);
    const preset = getCaptionPreset("classic", { animation: "word-only" });
    expect(captionRuns(cue, preset, b)).toEqual([{ text, active: true }]);
    for (const variant of [
      { ...input, phraseStarts: [b] },
      { ...input, text: head + " " + tail },
      { ...input, chunks: [input.chunks![0], { text: " " + tail, timestamp: [b, c] as [number, number] }] },
    ]) expect(localSpeechSegments(variant, 15).flatMap(s => s.words)).toHaveLength(2);
  });
  it("preserves a dash, numeric range, isolated sign and intentional space", () => {
    for (const [first, second] of [["and","—then"],["2","-4"],["50","-%"],["one"," ‑two"]]) {
      const cues = localSpeechSegments({text:first+second,chunks:[
        {text:first,timestamp:[0,1]},{text:second,timestamp:[1,2]},
      ]},2);
      expect(cues[0].words).toHaveLength(2);
    }
  });

  it("keeps measured number edges, both overlapping words and the next cue", () => {
    const chunks: LocalSpeechOutput["chunks"] = [
      { text: "sellers", timestamp: [25.72, 26.16] },
      { text: "carrying", timestamp: [26.16, 26.56] },
      { text: "over", timestamp: [26.56, 26.94] },
      { text: "over", timestamp: [26.58, 26.94] },
      { text: "8", timestamp: [26.94, 27.24] },
      { text: ",000", timestamp: [27.24, 27.64] },
      { text: "pounds", timestamp: [27.64, 27.82] },
      { text: "of", timestamp: [27.82, 28.06] },
      { text: "cargo", timestamp: [28.06, 28.32] },
    ];
    const output = { text: "sellers carrying over over 8,000 pounds of cargo", chunks };
    const before = structuredClone(output);
    const cues = localSpeechSegments(output, 30);
    expect(output).toEqual(before);
    expect(cues.map(c => [c.text, c.start, c.end])).toEqual([
      ["sellers carrying over over 8,000 pounds", 25.72, 27.82],
      ["of cargo", 27.82, 28.32],
    ]);
    const [cue] = cues;
    expect(cue.words?.slice(2, 5)).toEqual([
      { text: "over", start: 26.56, end: 26.94 },
      { text: "over", start: 26.58, end: 26.94 },
      { text: "8,000", start: 26.94, end: 27.64 },
    ]);
    expect(parseLocalTranscriptSegments(cues, 30)).toEqual(cues);
    expect(normalizeTranscriptWords(cue.text, cue.words)).toEqual(cue.words);
    const preset = getCaptionPreset("classic", { animation: "word-only", maxCharacters: 12 });
    expect(captionLines(cue.text, preset)).toContain("8,000");
    for (const t of [27, 27.24, 27.6])
      expect(captionRuns(cue, preset, t)).toEqual([{ text: "8,000", active: true }]);
  });

  it.each([
    ["8", ".000", "8.000"],
    ["1", ",5", "1,5"],
    ["−1", ".25%", "−1.25%"],
    ["€7", ",50.", "€7,50."],
    ["१२", ",३४५", "१२,३४५"],
    ["٤", "٫٥", "٤٫٥"],
    ["۴", "٬۰۰۰", "۴٬۰۰۰"],
    ["３", "．５", "３．５"],
  ])("keeps %s%s as written without guessing the locale", (head, tail, text) => {
    const [cue] = transcribe([head, tail]);
    expect(cue.text).toBe(text);
    expect(cue.words).toEqual([{ text, start: 0, end: 0.5 }]);
  });

  it("keeps the number together across word, duration and recovered phrase sizing", () => {
    const prefix = ["a", "b", "c", "d", "e", "f"];
    const parts = [...prefix, "1", ",234", ".56", "total"];
    for (const step of [0.25, 0.44]) {
      const cues = transcribe(parts, step);
      expect(cues.map(cue => cue.text)).toEqual(["a b c d e f", "1,234.56 total"]);
      expect(cues[1].words?.[0]).toEqual({ text: "1,234.56", start: step * 6, end: step * 9 });
    }
    const long = transcribe(["a", "b", "c", "1", ",5", "more"], 0.7);
    expect(long.map(s => s.text)).toEqual(["a b c", "1,5 more"]);
  });

  it("balances recovered phrases around a number without a one-word flash", () => {
    const eight = transcribe(["a", "b", "c", "d", "e", "f", "1", ",5"], 0.25, [0]);
    expect(eight.map(s => s.text)).toEqual(["a b c", "d e f 1,5"]);
    const inside = transcribe(["a", "b", "c", "1", ",5", "d", "e", "f"], 0.25, [0]);
    expect(inside.map(s => s.text)).toEqual(["a b c", "1,5 d e f"]);
  });

  it("respects separate numbers, countdowns, signs, loose punctuation and turn boundaries", () => {
    for (const parts of [
      ["3,", "2,", "1."], ["8", "000"], ["8,", "000"], ["1", ",", "5"],
      ["100", "%"], ["page8", ",000"], ["8", ",000kg"], ["8", ",word"],
    ]) expect(transcribe(parts).flatMap(c => c.words?.map(w => w.text))).toEqual(parts);
    expect(transcribe(["8", ",000"], 0.25, [0.25]).map(c => c.text)).toEqual(["8", ",000"]);
    for (const start of [0.2, 0.3]) {
      const [cue] = localSpeechSegments({
        text: "8 ,000",
        chunks: [{ text: "8", timestamp: [0, 0.25] }, { text: ",000", timestamp: [start, 0.5] }],
      }, 1);
      expect(cue.words).toHaveLength(2);
    }
  });
});
