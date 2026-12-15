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

it.each(["owned", "sibling", "report", "borrowed", "excerpt"])(
  "excludes rejected %s speech before measuring chat cut hints", async source => {
    const row = {
      assetId: "a2", segments: [{ id: "s", text: "Hello", start: 0, end: 1, words }],
      provenance: { recordId: "r" } as never,
    };
    const rejected = { ...row, provenance: { recordId: "r", humanReview: { status: "rejected" } } as never };
    const own = source === "owned" ? rejected : source === "excerpt"
      ? { ...row, provenance: undefined, parentSpeechRecordId: "r", range: { start: 0, end: 2 } } : row;
    const current = { ...project, id: "edit", sourceSpeech: source === "borrowed" ? [] : [own] };
    const sibling = { ...project, id: "other", sourceSpeech: [source === "sibling" ? rejected : row] };
    const reports = ["owned", "sibling"].includes(source) ? [] :
      [{ assetId: row.assetId, sourceSpeech: rejected } as never];
    const before = structuredClone(current);
    const view = projectWithSavedSourceSpeech(current, [sibling], assets, reports);
    expect(await editorSpeechCutBoundaries(view, assets, ["c2"], new AbortController().signal)).toEqual([]);
    expect(timelineWaveform).not.toHaveBeenCalled();
    expect(current).toEqual(before);
  }
);

it("keeps an eligible manual choice and unrelated rows in the planning view", () => {
  const manual = { assetId: "a2", segments: [{ id: "s", text: "Hello", start: 0, end: 1, words }] };
  const stale = { ...manual, provenance: { recordId: "r" } as never };
  const rejected = { ...manual, provenance: { recordId: "r", humanReview: { status: "rejected" } } as never };
  const other = { ...stale, assetId: "a1" };
  const current = { ...project, sourceSpeech: [manual, stale, other] };
  const view = projectWithSavedSourceSpeech(current, [], assets, [{ assetId: "a2", sourceSpeech: rejected } as never]);
  expect(view.sourceSpeech).toEqual([manual, other]);
  expect(view.sourceSpeech![0]).toBe(manual);
  expect(current.sourceSpeech).toHaveLength(3);
});
