import { describe, expect, it, vi } from "vitest";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import type { TimelineClip } from "@contracts/workspace";
import {
  continuousPreviewMedia,
  createPreviewMediaTransport,
  nativeGraphicRuns,
  nativeGraphicsAt,
  previewMediaAt,
  previewMediaRuns,
  previewSourceTime,
} from "./preview-media";

const clip = (id: string, patch: Partial<TimelineClip> = {}): TimelineClip => ({
  id,
  assetId: "source",
  label: id,
  track: "video",
  start: 0,
  duration: 5,
  inPoint: 0,
  outPoint: 5,
  locked: false,
  color: "#fff",
  ...patch,
});

describe("native graphic preview continuity", () => {
  const graphic = normalizeGraphic({
    kind: "text", text: "Chapter",
    native: { id: NATIVE_GRAPHIC_TEMPLATES[0].id },
  })!;
  const left = clip("left", { track: "overlay", assetId: undefined, graphic,
    start: 5.25, duration: 1.5, outPoint: 1.5, graphicDuration: 4 });
  const right = { ...left, id: "right", start: 6.75, duration: 2.5,
    inPoint: 1.5, outPoint: 4, graphic: structuredClone(graphic) };

  it("uses one native canvas and the correct piece at an unchanged split", () => {
    const runs = nativeGraphicRuns([right, left]);
    expect(nativeGraphicsAt(runs, 6.749)).toEqual([
      { key: left.id, clip: left, active: true },
    ]);
    expect(nativeGraphicsAt(runs, right.start)).toEqual([
      { key: left.id, clip: right, active: true },
    ]);
    expect(nativeGraphicsAt(runs, 9.25)).toEqual([]);
  });

  it("prepares the moved piece without painting through a deliberate gap", () => {
    const moved = { ...right, start: 7.2 };
    const runs = nativeGraphicRuns([left, moved]);
    expect(nativeGraphicsAt(runs, 6.75)).toEqual([
      { key: left.id, clip: moved, active: false },
    ]);
    expect(nativeGraphicsAt(runs, 7.2)).toEqual([
      { key: left.id, clip: moved, active: true },
    ]);
  });

  it("separates changed artwork, clocks, lanes, overlaps and long gaps", () => {
    for (const patch of [
      { graphic: { ...graphic, text: "Next" } }, { lane: 2 },
      { start: 6.74 }, { start: 10 }, { graphicDuration: 3 }, { inPoint: 1.2 },
    ]) {
      const runs = nativeGraphicRuns([left, { ...right, ...patch }]);
      expect(runs.map(run => run.key)).toEqual([left.id, right.id]);
    }
  });

  it("bounds preparation and never loads library photos or hidden titles early", () => {
    const photo = { ...left, id: "photo", start: 5,
      graphic: { ...graphic, native: { ...graphic.native!, photoAssetId: "private" } } };
    const runs = nativeGraphicRuns([
      { ...left, id: "hidden", hidden: true, start: 5 }, photo,
      left, { ...right, start: 5.5 },
    ]);
    expect(nativeGraphicsAt(runs, 4)).toEqual([]);
    expect(nativeGraphicsAt(runs, 4.9)).toEqual([
      { key: left.id, clip: left, active: false },
    ]);
    expect(nativeGraphicsAt(runs, 5.5).map(v => v.key)).toEqual(["photo", "left", "right"]);
  });
});

describe("preview decoder continuity", () => {
  it("keeps one decoder through every reported source-contiguous cut", () => {
    const boundaries = [0, 5, 9.5, 13, 16.8, 21, 28.366667];
    const clips = boundaries.slice(0, -1).map((start, index) =>
      clip(`cut-${index}`, {
        start,
        inPoint: start,
        outPoint: boundaries[index + 1],
        duration: boundaries[index + 1] - start,
        volume: index % 2 ? 0.7 : 1,
      })
    );
    const runs = previewMediaRuns(clips);
    expect(runs).toHaveLength(1);
    for (const time of [0, 4.99, 5, 9.49, 9.5, 13, 16.8, 21, 28.36]) {
      const layers = previewMediaAt(runs, time);
      expect(layers).toHaveLength(1);
      expect(layers[0]).toMatchObject({ key: "cut-0", active: true });
      expect(previewSourceTime(layers[0].clip, time)).toBeCloseTo(time, 6);
      expect(layers[0].clip).toBe(
        clips.find(c => c.start <= time && c.start + c.duration > time)
      );
    }
  });

  it("cues noncontiguous source cuts before activation without replacing their node", () => {
    const runs = previewMediaRuns([
      clip("first"),
      clip("jump", { start: 5, inPoint: 18, outPoint: 23 }),
      clip("different-source", { assetId: "other", start: 10 }),
    ]);
    const before = previewMediaAt(runs, 4);
    expect(before.map(({ key, active }) => [key, active])).toEqual([
      ["first", true],
      ["jump", false],
    ]);
    expect(previewSourceTime(before[1].clip, 4)).toBe(18);
    expect(previewMediaAt(runs, 5)).toMatchObject([
      { key: "jump", active: true, clip: { inPoint: 18 } },
    ]);
    expect(previewMediaAt(runs, 9)).toMatchObject([
      { key: "jump", active: true },
      { key: "different-source", active: false },
    ]);
  });

  it("keeps overlapping sources, visual lanes and source audio on independent decoders", () => {
    const clips = [
      clip("base"),
      clip("overlay", { lane: 2 }),
      clip("overlap", { start: 1 }),
      clip("audio", { track: "audio" }),
    ];
    const layers = previewMediaAt(previewMediaRuns(clips), 2);
    expect(layers).toHaveLength(4);
    expect(new Set(layers.map(layer => layer.key)).size).toBe(4);
    expect(layers.every(layer => layer.active)).toBe(true);
  });

  it("honors gaps and backward/forward seeks without leaving stale layers active", () => {
    const runs = previewMediaRuns([
      clip("first"),
      clip("later", { start: 7, inPoint: 5, outPoint: 10 }),
    ]);
    expect(previewMediaAt(runs, 6)).toMatchObject([
      { key: "later", active: false },
    ]);
    expect(previewMediaAt(runs, 8)).toMatchObject([
      { key: "later", active: true },
    ]);
    expect(previewMediaAt(runs, 2)).toMatchObject([
      { key: "first", active: true },
    ]);
    expect(previewMediaAt(runs, 12)).toEqual([]);
  });

  it("uses source speed at boundaries and updates the next clip's editorial properties", () => {
    const first = clip("fast", { speed: 2, outPoint: 10 });
    const second = clip("slow", {
      start: 5,
      inPoint: 10,
      outPoint: 12.5,
      speed: 0.5,
      muted: true,
      hidden: true,
      fadeIn: 1,
    });
    expect(continuousPreviewMedia(first, second)).toBe(true);
    const layer = previewMediaAt(previewMediaRuns([first, second]), 6)[0];
    expect(layer.key).toBe("fast");
    expect(layer.clip).toBe(second);
    expect(previewSourceTime(layer.clip, 6)).toBe(10.5);
    expect(continuousPreviewMedia(first, { ...second, inPoint: 10.05 })).toBe(
      false
    );
  });

  it("bounds preroll per lane and does not mount distant or graphic/caption clips", () => {
    const clips = Array.from({ length: 30 }, (_, index) =>
      clip(`rapid-${index}`, {
        start: index / 10,
        duration: 0.1,
        inPoint: index,
      })
    );
    const layers = previewMediaAt(
      previewMediaRuns([
        ...clips,
        clip("far", { start: 100 }),
        clip("captions", { track: "captions" }),
        clip("music", { track: "audio", start: 1 }),
      ]),
      0
    );
    expect(layers.map(layer => layer.key)).toEqual([
      "rapid-0",
      "rapid-1",
      "rapid-2",
      "music",
    ]);
  });
});

function mediaMock() {
  const events = new EventTarget();
  return {
    events,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    currentTime: 0,
    readyState: 4,
    playbackRate: 1,
    paused: true,
    ended: false,
    seeking: false,
    play: vi.fn(async (): Promise<void> => undefined),
    pause: vi.fn(),
  };
}

describe("preview media transport", () => {
  it("never rewinds the clock source for stale UI ticks but respects user seeks", () => {
    const media = mediaMock();
    media.paused = false;
    media.currentTime = 24.07 + 12.56;
    const transport = createPreviewMediaTransport(media);
    transport.sync(media.currentTime, 1, true, true, false, true);
    for (const time of [13.05, 13.55, 13.85, 14.3]) {
      const current = media.currentTime = 24.07 + time + .374;
      transport.sync(24.07 + time, 1, true, false, false, true);
      expect(media.currentTime).toBe(current);
    }
    transport.sync(24.07 + 4.5, 1, true, true, false, true);
    expect(media.currentTime).toBe(24.07 + 4.5);
    transport.dispose();
  });
  it("realigns persistent decoder lag but ignores a single late frame and a held timeline", () => {
    let wall = 0;
    const monotonic = vi
      .spyOn(performance, "now")
      .mockImplementation(() => wall);
    try {
      const media = mediaMock();
      media.paused = false;
      media.currentTime = 12.5;
      const transport = createPreviewMediaTransport(media);
      transport.sync(12.5, 1, true);
      wall = 200;
      media.currentTime = 12.1;
      transport.sync(12.7, 1, true);
      expect(media.currentTime).toBe(12.1);
      wall = 800;
      media.currentTime = 12.7;
      transport.sync(13.3, 1, true);
      expect(media.currentTime).toBe(13.3);
      wall = 1400;
      media.currentTime = 13.95;
      transport.sync(13.3, 1, true, false, true);
      expect(media.currentTime).toBe(13.95);
      transport.dispose();
    } finally {
      monotonic.mockRestore();
    }
  });

  it("does not restart a short cue that ended while the project clock was held", async () => {
    const media = mediaMock();
    const transport = createPreviewMediaTransport(media);
    transport.sync(0.2, 1, true);
    await Promise.resolve();
    media.ended = true;
    media.currentTime = 0.911;
    transport.sync(0.21, 1, true, false, true);
    transport.sync(0.22, 1, true);
    expect(media.currentTime).toBe(0.911);
    expect(media.play).toHaveBeenCalledTimes(1);
    transport.dispose();
  });
  it("holds a ready sibling without seeking and wakes its decoder during a shared buffering hold", async () => {
    const media = mediaMock();
    const transport = createPreviewMediaTransport(media);
    transport.sync(13, 1, true);
    await Promise.resolve();
    media.paused = false;
    media.currentTime = 13.04;
    transport.sync(13, 1, true, false, true);
    expect(media.currentTime).toBe(13.04);
    expect(media.pause).toHaveBeenCalledTimes(1);
    media.paused = true;
    media.readyState = 1;
    media.events.dispatchEvent(new Event("waiting"));
    expect(media.play).toHaveBeenCalledTimes(2);
    media.paused = false;
    media.readyState = 4;
    media.events.dispatchEvent(new Event("canplay"));
    expect(media.pause).toHaveBeenCalledTimes(2);
    transport.dispose();
  });

  it("does not rewind continuous playback for a stale UI tick and still honors an explicit seek", () => {
    const media = mediaMock();
    const transport = createPreviewMediaTransport(media);
    media.paused = false;
    transport.sync(12.5, 1, true);
    media.currentTime = 13.85;
    transport.sync(13.4, 1, true);
    expect(media.currentTime).toBe(13.85);
    transport.sync(13.4, 1, true, true);
    expect(media.currentTime).toBe(13.4);
    transport.dispose();
  });

  it("waits for metadata, cues preroll exactly, and starts only on activation", () => {
    const media = mediaMock();
    media.readyState = 0;
    const transport = createPreviewMediaTransport(media);
    transport.sync(18, 1, false);
    expect(media.currentTime).toBe(0);
    expect(media.play).not.toHaveBeenCalled();
    media.readyState = 1;
    transport.sync(18, 1, false);
    expect(media.currentTime).toBe(18);
    expect(media.play).not.toHaveBeenCalled();
    transport.sync(18, 1, true);
    expect(media.play).toHaveBeenCalledTimes(1);
  });

  it("does not restart play or seek across a continuous cut", () => {
    const media = mediaMock();
    media.currentTime = 4.99;
    media.paused = false;
    const transport = createPreviewMediaTransport(media);
    transport.sync(5.01, 1, true);
    expect(media.currentTime).toBe(4.99);
    expect(media.play).not.toHaveBeenCalled();
    expect(media.pause).not.toHaveBeenCalled();
  });

  it("does not stack unresolved play requests and pauses/disposes deterministically", async () => {
    const media = mediaMock();
    let finish!: () => void;
    media.play.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const transport = createPreviewMediaTransport(media);
    transport.sync(0, 1, true);
    transport.sync(0.02, 1, true);
    expect(media.play).toHaveBeenCalledTimes(1);
    transport.sync(0.02, 1, false);
    expect(media.pause).toHaveBeenCalledTimes(1);
    finish();
    await Promise.resolve();
    transport.dispose();
    expect(media.pause).toHaveBeenCalledTimes(2);
  });

  it("recues paused panels across the same WebM frame boundary even at sub-frame differences", () => {
    const first = mediaMock();
    const second = mediaMock();
    first.currentTime = 54.249947;
    second.currentTime = 54.242641;
    const views = [first, second].map(createPreviewMediaTransport);
    for (const transport of views) transport.sync(54.249947, 1, false);
    expect([first.currentTime, second.currentTime]).toEqual([54.249947, 54.249947]);
    for (const transport of views) transport.sync(54.241, 1, false, true);
    expect([first.currentTime, second.currentTime]).toEqual([54.241, 54.241]);
    for (const transport of views) transport.dispose();
  });

  it("respects a small explicit seek at quarter speed without chasing incidental playback drift", () => {
    const media = mediaMock();
    media.currentTime = 54.241;
    media.paused = false;
    const transport = createPreviewMediaTransport(media);
    transport.sync(54.241, .25, true);
    transport.sync(54.251, .25, true);
    expect(media.currentTime).toBe(54.241);
    transport.sync(54.251, .25, true, true);
    expect(media.currentTime).toBe(54.251);
    transport.dispose();
  });

  it("performs accurate paused seeks and avoids restarting in-flight playback seeks", () => {
    const media = mediaMock();
    const transport = createPreviewMediaTransport(media);
    transport.sync(12.25, 0.5, false);
    expect(media.currentTime).toBe(12.25);
    expect(media.playbackRate).toBe(0.5);
    media.seeking = true;
    media.paused = false;
    transport.sync(13, 0.5, true);
    expect(media.currentTime).toBe(12.25);
    transport.sync(2.5, 2, false);
    expect(media.currentTime).toBe(2.5);
    expect(media.pause).toHaveBeenCalledTimes(1);
  });

  it("honors explicit frame-sized seeks during playback instead of treating them as drift", () => {
    const media = mediaMock();
    media.currentTime = 5;
    media.paused = false;
    const transport = createPreviewMediaTransport(media);
    transport.sync(5 + 1 / 30, 1, true, true);
    expect(media.currentTime).toBe(5 + 1 / 30);
    media.seeking = true;
    transport.sync(5 - 1 / 30, 1, true, true);
    expect(media.currentTime).toBe(5 - 1 / 30);
  });
});
