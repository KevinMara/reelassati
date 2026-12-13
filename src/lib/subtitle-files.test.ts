import { expect, it, vi } from "vitest";
import {
  exportSrt,
  parseCaptionFile,
  parseSubtitleFile,
} from "./subtitle-files";

it("imports SRT timings and multiline Unicode and roundtrips editable captions", () => {
  const source =
    "1\r\n00:00:01,250 --> 00:00:03,750\r\nCiao, perché?\r\nA second line 🎬\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,200\r\nDone";
  const imported = parseSubtitleFile(source);
  expect(imported.segments[0]).toMatchObject({
    start: 1.25,
    end: 3.75,
    text: "Ciao, perché?\nA second line 🎬",
  });
  expect(
    parseSubtitleFile(exportSrt(imported.segments)).segments.map(
      ({ start, end, text }) => ({ start, end, text })
    )
  ).toEqual(
    imported.segments.map(({ start, end, text }) => ({ start, end, text }))
  );
});
it("imports WebVTT with identifiers, cue settings and markup; reports invalid and clipped cues", () => {
  const input =
    "WEBVTT\n\nNOTE author comment\nignored\n\nintro\n00:01.000 --> 00:03.000 align:start\n<v Narrator><b>Welcome</b> &amp; enjoy\n\nbad\n00:61.000 --> 00:62.000\nInvalid minutes\n\nlast\n00:04.000 --> 00:08.000\nEnding";
  const result = parseSubtitleFile(input, 6);
  expect(result).toMatchObject({ skipped: 1, clipped: 1 });
  expect(result.segments[0].text).toBe("Welcome & enjoy");
  expect(result.segments[1]).toMatchObject({ start: 4, end: 6 });
});
it("rejects empty files and avoids exporting reversed or out-of-range cues", () => {
  expect(() => parseSubtitleFile("garbage")).toThrow("No usable captions");
  expect(
    exportSrt(
      [
        { id: "bad", start: 2, end: 1, text: "No" },
        { id: "good", start: 1, end: 4, text: "Yes" },
      ],
      3
    )
  ).toBe("1\n00:00:01,000 --> 00:00:03,000\nYes\n");
});

const timed = [
  "1\n00:00:00,015 --> 00:00:00,226\nÈ",
  "2\n00:00:00,226 --> 00:00:00,840\nun’ottima",
  "3\n00:00:01,309 --> 00:00:02,095\nidea!",
].join("\n\n");

it("keeps all caption text and times without a browser word segmenter", () => {
  vi.stubGlobal("Intl", Object.create(Intl, { Segmenter: { value: undefined } }));
  try {
    const parsed = parseCaptionFile(timed);
    expect(exportSrt(parsed.segments)).toBe(timed + "\n");
    expect(parsed.segments.every(s => !s.words)).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  timed,
  "WEBVTT\n\n" + timed.replaceAll(",", ".").replace("È", "<i>È</i>"),
])(
  "retains explicit single-word clocks, punctuation and gaps on caption import",
  input => {
    const { segments } = parseCaptionFile(input, 2.095);
    expect(segments.map(s => s.words)).toEqual([
      [{ text: "È", start: 0.015, end: 0.226 }],
      [{ text: "un’ottima", start: 0.226, end: 0.84 }],
      [{ text: "idea!", start: 1.309, end: 2.095 }],
    ]);
    expect(
      parseCaptionFile(exportSrt(segments)).segments.map(s => s.words)
    ).toEqual(segments.map(s => s.words));
    // The text-only dialogue reader and clipping use this shared parser.
    expect(parseSubtitleFile(input).segments.every(s => !s.words)).toBe(true);
  }
);

it.each([
  timed.replace("idea!", "bella idea!"),
  timed.replace("idea!", "bella\nidea!"),
  timed.replace("idea!", "bella/idea!"),
  timed.replace("idea!", "…"),
  timed.replace("idea!", "ide\uFFFD"),
  timed.replace("01,309", "00,839"),
  timed.replace("01,309", "02,095"),
  timed + "\n\ninvalid",
])(
  "does not promote a mixed, overlapping, incomplete or malformed file",
  input => {
    const result = parseCaptionFile(input);
    expect(result.segments.every(s => !s.words)).toBe(true);
    expect(exportSrt(result.segments)).toBe(
      exportSrt(parseSubtitleFile(input).segments)
    );
  }
);

it("preserves clipping reports and size limits without inventing word ends", () => {
  const parsed = parseCaptionFile(timed, 1.5);
  expect(parsed.clipped).toBe(1);
  expect(parsed.segments[2].end).toBe(1.5);
  expect(parsed.segments.every(s => !s.words)).toBe(true);
  expect(() => parseCaptionFile(" ".repeat(2_000_001))).toThrow("2 MB");
  expect(() => parseCaptionFile((timed + "\n\n").repeat(3334))).toThrow(
    "10,000"
  );
});
