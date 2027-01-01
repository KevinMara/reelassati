interface PlaybackScheduler {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
  onTime(time: number): void;
  onEnd(): void;
}

export type PreviewCueClock = () =>
  { time: number; end: number; epoch: number } | undefined;

type ClockMedia = Pick<HTMLMediaElement,
  "currentTime" | "readyState" | "paused" | "seeking" | "ended" | "pause"> &
  Partial<Pick<HTMLMediaElement, "addEventListener" | "removeEventListener">>;
export type AttachTimelineMedia = (media: ClockMedia, inPoint: number, gate?: GainNode) => () => void;

// Animation frames can arrive a syllable late. Schedule the listening
// boundary in the audio graph, separate from the clip's mix automation.
// Only an advancing, buffered source establishes a usable clock.
function listeningGate(media: ClockMedia, gate: GainNode, end: number) {
  const { gain, context } = gate;
  const clear = () => {
    const now = context.currentTime;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(1, now);
  };
  const sync = () => {
    if (media.paused || media.seeking || media.ended || media.readyState < 3 ||
      !Number.isFinite(media.currentTime)) return;
    const now = context.currentTime;
    const left = Math.max(0, end - media.currentTime);
    gain.cancelScheduledValues(now);
    if (left <= .004) {
      gain.setValueAtTime(0, now);
      return;
    }
    gain.setValueAtTime(1, now);
    gain.setValueAtTime(1, now + left - .004);
    gain.linearRampToValueAtTime(0, now + left);
  };
  const events = ["playing", "seeked", "timeupdate"];
  for (const name of events) media.addEventListener?.(name, sync);
  sync();
  return () => {
    for (const name of events) media.removeEventListener?.(name, sync);
    clear();
  };
}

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
  let cueEpoch = 0;
  let pending: number | undefined;
  const endTime = () => Math.min(duration, listenUntil ?? duration);
  let source: { media: ClockMedia; inPoint: number; release?: () => void } | undefined;
  const detach = () => {
    source?.release?.();
    source = undefined;
  };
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
    cueEpoch++;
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
    // Only the running, shared clock can authorize a cue between paints.
    // A held timeline or the end of a bounded audition must never start it.
    cueClock(): ReturnType<PreviewCueClock> {
      if (!running || blocked || source) return;
      const now = sample(scheduler.now()), end = endTime();
      if (now < end) return { time: now, end, epoch: cueEpoch };
    },
    attachMedia(media: ClockMedia, inPoint: number, gate?: GainNode) {
      detach();
      const active = { media, inPoint, release: gate && listenUntil !== undefined
        ? listeningGate(media, gate, inPoint + endTime()) : undefined };
      source = active;
      return () => { if (source === active) detach(); };
    },
    start() {
      if (running) return;
      cueEpoch++;
      running = true;
      anchorTime = time;
      anchorNow = scheduler.now();
      const token = ++generation;
      if (!blocked) pending = scheduler.requestFrame(now => frame(now, token));
    },
    stop() {
      if (running && !blocked) time = sample(scheduler.now());
      detach();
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
      cueEpoch++;
      // The layer reattaches after it has acted on the new seek version.
      detach();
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
