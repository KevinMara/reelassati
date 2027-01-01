import { expect, it } from "vitest";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const collapsed = (time: number, words: string): Chunk[] => words.split(" ").map(text =>
  ({ text: " " + text, timestamp: [time, time] }));
const timed = (at: number, text: string): Chunk => ({ text: " " + text, timestamp: [at, at + .25] });
const parse = (chunks: Chunk[]) => localSpeechSegments({ chunks, text: chunks.map(c => c.text).join("") }, 60);

it("does not turn repeated full-word timing collapses into selectable prose", () => {
  for (const text of [
    "we went out to find the station",
    "अभी हम यहाँ से नहीं जा सकते",
    "नहीं नहीं नहीं नहीं नहीं नहीं नहीं",
  ]) {
    for (const first of [true, false]) {
      const pair = "next day";
      const words = [timed(0, "One"), ...collapsed(.25, first ? text : pair),
        timed(.25, "again"), ...collapsed(2, first ? pair : text), timed(2, "here.")];
      expect(() => parse(words)).toThrow(/collapsed word timings/);
    }
  }
});

it("preserves occasional simultaneous tokens, punctuation, measured refrains and subwords", () => {
  const row = collapsed(.5, "a b c d e f g");
  for (const chunks of [
    [...row, timed(1, "h")],
    [...row, ...collapsed(.6, "one two"), timed(1, "h")],
    [...row.slice(0, 3), timed(.5, "four"), ...collapsed(2, "five six seven"), timed(2, "done")],
    [...row, ...collapsed(2, "one two"), ...Array.from({ length: 44 }, (_, i) => timed(2 + i / 4, "yes"))],
    [...row.map(w => ({ ...w, text: w.text.trim() })), ...collapsed(2, "one two"), timed(2, "done")],
    [...collapsed(.5, ", . … … ! ? ।"), ...collapsed(2, "one two"), timed(2, "done")],
    [...Array.from({ length: 20 }, (_, i) => timed(i / 4, "नहीं"))],
  ]) {
    const words = parse(chunks).flatMap(s => s.words!);
    expect(words.every(w => w.end > w.start)).toBe(true);
    expect(words.map(w => w.text).join("").replace(/\s/g, "")).toBe(
      chunks.map(w => w.text).join("").replace(/\s/g, "")
    );
  }
});
