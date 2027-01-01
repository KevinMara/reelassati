import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import type { VerifyPhrase } from "./local-speech-range";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const rate = 16000;
const original = new Float32Array(24 * rate);
const center = 12;
const chunk = (text: string, a: number, b: number): Chunk => ({
  text,
  timestamp: [a, b],
});
function transcript(chunks: Chunk[]) {
  return { text: chunks.map(c => c.text).join(""), chunks };
}
function pass(radius = 0) {
  const offset = radius ? center - radius : 0;
  const rows = [
    chunk(" Scegli", 8, 8.3), chunk(" da", 8.3, 8.5),
    chunk(" tre", 8.5, 8.8), chunk(" a", 8.8, 9.0),
    chunk(" sei", 9.0, 9.25), chunk(" esercizi.", 9.25, 10),
    chunk(" Oppure", 11.1, 11.5), chunk(" scegli", 11.5, 11.8),
    chunk(" da", 11.8, 12), chunk(" 7", 12, 12.4),
    ...(radius
      ? [chunk(" a", 12.4, 12.5), chunk(" 12", 12.5, 12.9)]
      : [chunk(".12,", 12.4, 12.9)]),
    chunk(" esercizi.", 13, 13.35),
  ];
  return transcript(rows.map(c =>
    chunk(c.text, c.timestamp[0]! - offset, c.timestamp[1]! - offset)
  ));
}
const recognize = async (samples: Float32Array) =>
  pass(samples === original ? 0 : samples.length / (2 * rate));

function run(
  get: (samples: Float32Array) => Promise<LocalSpeechOutput>,
  language = "it",
  audio = original
) {
  return transcribeWithSpeechConsensus(audio, language, get, () => "");
}

describe("Italian repeated-range recognition", () => {
  it("adds only the jointly measured connector and keeps every other boundary and punctuation", async () => {
    const calls = vi.fn(recognize);
    const result = await run(calls);
    expect(calls.mock.calls.map(([a]) => a.length / rate)).toEqual([24, 16, 20]);
    expect(calls.mock.calls.map(([a]) => a.byteOffset / (4 * rate))).toEqual([0, 4, 2]);
    expect(result.text).toBe(pass().text.replace("7.12", "7 a 12"));
    expect(result.chunks!.slice(0, 10)).toEqual(pass().chunks.slice(0, 10));
    expect(result.chunks!.slice(10)).toEqual([
      chunk(" a", 12.4, 12.5), chunk(" 12,", 12.5, 12.9),
      chunk(" esercizi.", 13, 13.35),
    ]);
    const words = localSpeechSegments(result, 24).flatMap(s => s.words ?? []);
    expect(words.find(w => w.start === 12.4)).toMatchObject({ text: "a", end: 12.5 });
  });

  it.each([
    [1, " alle"], [2, " un"], [3, " e"], [5, " parole."],
    [7, " calcola"], [8, " alle"], [9, " 72"], [9, " 07"],
    [10, ",12"], [10, ".00"], [10, ".125"], [10, ".12%"],
    [10, " .12"], [10, "/12"], [10, ".12.50"], [11, " euro."],
  ] as const)("leaves different syntax and ambiguous values alone (%i %s)", async (i, value) => {
    const words = pass().chunks;
    words[i].text = value;
    const source = transcript(words);
    const get = vi.fn(async () => source);
    expect(await run(get)).toBe(source);
    expect(get).toHaveBeenCalledOnce();
  });

  it("leaves other languages, short windows, long inputs and unaligned transcripts alone", async () => {
    for (const [language, duration] of [
      ["english", 24], ["fr", 24], ["it", 20], ["it", 31],
    ] as const) {
      const first = pass();
      const get = vi.fn(async () => first);
      expect(await run(get, language, new Float32Array(rate * duration))).toBe(first);
      expect(get).toHaveBeenCalledOnce();
    }
    const first = { ...pass(), text: "Missing chunks" };
    const get = vi.fn(async () => first);
    expect(await run(get)).toBe(first);
    expect(get).toHaveBeenCalledOnce();
  });

  it.each([
    [3, " con"], [8, " alle"], [9, " 9"], [10, " e"],
    [11, " 22"], [12, " secondi."],
  ] as const)("rejects conflicting second-pass text at %i", async (index, replacement) => {
    const first = pass();
    const other = pass(10).chunks;
    other[index].text = replacement;
    const get = vi.fn().mockResolvedValueOnce(first)
      .mockResolvedValueOnce(pass(8)).mockResolvedValueOnce(transcript(other));
    expect(await run(get, "Italian")).toBe(first);
    expect(get).toHaveBeenCalledTimes(3);
  });

  it("requires measured positions in both windows and rejects an ambiguous second split", async () => {
    for (const mutate of [
      (c: Chunk[]) => { c[10].timestamp[1] = c[11].timestamp[0] = 10.52; },
      (c: Chunk[]) => { c[9].timestamp[0] = 10.1; },
      (c: Chunk[]) => { c[11].timestamp[1] = null; },
      (c: Chunk[]) => { c[10].timestamp[0] = 10.44; },
    ]) {
      const other = pass(10);
      mutate(other.chunks);
      const first = pass();
      const get = vi.fn().mockResolvedValueOnce(first)
        .mockResolvedValueOnce(pass(8)).mockResolvedValueOnce(other);
      expect(await run(get)).toBe(first);
    }
  });

  describe("earlier fused counts in a series", () => {
    function series(radius = 0) {
      const t = radius ? center - radius : 0;
      const before = [
        chunk(" Scegli", 5 - t, 5.3 - t),
        chunk(" da", 5.3 - t, 5.5 - t),
        chunk(radius ? " una" : " un", 5.5 - t, 5.7 - t),
        chunk(radius ? " cinque" : " acinque,", 5.7 - t, 6.5 - t),
        chunk(" poi", 6.7 - t, 7 - t),
      ];
      const words = pass(radius).chunks;
      if (radius) for (const w of words) w.text = w.text.replace(".", "");
      return [...before, ...words];
    }
    function check(
      mutate: (rows: Chunk[], radius: number) => void = () => {},
      confirm: VerifyPhrase = async () => " da 1 a 5"
    ) {
      const views = [0, 8, 10].map(radius => {
        const words = series(radius);
        mutate(words, radius);
        return transcript(words);
      });
      const get = vi.fn().mockResolvedValueOnce(views[0])
        .mockResolvedValueOnce(views[1]).mockResolvedValueOnce(views[2]);
      const verify = vi.fn(confirm);
      return transcribeWithSpeechConsensus(original, "it", get, () => "", verify)
        .then(result => ({ result, verify, views }));
    }
    const support = { start: 5.1, join: 5.7, end: 7, low: 1, high: 5, before: "scegli", after: "poi" };
    async function withCaption(evidence = [support], response = "da 1 a 5", near = "da una 5") {
      const views = [0, 8, 10].map(radius => transcript(series(radius)));
      const get = vi.fn().mockResolvedValueOnce(views[0])
        .mockResolvedValueOnce(views[1]).mockResolvedValueOnce(views[2]);
      const verify = vi.fn<VerifyPhrase>().mockResolvedValueOnce(near).mockResolvedValueOnce(response);
      const result = await transcribeWithSpeechConsensus(original, "it", get, () => "", verify, evidence);
      return { result, verify, views };
    }
    it("allows only a fresh acoustic confirmation using another measured range and the original clocks", async () => {
      const { result, verify, views } = await withCaption();
      expect(verify).toHaveBeenCalledTimes(2);
      const [crop, context] = verify.mock.calls[1];
      expect(context).toBe(" da 7 a 12");
      expect(crop.byteOffset / (4 * rate)).toBeCloseTo(5.3);
      expect(crop.length / rate).toBeCloseTo(1.4);
      expect(result.text).toBe(views[0].text.replace("un acinque", "1 a 5").replace("7.12", "7 a 12"));
      expect(result.chunks!.slice(2, 4)).toEqual([
        chunk(" 1", 5.5, 5.7), chunk(" a 5,", 5.7, 6.5),
      ]);
      expect(views[0].chunks[3].text).toBe(" acinque,");
    });
    it("requires a single matching visual change together with both surrounding words and both numbers", async () => {
      for (const evidence of [
        [], [support, support], ...[
          { low: 2 }, { high: 8 }, { start: 5.4 }, { end: 6.6 }, { join: 5.8 },
          { before: "parla" }, { after: "forse" },
        ].map(value => [{ ...support, ...value }]),
      ]) {
        const { result, verify, views } = await withCaption(evidence);
        expect(verify).toHaveBeenCalledOnce();
        expect(result.text).toBe(views[0].text.replace("7.12", "7 a 12"));
      }
    });
    it("cannot supply digits, a negation, or a connector from a picture when the sound disagrees", async () => {
      for (const first of ["da una 4", "da una 5.1", "non da una 5", "da uno a 5", "da due 5"]) {
        const { result, verify } = await withCaption(undefined, undefined, first);
        expect(verify).toHaveBeenCalledOnce();
        expect(result.text).toContain("un acinque");
      }
      for (const answer of ["da 1 a 4", "non da 1 a 5", "da 1.5", "da una 5", "da 1 a 5 e"]) {
        const { result, verify } = await withCaption(undefined, answer);
        expect(verify).toHaveBeenCalledTimes(2);
        expect(result.text).toContain("un acinque");
      }
    });
    it("keeps the original units and accepts only a different local context", async () => {
      const { result, verify, views } = await check();
      expect(verify).toHaveBeenCalledOnce();
      const [crop, context] = verify.mock.calls[0];
      expect(crop.byteOffset / (4 * rate)).toBeCloseTo(5.28);
      expect(crop.length / rate).toBeCloseTo(1.38);
      expect(context).toContain("da 7 a 12");
      expect(context).not.toContain("1 a 5");
      expect(result.text).toBe(views[0].text.replace("un acinque", "1 a 5").replace("7.12", "7 a 12"));
      expect(result.chunks!.slice(2, 4)).toEqual([
        chunk(" 1", 5.5, 5.7), chunk(" a 5,", 5.7, 6.5),
      ]);
      expect(views[0].chunks[3].text).toBe(" acinque,");
    });
    it.each([
      [0, 3, " acquisto,"], [0, 3, " acinque"], [0, 0, " Parti"],
      [8, 2, " un"], [8, 3, " tre"], [10, 4, " dopo"],
      [10, 1, " per"], [8, 13, " alle"],
    ] as const)("rejects an article, different reading or context (%s %s %s)", async (radius, i, replacement) => {
      const { result, verify } = await check((words, at) => {
        if (at === radius) words[i].text = replacement;
      });
      expect(verify).not.toHaveBeenCalled();
      expect(result.text).not.toContain("1 a 5");
    });
    it("keeps the independent later range when crop clocks or confirmation fail", async () => {
      const badClock = await check((words, radius) => {
        if (radius === 10) words[3].timestamp[1] = 4;
      });
      expect(badClock.verify).not.toHaveBeenCalled();
      for (const verify of [
        async () => "da una cinque", async () => "da 1 a 6",
        async () => { throw new Error("local model unavailable"); },
      ]) {
        const { result, views } = await check(undefined, verify);
        expect(result.text).toBe(views[0].text.replace("7.12", "7 a 12"));
      }
    });
  });
  it("retains the first result on optional failure and surfaces an initial failure", async () => {
    const first = pass();
    const get = vi.fn().mockResolvedValueOnce(first).mockRejectedValue(new Error("not available"));
    expect(await run(get)).toBe(first);
    await expect(run(get)).rejects.toThrow("not available");
  });
});

describe("an echoed decimal in an increasing series", () => {
  const movie = new Float32Array(26 * rate);
  const numberStart = 15;
  function view(radius: number) {
    const from = radius ? numberStart - radius : 0;
    const words = [
      chunk(" Conti", 10, 10.2), chunk(" da", 10.2, 10.4),
      chunk(" tre", 10.4, 10.8), chunk(" a", 10.8, 11),
      chunk(" sei", 11, 11.2), chunk(" poi", 11.2, 11.4),
      chunk(" cambi.", 11.4, 12), chunk(" Se", 14.2, 14.4),
      chunk(" conti", 14.4, 14.7), chunk(" da", 14.7, 15),
      chunk(" 8", 15, 15.4),
      ...(radius > 8 ? [chunk(" a", 15.4, 15.5), chunk(" 16", 15.5, 15.9)]
        : [chunk(".16", 15.4, 15.9)]),
      chunk(" poi", 15.9, 16.3), chunk(" aspetti.", 16.3, 16.8),
    ];
    return words.map(w => chunk(w.text, w.timestamp[0]! - from, w.timestamp[1]! - from));
  }
  async function check(options: {
    margin?: number; punctuation?: string; reject?: boolean;
    mutate?: (words: Chunk[], radius: number) => void;
  } = {}) {
    const token: string[] = [];
    const passes = [0, 8, 10, 13];
    const views = passes.map(r => {
      const row = view(r);
      options.mutate?.(row, r);
      return transcript(row);
    });
    let count = 0;
    const ask = vi.fn<Parameters<typeof transcribeWithSpeechConsensus>[2]>(
      async (_, observe) => {
        if (count === 3 && options.reject) throw Error("offline");
        const item = views[count++];
        if (observe) for (const word of item.chunks.flatMap(c =>
          c.text === ".16" ? [".", "16"] : [c.text])) {
          token[0] = word;
          token[1] = options.punctuation ?? "-";
          observe([[]], { data: new Float32Array([word === "." ? options.margin ?? .2 : 2, 0, -4]) });
        }
        return item;
      }
    );
    const value = await transcribeWithSpeechConsensus(movie, "it", ask, id => token[id]);
    return { ask, value, first: views[0] };
  }
  it("only counts two independent matching connector clocks, never either appearance of the dot", async () => {
    const { ask, value, first } = await check();
    expect(value.text).toBe(first.text.replace("8.16", "8 a 16"));
    expect(ask.mock.calls.map(([clip]) => [clip.byteOffset / 4 / rate, clip.length / rate])).toEqual([
      [0, 26], [7, 16], [5, 20], [2, 24],
    ]);
    expect(value.chunks!.slice(10, 13)).toEqual([
      chunk(" 8", 15, 15.4), chunk(" a", 15.4, 15.5), chunk(" 16", 15.5, 15.9),
    ]);
  });
  it("requires a real punctuation near-tie in the original", async () => {
    for (const options of [{ margin: 1 }, { margin: 0 }, { punctuation: "," }, { punctuation: ":" }]) {
      const { ask, value, first } = await check(options);
      expect(value).toBe(first);
      expect(ask).toHaveBeenCalledTimes(2);
    }
  });
  it("keeps a genuine unit, negation, time or further decimal bound intact", async () => {
    for (const term of [" euro", " chilometri", " metri", " ore", " anni", " a", " per"]) {
      const { value, first } = await check({ mutate: (row, r) => {
        row[5].text = row[r > 8 ? 13 : 12].text = term;
      } });
      expect(value).toBe(first);
    }
    for (const word of [" non", " mai", " meno", " senza", " virgola", " punto"]) {
      const { value, first } = await check({ mutate: row => { row[7].text = word; } });
      expect(value).toBe(first);
    }
  });
  it("rejects a changed earlier range, another value, disagreement, clock drift or unavailable evidence", async () => {
    for (const mutate of [
      (row: Chunk[], r: number) => { if (r === 8) row[11].text = ".17"; },
      (row: Chunk[], r: number) => { if (r === 8) row[11].text = " e"; },
      (row: Chunk[], r: number) => { if (r === 10) row[4].text = " sette"; },
      (row: Chunk[], r: number) => { if (r === 13) row[12].text = " 18"; },
      (row: Chunk[], r: number) => { if (r === 13) row[11].timestamp[1] = row[12].timestamp[0] = 13.52; },
      (row: Chunk[], r: number) => { if (r === 13) row[12].timestamp[1] = null; },
    ]) {
      const { value, first } = await check({ mutate });
      expect(value).toBe(first);
    }
    const { value, first } = await check({ reject: true });
    expect(value).toBe(first);
  });
});
