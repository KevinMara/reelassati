import { describe, expect, it, vi } from "vitest";
import type { TimelineClip } from "@contracts/workspace";
import { schedulePreviewCue } from "./preview-media";
import { createTimelinePlaybackClock } from "./timeline-playback-clock";

function setup(time = 0, duration = 20) {
  let now = 1000;
  let id = 0;
  const frames = new Map<number, (now: number) => void>();
  const onTime = vi.fn();
  const onEnd = vi.fn();
  const clock = createTimelinePlaybackClock(time, duration, {
    now: () => now,
    requestFrame: callback => {
      frames.set(++id, callback);
      return id;
    },
    cancelFrame: handle => {
      frames.delete(handle);
    },
    onTime,
    onEnd,
  });
  return {
    clock,
    frames,
    onTime,
    onEnd,
    elapse(milliseconds: number) { now += milliseconds; },
    advance(milliseconds: number) {
      now += milliseconds;
      const pending = [...frames.values()];
      frames.clear();
      for (const frame of pending) frame(now);
    },
  };
}

describe("timeline playback clock", () => {
  it("schedules a review end in audio time even if no animation frame runs", () => {
    const { clock } = setup(0, 38.32);
    const media = Object.assign(new EventTarget(), {
      currentTime: 24.07 + 4.52, readyState: 2, paused: true, seeking: true, ended: false, pause: vi.fn(),
    });
    const gain = { cancelScheduledValues: vi.fn(), setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
    const context = { currentTime: 5 };
    const gate = { gain, context } as unknown as GainNode;
    clock.seek(4.52, 9.87);
    const detach = clock.attachMedia(media, 24.07, gate);
    clock.start();
    expect(gain.linearRampToValueAtTime).not.toHaveBeenCalled();
    context.currentTime = 27;
    Object.assign(media, { paused: false, readyState: 4, seeking: false });
    media.dispatchEvent(new Event("playing"));
    expect(gain.linearRampToValueAtTime.mock.lastCall?.[1]).toBeCloseTo(32.35, 6);
    context.currentTime = 29;
    media.currentTime = 24.07 + 5.52;
    media.dispatchEvent(new Event("playing"));
    expect(gain.linearRampToValueAtTime.mock.lastCall?.[1]).toBeCloseTo(33.35, 6);
    context.currentTime = 34;
    media.currentTime = 24.07 + 10.37;
    media.dispatchEvent(new Event("timeupdate"));
    expect(gain.setValueAtTime).toHaveBeenLastCalledWith(0, 34);
    clock.seek(12.56, 17.91);
    expect(gain.setValueAtTime).toHaveBeenLastCalledWith(1, 34);
    media.dispatchEvent(new Event("timeupdate"));
    expect(gain.setValueAtTime).toHaveBeenLastCalledWith(1, 34);
    media.currentTime = 24.07 + 12.56;
    clock.attachMedia(media, 24.07, gate);
    detach();
    expect(gain.linearRampToValueAtTime.mock.lastCall?.[1]).toBeCloseTo(39.35, 6);
    clock.stop();
    media.dispatchEvent(new Event("timeupdate"));
    expect(gain.linearRampToValueAtTime).toHaveBeenCalledTimes(3);
    expect(gain.setValueAtTime).toHaveBeenLastCalledWith(1, 34);
  });
  it("does not schedule an audition cutoff on ordinary playback", () => {
    const { clock } = setup();
    const gain = { cancelScheduledValues: vi.fn() };
    const media = { currentTime: .5, readyState: 4, paused: false, seeking: false, ended: false, pause: vi.fn() };
    const detach = clock.attachMedia(media, 0, { gain } as unknown as GainNode);
    clock.start();
    detach();
    expect(gain.cancelScheduledValues).not.toHaveBeenCalled();
  });
  it("plays only the requested line through buffering, then resumes normally", () => {
    const { clock, advance, onTime, onEnd, frames } = setup();
    clock.seek(18, 19.2);
    clock.start();
    advance(400);
    clock.setBlocked(true);
    advance(12000);
    expect(onTime).toHaveBeenLastCalledWith(18.4);
    expect(onEnd).not.toHaveBeenCalled();
    clock.setBlocked(false);
    advance(960);
    expect(onTime).toHaveBeenLastCalledWith(19.2);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
    clock.stop();
    clock.start();
    advance(900);
    expect(onTime).toHaveBeenLastCalledWith(20);
    expect(onEnd).toHaveBeenCalledTimes(2);
  });

  it("replaces a playing excerpt and releases the limit on seek or pause", () => {
    const { clock, advance, onTime, onEnd } = setup();
    clock.start();
    clock.seek(5, 6);
    advance(400);
    clock.seek(10, 11);
    advance(500);
    expect(onTime).toHaveBeenLastCalledWith(10.5);
    clock.seek(8);
    advance(4000);
    expect(onTime).toHaveBeenLastCalledWith(12);
    clock.seek(8, 8.5);
    advance(250);
    clock.stop();
    clock.start();
    advance(750);
    expect(onTime).toHaveBeenLastCalledWith(9);
    expect(onEnd).not.toHaveBeenCalled();
    clock.seek(19.5, 20.25);
    advance(800);
    expect(onTime).toHaveBeenLastCalledWith(20);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("follows a single sounding take across late renders and pauses on the review boundary", () => {
    const { clock, advance, onTime, onEnd } = setup(12.56, 38.32);
    const media = { currentTime: 24.07 + 12.56, readyState: 4, paused: false,
      ended: false, seeking: false, pause: vi.fn() };
    clock.seek(12.56, 17.9);
    const detach = clock.attachMedia(media, 24.07);
    clock.start();
    for (const t of [13.28, 13.85, 14.22, 16.9]) {
      media.currentTime = 24.07 + t;
      advance(260);
      expect(onTime.mock.lastCall?.[0]).toBeCloseTo(t, 6);
      expect(media.pause).not.toHaveBeenCalled();
    }
    clock.setBlocked(true);
    advance(30000);
    expect(onTime).toHaveBeenCalledTimes(4);
    clock.setBlocked(false);
    media.currentTime = 24.07 + 17.93;
    advance(50);
    expect(onTime).toHaveBeenLastCalledWith(17.9);
    expect(media.pause).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    detach();
  });

  it("drops a stale source on seek, accepts a new one and hands off at media end", () => {
    const { clock, advance, onTime } = setup(12.56);
    const source = { currentTime: 12.95, readyState: 4, paused: false,
      ended: false, seeking: false, pause: vi.fn() };
    const detach = clock.attachMedia(source, 0);
    clock.start();
    clock.seek(2.5);
    advance(50);
    expect(onTime).toHaveBeenLastCalledWith(2.55);
    const next = { ...source, currentTime: 3.17 };
    clock.attachMedia(next, 0);
    detach();
    advance(50);
    expect(onTime).toHaveBeenLastCalledWith(3.17);
    next.ended = true;
    advance(100);
    expect(onTime.mock.lastCall?.[0]).toBeCloseTo(3.27);
  });

  it("holds an unloaded preview and all elapsed loading time before starting", () => {
    const { clock, advance, onTime, frames } = setup(4);
    clock.setBlocked(true);
    clock.start();
    advance(30000);
    expect(onTime).not.toHaveBeenCalled();
    expect(frames.size).toBe(0);
    clock.setBlocked(false);
    advance(20);
    expect(onTime).toHaveBeenLastCalledWith(4.02);
  });

  it("freezes a buffering cut, permits seeking while blocked, and ignores stale frames", () => {
    const { clock, advance, onTime, frames } = setup(4);
    clock.start();
    advance(200);
    const stale = [...frames.values()][0];
    clock.setBlocked(true);
    stale(90000);
    advance(30000);
    expect(onTime).toHaveBeenLastCalledWith(4.2);
    clock.seek(12);
    clock.setBlocked(false);
    advance(20);
    expect(onTime).toHaveBeenLastCalledWith(12.02);
  });

  it("does not restart playback when media finishes loading after the user pauses", () => {
    const { clock, advance, onTime, frames } = setup(4);
    clock.start();
    advance(100);
    clock.setBlocked(true);
    advance(5000);
    clock.stop();
    clock.setBlocked(false);
    advance(1000);
    expect(frames.size).toBe(0);
    expect(onTime).toHaveBeenCalledTimes(1);
    clock.start();
    advance(100);
    expect(onTime.mock.lastCall?.[0]).toBeCloseTo(4.2, 9);
  });
  it("updates at animation-frame cadence without losing elapsed time on slow frames", () => {
    const { clock, advance, onTime, frames } = setup(4);
    clock.start();
    advance(16);
    expect(onTime).toHaveBeenLastCalledWith(4.016);
    advance(584);
    expect(onTime).toHaveBeenLastCalledWith(4.6);
    expect(frames.size).toBe(1);
    clock.stop();
    expect(frames.size).toBe(0);
  });

  it("reanchors backward and forward seeks while playback continues", () => {
    const { clock, advance, onTime } = setup(4);
    clock.start();
    advance(100);
    clock.seek(12);
    advance(25);
    expect(onTime).toHaveBeenLastCalledWith(12.025);
    clock.seek(1);
    advance(25);
    expect(onTime).toHaveBeenLastCalledWith(1.025);
  });

  it("stops completely while paused and resumes from the same timeline position", () => {
    const { clock, advance, onTime } = setup(4);
    clock.start();
    advance(200);
    clock.stop();
    advance(5000);
    expect(onTime).toHaveBeenCalledTimes(1);
    clock.start();
    advance(100);
    expect(onTime).toHaveBeenLastCalledWith(4.3);
  });

  it("uses updated duration without resetting progress and stops exactly at the end", () => {
    const { clock, advance, onTime, onEnd, frames } = setup(0, 2);
    clock.start();
    advance(1500);
    clock.setDuration(4);
    advance(2000);
    expect(onTime).toHaveBeenLastCalledWith(3.5);
    expect(onEnd).not.toHaveBeenCalled();
    advance(1000);
    expect(onTime).toHaveBeenLastCalledWith(4);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(frames.size).toBe(0);
  });

  it("rejects stale callbacks after a project switch or a stop/start cycle", () => {
    const { clock, advance, onTime, frames } = setup(4);
    clock.start();
    const stale = [...frames.values()][0];
    clock.stop();
    clock.setDuration(10);
    clock.seek(2);
    clock.start();
    stale(9000);
    expect(onTime).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
    advance(20);
    expect(onTime).toHaveBeenLastCalledWith(2.02);
  });
});

describe("preloaded timeline cues", () => {
  const cue = { start: 1.05, duration: .054 } as TimelineClip;

  it("plays once between paints while inside the live audition", () => {
    vi.useFakeTimers();
    try {
      const { clock, elapse, onTime } = setup(1);
      const play = vi.fn();
      clock.seek(1, 1.08);
      clock.start();
      schedulePreviewCue(clock.cueClock, cue, play);
      elapse(52);
      vi.advanceTimersByTime(52);
      expect(play).toHaveBeenCalledTimes(1);
      expect(onTime).not.toHaveBeenCalled();
      elapse(60);
      vi.advanceTimersByTime(60);
      expect(clock.cueClock()).toBeUndefined();
      expect(play).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it.each(["audition", "seek", "hold", "restart", "moved", "trimmed", "late", "single take"])(
    "does not fire a pending attack after a clock change or cutoff (%s)",
    reason => {
      vi.useFakeTimers();
      try {
        const { clock, elapse } = setup(1);
        const play = vi.fn();
        if (reason === "audition") clock.seek(1, cue.start);
        clock.start();
        const cleanup = schedulePreviewCue(clock.cueClock, cue, play);
        if (reason === "seek") clock.seek(1);
        if (reason === "hold") { clock.setBlocked(true); clock.setBlocked(false); }
        if (reason === "restart") { clock.stop(); clock.start(); }
        if (reason === "moved") cleanup?.();
        if (reason === "trimmed") clock.setDuration(cue.start);
        if (reason === "single take")
          clock.attachMedia({
            currentTime: 1, readyState: 4, paused: false, seeking: false, ended: false, pause: vi.fn(),
          }, 0);
        elapse(reason === "late" ? 130 : 52);
        vi.advanceTimersByTime(130);
        expect(play).not.toHaveBeenCalled();
      } finally { vi.useRealTimers(); }
    }
  );

  it("rearms on resume and leaves a blocked clock disarmed", () => {
    vi.useFakeTimers();
    try {
      const { clock, elapse } = setup(1);
      const play = vi.fn();
      expect(schedulePreviewCue(clock.cueClock, cue, play)).toBeUndefined();
      clock.start();
      schedulePreviewCue(clock.cueClock, cue, play);
      clock.setBlocked(true);
      expect(schedulePreviewCue(clock.cueClock, cue, play)).toBeUndefined();
      elapse(1000);
      vi.advanceTimersByTime(1000);
      expect(play).not.toHaveBeenCalled();
      clock.setBlocked(false);
      schedulePreviewCue(clock.cueClock, cue, play);
      elapse(52);
      vi.advanceTimersByTime(52);
      expect(play).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });
});
