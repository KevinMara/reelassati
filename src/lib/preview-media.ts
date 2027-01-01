import type { TimelineClip } from "@contracts/workspace";
import { clipLaneKind, clipLaneNumber } from "@contracts/timeline-layers";

const EPSILON = 0.000001;
const PRELOAD_SECONDS = 2;
const PRELOAD_RUNS_PER_LANE = 2;

/** Clip intervals are end-exclusive. At the project endpoint, retain its final
 * sample instead of unmounting the picture. Only evaluation is nudged; genuine
 * gaps (including trailing gaps) still have no active media at that sample. */
export function previewEvaluationTime(
  time: number,
  duration: number,
  frameRate = 30
) {
  const frame = 1 / Math.max(1, Number.isFinite(frameRate) ? frameRate : 30);
  return duration > 0 && time >= duration && time <= duration + frame + EPSILON
    ? Math.max(0, duration - Math.min(EPSILON, duration / 2))
    : time;
}

export interface PreviewMediaRun {
  key: string;
  lane: string;
  clips: TimelineClip[];
}

const laneKey = (clip: TimelineClip) =>
  `${clipLaneKind(clip)}:${clipLaneNumber(clip)}`;

/** A split changes editorial properties, but need not replace a running decoder. */
export function continuousPreviewMedia(a: TimelineClip, b: TimelineClip) {
  return (
    !!a.assetId &&
    a.assetId === b.assetId &&
    laneKey(a) === laneKey(b) &&
    Math.abs(a.start + a.duration - b.start) <= EPSILON &&
    Math.abs(a.inPoint + a.duration * (a.speed ?? 1) - b.inPoint) <= EPSILON
  );
}

export function previewMediaRuns(clips: TimelineClip[]): PreviewMediaRun[] {
  const runs: PreviewMediaRun[] = [];
  const latest = new Map<string, PreviewMediaRun>();
  for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
    if (clip.graphic || clip.track === "captions" || !clip.assetId) continue;
    const lane = laneKey(clip);
    const source = JSON.stringify([lane, clip.assetId]);
    const previous = latest.get(source);
    if (
      previous &&
      continuousPreviewMedia(previous.clips[previous.clips.length - 1], clip)
    ) {
      previous.clips.push(clip);
    } else {
      const run = { key: clip.id, lane, clips: [clip] };
      runs.push(run);
      latest.set(source, run);
    }
  }
  return runs;
}

/** Keep active decoders and a bounded, paused preroll for upcoming source jumps. */
export function previewMediaAt(runs: PreviewMediaRun[], time: number) {
  const upcoming = new Map<string, number>();
  return runs.flatMap(run => {
    const active = run.clips.find(
      clip => clip.start <= time && clip.start + clip.duration > time
    );
    if (active) return [{ key: run.key, clip: active, active: true }];
    const first = run.clips[0];
    if (first.start <= time || first.start > time + PRELOAD_SECONDS) return [];
    const count = upcoming.get(run.lane) ?? 0;
    if (count >= PRELOAD_RUNS_PER_LANE) return [];
    upcoming.set(run.lane, count + 1);
    return [{ key: run.key, clip: first, active: false }];
  });
}

// Starting the native compositor can cost several hundred milliseconds. Keep
// its canvas across an unchanged split. A moved piece can reuse it during a
// short gap, but never show the compositor before the piece actually starts.
const GRAPHIC_PREROLL = 1;

export function nativeGraphicRuns(clips: TimelineClip[]) {
  const runs: PreviewMediaRun[] = [];
  const latest = new Map<string, PreviewMediaRun>();
  for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
    if (!clip.graphic?.native || clip.hidden || clip.track === "captions") continue;
    const lane = laneKey(clip);
    const run = latest.get(lane);
    const last = run?.clips[run.clips.length - 1];
    if (
      run && last &&
      clip.start >= last.start + last.duration &&
      clip.start - last.start - last.duration <= GRAPHIC_PREROLL &&
      last.graphicDuration !== undefined &&
      last.graphicDuration === clip.graphicDuration &&
      Math.abs(last.inPoint + last.duration * (last.speed ?? 1) - clip.inPoint) <= EPSILON &&
      JSON.stringify(last.graphic) === JSON.stringify(clip.graphic)
    ) {
      run.clips.push(clip);
    } else {
      const next = { key: clip.id, lane, clips: [clip] };
      runs.push(next);
      latest.set(lane, next);
    }
  }
  return runs;
}

/** Only one extra native compositor, with no speculative library downloads. */
export function nativeGraphicsAt(runs: PreviewMediaRun[], time: number) {
  type Layer = { key: string; clip: TimelineClip; active: boolean };
  const layers: Layer[] = [];
  let upcoming: Layer | undefined;
  for (const run of runs) {
    const clip = run.clips.find(c => c.start + c.duration > time);
    if (!clip) continue;
    if (clip.start <= time) {
      layers.push({ key: run.key, clip, active: true });
    } else if (
      !clip.graphic?.native?.photoAssetId &&
      clip.start - time <= GRAPHIC_PREROLL &&
      (!upcoming || upcoming.clip.start > clip.start)
    ) {
      upcoming = { key: run.key, clip, active: false };
    }
  }
  if (upcoming) layers.push(upcoming);
  return layers;
}

export function previewSourceTime(clip: TimelineClip, time: number) {
  return (
    clip.inPoint +
    Math.max(0, Math.min(clip.duration, time - clip.start)) * (clip.speed ?? 1)
  );
}

type PreviewMedia = Pick<
  HTMLMediaElement,
  | "currentTime"
  | "readyState"
  | "playbackRate"
  | "paused"
  | "ended"
  | "seeking"
  | "play"
  | "pause"
  | "addEventListener"
  | "removeEventListener"
>;

/** Transport lifetime matches the media element, including unresolved play requests. */
export function createPreviewMediaTransport(media: PreviewMedia) {
  let pendingPlay: Promise<void> | undefined;
  let cued = false;
  let buffering = false;
  let speed = 1;
  let sourceTime = 0;
  let playing = false;
  let lastSyncAt = 0;
  let driftBeganAt: number | undefined;
  let nextAlignmentAt = 0;
  const apply = (explicitSeek: boolean, cue = false) => {
    const advance =
      playing && (!buffering || media.readyState < 3 || media.seeking);
    // A held companion already has a frame. Seeking it while pausing creates
    // another waiting event and can keep the shared clock blocked indefinitely.
    const drift = sourceTime - media.currentTime;
    // A continuously playing decoder owns its sample clock. Repeatedly seeking
    // it to UI ticks (including a frozen tick) can replay the same frames or
    // restart a short sound. New runs, user moves and timeline jumps still cue.
    if (media.readyState >= 1 && (!cued || explicitSeek || cue || !playing)) {
      // The same instant can straddle two source frames even when the
      // decoders differ by only a few milliseconds. Honor paused positions
      // and explicit seeks exactly. Keep the running decoder's drift budget.
      const tolerance = explicitSeek || !playing ? EPSILON : media.paused ? 0.015 : 0.25;
      if (
        (!media.seeking || !playing || explicitSeek) &&
        Math.abs(drift) > tolerance
      )
        media.currentTime = sourceTime;
      cued = true;
    }
    if (media.playbackRate !== speed) media.playbackRate = speed;
    if (!advance) {
      if (!media.paused || pendingPlay) media.pause();
      pendingPlay = undefined;
    } else if (
      media.readyState >= 1 &&
      media.paused &&
      !media.ended &&
      !pendingPlay
    ) {
      const request = media.play();
      pendingPlay = request;
      void request
        .catch(() => undefined)
        .finally(() => {
          if (pendingPlay === request) pendingPlay = undefined;
        });
    }
  };
  // When one track is stalled, another track can become ready without
  // changing aggregate readiness or advancing the timeline.
  const refreshHeldDecoder = () => {
    if (buffering) apply(false);
  };
  const events = ["waiting", "loadeddata", "canplay", "seeked"];
  for (const event of events) media.addEventListener(event, refreshHeldDecoder);
  return {
    sync(
      nextTime: number,
      nextSpeed: number,
      nextPlaying: boolean,
      explicitSeek = false,
      sharedClockHeld = false,
      ownsClock = false
    ) {
      const now = performance.now();
      const elapsedSource = ((now - lastSyncAt) * speed) / 1000;
      const step = nextTime - sourceTime;
      const jump =
        playing &&
        nextPlaying &&
        (step < -0.015 ||
          (step > elapsedSource + 0.25 && nextTime > media.currentTime + 0.25));
      const starting = !playing && nextPlaying;
      const recuing = explicitSeek || jump || starting;
      // Single late renders give a false drift signal. Only realign a running
      // decoder after its offset persists across advancing, ready timeline samples.
      if (recuing) nextAlignmentAt = nextTime;
      if (
        recuing ||
        ownsClock ||
        !nextPlaying ||
        sharedClockHeld ||
        media.seeking ||
        media.paused ||
        media.ended ||
        media.readyState < 3 ||
        Math.abs(nextTime - media.currentTime) < 0.35
      )
        driftBeganAt = undefined;
      else if (step > 0) driftBeganAt ??= nextTime;
      const align =
        driftBeganAt !== undefined &&
        nextTime - driftBeganAt >= 0.4 * nextSpeed &&
        nextTime >= nextAlignmentAt;
      if (align) {
        driftBeganAt = undefined;
        nextAlignmentAt = nextTime + 1.5 * nextSpeed;
      }
      sourceTime = nextTime;
      speed = nextSpeed;
      playing = nextPlaying;
      buffering = playing && sharedClockHeld;
      lastSyncAt = now;
      apply(explicitSeek, jump || starting || align);
    },
    dispose() {
      for (const event of events)
        media.removeEventListener(event, refreshHeldDecoder);
      media.pause();
      pendingPlay = undefined;
    },
  };
}
