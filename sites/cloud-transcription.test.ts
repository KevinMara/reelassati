import { describe, expect, it } from "vitest";
import { cloudTranscript, transcriptionLanguage } from "./cloud-transcription";

describe("language hints for paid speech", () => {
  it.each([
    ["ENG", "en"],
    ["English", "en"],
    ["en-US", "en"],
    ["ITA", "it"],
    ["Italiano", "it"],
    ["it-IT", "it"],
    ["中文", "zh"],
    ["zh-Hant-TW", "zh"],
    ["deu", "de"],
    ["fr", "fr"],
    ["ja", "ja"],
  ])("normalizes %s without changing languages", (raw, expected) => {
    expect(transcriptionLanguage(raw)).toBe(expected);
  });

  it("omits auto-detection and rejects unsupported request syntax", () => {
    for (const raw of ["", "auto", "Auto-detect", undefined])
      expect(transcriptionLanguage(raw)).toBeUndefined();
    for (const raw of ["not-a-language", "zzz", 42, true, []])
      expect(transcriptionLanguage(raw)).toBeNull();
  });
});

describe("paid source transcript coverage", () => {
  const words = [
    { word: "No", start: 0.25, end: 0.53, speaker_label: "one" },
    { word: "exit", start: 0.63, end: 1.08, speaker_label: "one" },
  ];
  const text = "No exit.";
  it("binds a reply to the requested language only when the reply reports one", () => {
    for (const label of ["it", "ita", "Italian"]) {
      expect(
        cloudTranscript({ text, words, language_code: label }, 2, 0, "en").error
      ).toMatch(/language/);
      expect(
        cloudTranscript({ text, words, language: label }, 2, 0).segments
      ).toHaveLength(1);
    }
    for (const language of [undefined, "eng", "en-US", "English"]) {
      const result = cloudTranscript({ text, words, language }, 2, 600, "en");
      expect(result.segments).toMatchObject([
        {
          speaker: "one",
          start: 600.25,
          end: 601.08,
          words: [
            { text: "No", start: 600.25 },
            { text: "exit", end: 601.08 },
          ],
        },
      ]);
    }
  });

  it("uses a measured segment without word highlighting when words are incomplete", () => {
    const result = cloudTranscript(
      {
        text,
        words: words.slice(1),
        segments: [{ text, start: 0.1, end: 1.4 }],
      },
      2,
      0
    );
    expect(result.segments).toMatchObject([{ text, start: 0.1, end: 1.4 }]);
    expect(result.segments![0].words).toBeUndefined();
  });

  it("recovers complete measured words instead of a partial or out-of-range segment", () => {
    const segments = [{ text: "exit", start: 2, end: 5 }];
    const result = cloudTranscript({ text, words, segments }, 2, 600);
    expect(result.segments).toMatchObject([
      { text: "No exit", start: 600.25, end: 601.08 },
    ]);
    expect(segments).toHaveLength(1);
  });

  it("never fills a whole recording or a tenth of a second with missing timing", () => {
    for (const result of [
      { text },
      { text, segments: [{ text, start: 4, end: 5 }] },
      { text, segments: [{ text, start: 0, end: 0 }] },
      { text, words: words.slice(1) },
      { text, words: [{ ...words[0], start: -1 }, words[1]] },
      { text, words: [words[0], { ...words[1], end: 42 }] },
    ])
      expect(cloudTranscript(result, 2, 0).error).toMatch(/timing/);
    expect(
      cloudTranscript({ text: "", words: [], language: "it" }, 2, 0, "en")
        .segments
    ).toEqual([]);
  });
});

describe("paid language and numeric detail", () => {
  const receive = (text: string, values: string[]) =>
    cloudTranscript(
      {
        text,
        words: values.map((word, i) => ({
          word,
          start: i * 0.2,
          end: i * 0.2 + 0.15,
        })),
      },
      4,
      0
    );

  it.each([
    ["3.2", "32"],
    ["3,2", "32"],
    ["٣٫٢", "٣٢"],
    ["۲٬۰۰۰", "۲۰۰۰"],
    [".5", "5"],
    ["3.2", "3,2"],
    ["दिन", "दीन"],
    ["किताब", "कताब"],
    ["عَلَم", "عِلْم"],
    ["كُتُب", "كتب"],
    ["क़", "क"],
  ])("rejects a changed measured reading of %s as %s", (text, changed) => {
    expect(receive(text, [changed]).error).toMatch(/timing/);
    expect(
      cloudTranscript(
        { text, segments: [{ text: changed, start: 0.1, end: 1 }] },
        2,
        0
      ).error
    ).toMatch(/timing/);
  });

  it.each([
    [".5 kg", [".", "5", "kg"]],
    ["۱۲٫۵", ["۱۲", "٫", "۵"]],
    ["3.2 kg", ["3", ".", "2", "kg"]],
    ["٣٫٢", ["٣٫", "٢"]],
    ["Il totale è 3,2.", ["il", "totale", "e\u0300", "3", ",2"]],
    ["章節３．２", ["章", "節", "3.2"]],
    ["किताब", ["क", "ि", "ता", "ब"]],
    ["عَلَم", ["عَ", "لَ", "م"]],
    ["CAFÉ!", ["ca", "fe", "\u0301"]],
    ["読めます。", ["読", "め", "ます"]],
  ] as const)(
    "accepts canonical spelling and measured subwords for %s",
    (text, words) => {
      const checked = receive(text, [...words]);
      expect(checked.error).toBeUndefined();
      expect(checked.segments).toHaveLength(1);
    }
  );

  it.each([
    ["3.2", "32"],
    [".5", "5"],
    ["दिन", "दीन"],
  ])(
    "keeps the measured segment %s without highlighting conflicting words",
    (text, word) => {
      const checked = cloudTranscript(
        {
          text,
          segments: [{ start: 0, end: 1.5, text }],
          words: [{ word, start: 0.1, end: 0.8 }],
        },
        2,
        0
      );
      expect(checked.segments).toMatchObject([{ start: 0, end: 1.5, text }]);
      expect(checked.segments![0].words).toBeUndefined();
    }
  );
});
