import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import type { LocalSpeechOutput } from "./local-speech-segments";

type Recognize = Parameters<typeof transcribeWithSpeechConsensus>[2];
type Observe = NonNullable<Parameters<Recognize>[1]>;
type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Row = [string, number, number];

function transcript(input: Row[]) {
  const chunks: Chunk[] = input.map(([text, start, end]) => ({
    text,
    timestamp: [start, end],
  }));
  return { chunks, text: chunks.map(w => w.text).join("") };
}
function decoder() {
  const dictionary: string[] = [];
  function feed(
    observe: Observe | undefined,
    top: string,
    next = " x",
    gap = 5,
    third = " y",
    tail = 7
  ) {
    const from = dictionary.length;
    dictionary.push(top, next, third);
    const data = new Float32Array(dictionary.length).fill(-Infinity);
    data.set([0, -gap, -tail], from);
    observe?.([[]], { data });
    return dictionary[
      from + (data[from + 1] > 0 ? 1 : data[from + 2] > 0 ? 2 : 0)
    ];
  }
  return { feed, decode: (id: number) => dictionary[id] };
}
const audio = new Float32Array(4 * 16000);
async function article(
  word: string,
  options: {
    gap?: number;
    space?: number;
    alternate?: string;
    language?: string;
  } = {}
) {
  const first = transcript([
    [" Trova", 0, 0.4],
    [" un", 0.4, 0.51],
    [word, 0.51 + (options.space ?? 0), 0.98],
    [" idea.", 1, 1.48],
  ]);
  const snapshot = structuredClone(first);
  const { feed, decode } = decoder();
  const recognize = vi.fn<Recognize>(async (_, observe) => {
    for (const c of first.chunks)
      feed(
        observe,
        c.text,
        options.alternate ?? "'",
        c.text === word ? (options.gap ?? 0.5) : 5
      );
    return first;
  });
  const result = await transcribeWithSpeechConsensus(
    audio,
    options.language ?? "it",
    recognize,
    decode
  );
  expect(recognize).toHaveBeenCalledOnce();
  expect(first).toEqual(snapshot);
  return { first, result };
}
describe("Italian elision", () => {
  it.each([" ultima", " accuratissima", " espressiva", " ambiziosa"])(
    "merges only adjacent measured intervals for %s",
    async word => {
      const { result } = await article(word);
      expect(result.chunks).toHaveLength(3);
      expect(result.chunks![1]).toEqual({
        text: " un'" + word.trim(),
        timestamp: [0.4, 0.98],
      });
      expect(result.text).toBe(" Trova un'" + word.trim() + " idea.");
    }
  );
  it.each([
    " ultimo",
    " artista",
    " atleta",
    " allergico",
    " luminosa",
    " obiettivo",
    " interessante",
  ])("preserves %s", async word => {
    const { first, result } = await article(word);
    expect(result).toBe(first);
  });
  it.each([
    { gap: 0.8 },
    { space: 0.01 },
    { alternate: " in" },
    { language: "de" },
  ])("declines ambiguous evidence %#", async options => {
    const { first, result } = await article(" ultima", options);
    expect(result).toBe(first);
  });
});
async function question(
  options: {
    prefGap?: number;
    stemGap?: number;
    slowWrong?: boolean;
    confidence?: number;
    missingBoundary?: boolean;
    drift?: number;
    rejectAt?: number;
    shortGap?: number;
    nextWord?: string;
    firstWord?: string;
    after?: string;
    verb?: string;
  } = {}
) {
  const { feed, decode } = decoder();
  const head: Row[] = [
    [options.firstWord ?? " Non", 0, 0.18],
    [" capisco", 0.18, 0.6],
  ];
  const q: Row = [" chi", 0.6, 0.8];
  const last: Row = [options.nextWord ?? " partire.", 1.24, 2.1];
  const first = transcript([
    ...head,
    q,
    [options.verb ?? " preme", 0.8, 1.12],
    [" a", 1.12, 1.24],
    last,
  ]);
  const copy = structuredClone(first);
  let calls = 0;
  const recognize = vi.fn<Recognize>(async (samples, observe) => {
    calls++;
    if (options.rejectAt === calls) throw Error("optional read failed");
    if (calls === 2) {
      expect(observe).toBeUndefined();
      expect(samples.length).toBeGreaterThan(2.3 * 16000);
      return options.slowWrong
        ? first
        : transcript([...head, q, [" prema", 0.8, 1.24], last]);
    }
    for (const [w] of head) feed(observe, w);
    if (calls === 1) {
      feed(observe, q[0], " che", 0.9, " a", options.prefGap ?? 1.4);
      feed(observe, options.verb ?? " preme", " prem", options.stemGap ?? 0.6);
      feed(observe, " a");
      feed(observe, last[0]);
      return first;
    }
    expect(samples).toHaveLength(2.3 * 16000);
    const prep = feed(observe, " chi", " che", 1, " a", options.shortGap ?? 2);
    const wh = feed(observe, " chi", " che", options.confidence ?? 4);
    const stem = feed(observe, " preme", " prem", 0.7);
    const final = feed(observe, "a", "o", 4);
    const reading = transcript([
      ...head,
      [prep, 0.6, 0.7],
      [wh, 0.7, 0.8],
      [stem + final, 0.8, 1.24 + (options.drift ?? 0)],
      [options.after ?? last[0], 1.24, 2.1],
    ]);
    if (options.missingBoundary) reading.chunks[2].timestamp[1] = null;
    return reading;
  });
  const result = await transcribeWithSpeechConsensus(
    audio,
    "it",
    recognize,
    decode
  );
  expect(copy).toEqual(first);
  return { calls, first, result };
}
describe("short Italian indirect questions", () => {
  it("uses the corroborated internal boundary and keeps the original exterior clocks", async () => {
    const { result, calls } = await question();
    expect(calls).toBe(3);
    expect(result).toEqual(
      transcript([
        [" Non", 0, 0.18],
        [" capisco", 0.18, 0.6],
        [" a", 0.6, 0.7],
        [" chi", 0.7, 0.8],
        [" prema", 0.8, 1.24],
        [" partire.", 1.24, 2.1],
      ])
    );
  });
  it.each([
    { prefGap: 2.5 },
    { stemGap: 1.6 },
    { firstWord: " Io" },
    { nextWord: " casa." },
    { verb: " aveva" },
  ])(
    "does not re-decode an unrelated or confident phrase %#",
    async options => {
      const { calls, first, result } = await question(options);
      expect(calls).toBe(1);
      expect(result).toBe(first);
    }
  );
  it.each([
    { slowWrong: true },
    { confidence: 1 },
    { rejectAt: 2 },
    { rejectAt: 3 },
    { shortGap: 3 },
    { after: " partiremo." },
    { missingBoundary: true },
    { drift: 0.1 },
  ])(
    "keeps the first result on disagreement, missing timing, or failure %#",
    async options => {
      const { first, result } = await question(options);
      expect(result).toBe(first);
    }
  );
});
