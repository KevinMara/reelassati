interface PlaybackScheduler {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
  onTime(time: number): void;
  onEnd(): void;
}

type ClockMedia = Pick<HTMLMediaElement,
  "currentTime" | "readyState" | "paused" | "seeking" | "ended" | "pause">;
export type AttachTimelineMedia = (media: ClockMedia, inPoint: number) => () => void;

/** Multiple sources share elapsed time. One continuous take can supply
 * its own clock, including when playback starts before React finishes. */
export function createTimelinePlaybackClock(
  initialTime: number,
  initialDuration: number,
  scheduler: PlaybackScheduler
) {
  let duration = initialDuration;
  const bounded = (value: number) => Math.max(0, Math.min(duration, value));
  let time = bounded(initialTime);
  let anchorTime = time;
  let anchorNow = 0;
  let running = false;
  let blocked = false;
  // Audition against the same buffered clock as the picture. A wall-clock
  // timeout could finish before a remote clip has even started playing.
  let listenUntil: number | undefined;
  let generation = 0;
  let pending: number | undefined;
  const endTime = () => Math.min(duration, listenUntil ?? duration);
  let source: { media: ClockMedia; inPoint: number } | undefined;
  const sample = (now: number) => {
    if (source) {
      const { media, inPoint } = source;
      if (!media.paused && !media.seeking && !media.ended && media.readyState >= 3 &&
          Number.isFinite(media.currentTime) && media.currentTime >= inPoint - .015) {
        anchorNow = now;
        // A decimated frame must never replay an already audible word.
        anchorTime = Math.max(time, bounded(media.currentTime - inPoint));
      }
    }
    return Math.min(endTime(), bounded(anchorTime + Math.max(0, now - anchorNow) / 1000));
  };
  const cancel = () => {
    if (pending !== undefined) scheduler.cancelFrame(pending);
    pending = undefined;
  };
  const frame = (now: number, token: number) => {
    if (!running || blocked || token !== generation) return;
    pending = undefined;
    time = sample(now);
    scheduler.onTime(time);
    if (time >= endTime()) {
      listenUntil = undefined;
      running = false;
      // Stop at the sampled boundary, before a slow caption panel repaints.
      if (source && !source.media.paused) source.media.pause();
      scheduler.onEnd();
    } else if (running && !blocked && token === generation)
      pending = scheduler.requestFrame(now => frame(now, token));
  };
  return {
    attachMedia(media: ClockMedia, inPoint: number) {
      const active = { media, inPoint };
      source = active;
      return () => { if (source === active) source = undefined; };
    },
    start() {
      if (running) return;
      running = true;
      anchorTime = time;
      anchorNow = scheduler.now();
      const token = ++generation;
      if (!blocked) pending = scheduler.requestFrame(now => frame(now, token));
    },
    stop() {
      if (running && !blocked) time = sample(scheduler.now());
      listenUntil = undefined;
      running = false;
      generation++;
      cancel();
    },
    /** Freeze at the last displayed sample. Loading time must never become a seek. */
    setBlocked(next: boolean) {
      if (next === blocked) return;
      blocked = next;
      generation++;
      cancel();
      anchorTime = time;
      anchorNow = scheduler.now();
      if (running && !blocked) {
        const token = generation;
        pending = scheduler.requestFrame(now => frame(now, token));
      }
    },
    seek(nextTime: number, until?: number) {
      // The layer reattaches after it has acted on the new seek version.
      source = undefined;
      time = bounded(nextTime);
      listenUntil = until !== undefined && Number.isFinite(until) && until > time
        ? bounded(until) : undefined;
      anchorTime = time;
      anchorNow = scheduler.now();
    },
    setDuration(nextDuration: number) {
      duration = Math.max(0, nextDuration);
      time = bounded(time);
    },
  };
}
