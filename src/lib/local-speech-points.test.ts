import { describe, expect, it, vi } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { conflictingSpeechGap } from "./local-speech-gap";
import type { LocalSpeechOutput } from "./local-speech-segments";

const rate = LOCAL_SPEECH_MODEL.sampleRate;
function pointSample(text: string) {
  const clocks: [number, number][] = [
    [0, 1.28], [1.28, 1.28], [1.28, 1.92], [3.38, 4], [4, 5.38], [5.38, 5.38],
    [5.38, 6.4], [6.4, 7.6], [7.6, 7.6], [7.6, 8.3],
  ];
  const chunks = text.split(" ").map((word, i) => ({ text: " " + word, timestamp: clocks[i] }));
  const audio = new Float32Array(rate * 9);
  for (let i = 0; i < audio.length; i++) audio[i] = .12 * Math.sin(i * 2 * Math.PI * 155 / rate);
  const read = vi.fn(async () => ({ text: "" }));
  const output = (): LocalSpeechOutput => ({ chunks, text: chunks.map(w => w.text).join("") });
  return { audio, chunks, output, read };
}

describe("independent zero-word durations alongside an apparent pause", () => {
  it.each([
    "Ho visto tutto e poi siamo passati da casa sua.",
    "मुझे याद है जब हम दोनों काम पर जाते थे।",
    "It was raining and they didn’t have any dry clothes.",
  ])("withholds several displaced words without rewriting or another inference in %s", async text => {
    const { audio, output, read } = pointSample(text);
    const copy = structuredClone(output());
    expect(await conflictingSpeechGap(audio, output(), read)).toBe(true);
    expect(read).not.toHaveBeenCalled();
    expect(output()).toEqual(copy);
  });

  it("preserves natural pauses, attached text, emphasis and uncertain clocks", async () => {
    for (const reason of ["pause", "soft", "single", "repeat", "subword", "suffix", "number", "brief",
      "punctuation", "long", "positive", "negative", "overlap", "unknown", "manual"]) {
      const { audio, output, read, chunks } = pointSample("It was raining and they didn't have any dry clothes.");
      if (reason === "pause") audio.fill(0, 1.92 * rate, 3.38 * rate);
      if (reason === "soft") audio.fill(0, 4 * rate, 5.38 * rate);
      if (reason === "single") chunks[3].timestamp[0] = 2.12;
      if (reason === "repeat") chunks[5].text = chunks[8].text;
      if (reason === "subword") chunks[5].text = "ing";
      if (reason === "suffix") chunks[6].text = "n't";
      if (reason === "number") chunks[1].text = " 1";
      if (reason === "brief") chunks[4].timestamp[0] = 5.08;
      if (reason === "punctuation") chunks[1].text = " .";
      if (reason === "long") chunks[0].text = " Moderately";
      if (reason === "positive") chunks[8].timestamp[1] = chunks[9].timestamp[0] = 7.65;
      if (reason === "negative") chunks[0].timestamp[0] = -1;
      if (reason === "overlap") chunks[3].timestamp[1] = 4.12;
      if (reason === "unknown") chunks[4].timestamp[1] = NaN;
      const value = output();
      if (reason === "manual") value.phraseStarts = [3.38];
      expect(await conflictingSpeechGap(audio, value, read), reason).toBe(false);
      expect(read).not.toHaveBeenCalled();
    }
  });
});
