import { expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import type { SourceAnalysis } from "@contracts/source-analysis";
import { measureAnalyzerSourceAudio } from "@contracts/analyzer-report";
import { platformApi } from "./platform-api";
import { analyzerFramePeaks, measureLargeAnalyzerAudio } from "./analyzer-audio";

vi.mock("./platform-api", () => ({
  platformApi: { downloadAssetBlob: vi.fn() },
  requestLibraryVideoRange: vi.fn(),
}));
vi.mock("./i18n/ui", () => ({ translateUi: (text: string) => text }));

const frame = (i: number, peak = "-inf", pts = i * 960, count = 960) =>
  `frame:${i}    pts:${pts}    pts_time:${pts / 48000}
lavfi.astats.Overall.Peak_level=${peak}
lavfi.astats.Overall.Number_of_samples=${count}.000000
lavfi.astats.Number of NaNs=0.000000
lavfi.astats.Number of Infs=0.000000
`;

it("keeps all-channel peaks, treats zero as a measured result and preserves the actual audio clock", () => {
  const clean = Array.from({length: 50}, (_, i) => frame(i));
  const read = () => {
    const { duration, peaks } = analyzerFramePeaks(clean.join(""), 48000);
    return measureAnalyzerSourceAudio("source", duration, peaks);
  };
  expect(read()).toMatchObject({ duration:1, peak:0, quietIntervals:[{start:0, end:1}] });
  clean[24] = frame(24, "-6.0206");
  clean[49] = frame(49, "-inf", 47040, 480);
  const measured = read();
  expect(measured.duration).toBeCloseTo(.99, 6);
  expect(measured.peak).toBeCloseTo(.5, 6);
  expect(measured.quietIntervals).toHaveLength(2);
  expect(measured.quietIntervals[0].end).toBeLessThanOrEqual(.48);
  expect(measured.quietIntervals[1].start).toBeGreaterThanOrEqual(.50);
});

it("declines ambiguous offsets, gaps, overwritten clocks and malformed sample statistics", () => {
  for (const invalid of ["", frame(1), frame(0,"-inf", 2000), frame(0) + frame(1,"-inf",4500),
    frame(0)+frame(1,"-inf",240), frame(0, "0.12"), frame(0,"nan"), frame(0,"-inf",0,0),
    frame(0).replace("NaNs=0","NaNs=1"), frame(0).replace("Infs=0","Infs=1"),
    frame(0).replace("Number_of_samples","missing")])
    expect(() => analyzerFramePeaks(invalid,48000)).toThrow();
  expect(() => analyzerFramePeaks(frame(0),192000)).toThrow();
  expect(() => analyzerFramePeaks(Array.from({ length: 2501 }, (_,i) =>
    frame(i,"-inf",6000*i,6000)).join(""),48000)).toThrow();
});

it("never downloads on cancellation or outside the explicit bounded path", async () => {
  const asset = {
    id:"a", status:"ready", kind:"video", size:95_000_000, duration:90, contentType:"video/webm"
  } as Asset;
  const stamp = {sourceVersion:"verified"} as SourceAnalysis;
  const scope = { ownerId:"same", ownerEmail:"actor@example.invalid", brandId:"main" };
  const cancel = new AbortController();
  for (const change of [{size:1}, {size:300_000_000}, {duration:301}, {duration:NaN}, {kind:"audio" as const}])
    await expect(measureLargeAnalyzerAudio({...asset,...change}, stamp,scope,cancel.signal)).rejects.toThrow();
  await expect(measureLargeAnalyzerAudio(asset, false, scope, cancel.signal)).rejects.toThrow();
  cancel.abort();
  await expect(measureLargeAnalyzerAudio(asset, stamp, scope, cancel.signal)).rejects.toMatchObject({name:"AbortError"});
  expect(platformApi.downloadAssetBlob).not.toHaveBeenCalled();
});

it("declines a response with changed source identity before decoding it", async () => {
  const asset = {
    id:"a", status:"ready", kind:"video", size:95_000_000, duration:90, contentType:"video/webm"
  } as Asset;
  const stamp = {sourceVersion:"previous"} as SourceAnalysis;
  const scope = { ownerId:"same", ownerEmail:"actor@example.invalid", brandId:"main" };
  vi.mocked(platformApi.downloadAssetBlob).mockImplementationOnce(async (_id, _signal, options) => {
    expect(options).toMatchObject({scope, expectedBytes:asset.size});
    options?.onVersion?.('"changed"');
    return {size:asset.size, type:asset.contentType} as Blob;
  });
  await expect(measureLargeAnalyzerAudio(asset, stamp, scope, new AbortController().signal))
    .rejects.toThrow("Waveform unavailable");
});
