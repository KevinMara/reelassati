import { expect, it } from "vitest";
import { exportAudioNotice, exportAudioPeak } from "./export-audio-check";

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
