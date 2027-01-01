import { describe, expect, it, vi } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { conflictingSpeechGap } from "./local-speech-gap";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const rate = LOCAL_SPEECH_MODEL.sampleRate;
function sentence(line: string, clocks: [number, number][]): Chunk[] {
  return line.split(" ").map((word, i) => ({ text: " " + word, timestamp: clocks[i] }));
}
function asOutput(chunks: Chunk[]): LocalSpeechOutput {
  return { text: chunks.map(w => w.text).join(""), chunks };
}
function conversation(hindi = false) {
  const opening = hindi ? "क्या आपने उस दिन यह देखा" : "Did you see it last week";
  const missing = hindi ? "या अगले दिन" : "or this month";
  const words = sentence(opening + "? " + (hindi ? "हाँ देखा" : "I did"), [
    [0, .28], [.28, .52], [.52, .78], [.78, 2.24], [2.24, 2.46], [2.46, 2.78],
    [4.1, 4.26], [4.26, 4.6],
  ]);
  const audio = new Float32Array(10 * rate);
  for (let i = 0; i < 3.8 * rate; i++) audio[i] = .16 * Math.sin(i * 2 * Math.PI * 195 / rate);
  const read = vi.fn(async (samples: Float32Array) => {
    const factor = samples.buffer === audio.buffer ? 1 : .95;
    const pass = sentence(opening + " " + missing + "?", [
      [0, .28], [.28, .52], [.52, 1.99], [1.99, 2.24], [2.24, 2.46], [2.46, 2.8],
      [2.8, 3.15], [3.15, 3.42], [3.42, 3.86],
    ]);
    for (const w of pass) w.timestamp = [w.timestamp[0]! / factor, w.timestamp[1]! / factor];
    return asOutput(pass);
  });
  return { words, audio, read };
}

describe("unassigned speech at an opening turn", () => {
  it.each([true, false])("withholds a confirmed displaced phrase without substituting text (Hindi %s)", async hi => {
    const { audio, words, read } = conversation(hi);
    const original = asOutput(words), snapshot = structuredClone(original);
    expect(await conflictingSpeechGap(audio, original, read)).toBe(true);
    expect(original).toEqual(snapshot);
    expect(read).toHaveBeenCalledTimes(2);
    const [normal, slower] = read.mock.calls.map(args => args[0]);
    expect(normal.length).toBe(4.08 * rate);
    expect(slower.length).toBe(Math.floor(normal.length / .95));
  });

  it("avoids further reads on a real pause, a normal cue, an overlap or measured phrase breaks", async () => {
    for (const issue of ["no-voice", "ordinary", "prior", "missing", "unknown", "small", "overlap", "phrase"]) {
      const { audio, words, read } = conversation();
      if (issue === "no-voice") audio.fill(0, 2.78 * rate);
      if (issue === "ordinary") words[3].timestamp[0] = 1.76;
      if (issue === "prior") audio.fill(0, 0, rate * 2.3);
      if (issue === "missing") words[2].timestamp[0] = null;
      if (issue === "unknown") words[2].timestamp[1] = NaN;
      if (issue === "small") words[6].timestamp[0] = 3.2;
      if (issue === "overlap") words[6].timestamp[0] = 2.64;
      const full = asOutput(words);
      if (issue === "phrase") full.phraseStarts = [4.1];
      expect(await conflictingSpeechGap(audio, full, read), issue).toBe(false);
      expect(read).not.toHaveBeenCalled();
    }
  });

  it("keeps the first result on disagreeing words, clocks, repetition or an unavailable confirmation", async () => {
    for (const issue of ["missing", "negation", "time", "anchor", "same", "late", "repeated", "fail"]) {
      const { audio, words, read } = conversation();
      const different = async (samples: Float32Array) => {
        const pass = await read(samples);
        const row = pass.chunks!;
        if (issue === "anchor") row[4].text = " our";
        if (issue === "same") row[3].timestamp[0] = row[2].timestamp[1] = .78;
        if (issue === "repeated") row[6].text = row[7].text;
        if (read.mock.calls.length === 2) {
          if (issue === "fail") throw Error("No local inference");
          if (issue === "late") row[8].timestamp[1] = 8;
          if (issue === "time") row[6].timestamp[1] = row[7].timestamp[0] = 3.15;
          if (issue === "negation") row[7].text = " not";
          if (issue === "missing") row.pop();
        }
        return asOutput(row);
      };
      expect(await conflictingSpeechGap(audio, asOutput(words), different), issue).toBe(false);
    }
  });
});
