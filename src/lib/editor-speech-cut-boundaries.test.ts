import { beforeEach, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { editorSpeechCutBoundaries } from "./editor-speech-cut-boundaries";
import { timelineWaveform } from "./timeline-media";
import { projectWithSavedSourceSpeech } from "@contracts/source-speech";

vi.mock("./timeline-media", () => ({ timelineWaveform: vi.fn() }));
const words = [{ text: "Hello", start: 0, end: 1 }];
const project = {
  clips: [{ id: "c1", assetId: "a1" }, { id: "c2", assetId: "a2" }],
  sourceSpeech: ["a1", "a2"].map(assetId => ({
    assetId, segments: [{ words }],
  })),
} as EditProject;
const assets = [{ id: "a1" }, { id: "a2" }] as Asset[];
beforeEach(() => {
  vi.mocked(timelineWaveform).mockReset();
});

it("corroborates previously saved speech from the selected source without retranscription", async () => {
  const peaks = new Float32Array(120);
  peaks.fill(0.2, 34, 60);
  vi.mocked(timelineWaveform).mockResolvedValue({ peaks, duration: 2 });
  const signal = new AbortController().signal;
  const result = await editorSpeechCutBoundaries(project, assets, ["c2"], signal);
  expect(timelineWaveform).toHaveBeenCalledExactlyOnceWith(assets[1], signal);
  expect(result).toHaveLength(1);
  expect(result[0].assetId).toBe("a2");
  expect(result[0].cutIn).toBeCloseTo(0.507, 3);
});

it("reuses another project only for an exact, currently owned Library asset on this timeline", async () => {
  const fresh = { ...project, id: "fresh", sourceSpeech: [], clips: [project.clips[1]] };
  const segments = [{ id: "s", text: "Hello", start: 0, end: 1, words }];
  const source = { ...project, id: "prior", sourceSpeech: [
    { assetId: "a1", segments }, { assetId: "a2", segments },
  ] };
  const view = projectWithSavedSourceSpeech(fresh, [source], assets);
  expect(view.sourceSpeech).toEqual([{ assetId: "a2", segments }]);
  expect(fresh.sourceSpeech).toEqual([]);
  expect(projectWithSavedSourceSpeech(fresh, [source], [assets[0]])).toBe(fresh);
  vi.mocked(timelineWaveform).mockResolvedValue({ peaks: new Float32Array(120).fill(0.2, 34, 60), duration: 2 });
  expect((await editorSpeechCutBoundaries(view, assets, [], new AbortController().signal))[0].assetId).toBe("a2");
});

it("retains ASR-only timing for unavailable media and propagates a foreground cancellation", async () => {
  vi.mocked(timelineWaveform).mockRejectedValue(new Error("Decoder unavailable"));
  const controller = new AbortController();
  await expect(editorSpeechCutBoundaries(project, assets, ["c1"], controller.signal)).resolves.toEqual([]);
  controller.abort();
  await expect(editorSpeechCutBoundaries(project, assets, ["c1"], controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});
