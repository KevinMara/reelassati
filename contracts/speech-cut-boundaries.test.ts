import { describe, expect, it } from "vitest";
import {
  measureSpeechCutBoundaries,
  parseSpeechCutBoundaries,
  verifiedSpeechCutBoundaries,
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
});
