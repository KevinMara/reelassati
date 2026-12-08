import { describe, expect, it } from "vitest";
import {
  measureSpeechCutBoundaries,
  parseSpeechCutBoundaries,
  verifiedSpeechCutBoundaries,
  waveformAlignedSpeechCaptions,
} from "./speech-cut-boundaries";
import type { EditProject } from "./workspace";

describe("speech trim boundaries from decoded source audio", () => {
  const words = [
    { text: "Hello", start: 1, end: 2 },
    { text: "world.", start: 2, end: 2.5 },
  ];
  const peaks = new Float32Array(400);
  peaks.fill(0.25, 173, 261);
  const waveform = { duration: 4, peaks };

  it("finds quiet handles even when the saved transcript begins in silence or ends before release", () => {
    expect(measureSpeechCutBoundaries("media", words, waveform)).toEqual([
      { assetId: "media", wordStart: 1, wordEnd: 2, cutIn: 1.67 },
      { assetId: "media", wordStart: 2, wordEnd: 2.5, cutOut: 2.67 },
    ]);
  });
  it("keeps the original timing when a sound bed masks silence, a click is isolated, or another word starts", () => {
    expect(
      measureSpeechCutBoundaries("media", words, {
        ...waveform,
        peaks: new Float32Array(400).fill(0.08),
      })
    ).toEqual([]);
    const click = new Float32Array(400);
    click[190] = 0.9;
    expect(
      measureSpeechCutBoundaries("media", words, { ...waveform, peaks: click })
    ).toEqual([]);
    const next = [...words, { text: "Again.", start: 2.52, end: 2.62 }];
    expect(
      measureSpeechCutBoundaries("media", next, waveform).some(
        h => h.wordEnd === 2.5
      )
    ).toBe(false);
  });
  it("binds client observations to the original source words and bounds their proposed extension", () => {
    const project = {
      sourceSpeech: [{ assetId: "media", segments: [{ words }] }],
    } as EditProject;
    const valid = { assetId: "media", wordStart: 1, wordEnd: 2, cutIn: 1.67 };
    const supplied = parseSpeechCutBoundaries([
      valid,
      { ...valid, assetId: "unrelated" },
      { ...valid, wordStart: 0 },
      { ...valid, cutIn: 2.2 },
      { ...valid, cutIn: undefined, cutOut: 9 },
    ]);
    expect(verifiedSpeechCutBoundaries(project, supplied)).toEqual([valid]);
  });
  it("keeps explicitly wider display times, unmatched dialogue and the next caption's interval", () => {
    const cue = { id: "voice", text: "Hello world.", start: 1, end: 2.5, words };
    const explicit = { ...cue, start: 0.6, end: 2.9 };
    const mismatch = { ...cue, text: "An authored substitution" };
    expect(waveformAlignedSpeechCaptions("media", [explicit], waveform)).toEqual([explicit]);
    expect(waveformAlignedSpeechCaptions("media", [mismatch], waveform)).toEqual([mismatch]);
    const other = { id: "other", start: 2.6, end: 3, text: "Independent caption" };
    const aligned = waveformAlignedSpeechCaptions("media", [cue, other], waveform);
    expect(aligned[0]).toMatchObject({ start: 1.67, end: 2.6 });
    expect(aligned[0].words?.at(-1)?.end).toBe(2.6);
    expect(aligned[1]).toEqual(other);
    expect(cue.words).toEqual([{ text: "Hello", start: 1, end: 2 }, { text: "world.", start: 2, end: 2.5 }]);
  });

  it("introduces a spoken correction on its measured onset and retains the preceding word release", () => {
    const words = [
      { text: "Friday", start: 3.18, end: 3.54 },
      { text: "at", start: 3.54, end: 3.88 },
      { text: "4,", start: 3.88, end: 4.14 },
      { text: "wait,", start: 4.64, end: 4.98 },
      { text: "wrong", start: 5.38, end: 5.7 },
      { text: "day.", start: 5.7, end: 6.08 },
    ];
    const cue = { id: "speech", text: "Friday at 4, wait, wrong day.", start: 3.18, end: 6.08, speaker: "speaker-1", words };
    const peaks = new Float32Array(700);
    peaks.fill(0.25, 318, 436);
    peaks.fill(0.25, 464, 498);
    peaks.fill(0.25, 538, 617);
    const original = structuredClone(cue);
    const parts = waveformAlignedSpeechCaptions("media", [cue], { duration: 7, peaks });
    expect(parts.map(part => [part.text, part.start, Number(part.end.toFixed(3))])).toEqual([
      ["Friday at 4,", 3.18, 4.42],
      ["wait, wrong day.", 4.64, 6.23],
    ]);
    expect(parts.map(p => p.speaker)).toEqual(["speaker-1", "speaker-1"]);
    expect(parts[0].id).not.toBe(parts[1].id);
    expect(parts.flatMap(p => p.words!.map(w => w.text))).toEqual(words.map(w => w.text));
    expect(cue).toEqual(original);
    expect(waveformAlignedSpeechCaptions("media", [cue])[0].end).toBe(4.14);
    const neighbor = { id: "speech-repair-3", text: "Later.", start: 8, end: 9 };
    const withNeighbor = waveformAlignedSpeechCaptions("media", [cue, neighbor]);
    expect(new Set(withNeighbor.map(s => s.id)).size).toBe(3);
    expect(withNeighbor.at(-1)).toBe(neighbor);
  });

  it("keeps punctuation and spacing in the source language, and ignores ordinary lists, close speech and authored display times", () => {
    const segments = (display: string, a: string, b: string, c: string) => ({
      id: "voice", text: display, start: 1, end: 4,
      words: [{ text: a, start: 1, end: 2 }, { text: b, start: 2.5, end: 3 }, { text: c, start: 3, end: 4 }],
    });
    const italian = segments("Venerdì,  anzi, martedì.", "Venerdì,", "anzi,", "martedì.");
    const japanese = segments("金曜、いや、火曜。", "金曜、", "いや、", "火曜。");
    const chinese = segments("周五，不对，周二。", "周五，", "不对，", "周二。");
    for (const [cue, expected] of [
      [italian, ["Venerdì,", "anzi, martedì."]],
      [japanese, ["金曜、", "いや、火曜。"]],
      [chinese, ["周五，", "不对，周二。"]],
    ] as const) {
      expect(waveformAlignedSpeechCaptions("media", [cue]).map(p => p.text)).toEqual(expected);
    }
    for (const cue of [
      segments("Tea, coffee, water.", "Tea,", "coffee,", "water."),
      segments("Please, wait for me.", "Please,", "wait", "for me."),
      { ...italian, start: 0.5 },
      { ...italian, text: "An authored substitution" },
      { ...italian, words: undefined },
      { ...italian, words: italian.words.map((word, i) => i === 1 ? { ...word, start: 2.05 } : word) },
    ]) expect(waveformAlignedSpeechCaptions("media", [cue])).toEqual([cue]);
  });
});
