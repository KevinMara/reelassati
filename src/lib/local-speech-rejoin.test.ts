import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const rate = 16000;
const transcript = (chunks: Chunk[]) => ({ text: chunks.map(c => c.text).join(""), chunks });
function fixture(shift = 0) {
  const word = (text: string, a: number, b: number): Chunk =>
    ({ text: " " + text, timestamp: [a + shift, b + shift] });
  const head = [word("old", 28.36, 28.78), word("keys", 28.78, 29.24), word("fit", 29.24, 29.7)];
  const tail = [
    word("Then", 40.4, 40.66), word("open", 40.66, 40.98),
    word("the", 40.98, 41.15), word("case.", 41.15, 41.55),
  ];
  const broken = [...head, word("here.", 29.7, 29.98), word("then", 49.98, 49.98), ...tail];
  const clause = [
    word("here,", 29.7, 30.16), word("while", 30.8, 31.32), word("the", 31.32, 31.5),
    word("amber", 31.5, 32.5), word("lock", 32.5, 33.25), word("is", 33.25, 33.72),
    word("open,", 33.72, 34.84), word("but", 35.6, 36.2), word("do", 36.2, 36.7),
    word("not", 36.7, 37.36), word("move", 37.36, 38.12), word("the", 38.12, 38.5),
    word("key.", 38.5, 39.52),
  ];
  const audio = new Float32Array((54 + shift) * rate);
  for (const { timestamp: [a, b] } of [...head, ...clause, ...tail]) {
    for (let k = Math.round(a! * rate); k < Math.round(b! * rate); k++)
      audio[k] = .14 * Math.sin(2 * Math.PI * k * 195 / rate);
  }
  const sample = (padding: number, speed: number) => {
    const row = [...head, ...clause, { ...tail[0], timestamp: [40.18 + shift, 40.66 + shift] }, ...tail.slice(1)];
    const time = (t: number) => Math.round((t - (30 + shift - padding)) / speed * 50) / 50;
    return row.map((w): Chunk => ({
      text: w.text, timestamp: [time(w.timestamp[0]!), time(w.timestamp[1]!)],
    }));
  };
  return { audio, broken, samples: [sample(6, 1), sample(2, .95), sample(2, .9)] };
}

async function check(
  { audio, broken, samples }: ReturnType<typeof fixture>,
  lang = "en", failed = false
) {
  const full = transcript(broken);
  const read = vi.fn(async (clip: Float32Array) => {
    if (clip === audio) return full;
    if (failed) throw Error("Confirmation unavailable");
    return transcript(samples[read.mock.calls.length - 2]);
  });
  const result = await transcribeWithSpeechConsensus(audio, lang, read, () => "");
  return { full, read, result };
}

describe("a stalled window at a clipped sentence and delayed restart", () => {
  it.each([0, 20])("rejoins at an unmodified start after stride offset %i", async shift => {
    const f = fixture(shift), before = structuredClone(f.broken);
    const { read, result } = await check(f);
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls.map(([clip]) => clip.length)).toEqual([
      f.audio.length, 22 * rate, Math.floor(14 * rate / .95), Math.floor(14 * rate / .9),
    ]);
    expect(f.broken).toEqual(before);
    expect(result.text).toBe(" old keys fit here, while the amber lock is open, but do not move the key. Then open the case.");
    expect(result.chunks!.slice(0, 3)).toEqual(before.slice(0, 3));
    expect(result.chunks![3]).toEqual({ text: " here,", timestamp: [29.7 + shift, 30.16 + shift] });
    expect(result.chunks!.slice(-4)).toEqual(before.slice(-4));
    expect(result.chunks!.find(x => x.text === " not")?.timestamp).toEqual([36.7 + shift, 37.36 + shift]);
    const cues = localSpeechSegments(result, f.audio.length / rate);
    for (const [t, token] of [[30.8, "while"], [35.6, "but"]] as const)
      expect(cues.find(c => c.start === t + shift)?.text.startsWith(token)).toBe(true);
  });

  it("does not splice a single affirmative, omitted negation or unsupported number", async () => {
    for (const n of [0, 1, 2]) {
      for (const replacement of ["", " now", " 12", "n't"]) {
        const f = fixture();
        const words = f.samples[n], at = words.findIndex(w => w.text === " not");
        if (!replacement) words.splice(at, 1);
        else words[at].text = replacement;
        const { result, full } = await check(f);
        expect(result).toBe(full);
        expect(() => localSpeechSegments(result, 54)).toThrow("unordered");
      }
    }
    const f = fixture();
    // Even identical omissions in all readings leave an audible gap here.
    for (const row of f.samples) row.splice(row.findIndex(w => w.text === " not"), 1);
    const { result, full } = await check(f);
    expect(result).toBe(full);
  });

  it("requires the same words, outside anchors, contiguous clocks and direct speech evidence", async () => {
    for (const kind of ["anchor", "last", "restart", "stale", "edge", "overlap", "pause", "gap",
      "silent", "same number", "error", "quiet", "seconds", "name"]) {
      const f = fixture();
      const last = f.samples[2];
      if (kind === "anchor") last[1].text = " cards";
      if (kind === "last") last.at(-1)!.text = " safe.";
      if (kind === "restart") last.at(-4)!.text = " There";
      if (kind === "stale") last[7].timestamp[1]! -= .18;
      if (kind === "edge") last.at(-1)!.timestamp[1] = 15.56;
      if (kind === "overlap") last[9].timestamp[0]! -= .04;
      if (kind === "pause") f.audio[40.2 * rate] = .09;
      if (kind === "gap") f.audio[35.3 * rate] = .12;
      if (kind === "silent") f.audio.fill(0, 36.7 * rate, 37.36 * rate);
      if (kind === "same number") for (const row of f.samples) row[12].text = " 5";
      if (kind === "quiet") f.audio.fill(0);
      if (kind === "seconds") last[4].timestamp[0]! -= .35;
      if (kind === "name") last[3].text = " There,";
      const { result, full } = await check(f, "en", kind === "error");
      expect(result, kind).toBe(full);
    }
  });

  it("cannot turn an unrelated jump or another language into a retry", async () => {
    for (const kind of ["old", "case", "punctuation", "grid", "other", "another", "current"]) {
      const f = fixture();
      if (kind === "old") f.broken[3].timestamp[1] = 29.78;
      if (kind === "case") f.broken[4].text = " them";
      if (kind === "punctuation") f.broken[3].text = " here!";
      if (kind === "grid") f.broken[4].timestamp = [49.56, 49.56];
      if (kind === "another") f.broken[2].timestamp = [29, 29];
      if (kind === "current") f.broken.splice(4, 1);
      const { result, full, read } = await check(f, kind === "other" ? "hi" : "en");
      expect(result, kind).toBe(full);
      expect(read).toHaveBeenCalledOnce();
    }
  });
});
