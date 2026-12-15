import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const audio = new Float32Array(45 * 16000);
const phrase: Chunk[] = [
  { text: " sellers", timestamp: [25.72, 26.16] },
  { text: " carrying", timestamp: [26.16, 26.56] },
  { text: " over", timestamp: [26.56, 26.94] },
  { text: " over", timestamp: [26.58, 26.94] },
  { text: " 8", timestamp: [26.94, 27.24] },
  { text: ",000", timestamp: [27.24, 27.64] },
  { text: " pounds", timestamp: [27.64, 27.82] },
];
const crop: Chunk[] = [
  { text: " Sellers", timestamp: [5.16, 5.66] },
  { text: " carrying", timestamp: [5.66, 6.02] },
  { text: " over", timestamp: [6.02, 6.38] },
  { text: " 8", timestamp: [6.38, 6.7] },
  { text: ",000", timestamp: [6.7, 7.08] },
  { text: " pounds", timestamp: [7.08, 7.26] },
];
const transcript = (chunks: Chunk[]) => ({ text: chunks.map(c => c.text).join(""), chunks });
const check = async (original = transcript(phrase), confirmation: LocalSpeechOutput | Error = transcript(crop), language = "en") => {
  const read = vi.fn(async (samples: Float32Array) => {
    if (samples === audio) return original;
    if (confirmation instanceof Error) throw confirmation;
    return confirmation;
  });
  const result = await transcribeWithSpeechConsensus(audio, language, read, () => "");
  return { result, read };
};
describe("overlapping decoder windows", () => {
  it("keeps one original word only when a fresh reading agrees on both sides and the source clock", async () => {
    const original = transcript(phrase);
    const before = structuredClone(original);
    const { result, read } = await check(original);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[1][0].length).toBe(198080);
    expect(result).toEqual(transcript(phrase.filter((_, i) => i !== 3)));
    expect(original).toEqual(before);
  });
  it.each([
    { timestamp: [26.94, 27.12] }, { timestamp: [26.64, 26.94] },
    { timestamp: [26.60, 26.96] }, { timestamp: [26.58, null] },
    { text: " over," }, { text: " Over" }, { text: " out" },
  ] satisfies Partial<Chunk>[])("keeps separate words and other ambiguous cases untouched (%#)", async alternative => {
    const original = transcript(phrase.map((w, i) => i === 3 ? { ...w, ...alternative } : w));
    const { result, read } = await check(original);
    expect(read).toHaveBeenCalledOnce();
    expect(result).toBe(original);
  });
  it("never drops a word on missing, inconsistent, repeated or shifted confirmation", async () => {
    const original = transcript(phrase);
    const alternatives = [
      new Error("unavailable"), { text: " over" },
      { ...transcript(crop), text: "wrong" },
      transcript(crop.map((w, i) => i === 3 ? { ...w, text: " 9" } : w)),
      transcript([...crop.slice(0, 3), ...crop.slice(2)]),
      transcript(crop.map((w, i) => i === 2 ? { ...w, timestamp: [5.84, 6.38] } : w)),
    ];
    for (const other of alternatives) {
      const { result, read } = await check(original, other);
      expect(read).toHaveBeenCalledTimes(2);
      expect(result).toBe(original);
    }
  });
  it("does not generalize across languages, other positions or multiple candidate pairs", async () => {
    const offWindow = phrase.map(({ text, timestamp }) => ({
      text, timestamp: timestamp.map(t => t! - 12) as [number, number],
    }));
    for (const item of [
      await check(transcript(phrase), undefined, "fr"),
      await check(transcript(offWindow)),
      await check(transcript([...phrase, ...phrase])),
      await check({ ...transcript(phrase), text: "missing words" }),
    ]) expect(item.read).toHaveBeenCalledOnce();
  });
});
