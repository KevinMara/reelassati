import { expect, it, vi } from "vitest";
import {
  confirmRepeatedSpeech,
  transcriptionWitnesses,
} from "./local-speech-refrain";
import type { LocalSpeechOutput } from "./local-speech-segments";
import type { SourceReview } from "@contracts/source-review";

type Words = NonNullable<LocalSpeechOutput["chunks"]>;
function phrase(start: number, word: string, leading = false): Words {
  return [
    ...(leading
      ? [{ text: " e", timestamp: [start - 0.18, start] as [number, number] }]
      : []),
    { text: " Se", timestamp: [start, start + 0.12] },
    { text: " ne", timestamp: [start + 0.12, start + 0.24] },
    { text: " " + word, timestamp: [start + 0.24, start + 0.6] },
    { text: " da", timestamp: [start + 0.6, start + 0.74] },
    { text: " tre.", timestamp: [start + 0.74, start + 1] },
  ];
}
function output(chunks: Words) {
  return { text: chunks.map(w => w.text).join(""), chunks };
}
function fixture() {
  const starts = [1, 4, 7],
    audio = new Float32Array(10 * 16000);
  const original = output(starts.flatMap(t => phrase(t, "vieni")));
  const witnesses = starts.map((start, i) => ({
    start,
    end: start + 1,
    region: "sub",
    text: (i === 2 ? "E " : "") + "Se ne indovini da",
  }));
  const pair = output(
    phrase(0.18, "indovini").concat(phrase(3.18, "indovini"))
  );
  const end = output(phrase(0.18, "dovini", true));
  const read = vi.fn().mockResolvedValueOnce(pair).mockResolvedValueOnce(end);
  const run = (language = "it") =>
    confirmRepeatedSpeech(original, audio, language, witnesses, read);
  return { run, audio, original, witnesses, pair, end, read };
}
it("uses independent acoustic readings of an aligned refrain without moving the cuts", async () => {
  const f = fixture(),
    actual = await f.run();
  expect(actual.text.match(/indovini/g)).toHaveLength(3);
  expect(f.read.mock.calls.map(args => [args.length, args[0].length])).toEqual([
    [1, 97600],
    [1, 50880],
  ]);
  expect(actual.chunks?.map(w => w.timestamp)).toEqual(
    f.original.chunks.map(w => w.timestamp)
  );
  expect(f.original.text.match(/vieni/g)).toHaveLength(3);
});
it("only recovers an omitted conjunction at a confirmed boundary", async () => {
  const f = fixture();
  f.original.chunks[9].timestamp[1] = 6.82;
  const result = await f.run();
  expect(result.chunks?.[10]).toEqual({
    text: " E se",
    timestamp: [6.82, 7.12],
  });
  expect(result.chunks?.[11]).toEqual(f.original.chunks[11]);
});
it("cannot use a subtitle as a prompt or replace a competing reading", async () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => {
      f.witnesses[1].region = "title";
    },
    (f: ReturnType<typeof fixture>) => {
      f.witnesses[0].text = "Non puoi indovini da";
    },
    (f: ReturnType<typeof fixture>) => {
      f.witnesses.push(f.witnesses[1]);
    },
    (f: ReturnType<typeof fixture>) => {
      f.witnesses[0].text = "Se ne 123456 da";
    },
    (f: ReturnType<typeof fixture>) => {
      f.witnesses[1].start += 0.7;
    },
  ]) {
    const f = fixture();
    mutate(f);
    expect(await f.run()).toBe(f.original);
    expect(f.read).not.toHaveBeenCalled();
  }
  const f = fixture();
  expect(await f.run("en")).toBe(f.original);
  expect(f.read).not.toHaveBeenCalled();
});
it("preserves the first transcript if any confirmation fails", async () => {
  for (const failure of ["disagree", "clock", "tail", "decoder"]) {
    const f = fixture();
    if (failure === "disagree") f.pair.chunks[2].text = " vieni";
    if (failure === "clock") f.pair.chunks[7].timestamp[0]! += 0.11;
    if (failure === "tail") f.end.chunks[3].text = " vicini";
    if (failure === "decoder")
      f.read.mockReset().mockRejectedValue(new Error("unavailable"));
    f.pair.text = output(f.pair.chunks).text;
    f.end.text = output(f.end.chunks).text;
    expect(await f.run()).toBe(f.original);
  }
});
it("only passes high-confidence reviewed subtitles within the named text region", () => {
  const region = {
    id: "sub",
    kind: "text" as const,
    start: 0,
    end: 10,
    confidence: 0.9,
    rect: { x: 0.1, y: 0.6, width: 0.8, height: 0.1 },
  };
  const line = {
    id: "a",
    regionId: "sub",
    text: "test",
    start: 1,
    end: 2,
    confidence: 0.9,
  };
  const review: SourceReview = {
    assetId: "a",
    reviewedAt: "",
    summary: "",
    moments: [],
    audio: "present",
    audioNote: "",
    captions: "present",
    captionNote: "",
    visualProtection: {
      version: 1,
      sourceDuration: 10,
      coverage: "complete",
      reviewedRanges: [],
      regions: [region],
      observedText: [
        line,
        { ...line, confidence: 0.2 },
        { ...line, regionId: "x" },
        { ...line, start: 9, end: 11 },
      ],
    },
  };
  expect(transcriptionWitnesses(review)).toEqual([
    { start: 1, end: 2, region: "sub", text: "test" },
  ]);
  expect(transcriptionWitnesses({ ...review, captions: "unknown" })).toEqual(
    []
  );
});
