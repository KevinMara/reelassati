import { expect, it } from "vitest";
import { decodedExportMatches, exportAudioNotice, exportAudioPeak } from "./export-audio-check";

const movie = { duration: 14.701, frameRate: 30 };
const picture = "frame=  441 fps=167 q=-0.0 Lsize=N/A time=00:00:14.72 bitrate=N/A";
const sound = "[Parsed_astats_0 @ 0xf9de80] Number of samples: 706560";

it("counts the last compressed block without requiring a loud or audible track", () => {
  for (const pairs of [705648, 706560, 706624]) {
    const log = [picture, "[Parsed_astats_0 @ 0xf9de80] Peak level dB: -inf",
      sound.replace("706560", String(pairs))];
    expect(decodedExportMatches(log, movie)).toBe(true);
  }
});

it("requires both complete decoded tracks even if the file clocks and peak look right", () => {
  for (const log of [
    [], [picture], [sound], [sound, picture, sound], [picture, picture, sound],
    [picture.replace("441", "423"), sound], [picture.replace("441", "450"), sound],
    [picture.replace("Lsize", "size"), sound], [picture, sound.replace("706560", "677888")],
    [picture, sound.replace("706560", "707000")], [picture, sound.replace("706560", "0")],
  ]) expect(decodedExportMatches(log, movie)).toBe(false);
});

it("accepts fractional frame boundaries while protecting exact end frames", () => {
  const final = [picture, sound];
  expect(decodedExportMatches(final, { duration: 14.7, frameRate: 30 })).toBe(true);
  expect(decodedExportMatches([picture.replace("441", "440"), sound], { duration: 14.7, frameRate: 30 })).toBe(false);
  expect(decodedExportMatches(final, { duration: 14.7, frameRate: 60 })).toBe(false);
});

it("preserves a small decoded AAC overage and the full-scale warning", () => {
  const peak = exportAudioPeak([
    "[Parsed_astats_0 @ 0x7] Peak level dB: 0.015513",
    "[Parsed_astats_0 @ 0x7] Number of samples: 3478528",
  ]);
  expect(exportAudioNotice(peak, "en")).toEqual({ kind: "full", level: "+0.016" });
  expect(exportAudioNotice(peak, "it")).toEqual({ kind: "full", level: "+0,016" });
});

it.each([
  [0, "full", "0.0"],
  [0.000001, "full", "+0.000001"],
  [-0.000001, "level", "-0.000001"],
  [-0.015513, "level", "-0.016"],
  [-0.544396, "level", "-0.5"],
  [5.45, "full", "+5.5"],
])("reports %s dBFS without a false full-scale indication", (db, kind, level) => {
  expect(exportAudioNotice(db, "en")).toEqual({ kind, level });
});

it("distinguishes quiet audio from an unavailable or invalid reading", () => {
  for (const db of [-60, -75, -Infinity])
    expect(exportAudioNotice(db, "en")).toEqual({ kind: "quiet" });
  for (const db of [undefined, NaN, Infinity, exportAudioPeak([])])
    expect(exportAudioNotice(db, "en")).toBeUndefined();
});
