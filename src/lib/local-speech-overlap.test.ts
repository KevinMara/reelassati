import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import { localSpeechSegments } from "./local-speech-segments";
import { parseLocalTranscriptSegments } from "@contracts/local-transcript";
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

describe("measured recovery of a lost speech window", () => {
  const source = new Float32Array(68 * 16000);
  const tokens = (times: number[], text: string, offset = 0): Chunk[] =>
    text.split(" ").map((word, i) => ({
      text: " " + word,
      timestamp: [times[2 * i] - offset, times[2 * i + 1] - offset],
    }));
  const broken = transcript(tokens([
    29.08,29.34, 29.34,29.42, 29.42,29.84, 49.98,49.98, 40,40.58,
    40.58,40.82, 40.82,41.1, 41.1,41.32, 41.32,41.36,
  ], "as it descended. The The crew believed him to"));
  const witness = tokens([
    29.1,29.34, 29.34,29.42, 29.42,29.82,
    30.24,30.96, 31.24,32.08, 32.38,33.34, 33.34,34.2,
    34.42,35.42, 35.42,36.16, 36.16,37.66, 37.98,38.86, 38.86,40.34,
    40.52,40.6, 40.6,40.82, 40.82,41.1, 41.1,41.3,
  ], "as it descended, one two three four five six seven eight nine. The crew believed him", 24);
  async function recover(crop: Chunk[] | Error, input = broken) {
    const run = vi.fn(async (samples: Float32Array) => {
      if (samples === source) return input;
      if (crop instanceof Error) throw crop;
      return transcript(crop);
    });
    const output = await transcribeWithSpeechConsensus(source, "en", run, () => "");
    return { run, output };
  }
  it("uses the same recording and replaces the overlapping right edge without losing a word", async () => {
    const before = structuredClone(broken);
    const { run, output } = await recover(witness);
    expect(run).toHaveBeenCalledTimes(2);
    const span = run.mock.calls[1][0];
    expect(span.buffer).toBe(source.buffer);
    expect([span.byteOffset / 4, span.length]).toEqual([384000, 352000]);
    expect(output.text).toBe(" as it descended. one two three four five six seven eight nine. The crew believed him to");
    const segments = parseLocalTranscriptSegments(localSpeechSegments(output, 68), 68);
    const words = segments.flatMap(s => s.words!);
    expect(words.slice(11,14)).toEqual([
      {text:"nine.",start:38.86,end:40.34},
      {text:"The",start:40.52,end:40.6},
      {text:"crew",start:40.6,end:40.82},
    ]);
    expect(broken).toEqual(before);
  });
  it("leaves the invalid result rejected on a weak or missing witness", async () => {
    const substitute = (i: number, patch: Partial<Chunk>) =>
      witness.map((word, j) => i === j ? {...word, ...patch} : word);
    for (const candidate of [
      new Error("unavailable"), [], substitute(0,{text:" other"}),
      substitute(13,{text:" staff"}), substitute(12,{text:" And"}),
      substitute(7,{timestamp:[null,11.4]}), substitute(2,{timestamp:[5.5,6.1]}),
      witness.slice(0,4).concat(witness.slice(-4)),
      witness.slice(0,6).concat(witness.slice(9)),
    ]) {
      const {output} = await recover(candidate);
      expect(output).toBe(broken);
      expect(() => localSpeechSegments(output,68)).toThrow("unordered");
    }
  });
  it("does not re-read an unrelated backward jump or valid repeated word", async () => {
    for (const patch of [
      {text:" No"}, {timestamp:[47,47]}, {timestamp:[39.6,39.9]},
    ] as Partial<Chunk>[]) {
      const input = transcript(broken.chunks.map((word,j) => j === 3 ? {...word,...patch} : word));
      const {output,run} = await recover(witness,input);
      expect(output).toBe(input);
      expect(run).toHaveBeenCalledOnce();
    }
  });
});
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
