import { describe, expect, it, vi } from "vitest";
import { conflictingReply } from "./local-speech-reply";
import type { LocalSpeechOutput } from "./local-speech-segments";

const rate = 16000, unsure = { language: "en", share: .34 };
function phrase(end: number, join = .8, first = " Come", last = " in."): LocalSpeechOutput {
  return { text: first + last, chunks: [
    { text: first, timestamp: [0, join] }, { text: last, timestamp: [join, end] },
  ] };
}

function recording() {
  const audio = new Float32Array(3 * rate);
  const pulse = (first: number, last: number, frequency: number) => {
    for (let i = first * rate; i < last * rate; i++)
      audio[i] = .06 * Math.sin(i * 2 * Math.PI * frequency / rate);
  };
  pulse(.12, .5, 144);
  pulse(1.2, 1.76, 195);
  pulse(2.2, 2.69, 220);
  const detect = vi.fn(async (clip: Float32Array) => clip.byteOffset
    ? { language: "en", share: .82 } : { language: "fr", share: .32 });
  const read = vi.fn(async (clip: Float32Array) => {
    const shift = clip.byteOffset / (4 * rate);
    return phrase(1.76 - shift, 1.49 - shift);
  });
  return { audio, detect, read };
}

describe("weak language identification on a short multi-voice source", () => {
  it.each([1.76, 1.12])("withholds competing word clocks ending at %f without inventing a replacement", async end => {
    const { audio, detect, read } = recording();
    const source = phrase(end), before = structuredClone(source);
    expect(await conflictingReply(audio, source, unsure, detect, read)).toBe(true);
    expect(detect).toHaveBeenCalledTimes(end === 1.76 ? 3 : 2);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls.map(([clip]) => clip.byteOffset / (4 * rate))).toEqual(
      end === 1.76 ? [.9, .98] : [1.12, 1.2]
    );
    for (const [clip] of read.mock.calls) expect(clip.buffer).toBe(audio.buffer);
    expect(source).toEqual(before);
  });

  it("a confident language cannot put the last word entirely in quiet when the whole reply repeats later", async () => {
    const { audio, detect, read } = recording();
    const vote = { language: "en", share: .9 };
    expect(await conflictingReply(audio, phrase(1.12), vote, detect, read)).toBe(true);
    expect(detect).toHaveBeenCalledTimes(2);
    const attempts = read.mock.calls.length;
    // Put the second word back in the strong part of the recording.
    expect(await conflictingReply(audio, phrase(1.76), vote, detect, read)).toBe(false);
    expect(read).toHaveBeenCalledTimes(attempts);
  });

  it("keeps ordinary replies, background taps, a clean tail and continuous speech without new decoder reads", async () => {
    for (const variant of ["clear", "unknown", "different", "missing", "no onset", "quiet", "tap", "no pause",
      "brief", "partial", "changes", "longer", "language", "single", "early"]) {
      const { audio, read, detect } = recording(), full = phrase(1.76), vote = { ...unsure };
      if (variant === "clear") vote.share = .8;
      if (variant === "unknown") vote.share = NaN;
      if (variant === "different") vote.language = "hi";
      if (variant === "missing") full.chunks![1].timestamp[1] = null;
      if (variant === "no onset") audio.fill(0, 0, rate);
      if (variant === "quiet" || variant === "tap") audio.fill(0, rate * 2);
      if (variant === "tap") audio[2.2 * rate] = .92;
      if (variant === "no pause") audio.fill(.1, rate * .8, rate);
      if (variant === "brief") full.chunks![1].timestamp[1] = 2.63;
      if (variant === "partial") full.text += " again";
      if (variant === "changes") full.phraseStarts = [.8];
      if (variant === "longer") full.chunks!.push(...full.chunks!);
      if (variant === "language") full.chunks![0].text = " होना";
      if (variant === "single") full.chunks!.pop();
      if (variant === "early") full.chunks![0].timestamp[1] = full.chunks![1].timestamp[0] = .2;
      expect(await conflictingReply(audio, full, vote, detect, read), variant).toBe(false);
      expect(read).not.toHaveBeenCalled();
      expect(detect).not.toHaveBeenCalled();
    }
  });

  it("a vote, room sound, or a single unconfirmed crop is insufficient", async () => {
    for (const variant of ["prefix", "detection", "shift", "word", "join", "end", "different", "timing"]) {
      const { audio, detect, read } = recording();
      const test = async (clip: Float32Array) => {
        const vote = await detect(clip);
        if (!clip.byteOffset && variant === "prefix") vote.share = .9;
        if (clip.byteOffset && variant === "detection") vote.language = "hi";
        if (clip.byteOffset && variant === "shift") vote.share = .58;
        return vote;
      };
      const witness = async (clip: Float32Array) => {
        const words = await read(clip);
        if (read.mock.calls.length === 2) {
          if (variant === "word") return phrase(.78, .51, " Walk");
          if (variant === "join") return phrase(.78, .26);
          if (variant === "end") return phrase(.65, .51);
          if (variant === "different") return phrase(.78, .52, " Stay", " out.");
          if (variant === "timing") words.chunks![0].timestamp[1] = null;
        }
        return words;
      };
      expect(await conflictingReply(audio, phrase(1.76), unsure, test, witness), variant).toBe(false);
    }
  });
});
