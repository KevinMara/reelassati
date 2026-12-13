import { describe, expect, it, vi } from "vitest";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";

type Recognize = Parameters<typeof transcribeWithSpeechConsensus>[2];
const source = new Float32Array(16_000 * 4);
source[2] = 1;
const tokens = [
  " slight",
  " it",
  " Light",
  " It",
  " me",
  " 22",
  "slight",
  " .",
];
const decode = (id: number) => tokens[id];
const base: LocalSpeechOutput = {
  text: " Can you see slight flickering now?",
  chunks: [
    { text: " Can", timestamp: [0.1, 0.5] },
    { text: " you", timestamp: [0.5, 0.8] },
    { text: " see", timestamp: [0.8, 1] },
    { text: " slight", timestamp: [1, 1.55] },
    { text: " flickering", timestamp: [1.55, 2.1] },
    { text: " now?", timestamp: [2.1, 2.5] },
  ],
};
function split(rate: number, when = 1.21) {
  const chunks = structuredClone(base.chunks!);
  chunks.splice(
    3,
    1,
    { text: " its", timestamp: [1, when] },
    { text: " light", timestamp: [when, 1.55] }
  );
  for (const word of chunks)
    word.timestamp = [word.timestamp[0]! / rate, word.timestamp[1]! / rate];
  return { text: chunks.map(c => c.text).join(""), chunks };
}
function run(
  options: {
    audio?: Float32Array;
    language?: string;
    first?: LocalSpeechOutput;
    second?: LocalSpeechOutput;
    final?: LocalSpeechOutput;
    lead?: number;
    winner?: number;
    alternate?: number;
    twice?: boolean;
    reject?: boolean;
  } = {}
) {
  const views: Float32Array[] = [];
  const recognize = vi.fn<Recognize>(async (audio, observe) => {
    views.push(audio);
    if (views.length === 1) {
      const logits = { data: new Float32Array(tokens.length).fill(-100) };
      logits.data[options.winner ?? 0] = options.lead ?? 0.1;
      logits.data[options.alternate ?? 1] = 0;
      if (observe) {
        const snapshot = structuredClone(logits);
        expect(observe([[]], logits)).toBe(logits);
        expect(logits).toEqual(snapshot);
        if (options.twice) observe([[]], logits);
      }
      return options.first ?? base;
    }
    if (options.reject) throw new Error("Unusable second view");
    expect(observe).toBeUndefined();
    return views.length === 2
      ? (options.second ?? split(0.95))
      : (options.final ?? split(0.9, 1.23));
  });
  return transcribeWithSpeechConsensus(
    options.audio ?? source,
    options.language ?? "en",
    recognize,
    decode
  ).then(output => ({ output, views }));
}
describe("Whisper isolated word split", () => {
  it("uses corroborated words and maps only the measured internal boundary back to source seconds", async () => {
    const snapshot = structuredClone(base);
    const { output, views } = await run();
    expect(views.map(v => v.length)).toEqual([64000, 67368, 71111]);
    expect(views[1][2]).toBeCloseTo(0.9);
    expect(output.text).toBe(" Can you see its light flickering now?");
    expect(output.chunks!.slice(0, 3)).toEqual(base.chunks!.slice(0, 3));
    expect(output.chunks!.slice(5)).toEqual(base.chunks!.slice(4));
    expect(output.chunks![3].timestamp[0]).toBe(1);
    expect(output.chunks![4].timestamp[1]).toBe(1.55);
    expect(output.chunks![3].timestamp[1]).toBeCloseTo(1.21);
    expect(output.chunks![4].timestamp[0]).toEqual(
      output.chunks![3].timestamp[1]
    );
    expect(
      localSpeechSegments(output, 4)
        .flatMap(s => s.words)
        .map(w => w!.text)
        .join(" ")
    ).toBe(output.text.trim());
    expect(base).toEqual(snapshot);
    expect(source[2]).toBe(1);
  });
  it.each([
    { language: "it" },
    { audio: new Float32Array(27 * 16_000 + 1) },
    { twice: true },
    { lead: 1.2 },
    { winner: 2 },
    { alternate: 3 },
    { alternate: 5 },
    { winner: 6 },
    { alternate: 7 },
    { first: { text: " unaligned words" } },
  ])(
    "keeps a single pass without an isolated near-tie (case %#)",
    async options => {
      const { output, views } = await run(options);
      expect(views).toHaveLength(1);
      expect(output).toBe(options.first ?? base);
    }
  );
  it("avoids guessing which occurrence was disputed", async () => {
    const first = structuredClone(base);
    first.chunks![1].text = " slight";
    first.text = first.chunks!.map(c => c.text).join("");
    const { output, views } = await run({ first });
    expect(views).toHaveLength(1);
    expect(output).toBe(first);
  });
  it("never rescues an actual recognition failure by invoking a fallback", async () => {
    const fail = vi.fn().mockRejectedValue(new Error("first failed"));
    await expect(
      transcribeWithSpeechConsensus(source, "en", fail, decode)
    ).rejects.toThrow("first failed");
    expect(fail).toHaveBeenCalledOnce();
  });
  it.each([
    { second: base },
    { final: base },
    { final: split(0.9, 1.4) },
    { second: split(0.95, 1.01) },
    { alternate: 4 },
    { reject: true },
    { second: { text: " unaligned alternative" } },
  ])(
    "keeps the original on disagreement, missing timing or optional failure (case %#)",
    async options => {
      expect((await run(options)).output).toBe(base);
    }
  );
  it.each([
    [0, " Could"],
    [3, " Its"],
    [3, " a"],
    [4, " slight"],
    [4, " light."],
    [4, " catch"],
  ] as const)(
    "rejects an unrelated change at %i to %s",
    async (index, text) => {
      const second = split(0.95);
      second.chunks[index].text = text;
      second.text = second.chunks.map(c => c.text).join("");
      expect((await run({ second })).output).toBe(base);
    }
  );
  it("rejects two agreeing strings if timestamps disagree with the original", async () => {
    const final = split(0.9);
    final.chunks[4].timestamp[1] = 2.15;
    expect((await run({ final })).output).toBe(base);
  });
});
