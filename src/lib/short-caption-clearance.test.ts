import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { getCaptionPreset } from "@contracts/editor-presets";
import { captionAssStyle } from "./caption-rendering";
import { createClippingProject } from "./clipping-project";
import {
  applyShortMargin,
  measureShortMargin,
  previewShortMargin,
} from "./short-caption-clearance";

const asset: Asset = {
  id: "portrait",
  name: "Original",
  status: "ready",
  kind: "video",
  width: 720,
  height: 1280,
  size: 4000,
  duration: 10,
  contentType: "video/mp4",
  url: "blob:portrait",
  createdAt: "first",
};
const project = createClippingProject({
  asset,
  start: 5,
  end: 7,
  title: "Test",
  importedSubtitles: true,
  sourceSpeech: {
    assetId: asset.id,
    segments: [{ id: "s", start: 5, end: 7, text: "The result." }],
  },
});

function image(row = 101, left = 130, right = 230, floor = [8, 10, 12]) {
  const out = new Uint8ClampedArray(360 * 192 * 4);
  for (let i = 0; i < out.length; i += 4) out.set([...floor, 255], i);
  for (let x = left; x < right; x++)
    out.set([224, 224, 224, 255], (row * 360 + x) * 4);
  return out;
}
const conflict = image();
const blank = image(0, 0, 0);
const run = (
  frame: (i: number) => Uint8ClampedArray = () => conflict,
  cues = project.transcript
) => {
  const consume = measureShortMargin(asset, 5, 7, cues);
  for (let i = 0; consume && i < 50; i++) {
    const result = consume(5 + i / 25, 30 + i, frame(i));
    if (result !== "more") return result;
  }
};

describe("an optional bottom margin for a full portrait preview", () => {
  it("uses the nearest fitting margin and round-trips the editable appearance without changing footage", () => {
    const offer = run()!;
    expect(offer).toMatchObject({ baseline: 14, margin: 9, start: 5, end: 7 });
    const copy = applyShortMargin(project, asset, offer)!;
    expect(copy).toEqual({ ...project, captionAppearance: { margin: 9 } });
    expect(project.captionAppearance).toBeUndefined();
    const saved: EditProject = JSON.parse(JSON.stringify(copy));
    expect(
      getCaptionPreset(saved.captionStyle, saved.captionAppearance).margin
    ).toBe(9);
    expect(
      captionAssStyle(saved.captionStyle, 720, 1280, saved.captionAppearance)
    ).toContain(",115,1");
    saved.captionAppearance = { margin: 14 };
    expect(
      captionAssStyle(saved.captionStyle, 720, 1280, saved.captionAppearance)
    ).toBe(captionAssStyle(undefined, 720, 1280));
    expect(applyShortMargin(saved, asset, offer)).toBeUndefined();
  });

  it("requires a sustained conflict inside the intended text, clear dark edges and room for every authored line", () => {
    const dot = image(101, 178, 181);
    const side = image(101, 1, 25);
    for (const pixels of [
      blank,
      dot,
      side,
      image(101, 130, 230, [65, 65, 65]),
      image(101, 130, 230, [2, 8, 36]),
    ])
      expect(run(() => pixels)).toBeUndefined();
    expect(run(i => (i < 2 ? conflict : blank))).toBeUndefined();
    expect(run(i => (i < 3 ? conflict : blank))?.margin).toBe(9);
    const overlay = image(145, 359, 360);
    expect(run(i => (i === 47 ? overlay : conflict))).toBeUndefined();
    const transparent = conflict.slice();
    transparent[transparent.length - 1] = 0;
    expect(run(i => (i === 28 ? transparent : conflict))).toBeUndefined();
    expect(
      run(undefined, [{ ...project.transcript[0], text: "First\nSecond." }])
    ).toBeUndefined();
    const earlier = {
      ...project.transcript[0],
      end: 1,
      text: "First\nSecond.",
    };
    const later = { ...project.transcript[0], id: "two", start: 1 };
    expect(
      run(i => (i < 27 ? blank : conflict), [earlier, later])
    ).toBeUndefined();
    expect(
      run(i => (i < 28 ? blank : conflict), [earlier, later])?.margin
    ).toBe(9);
  });

  it("never fills a missing frame or extrapolates an incomplete, variable or partial preview", () => {
    const start = () => measureShortMargin(asset, 5, 7, project.transcript)!;
    for (const t of [NaN, 4.9, 5.03])
      expect(start()(t, 1, conflict)).toBeUndefined();
    expect(start()(5, 1, blank.slice(4))).toBeUndefined();
    for (const [t, presented] of [
      [5.08, 4],
      [5.12, 3],
      [5.075, 3],
      [5.04, 3],
    ]) {
      const feed = start();
      expect(feed(5, 1, conflict)).toBe("more");
      expect(feed(5.04, 2, conflict)).toBe("more");
      expect(feed(t, presented, conflict)).toBeUndefined();
      expect(feed(5.08, 3, conflict)).toBeUndefined();
    }
    const feed = start();
    for (let i = 0; i < 49; i++)
      expect(feed(5 + i / 25, 1 + i, conflict)).toBe("more");
    expect(feed(6.96, 50, conflict)).toMatchObject({ margin: 9 });
    expect(feed(6.96, 50, conflict)).toBeUndefined();
  });

  it("rejects changed media, authored positions, source clocks, stale text and unrelated layouts", () => {
    const offer = run()!;
    for (const change of [
      { id: "other" },
      { url: "blob:new" },
      { size: 1 },
      { createdAt: "new" },
      { duration: 11 },
    ])
      expect(
        applyShortMargin(project, { ...asset, ...change }, offer)
      ).toBeUndefined();
    for (const change of [
      { width: 1920, height: 1080 },
      { width: 719 },
      { size: 0 },
      { parentAssetId: "other" },
    ])
      expect(
        measureShortMargin({ ...asset, ...change }, 5, 7, project.transcript)
      ).toBeUndefined();
    for (const change of [
      { start: 4 },
      { end: 6 },
      { margin: 7 },
      { margin: 14 },
      { baseline: 13 },
      { margin: 9.5 },
    ])
      expect(
        applyShortMargin(project, asset, { ...offer, ...change })
      ).toBeUndefined();
    const line = project.transcript[0],
      shot = project.clips[0];
    for (const change of [
      { captionAppearance: { margin: 14 } },
      { captionStyle: "classic" },
      { referenceStyleBrief: "Keep it here" },
      { transcript: [{ ...line, text: "A new result." }] },
      { transcript: [{ ...line, end: 1.99 }] },
      { transcript: [{ ...line, captionSide: "left" as const }] },
      { transcript: [{ ...line, words: [] }] },
      { clips: [{ ...shot, fit: "cover" as const }] },
      { clips: [{ ...shot, locked: true }] },
      { clips: [{ ...shot, speed: 0.8 }] },
      { clips: [shot, { ...shot, id: "second" }] },
    ])
      expect(
        applyShortMargin({ ...project, ...change }, asset, offer)
      ).toBeUndefined();
  });

  it("cancels the frame subscription without reading or seeking the player", () => {
    const close = vi.fn(),
      cancel = vi.fn();
    const controller = new AbortController();
    try {
      vi.stubGlobal("document", {
        createElement: () => ({ getContext: () => ({}) }),
      });
      vi.stubGlobal(
        "VideoFrame",
        class {
          close = close;
        }
      );
      const video = {
        requestVideoFrameCallback: () => 87,
        cancelVideoFrameCallback: cancel,
      };
      const offer = vi.fn();
      previewShortMargin(
        video as unknown as HTMLVideoElement,
        asset,
        5,
        7,
        project.transcript,
        controller.signal,
        offer
      );
      controller.abort();
      expect(cancel).toHaveBeenCalledWith(87);
      expect(close).not.toHaveBeenCalled();
      expect(offer).not.toHaveBeenCalled();
      expect(video).not.toHaveProperty("currentTime");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
