import { describe, expect, it } from "vitest";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

function readAddress(tokens: string[], change: Partial<LocalSpeechOutput> = {}) {
  const output: LocalSpeechOutput = {
    text: tokens.join(""),
    chunks: tokens.map((text, i) => ({ text, timestamp: [i * 0.25, (i + 1) * 0.25] })),
    ...change,
  };
  const before = structuredClone(output);
  const read = localSpeechSegments(output, 20);
  expect(output).toEqual(before);
  return read;
}

describe("faithful spacing in measured local captions", () => {
  it("keeps a dotted address together across the seven-token line break", () => {
    const rows = readAddress([" To", " upload", " a", " file,", " go", " to", " docs", ".example", ".org.", " Then", " copy."]);
    expect(rows.map(r => [r.text, r.start, r.end])).toEqual([
      ["To upload a file, go to", 0, 1.5],
      ["docs.example.org.", 1.5, 2.25],
      ["Then copy.", 2.25, 2.75],
    ]);
    expect(rows[1].words).toEqual([{ text: "docs.example.org.", start: 1.5, end: 2.25 }]);
  });

  it("honors exact joins with compound labels and trailing punctuation", () => {
    for (const suffix of [[".io"], [".co", ".uk,"], [".example.dev!"], [".studio", ".app?"]]) {
      const row = readAddress([" Visit", " my-site", ...suffix])[0];
      expect(row.text).toBe("Visit my-site" + suffix.join(""));
      expect(row.words).toHaveLength(2);
      expect(row.words?.[1].start).toBe(0.25);
      expect(row.end).toBe((suffix.length + 2) * 0.25);
    }
  });

  it("never infers attachment from the clock, a name or an uncertain transcript", () => {
    const cases: [string[], Partial<LocalSpeechOutput>][] = [
      [[" live", " .org"], {}],
      [[" live ", ".org"], {}],
      [[" live", ".org"], { text: " live .org" }],
      [[" live", ".org"], { phraseStarts: [0.25] }],
      [[" live", ".org"], { chunks: [
        { text: " live", timestamp: [0, 0.2] },
        { text: ".org", timestamp: [0.25, 0.5] },
      ] }],
      [[" Stop", ".Then"], {}],
      [[" End", "."], {}],
      [[" U", ".S."], {}],
      [[" item", ".12"], {}],
      [[" yes", "...maybe"], {}],
      [[" fine", ".net/path"], {}],
      [[" word!", ".net"], {}],
      [[" text", ".it next"], {}],
      [[" name", "." + "a".repeat(64)], {}],
    ];
    for (const [tokens, change] of cases)
      expect(readAddress(tokens, change).flatMap(r => r.words!).map(w => w.text)).toEqual(tokens.map(x => x.trim()));
  });
});
