import { describe, expect, it } from "vitest";
import type { Asset, TranscriptSegment } from "@contracts/workspace";
import { captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { createClippingProject } from "./clipping-project";
import { freshShortCaptionLayout } from "./short-caption-layout";
import { captionAssEvents } from "@/lib/caption-rendering";

const asset = {
  id: "wide", kind: "video", name: "Test", status: "ready", width: 640, height: 360,
  duration: 80, contentType: "video/mp4", size: 100, url: "/video", createdAt: "",
} as Asset;
const clock = [
  { id: "intro", start: 20, end: 22.64, text: "Which setting should I open?" },
  { id: "one", start: 23, end: 25.71, text: "Open the picture settings." },
  { id: "two", start: 26.4, end: 30, text: "Check the edges and keep all four corners visible." },
];
const fresh = (segments: TranscriptSegment[], media = asset) => createClippingProject({
  asset: media, start: 20, end: 30, title: "Test",
  sourceSpeech: { assetId: asset.id, segments },
});

describe("editable caption layout for new contained wide shots", () => {
  it("uses the top band and actual subtitle clocks without covering the picture", () => {
    const original = JSON.stringify(clock);
    const p = JSON.parse(JSON.stringify(fresh(clock))) as ReturnType<typeof fresh>;
    expect(p.clips).toHaveLength(1);
    expect(p.clips[0]).toMatchObject({ fit: "contain", start: 0, inPoint: 20, outPoint: 30 });
    expect(p.captionAppearance).toMatchObject({ position: "top", fontId: "roboto-bold", size: 6.2 });
    const preset = getCaptionPreset(p.captionStyle, p.captionAppearance);
    expect(p.transcript.map(s => s.text)).toEqual(clock.map(s => s.text));
    expect(p.transcript.every(s => !s.words && captionLines(s.text, preset).split("\n").length <= 2)).toBe(true);
    const ass = captionAssEvents(p.transcript, p.captionStyle, p.duration, p.captionAppearance);
    expect(ass).toContain("0:00:06.40,0:00:10.00");
    expect(ass).toContain("visible.");
    expect(p.sourceSpeech?.[0].segments).toEqual(clock);
    expect(JSON.stringify(clock)).toBe(original);
    expect(freshShortCaptionLayout(p, asset)).toBeUndefined();
  });

  it("keeps a long timed caption intact when there is no evidence for a split", () => {
    const text = "Open the picture settings. Check the edges and keep all four corners visible.";
    const p = fresh([{ ...clock[0], text, end: 30 }]);
    expect(p.transcript).toHaveLength(1);
    expect(p.transcript[0]).toMatchObject({ text, start: 0, end: 10 });
    expect(p.transcript[0].words).toBeUndefined();
    expect(p.captionAppearance?.size).toBe(4.8);
  });

  it("preserves measured words, authored controls and incompatible sources", () => {
    const p = fresh([{ id: "s", start: 21, end: 22, text: "Go.",
      words: [{ text: "Go.", start: 21.1, end: 21.6 }] }]);
    expect(p.transcript[0].words?.[0].start).toBeCloseTo(1.1);
    expect(p.transcript[0].words?.[0].end).toBeCloseTo(1.6);
    const neutral = { ...p, captionAppearance: undefined, captionStyle: undefined };
    expect(freshShortCaptionLayout(neutral, asset)).toBeDefined();
    for (const blocker of [
      { captionAppearance: { size: 4.5 } }, { captionStyle: "classic" },
      { clips: [{ ...p.clips[0], fit: "cover" as const }] },
      { clips: [{ ...p.clips[0], locked: true }] },
      { aspectRatio: "16:9" as const }, { clips: [...p.clips, ...p.clips] },
    ]) expect(freshShortCaptionLayout({ ...neutral, ...blocker }, asset)).toBeUndefined();
    for (const width of [undefined, 192, 360, 480, NaN, Infinity])
      expect(fresh(clock, { ...asset, width }).captionAppearance).toBeUndefined();
    for (const segments of [
      [], [clock[0], clock[0]], [{ ...clock[0], text: "First\nSecond." }],
      [{ ...clock[0], text: "漢字" }], [{ ...clock[0], text: "Unbroken".repeat(12) }],
      [{ ...clock[0], text: "This caption cannot fit into the band. ".repeat(4) }],
    ]) expect(fresh(segments).captionAppearance).toBeUndefined();
  });
});
