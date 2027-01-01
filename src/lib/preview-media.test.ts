import { describe, expect, it, vi } from "vitest";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import type { Asset, TimelineClip } from "@contracts/workspace";
import {
  continuousPreviewMedia,
  createPreviewMediaTransport,
  isShortPreviewEffect,
  nativeGraphicRuns,
  nativeGraphicsAt,
  parkPreviewCue,
  previewCueInFlight,
  previewCueTiming,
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
  it("settles a paused decoder that rounds twice without missing a new seek", () => {
    const media = mediaMock();
    let position = 16.09;
    const setter = vi.fn((value: number) => {
      position = Math.floor(value * 1e6) / 1e6 - 0.000001;
    });
    Object.defineProperty(media, "currentTime", { get: () => position, set: setter });
    const transport = createPreviewMediaTransport(media);
    const target = 16.123333333333335;
    transport.sync(target, 1, false, true);
    for (let n = 0; n < 4; n++) {
      media.events.dispatchEvent(new Event("seeked"));
      transport.sync(target, 1, false, false, true);
      media.events.dispatchEvent(new Event("canplay"));
      transport.sync(target, 1, false);
    }
    expect(setter).toHaveBeenCalledTimes(1);
    expect(position).toBeCloseTo(16.123332, 8);
    transport.sync(target - 0.0005, 0.25, false, true);
    expect(setter).toHaveBeenCalledTimes(2);
    expect(setter).toHaveBeenLastCalledWith(target - 0.0005);
    transport.dispose();
  });

  it.each([24, 25, 30, 50, 60])("lands inside a paused generated tick at %i fps", rate => {
    const wipe = clip("wipe", { start: 2.1, duration: 0.6, inPoint: 0, speed: 1 });
    for (let i = 1; i < Math.floor(wipe.duration * rate); i++) {
      const elapsed = i / rate, time = wipe.start + elapsed;
      const seek = previewSourceTime(wipe, time, rate);
      // Even if the media implementation rounds the submitted time down twice.
      expect(Math.floor((seek - 0.000002) * rate)).toBe(i);
      expect(seek - elapsed).toBeLessThan(0.00001);
      expect(previewSourceTime(wipe, time)).toBe(time - wipe.start);
    }
    const between = wipe.start + 1.5 / rate;
    expect(previewSourceTime(wipe, between, rate)).toBe(between - wipe.start);
    expect(previewSourceTime(wipe, wipe.start, rate)).toBe(0);
    expect(previewSourceTime(wipe, wipe.start + 1, rate)).toBe(wipe.duration);
  });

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

describe("ready catalog attacks", () => {
  const cue = clip("cue", { track: "audio", duration: 0.054, outPoint: 0.054 });
  const asset = {
    id: cue.assetId, kind: "audio", name: "Renamed.mp3", status: "ready",
    variantGroupId: "builtin-audio:zen-copy",
  } as Asset;

  const mp3 = { ...asset, duration: .27, contentType: "audio/mpeg" };
  const full = { ...cue, start: 2, duration: .27, outPoint: .27, fadeIn: .015, fadeOut: .04 };
  function decoder() {
    return {
      currentTime: .132, duration: .27, playbackRate: 1, readyState: 4, paused: false,
      seeking: false, muted: false, ended: false, error: null,
      pause() { this.paused = true; },
    };
  }

  it("keeps the decoded MP3 release without resetting currentTime on a real pause", () => {
    const media = decoder();
    const held = parkPreviewCue(media, full, mp3, 2.133);
    expect(held).toEqual({ time: 2.133, position: .132 });
    expect(media.currentTime).toBe(.132);
    expect(media.paused).toBe(true);
    expect(parkPreviewCue(media, full, mp3, 2.133)).toBeUndefined();
  });

  it("leaves trims, changed files, edits and unfamiliar cues on the exact seek path", () => {
    const media = decoder();
    for (const change of [
      { duration: .19, outPoint: .19 }, { outPoint: .26 }, { inPoint: .01 },
      { muted: true }, { speed: 1.1 }, { assetId: "another" },
    ]) expect(parkPreviewCue(media, { ...full, ...change }, mp3, 2.133)).toBeUndefined();
    for (const change of [
      { variantGroupId: "builtin-audio:unknown" }, { contentType: "audio/ogg" },
      { duration: .26 }, { id: "replacement" },
    ]) expect(parkPreviewCue(media, full, { ...mp3, ...change }, 2.133)).toBeUndefined();
    expect(media.paused).toBe(false);
  });

  it("requires a ready advancing decoder close to the sampled position on both sides of pause", () => {
    for (const change of [
      { readyState: 2 }, { seeking: true }, { ended: true }, { muted: true },
      { currentTime: .121 }, { currentTime: .146 }, { currentTime: NaN },
      { playbackRate: .75 }, { duration: NaN }, { duration: .23 },
    ]) {
      const media = { ...decoder(), ...change };
      expect(parkPreviewCue(media, full, mp3, 2.133)).toBeUndefined();
      expect(media.paused).toBe(false);
    }
    const media = decoder();
    media.pause = () => { media.paused = true; media.currentTime = .12; };
    expect(parkPreviewCue(media, full, mp3, 2.133)).toBeUndefined();
  });

  it("allows a shortened, renamed cue with its original attack", () => {
    expect(isShortPreviewEffect(cue, asset)).toBe(true);
    expect(isShortPreviewEffect({ ...cue, duration: 0.27, outPoint: 0.27 }, asset)).toBe(true);
  });

  it("does not restart a triggered cue on a late preroll paint from the same clock", () => {
    const sound = { ...cue, start: 1.731 };
    const launched = { start: 1.731, epoch: 5 };
    const current = { time: 1.7311, end: 4, epoch: 5 };
    expect(previewCueInFlight(sound, launched, current)).toBe(true);
    expect(previewCueInFlight(sound, launched, undefined)).toBe(false);
    expect(previewCueInFlight(sound, undefined, current)).toBe(false);
    expect(previewCueInFlight(sound, launched, { ...current, epoch: 6 })).toBe(false);
    expect(previewCueInFlight(sound, launched, { ...current, time: 1.7309 })).toBe(false);
    expect(previewCueInFlight(sound, launched, { ...current, time: 1.79 })).toBe(false);
    expect(previewCueInFlight({ ...sound, start: 1.73 }, launched, current)).toBe(false);
  });

  it("retains non-overlapping Auto-edit fades from the same attack through the trim", () => {
    const faded = { ...cue, start: 1.731, fadeIn: .015, fadeOut: .027 };
    expect(isShortPreviewEffect(faded, asset)).toBe(true);
    const current = { time: 1.758, end: 4, epoch: 1 };
    const point = previewCueTiming(faded, 1.755, .030, current);
    expect(point.position).toBeCloseTo(1.761);
    expect(point.remaining).toBeCloseTo(.024);
    // A delayed paint cannot extend the sound past the selected boundary.
    expect(previewCueTiming(faded, 1.755, 0, current).remaining).toBeCloseTo(.027);
    expect(previewCueTiming(faded, 1.755, .030, { ...current, end: 1.76 }).remaining)
      .toBeCloseTo(.002);
    expect(previewCueTiming(faded, 1.79, 0, undefined).remaining).toBe(0);
    // Starting from inside the cue must honor the requested offset.
    expect(previewCueTiming(faded, 1.768, undefined, undefined).position).toBe(1.768);
  });

  it("keeps other assets, trims, timing, overlapping fades and automation on ordinary playback", () => {
    for (const patch of [
      { id: "other" }, { variantGroupId: undefined, name: "Copy.mp3" },
      { variantGroupId: "builtin-audio:unknown" }, { kind: "video" }, { status: "failed" },
    ] satisfies Partial<Asset>[])
      expect(isShortPreviewEffect(cue, { ...asset, ...patch })).toBe(false);
    for (const patch of [
      { inPoint: 0.01 }, { duration: 0.28 }, { speed: 1.05 }, { track: "video" },
      { muted: true }, { fadeIn: 0.03, fadeOut: 0.03 },
      { audioMix: { pan: 0, gainKeys: [{ at: 0.01, gain: 0 }] } },
    ] satisfies Partial<TimelineClip>[])
      expect(isShortPreviewEffect({ ...cue, ...patch }, asset)).toBe(false);
  });
});

describe("explicit seeks during playback", () => {
  function decoder() {
    const media = mediaMock();
    let position = 1.25;
    const steps: string[] = [];
    media.paused = false;
    media.pause.mockImplementation(() => {
      steps.push("pause");
      media.paused = true;
    });
    media.play.mockImplementation(async () => {
      steps.push("play");
      media.paused = false;
    });
    Object.defineProperty(media, "currentTime", {
      get: () => position,
      set: (value: number) => {
        position = value;
        media.seeking = true;
        media.readyState = 1;
        steps.push("seek");
      },
    });
    const wake = (name: string) => media.events.dispatchEvent(new Event(name));
    const finish = () => {
      media.seeking = false;
      media.readyState = 4;
      wake("seeked");
      wake("canplay");
    };
    const transport = createPreviewMediaTransport(media);
    transport.sync(position, 1, true);
    return { media, transport, wake, finish, steps };
  }
  it.each([.77, 4.2])("parks the old decoder before moving to %s and plays once after the new position arrives", t => {
    const { media, transport, wake, finish, steps } = decoder();
    transport.sync(t, 1, true, true);
    expect(steps).toEqual(["pause", "seek"]);
    transport.sync(t, 1, true);
    wake("waiting");
    wake("loadeddata");
    expect(media.currentTime).toBe(t);
    expect(media.play).not.toHaveBeenCalled();
    finish();
    expect(steps).toEqual(["pause", "seek", "play"]);
    transport.dispose();
  });
  it("only starts the final rapid seek, even if an older readiness event arrives", () => {
    const { media, transport, wake, finish, steps } = decoder();
    for (const t of [.3, 3.865, .77]) {
      transport.sync(t, .5, true, true);
      wake("canplay");
      wake("seeked");
    }
    expect(steps).toEqual(["pause", "seek", "seek", "seek"]);
    expect(media.currentTime).toBe(.77);
    expect(media.playbackRate).toBe(.5);
    finish();
    expect(media.play).toHaveBeenCalledTimes(1);
    transport.dispose();
  });
  it("defers a ready layer until its held companion is also ready", () => {
    const { media, transport, wake, finish } = decoder();
    transport.sync(2, 1, true, true);
    transport.sync(2, 1, true, false, true);
    wake("waiting");
    expect(media.play).not.toHaveBeenCalled();
    finish();
    expect(media.play).not.toHaveBeenCalled();
    transport.sync(2, 1, true);
    expect(media.play).toHaveBeenCalledTimes(1);
    transport.dispose();
  });
  it("stays paused through a delayed reply and plays only after resume", () => {
    const { media, transport, finish } = decoder();
    transport.sync(2, 1, true, true);
    transport.sync(2, 1, false);
    finish();
    expect(media.play).not.toHaveBeenCalled();
    transport.sync(2, 1, true);
    expect(media.play).toHaveBeenCalledTimes(1);
    transport.dispose();
  });
  it("ignores a completion after the layer has been removed", () => {
    const { media, transport, finish } = decoder();
    transport.sync(.77, 1, true, true);
    transport.dispose();
    finish();
    expect(media.play).not.toHaveBeenCalled();
  });
  it("cancels the unresolved old play without overriding the next one", async () => {
    const { media, transport, finish } = decoder();
    let complete!: () => void;
    media.paused = true;
    media.play.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
    transport.sync(1.25, 1, true);
    transport.sync(.77, 1, true, true);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(media.play).toHaveBeenCalledTimes(1);
    finish();
    complete();
    await Promise.resolve();
    transport.sync(.8, 1, true);
    expect(media.play).toHaveBeenCalledTimes(2);
    transport.dispose();
  });
  it("leaves an unchanged position, paused preview and ordinary source drift alone", () => {
    const { media, transport, finish, steps } = decoder();
    transport.sync(1.25, 1, true, true);
    transport.sync(1.27, 1, true);
    expect(steps).toEqual([]);
    transport.sync(.77, 1, false, true);
    finish();
    expect(media.play).not.toHaveBeenCalled();
    expect(media.currentTime).toBe(.77);
    transport.dispose();
  });
  it("starts a line from a parked decoder without playing into its seek", () => {
    const { media, transport, wake, finish, steps } = decoder();
    media.paused = true;
    transport.sync(1.25, 1, false);
    transport.sync(.77, 1, true, true);
    expect(steps).toEqual(["seek"]);
    wake("waiting");
    transport.sync(.77, 1, true);
    expect(media.play).not.toHaveBeenCalled();
    finish();
    expect(steps).toEqual(["seek", "play"]);
    transport.dispose();
  });
});
