import { describe, it, expect, vi } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { confirmSpeechOpening } from "./local-speech-opening";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const result = (chunks: Chunk[]) => ({ text: chunks.map(c => c.text).join(""), chunks });
function tone(samples: Float32Array, from: number, to: number, volume = .14) {
  for (let i = Math.round(from * rate); i < Math.round(to * rate); i++)
    samples[i] = volume * Math.sin(i * 2 * Math.PI * 185 / rate);
}

function example(attack = 1.6) {
  const audio = new Float32Array(14 * rate);
  const words = "We watched a blue heron cross the water this morning. It flew away.";
  const edges = [0, .22, .76, .9, 1.26, 1.86, 2.44, 2.68, 3.48, 3.96, 4.62, 5.34, 5.48, 5.8, 6.36]
    .map(t => Math.round((attack + t) * 100) / 100);
  edges[0] = 0;
  const chunks = words.split(" ").map((word, i): Chunk => {
    const j = i < 10 ? i : i + 1; // Leave the actual sentence gap unassigned.
    return { text: " " + word, timestamp: [edges[j], edges[j + 1]] };
  });
  tone(audio, attack, edges[10]);
  tone(audio, edges[11], edges[14]);
  const full = { ...result(chunks), phraseStarts: [edges[11]] };
  const read = vi.fn(async (clip: Float32Array) => {
    const shift = clip.byteOffset / 4 / rate;
    const pass = structuredClone(chunks.slice(0, clip.length === 4 * rate ? 8 : 10));
    for (const w of pass) w.timestamp = [Math.max(0, w.timestamp[0]! - shift), w.timestamp[1]! - shift];
    return result(pass);
  });
  return { audio, full, chunks, read, edges };
}

describe("quiet lead before fresh automatic English speech", () => {
  it.each([1.6, 2.28])("moves just the start at %ss and keeps the original cue breaks", async attack => {
    const { audio, full, read } = example(attack);
    const original = structuredClone(full);
    const changed = await confirmSpeechOpening(audio, full, "en", read);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.map(([clip]) => clip.length / rate)).toEqual([4, 5.1]);
    expect(read.mock.calls.every(([clip]) => clip.buffer === audio.buffer)).toBe(true);
    expect(full).toEqual(original);
    const start = Math.round((attack - .12) * 100) / 100;
    original.chunks[0].timestamp[0] = start;
    expect(changed.text).toBe(full.text);
    expect(changed.chunks).toEqual(original.chunks);
    const captions = (line: LocalSpeechOutput) => localSpeechSegments(line, 14)
      .map(s => ({ text: s.text, start: s.start, end: s.end }));
    const expected = captions(full);
    expected[0].start = start;
    expect(captions(changed)).toEqual(expected);
  });

  it("avoids reads for existing starts, soft consonants, fades, early speech, silence and uncertain words", async () => {
    for (const caseName of ["measured", "false-start", "early", "soft", "tick", "fade", "break",
      "silent", "isolated", "late", "missing", "word", "number", "repeat", "no", "other",
      "silence-after", "unsure", "short", "no-gap", "sound-in-gap"]) {
      const { audio, chunks, read, edges } = example();
      if (caseName === "measured") chunks[0].timestamp[0] = .02;
      if (caseName === "false-start") tone(audio, .14, .3);
      if (caseName === "early") tone(audio, .1, .2, .002);
      if (caseName === "soft") tone(audio, 1.33, 1.5, .0014);
      if (caseName === "tick") audio[4200] = .01;
      if (caseName === "fade") tone(audio, 1.6, 1.74, .006);
      if (caseName === "break") audio.fill(0, 1.68 * rate, 1.74 * rate);
      if (caseName === "silent") audio.fill(0);
      if (caseName === "isolated") audio.fill(0, 2 * rate);
      if (caseName === "late") chunks.at(-1)!.timestamp[1] = 14.4;
      if (caseName === "missing") chunks.at(-1)!.timestamp[1] = null;
      if (caseName === "word") chunks[0].text = " I";
      if (caseName === "number") chunks[2].text = " 3.0";
      if (caseName === "repeat") chunks[1].text = " we";
      if (caseName === "no") chunks[2].text = " not";
      if (caseName === "silence-after") chunks[1].timestamp[0] = 2.16;
      if (caseName === "unsure") chunks[9].text = " Friday";
      if (caseName === "short") chunks[5].text += "!";
      if (caseName === "no-gap") chunks[10].timestamp[0] = edges[10];
      if (caseName === "sound-in-gap") tone(audio, edges[10] + .2, edges[10] + .3);
      const full = result(chunks);
      expect(await confirmSpeechOpening(audio, full, caseName === "other" ? "hi" : "en", read),
        caseName).toBe(full);
      expect(read, caseName).not.toHaveBeenCalled();
    }
  });

  it("checks all words, boundaries and the whole sentence on a bounded second read", async () => {
    for (const issue of ["failed", "word", "negation", "missing", "start", "end", "late", "extra", "name"]) {
      const { audio, full, read } = example();
      const different = async (samples: Float32Array) => {
        if (issue === "failed") throw Error("aborted");
        const { chunks } = await read(samples);
        if (issue === "word") chunks[0].text = " They";
        if (issue === "start") chunks[0].timestamp[0] = .12;
        if (issue === "end") chunks[0].timestamp[1] = chunks[1].timestamp[0] = .7;
        if (read.mock.calls.length === 2) {
          if (issue === "negation") chunks.at(-2)!.text = " not";
          if (issue === "missing") chunks.pop();
          if (issue === "late") chunks.at(-1)!.timestamp[1] = 5.4;
          if (issue === "extra") chunks.push({ text: " and", timestamp: [4.88, 5.02] });
          if (issue === "name") chunks.at(-1)!.text = " Monday.";
        }
        return result(chunks);
      };
      expect(await confirmSpeechOpening(audio, full, "en", different), issue).toBe(full);
    }
  });
});
