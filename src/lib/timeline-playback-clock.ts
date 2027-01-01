interface PlaybackScheduler {
  now(): number;
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
  onTime(time: number): void;
  onEnd(): void;
}

export type PreviewCueClock = {
  (): { time: number; end: number; epoch: number } | undefined;
  watchGate?(read: () => GainNode | undefined, pause?: (time: number) => void): () => void;
};

type ClockMedia = Pick<HTMLMediaElement,
  "currentTime" | "readyState" | "paused" | "seeking" | "ended" | "pause"> &
  Partial<Pick<HTMLMediaElement, "addEventListener" | "removeEventListener">>;
export type AttachTimelineMedia = (media: ClockMedia, inPoint: number, gate?: GainNode, window?: MediaWindow) => () => void;

/** A displayed source can contain speech beyond the selected timeline cut.
 * One continuous decoder gets a single gate across adjacent splits. */
type MediaWindow = { end: number; shared: boolean };

// Keep the intrinsic zero and discard the old schedule, including the
// implicit event at currentTime that can round up by a sample.
function silence(gain: AudioParam) {
  gain.value = 0;
  gain.cancelScheduledValues(0);
}

function audioWindow(
  media: ClockMedia,
  node: GainNode,
  bounds: MediaWindow,
  frame: () => { time: number; end: number; audition: boolean; blocked: boolean }
) {
  const { gain, context } = node;
  let live = true;
  let start: { at: number; time: number } | undefined;
  const close = () => {
    start = undefined;
    silence(gain);
  };
  const schedule = () => {
    const clock = frame();
    if (!live || !start || clock.blocked) return;
    const rate = context.sampleRate;
    const end = Math.min(bounds.end, clock.end);
    const pairs = Math.round(end * rate) - Math.round(start.time * rate);
    // Place a step between the last included sample and the first
    // excluded one. A rounded sum of two seconds can leak one sample.
    const at = (Math.round(start.at * rate) + pairs - .5) / rate;
    const now = context.currentTime;
    if (pairs <= 0 || at <= now) return silence(gain);
    // A previous cutoff can have already reached zero on the audio
    // thread. Explicitly schedule the new opening even on the same node.
    gain.cancelScheduledValues(0);
    gain.setValueAtTime(1, now);
    if (clock.audition && !bounds.shared && end === clock.end && at - now > .004) {
      gain.setValueAtTime(1, at - .004);
      gain.linearRampToValueAtTime(0, at);
    } else gain.setValueAtTime(0, at);
  };
  const arm = () => {
    const clock = frame();
    if (!live || start || clock.blocked || media.paused || media.seeking ||
        media.ended || media.readyState < 3 || !Number.isFinite(media.currentTime)) return;
    start = { at: context.currentTime, time: clock.time };
    schedule();
  };
  const events = ["playing", "seeked", "canplay"];
  for (const event of events) media.addEventListener?.(event, arm);
  arm();
  if (!start) close();
  return {
    close,
    arm,
    schedule,
    release() {
      if (!live) return;
      live = false;
      for (const event of events) media.removeEventListener?.(event, arm);
      close();
    },
  };
}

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
  const windows = new Set<ReturnType<typeof audioWindow>>();
  const cues = new Set<{ read: () => GainNode | undefined; pause?: (time: number) => void }>();
  const endWindows = () => {
    // A prepared cue may already be sounding between paints. Close its gate
    // without altering the authored mix or its gain envelope.
    for (const { read } of cues) {
      const node = read();
      if (node) silence(node.gain);
    }
    for (const item of windows) item.release();
    windows.clear();
  };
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
      endWindows();
      listenUntil = undefined;
      running = false;
      // Stop at the sampled boundary, before a slow caption panel repaints.
      if (source && !source.media.paused) source.media.pause();
      scheduler.onEnd();
    } else if (running && !blocked && token === generation)
      pending = scheduler.requestFrame(now => frame(now, token));
  };
  const stop = () => {
    endWindows();
    if (running && !blocked) time = sample(scheduler.now());
    detach();
    listenUntil = undefined;
    running = false;
    generation++;
    cancel();
  };
  // Only a running shared clock can authorize a cue between paints.
  const cueClock: PreviewCueClock = () => {
    if (!running || blocked || source) return;
    const now = sample(scheduler.now()), end = endTime();
    if (now < end) return { time: now, end, epoch: cueEpoch };
  };
  cueClock.watchGate = (read, pause) => {
    const cue = { read, pause };
    cues.add(cue);
    return () => { cues.delete(cue); };
  };
  return {
    cueClock,
    attachMedia(media: ClockMedia, inPoint: number, gate?: GainNode, window?: MediaWindow) {
      if (!window?.shared) detach();
      const session = gate && window && audioWindow(media, gate, window, () => ({
        time, end: endTime(), audition: listenUntil !== undefined, blocked,
      }));
      if (session) windows.add(session);
      const release = () => {
        if (session && windows.delete(session)) session.release();
      };
      if (window?.shared) return release;
      const active = { media, inPoint, release: gate && !window && listenUntil !== undefined
        ? listeningGate(media, gate, inPoint + endTime()) : release };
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
    stop,
    pause() {
      const active = running && !blocked;
      stop();
      if (active) for (const cue of cues) cue.pause?.(time);
      // Park the picture at the sampled pause even between paints.
      scheduler.onTime(time);
    },
    /** Freeze at the last displayed sample. Loading time must never become a seek. */
    setBlocked(next: boolean) {
      if (next === blocked) return;
      blocked = next;
      for (const item of windows) {
        if (blocked) item.close();
        else item.arm();
      }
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
      endWindows();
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
      if (nextDuration === duration) return;
      duration = Math.max(0, nextDuration);
      for (const item of windows) item.schedule();
      time = bounded(time);
    },
  };
}
