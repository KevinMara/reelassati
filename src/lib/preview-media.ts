import type { Asset, TimelineClip } from "@contracts/workspace";
import type { PreviewCueClock } from "./timeline-playback-clock";
import { audioBaseVolume } from "@contracts/audio-mix";
import { catalogAttackFrame, editorAudioCatalog } from "@contracts/editor-audio-catalog";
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

// Keep a muted audio-only layer loaded for subsequent edits without
// letting its seek hold the shared speech/picture clock.
export function silentPreviewLayer(clip: TimelineClip, asset: Asset, trackGain: number) {
  return (asset.kind === "audio" || clip.track === "audio") &&
    (!!clip.muted || audioBaseVolume(clip) === 0 || trackGain === 0);
}

// Keep source recordings, beds and effects with unknown attacks on the
// normal transport. Only short measured catalog cues can be primed.
const shortEffects = new Map(
  editorAudioCatalog
    .filter(item => item.duration <= 1 && catalogAttackFrame(item) !== undefined)
    .map(item => ["builtin-audio:" + item.id, item] as const)
);

export function isShortPreviewEffect(clip: TimelineClip, asset: Asset) {
  const duration = shortEffects.get(asset.variantGroupId ?? "")?.duration;
  return duration !== undefined && asset.status === "ready" &&
    asset.kind === "audio" && clip.track === "audio" &&
    asset.id === clip.assetId && !clip.muted &&
    clip.inPoint === 0 && clip.duration > 0 && clip.duration <= duration + EPSILON &&
    (clip.speed ?? 1) === 1 &&
    !clip.audioMix?.gainKeys?.length &&
    (clip.fadeIn ?? 0) + (clip.fadeOut ?? 0) <= clip.duration;
}

// A fresh MP3 seek can discard the already decoded release of a short
// sound. On a real pause, retain that decoder only for a complete,
// measured cue within half the ordinary 15 ms startup tolerance.
export function parkPreviewCue(
  media: Pick<HTMLMediaElement, "currentTime" | "readyState" | "paused" | "ended" |
    "seeking" | "duration" | "muted" | "playbackRate" | "error" | "pause">,
  clip: TimelineClip,
  asset: Asset,
  time: number
) {
  const item = shortEffects.get(asset.variantGroupId ?? "");
  if (!item || !item.file.endsWith(".mp3") || asset.contentType !== "audio/mpeg" ||
      !isShortPreviewEffect(clip, asset) || asset.duration !== item.duration ||
      ![clip.duration, clip.outPoint, media.duration].every(
        value => Math.abs(value - item.duration) <= EPSILON
      ) || media.paused || media.ended || media.seeking || media.readyState < 3 ||
      media.error || media.muted || media.playbackRate !== 1) return;
  const elapsed = time - clip.start;
  const close = () => media.currentTime > 0 && media.currentTime < clip.duration &&
    Math.abs(media.currentTime - elapsed) <= .0075;
  if (!(elapsed > 0 && elapsed < clip.duration) || !close()) return;
  media.pause();
  if (media.paused && close()) return { time, position: media.currentTime };
}

/** A prepared effect may start between paints. Never cross a paused,
 * blocked, sought or already-finished audition. */
export function schedulePreviewCue(
  clock: PreviewCueClock,
  clip: TimelineClip,
  play: () => void
) {
  const first = clock();
  if (!first || clip.start >= first.end || clip.start - first.time > 0.1)
    return;
  const timer = setTimeout(() => {
    const current = clock();
    if (current && current.epoch === first.epoch && current.time >= clip.start &&
        current.time < Math.min(current.end, clip.start + Math.min(0.05, clip.duration)))
      play();
  }, Math.max(0, Math.ceil((clip.start - first.time) * 1000)));
  return () => clearTimeout(timer);
}

/** A just-delivered paint can still describe the last frame before a
 * timed attack. Do not pause that same attack and launch it a second time. */
export function previewCueInFlight(
  clip: TimelineClip,
  attack: { start: number; epoch: number } | undefined,
  clock: ReturnType<PreviewCueClock>
) {
  return !!attack && attack.start === clip.start && clock?.epoch === attack.epoch &&
    clock.time >= clip.start && clock.time < Math.min(clock.end, clip.start + clip.duration);
}

/** Keep the fade on its audio clock. Neither that source interval nor
 * the timeline interval (including a shorter audition) may be extended. */
export function previewCueTiming(
  clip: TimelineClip,
  time: number,
  elapsed: number | undefined,
  clock: ReturnType<PreviewCueClock>
) {
  const end = clip.start + clip.duration;
  const position = elapsed === undefined ? time : clip.start + Math.max(0, elapsed);
  const limit = Math.min(end, clock?.end ?? end) - Math.max(time, clock?.time ?? time);
  return { position, remaining: Math.max(0, Math.min(end - position, limit)) };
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

export function previewSourceTime(
  clip: TimelineClip,
  time: number,
  pausedTransitionRate?: number
) {
  const local = Math.max(0, Math.min(clip.duration, time - clip.start));
  // A generated silent wipe has one picture per local tick. Seeking to
  // a repeating decimal can truncate into the previous MP4 sample. Step
  // just inside the requested picture on exact, paused frame boundaries.
  if (
    pausedTransitionRate && local > 0 && local < clip.duration &&
    Math.abs(local * pausedTransitionRate - Math.round(local * pausedTransitionRate)) < 1e-7
  )
    return Math.min(clip.duration, local + 0.000005);
  return clip.inPoint + local * (clip.speed ?? 1);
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
  let awaitingSeek = false;
  let cued = false;
  let buffering = false;
  let speed = 1;
  let sourceTime = 0;
  let lastSeek: number | undefined;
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
      // Chromium can round twice when setting and reading currentTime.
      // Reissuing that same request on every ready event stalls all layers.
      const precision = lastSeek === sourceTime ? 2 * EPSILON : EPSILON;
      const tolerance = explicitSeek || !playing ? precision : media.paused ? 0.015 : 0.25;
      if (
        (!media.seeking || !playing || explicitSeek) &&
        Math.abs(drift) > tolerance
      ) {
        // Seeking while playing, or starting a line with a seek, can
        // consume the first syllable while the preview is still held.
        if (explicitSeek && playing) {
          if (!media.paused || pendingPlay) media.pause();
          pendingPlay = undefined;
          awaitingSeek = true;
        }
        lastSeek = sourceTime;
        media.currentTime = sourceTime;
      }
      cued = true;
    }
    if (media.playbackRate !== speed) media.playbackRate = speed;
    if (!media.seeking) awaitingSeek = false;
    if (!advance) {
      if (!media.paused || pendingPlay) media.pause();
      pendingPlay = undefined;
    } else if (
      !awaitingSeek &&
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
    if (buffering || (playing && awaitingSeek)) apply(false);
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
