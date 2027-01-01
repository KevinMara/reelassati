import type { Asset, TimelineClip } from "@contracts/workspace";
import {
  STILL_COUNT,
  STILL_MAX,
  STILL_PACKET,
} from "@contracts/planning-footage";
import { readDecodedFrame } from "./region-tracking";
import { closingStatePair, refineStateChange, statePixels } from "./planning-state-change";
import { replayMargins, replaySamples, type ReplayMargins } from "./planning-replay";
import { foregroundBox } from "./foreground-box";
import { captionPeriodicity } from "./caption-pulse";
import { capturePlate, observedPlate, type PlateFrame } from "./planning-plate";

// Decorative timeline previews never launch a paid job or an unbounded decode.
export const TIMELINE_MEDIA_LIMITS = {
  audioBytes: 16 * 1024 * 1024,
  audioSeconds: 300,
  videoBytes: 64 * 1024 * 1024,
  videoSeconds: 1800,
  imageBytes: 12 * 1024 * 1024,
  sourcePixels: 4096 * 2160,
  thumbnailSide: 240,
  thumbnails: 12,
  waveformBins: 18000,
  decoders: 2,
} as const;

export interface TimelineWaveform {
  /** Absolute linear amplitude, not an invented or normalized pattern. */
  peaks: Float32Array;
  /** Local-only periodicity scores, one byte per peak. */
  periodicity?: Uint8Array;
  duration: number;
}
export interface TimelineThumbnail {
  url: string;
  box?: import("@contracts/edge-passage").ForegroundBox;
  plate?: import("@contracts/planning-footage").PlannerStill["plate"];
  neighbors?: import("@contracts/planning-footage").PlannerStill["neighbors"];
  boundaryFrames?: import("@contracts/planning-footage").PlannerStill["boundaryFrames"];
  replay?: import("@contracts/planning-footage").ReplaySamples;
  /** Decoder presentation time, rather than the requested seek time. */
  sourceTime: number;
}

export function sourceTimeAtClipFraction(
  clip: Pick<TimelineClip, "inPoint" | "duration" | "speed">,
  fraction: number
) {
  return (
    Math.max(0, clip.inPoint) +
    Math.max(0, clip.duration) *
      Math.max(0.001, clip.speed ?? 1) *
      Math.max(0, Math.min(1, fraction))
  );
}

/** Retain transients and either stereo channel, including opposite-phase audio. */
export function pcmWaveform(
  channels: readonly Float32Array[],
  sampleRate: number,
  maxBins = TIMELINE_MEDIA_LIMITS.waveformBins
): TimelineWaveform {
  const waveform = emptyPcmWaveform(channels, sampleRate, maxBins);
  for (const channel of channels)
    addPcmSamples(waveform.peaks, channel, 0, channel.length);
  return waveform;
}

function emptyPcmWaveform(
  channels: readonly Float32Array[],
  sampleRate: number,
  maxBins: number
): TimelineWaveform {
  if (
    !channels.length ||
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    channels.some(channel => channel.length !== channels[0].length) ||
    !Number.isFinite(maxBins) ||
    maxBins < 1
  )
    throw new Error("The decoded audio samples are invalid.");
  const length = channels[0].length;
  const duration = length / sampleRate;
  const count = Math.max(
    1,
    Math.min(maxBins, length, Math.ceil(duration * 60))
  );
  const peaks = new Float32Array(count);
  return { peaks, duration };
}

function addPcmSamples(
  peaks: Float32Array,
  channel: Float32Array,
  from: number,
  to: number
) {
  for (let i = from; i < to; i++) {
    const value = Math.abs(channel[i]);
    if (Number.isFinite(value)) {
      const bin = Math.min(
        peaks.length - 1,
        Math.floor((i * peaks.length) / channel.length)
      );
      peaks[bin] = Math.max(peaks[bin], Math.min(1, value));
    }
  }
}

export async function decodedWaveform(audio: AudioBuffer, signal: AbortSignal) {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) =>
    audio.getChannelData(i)
  );
  const waveform = emptyPcmWaveform(
    channels,
    audio.sampleRate,
    TIMELINE_MEDIA_LIMITS.waveformBins
  );
  const step = waveform.duration / waveform.peaks.length;
  if (channels.length <= 2 && audio.sampleRate >= 8000 && step > 0.016 && step <= 0.017)
    waveform.periodicity = new Uint8Array(waveform.peaks.length);
  for (const channel of channels)
    for (let from = 0; from < channel.length; from += 65536) {
      signal.throwIfAborted();
      addPcmSamples(
        waveform.peaks,
        channel,
        from,
        Math.min(channel.length, from + 65536)
      );
      if (waveform.periodicity)
        captionPeriodicity(waveform.periodicity, channel, audio.sampleRate,
          from, Math.min(channel.length, from + 65536));
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  return waveform;
}

/** Draw only the visible source interval; trims and speed share the preview clock. */
export function waveformColumns(
  waveform: TimelineWaveform,
  clip: Pick<TimelineClip, "inPoint" | "duration" | "speed">,
  leftFraction: number,
  rightFraction: number,
  count: number
): Float32Array {
  const columns = new Float32Array(
    Math.max(0, Math.min(1600, Math.floor(count)))
  );
  if (!columns.length || !waveform.peaks.length || waveform.duration <= 0)
    return columns;
  const start = sourceTimeAtClipFraction(clip, leftFraction);
  const end = sourceTimeAtClipFraction(clip, rightFraction);
  for (let x = 0; x < columns.length; x++) {
    const from = start + ((end - start) * x) / columns.length;
    const to = start + ((end - start) * (x + 1)) / columns.length;
    if (to <= 0 || from >= waveform.duration) continue;
    const first = Math.max(
      0,
      Math.floor((from * waveform.peaks.length) / waveform.duration)
    );
    const last = Math.min(
      waveform.peaks.length,
      Math.max(
        first + 1,
        Math.ceil((to * waveform.peaks.length) / waveform.duration)
      )
    );
    for (let i = first; i < last; i++)
      columns[x] = Math.max(columns[x], waveform.peaks[i]);
  }
  return columns;
}

function abortError() {
  return new DOMException("Timeline preview cancelled", "AbortError");
}

interface CacheEntry<T> {
  promise: Promise<T>;
  value?: T;
  controller: AbortController;
  users: number;
  settled: boolean;
  touched: number;
  bytes: number;
  failed: boolean;
}

/** In-memory only. Multiple visible clips share work; the last cancellation stops it. */
export class TimelineMediaCache<T> {
  private entries = new Map<string, CacheEntry<T>>();
  private readonly size: (value: T) => number;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  constructor(
    size: (value: T) => number,
    maxEntries = 48,
    maxBytes = 8 * 1024 * 1024
  ) {
    this.size = size;
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  /** Never start a decode, wait, extend cache life or revive stale data. */
  peek(key: string) {
    const entry = this.entries.get(key);
    if (entry?.settled && !entry.failed && !entry.controller.signal.aborted &&
        Date.now() - entry.touched < 300_000) return entry.value;
    return undefined;
  }

  private prune() {
    let bytes = Array.from(this.entries.values()).reduce(
      (n, item) => n + item.bytes,
      0
    );
    const idle = Array.from(this.entries.entries())
      .filter(([, entry]) => entry.settled && entry.users === 0)
      .sort((a, b) => a[1].touched - b[1].touched);
    for (const [key, entry] of idle) {
      if (
        this.entries.size <= this.maxEntries &&
        bytes <= this.maxBytes &&
        Date.now() - entry.touched < (entry.failed ? 60_000 : 300_000)
      )
        continue;
      this.entries.delete(key);
      bytes -= entry.bytes;
    }
  }

  get(
    key: string,
    produce: (signal: AbortSignal) => Promise<T>,
    signal: AbortSignal,
    retryFailed = false
  ): Promise<T> {
    if (signal.aborted) return Promise.reject(abortError());
    this.prune();
    let entry = this.entries.get(key);
    if (
      entry &&
      (entry.controller.signal.aborted ||
        (retryFailed && entry.settled && entry.failed) ||
        (entry.settled &&
          Date.now() - entry.touched >= (entry.failed ? 60_000 : 300_000)))
    ) {
      this.entries.delete(key);
      entry = undefined;
    }
    if (!entry) {
      const next: CacheEntry<T> = {
        promise: Promise.resolve(undefined as T),
        controller: new AbortController(),
        users: 0,
        settled: false,
        touched: Date.now(),
        bytes: 0,
        failed: false,
      };
      // Defer the producer until the subscribing caller has registered its abort listener.
      next.promise = Promise.resolve()
        .then(() => produce(next.controller.signal))
        .then(
          value => {
            next.bytes = this.size(value);
            next.value = value;
            return value;
          },
          error => {
            next.failed = true;
            throw error;
          }
        )
        .finally(() => {
          next.settled = true;
          this.prune();
        });
      entry = next;
      this.entries.set(key, entry);
    }
    const selected = entry;
    selected.users++;
    selected.touched = Date.now();
    return new Promise<T>((resolve, reject) => {
      let complete = false;
      const release = () => {
        if (complete) return false;
        complete = true;
        signal.removeEventListener("abort", cancel);
        selected.users--;
        selected.touched = Date.now();
        if (!selected.users && !selected.settled) selected.controller.abort();
        this.prune();
        return true;
      };
      const cancel = () => {
        if (release()) reject(abortError());
      };
      signal.addEventListener("abort", cancel, { once: true });
      selected.promise.then(
        value => {
          if (release()) resolve(value);
        },
        error => {
          if (release()) reject(error);
        }
      );
      if (signal.aborted) cancel();
    });
  }
}

const waveformCache = new TimelineMediaCache<TimelineWaveform>(
  wave => wave.peaks.byteLength + (wave.periodicity?.byteLength ?? 0),
  32,
  2 * 1024 * 1024
);
const thumbnailCache = new TimelineMediaCache<TimelineThumbnail[]>(frames =>
  frames.reduce((n, frame) =>
    n + frame.url.length * 2 + (frame.neighbors?.reduce((m, f) => m + f.url.length * 2, 0) ?? 0),
    0)
);
let running = 0;
const waiting: Array<() => void> = [];
const required: Array<() => void> = [];

async function limited<T>(
  signal: AbortSignal,
  task: () => Promise<T>,
  planning = false
): Promise<T> {
  signal.throwIfAborted();
  // Required pictures can pass queued decorations, never active work.
  const queue = planning ? required : waiting;
  await new Promise<void>((resolve, reject) => {
    const start = () => {
      signal.removeEventListener("abort", cancel);
      running++;
      resolve();
    };
    const cancel = () => {
      const index = queue.indexOf(start);
      if (index >= 0) queue.splice(index, 1);
      reject(abortError());
    };
    if (running < TIMELINE_MEDIA_LIMITS.decoders) start();
    else if (waiting.length + required.length >= 48)
      reject(new Error("Preview queue is busy."));
    else {
      queue.push(start);
      signal.addEventListener("abort", cancel, { once: true });
    }
  });
  try {
    signal.throwIfAborted();
    return await task();
  } finally {
    running--;
    (required.shift() ?? waiting.shift())?.();
  }
}

async function withDeadline<T>(
  signal: AbortSignal,
  milliseconds: number,
  task: (signal: AbortSignal) => Promise<T>
) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, milliseconds);
  if (signal.aborted) cancel();
  try {
    return await task(controller.signal);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}

function identity(asset: Asset) {
  return JSON.stringify([
    asset.id,
    asset.url,
    asset.size,
    asset.duration,
    asset.createdAt,
  ]);
}

function checkSize(asset: Asset, maximum: number) {
  if (!Number.isFinite(asset.size) || asset.size <= 0 || asset.size > maximum)
    throw new Error("This source exceeds the timeline preview size limit.");
}

export async function boundedSource(
  asset: Asset,
  signal: AbortSignal,
  maximum: number = TIMELINE_MEDIA_LIMITS.audioBytes
): Promise<Blob> {
  checkSize(asset, maximum);
  // Prefer a signed preview URL, whose stream can be stopped before its byte budget.
  try {
    const response = await fetch(asset.url, { signal });
    if (!response.ok || !response.body)
      throw new Error("Source URL unavailable.");
    const declared = Number(response.headers.get("content-length"));
    if (declared > maximum) {
      await response.body.cancel();
      throw new Error("Source too large.");
    }
    const reader = response.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let size = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maximum) throw new Error("Source too large.");
        parts.push(new Uint8Array(value));
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
    return new Blob(parts, { type: asset.contentType });
  } catch (error) {
    signal.throwIfAborted();
    // The owner-scoped API is used only for sources whose server metadata is bounded.
    if (error instanceof Error && error.message === "Source too large.")
      throw error;
    const { platformApi } = await import("./platform-api");
    const blob = await platformApi.downloadAssetBlob(asset.id, signal, { maxBytes: maximum });
    if (!blob.size || blob.size > maximum) throw new Error("Source too large.");
    return blob;
  }
}

export function cachedTimelineWaveform(asset: Asset) {
  return waveformCache.peek(identity(asset));
}

export function timelineWaveform(asset: Asset, signal: AbortSignal, mode?: "analyzer") {
  // Only an explicit Analyzer measurement may read a larger video container.
  // Its work and peaks must not become available to automatic timeline readers.
  const expanded = mode === "analyzer" && asset.kind === "video" &&
    asset.status === "ready" && Number.isSafeInteger(asset.size) &&
    asset.size > TIMELINE_MEDIA_LIMITS.audioBytes;
  const maximum = expanded
    ? Math.min(asset.size, TIMELINE_MEDIA_LIMITS.videoBytes)
    : TIMELINE_MEDIA_LIMITS.audioBytes;
  return waveformCache.get(
    expanded ? "analyzer:" + identity(asset) : identity(asset),
    shared =>
      limited(shared, async () => {
        checkSize(asset, maximum);
        if (
          !Number.isFinite(asset.duration) ||
          asset.duration! <= 0 ||
          asset.duration! > TIMELINE_MEDIA_LIMITS.audioSeconds
        )
          throw new Error(
            "Waveforms support measured audio up to five minutes."
          );
        if (typeof AudioContext === "undefined")
          throw new Error("Audio decoding is unavailable.");
        const controller = new AbortController();
        const cancel = () => controller.abort();
        shared.addEventListener("abort", cancel, { once: true });
        const timeout = setTimeout(cancel, 25_000);
        let context: AudioContext | undefined;
        try {
          const blob = await boundedSource(asset, controller.signal, maximum);
          controller.signal.throwIfAborted();
          if (expanded && blob.size !== asset.size)
            throw new Error("The measured video size has changed.");
          context = new AudioContext({ sampleRate: 8000 });
          if (context.sampleRate > 16000)
            throw new Error("Bounded audio decoding is unavailable.");
          const bytes = await blob.arrayBuffer();
          controller.signal.throwIfAborted();
          const audio = await context.decodeAudioData(bytes);
          controller.signal.throwIfAborted();
          if (
            audio.duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
            audio.numberOfChannels > 2 ||
            audio.length > 16000 * TIMELINE_MEDIA_LIMITS.audioSeconds
          )
            throw new Error("The decoded source exceeds the waveform limit.");
          const wave = await decodedWaveform(audio, controller.signal);
          controller.signal.throwIfAborted();
          return wave;
        } finally {
          clearTimeout(timeout);
          shared.removeEventListener("abort", cancel);
          await context?.close().catch(() => undefined);
        }
      }),
    signal,
    mode === "analyzer"
  );
}

export function waitMedia(
  media: HTMLMediaElement | HTMLImageElement,
  event: "loadedmetadata" | "load" | "seeked",
  signal: AbortSignal,
  action: () => void,
  milliseconds = 12_000
) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      media.removeEventListener(event, ready);
      media.removeEventListener("error", failed);
      signal.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const failed = () =>
      finish(new Error("The source preview could not load."));
    const cancel = () => finish(abortError());
    const timeout = setTimeout(failed, milliseconds);
    media.addEventListener(event, ready, { once: true });
    media.addEventListener("error", failed, { once: true });
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) cancel();
    else action();
  });
}

// Chrome can finish a seek before WebCodecs has a decoded surface.
// Retry only this transient read. Keep the same seek, deadline and PTS checks.
export async function pausedPicture(
  video: HTMLVideoElement,
  signal: AbortSignal,
  previousLabelTime?: number
) {
  for (const delay of [0, 20, 60, 160, 320]) {
    signal.throwIfAborted();
    if (delay) {
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          clearTimeout(timer);
          reject(abortError());
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", cancel);
          resolve();
        }, delay);
        signal.addEventListener("abort", cancel, { once: true });
      });
    }
    signal.throwIfAborted();
    try {
      const frame = new VideoFrame(video);
      // A label needs distinct, increasing PTS. A seek can expose the
      // previous surface before the requested frame becomes available.
      if (previousLabelTime === undefined || frame.timestamp / 1e6 !== previousLabelTime)
        return frame;
      frame.close();
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "InvalidStateError")
        throw error;
    }
  }
  throw new Error("The requested source picture was unavailable.");
}

function thumbnailTimes(sourceTimes: readonly number[], planning: boolean) {
  return sourceTimes
    .slice(0, planning ? STILL_COUNT : TIMELINE_MEDIA_LIMITS.thumbnails)
    .map(time => Math.round(time * 1000) / 1000);
}

function stripKey(asset: Asset, times: readonly number[]) {
  return `${identity(asset)}:${JSON.stringify(times)}`;
}

/** Successful ordinary pictures only. Never subscribe to pending work. */
export function cachedTimelineThumbnails(asset: Asset, sourceTimes: readonly number[]) {
  return thumbnailCache.peek(stripKey(asset, thumbnailTimes(sourceTimes, false)));
}

export function timelineThumbnails(
  asset: Asset,
  sourceTimes: readonly number[],
  signal: AbortSignal,
  mode?: "timed-frames" | "confirm-label",
  refine?: "state-change" | { closingBefore: number } | { boundaryBefore: number },
  localCopyOnly: boolean | ((signal: AbortSignal) => Promise<Blob>) = false
) {
  const planning = mode === "timed-frames";
  const loadOriginal = planning && typeof localCopyOnly === "function" ? localCopyOnly : undefined;
  // Slow tabs can deliver a seek late. Keep the 35 s per-source deadline.
  const eventLimit = planning ? 20_000 : 12_000;
  const times = thumbnailTimes(sourceTimes, planning);
  const produce = (outer: AbortSignal) =>
      limited(outer, () =>
        withDeadline(outer, 35_000, async shared => {
          const image = asset.kind === "image";
          checkSize(
            asset,
            image
              ? TIMELINE_MEDIA_LIMITS.imageBytes
              : loadOriginal ? asset.size : TIMELINE_MEDIA_LIMITS.videoBytes
          );
          if (
            !image &&
            (!Number.isFinite(asset.duration) ||
              asset.duration! <= 0 ||
              asset.duration! > TIMELINE_MEDIA_LIMITS.videoSeconds)
          )
            throw new Error(
              "The footage duration exceeds the filmstrip limit."
            );
          const media = document.createElement(image ? "img" : "video");
          media.crossOrigin = "anonymous";
          let objectUrl = "";
          const video = media instanceof HTMLVideoElement ? media : undefined;
          if (video) {
            video.preload = "metadata";
            video.muted = true;
            video.playsInline = true;
            if (
              typeof VideoFrame !== "function" &&
              typeof video.requestVideoFrameCallback !== "function"
            )
              throw new Error("Decoded video frames are unavailable.");
            video.setAttribute("aria-hidden", "true");
            Object.assign(video.style, {
              position: "fixed",
              width: "1px",
              height: "1px",
              left: "0",
              bottom: "0",
              opacity: "0",
              pointerEvents: "none",
            });
            document.body.appendChild(video);
          }
          try {
            const load = (url: string) =>
              waitMedia(
                media,
                image ? "load" : "loadedmetadata",
                shared,
                () => {
                  media.src = url;
                },
                eventLimit
              );
            const loadBounded = async () => {
              const blob = await boundedSource(
                asset,
                shared,
                image
                  ? TIMELINE_MEDIA_LIMITS.imageBytes
                  : TIMELINE_MEDIA_LIMITS.audioBytes
              );
              objectUrl = URL.createObjectURL(blob);
              await load(objectUrl);
            };
            // Avoid 18 remote range requests. The bounded reader also handles
            // expired links using the existing authenticated owner API.
            if (loadOriginal) {
              const blob = await loadOriginal(shared);
              shared.throwIfAborted();
              if (blob.size !== asset.size || !blob.size ||
                  !(image ? /^image\//i : /^video\//i).test(blob.type))
                throw new Error("The selected source has changed.");
              objectUrl = URL.createObjectURL(blob);
              await load(objectUrl);
            } else if (
              planning &&
              video &&
              !/^(?:blob|data):/.test(asset.url) &&
              asset.size <= TIMELINE_MEDIA_LIMITS.audioBytes
            ) {
              await loadBounded();
            } else {
              try {
                await load(asset.url);
              } catch (error) {
                shared.throwIfAborted();
                // A failed analysis copy must never fetch its much larger original.
                if (localCopyOnly) throw error;
                await loadBounded();
              }
            }
            const width =
              video?.videoWidth ?? (media as HTMLImageElement).naturalWidth;
            const height =
              video?.videoHeight ?? (media as HTMLImageElement).naturalHeight;
            if (
              !width ||
              !height ||
              width * height > TIMELINE_MEDIA_LIMITS.sourcePixels
            )
              throw new Error(
                "The decoded picture exceeds the filmstrip limit."
              );
            if (
              video &&
              (!Number.isFinite(video.duration) ||
                times.some(time => time < 0 || time >= video.duration))
            )
              throw new Error(
                "The clip interval extends beyond the decoded source."
              );
            const scale = Math.min(
              1,
              TIMELINE_MEDIA_LIMITS.thumbnailSide / Math.max(width, height)
            );
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            const context = canvas.getContext("2d");
            if (!context) throw new Error("Picture previews are unavailable.");
            if (planning) context.imageSmoothingQuality = "high";
            const draw = () =>
              context.drawImage(media, 0, 0, canvas.width, canvas.height);
            const frames: TimelineThumbnail[] = [];
            const readPicture = async (
              time: number, signal: AbortSignal, probes?: PlateFrame[]
            ) => {
              shared.throwIfAborted();
              let sourceTime = 0;
              if (video && typeof VideoFrame === "function") {
                // A background editor need not present playback to the screen.
                // Read pixels and PTS from the same paused, decoded picture.
                // currentTime is a seek request, never evidence of a source PTS.
                await waitMedia(video, "seeked", signal, () => {
                  video.currentTime = time;
                }, eventLimit);
                signal.throwIfAborted();
                const frame = await pausedPicture(
                  video, signal, mode === "confirm-label" ? frames.at(-1)?.sourceTime : undefined
                );
                try {
                  signal.throwIfAborted();
                  sourceTime = frame.timestamp / 1e6;
                  if (
                    !Number.isFinite(sourceTime) ||
                    Math.abs(sourceTime - time) > 0.5
                  )
                    throw new Error(
                      "The decoder did not present the requested source interval."
                    );
                  context.drawImage(frame, 0, 0, canvas.width, canvas.height);
                  if (probes) capturePlate(frame, probes);
                } finally {
                  frame.close();
                }
              } else if (video) {
                sourceTime = await readDecodedFrame(
                  video,
                  shared,
                  () => {
                    video.currentTime = time;
                  },
                  Math.abs(video.currentTime - time) > 0.0001,
                  draw
                );
                if (Math.abs(sourceTime - time) > 0.5)
                  throw new Error(
                    "The decoder did not present the requested source interval."
                  );
              } else draw();
              return sourceTime;
            };
            const encode = (limit = STILL_PACKET / STILL_COUNT) => {
              // Spend the retry budget on detail without crowding out later clips.
              let url = canvas.toDataURL("image/jpeg", planning ? 0.9 : 0.6);
              if (planning) {
                for (const quality of [0.8, 0.7, 0.6]) {
                  if (url.length <= limit) break;
                  url = canvas.toDataURL("image/jpeg", quality);
                }
              }
              if (url.length > STILL_MAX)
                throw new Error("The picture preview exceeds its cache limit.");
              return url;
            };
            // Inspect the last gap only on a small, paused video. Check
            // buffering and remaining time after the ordinary seeks finish.
            const closing = !mode && typeof refine === "object" && "closingBefore" in refine && video &&
              typeof VideoFrame === "function" && times.length === 3 &&
              width * height <= 1280 * 720 ? refine : undefined;
            const local = objectUrl || /^(?:blob|data):/.test(asset.url);
            const timed = planning && refine === "state-change" && video &&
              typeof VideoFrame === "function" && width * height <= 1280 * 720 && local;
            const timedChange = timed && times.length >= 4 && times.length <= 18 && video.duration <= 12;
            // Only reuse the existing retry pictures. Longer sources never
            // enter the short-clip refinement or cause additional seeks.
            const comparePasses = timed && times.length === STILL_COUNT &&
              video.duration <= 26 && times[0] <= 0.1 && video.duration - times.at(-1)! <= 0.2;
            let pixels: Uint8Array[] | undefined = closing || timedChange || comparePasses ? [] : undefined;
            let margins: ReplayMargins[] | undefined = comparePasses ? [] : undefined;
            for (const time of image ? [0] : times) {
              const sourceTime = await readPicture(time, shared);
              frames.push({ url: encode(), sourceTime });
              // Reuse a single readback for the existing measurements. A
              // failed read or optional comparison must never lose a JPEG.
              let picture: ImageData | undefined;
              if (pixels) {
                try {
                  picture = context.getImageData(0, 0, canvas.width, canvas.height);
                  pixels.push(statePixels(context, picture));
                } catch {
                  pixels = undefined;
                }
              }
              if (planning && refine && video && typeof VideoFrame === "function" && times.length >= 8) {
                try {
                  const box = foregroundBox(context, picture);
                  if (box) frames[frames.length - 1].box = box;
                } catch {
                  // A failed optional pixel read cannot displace a required still.
                }
              }
              if (margins && pixels && picture) {
                const sample = replayMargins(canvas.width, canvas.height, picture.data);
                if (sample) margins.push(sample);
                else margins = undefined;
              }
            }
            if (!mode && video && localCopyOnly && typeof VideoFrame === "function" &&
                typeof refine === "object" && "boundaryBefore" in refine &&
                frames.length === 3 && video.duration >= 20 && performance.now() + 1400 < refine.boundaryBefore) {
              // Read the original three samples first. Reuse this same
              // local decoder so a slow seek never costs the strip.
              const budget = AbortSignal.any([shared, AbortSignal.timeout(1200)]);
              const ends = [];
              try {
                for (const time of [.18, 2, video.duration - 2, video.duration - .18]) {
                  budget.throwIfAborted();
                  const sourceTime = await readPicture(time, budget);
                  ends.push({ sourceTime, url: encode() });
                }
                if (!budget.aborted) frames[2].boundaryFrames = ends;
              } catch {
                shared.throwIfAborted();
              }
            }
            if (closing && pixels && video) {
              try {
                const buffered = () => video.buffered.length === 1 &&
                  video.buffered.start(0) === 0 && video.buffered.end(0) >= frames[2].sourceTime;
                if (performance.now() + 800 < closing.closingBefore && (local || buffered())) {
                  const budget = AbortSignal.any([shared, AbortSignal.timeout(600)]);
                  const pair = await closingStatePair(frames, pixels, async time => {
                    budget.throwIfAborted();
                    if (!local && !buffered()) throw new Error("Unbuffered picture.");
                    const sourceTime = await readPicture(time, budget);
                    return { sourceTime, pixels: statePixels(context), encode: () => encode() };
                  });
                  if (pair && !budget.aborted) frames[2].neighbors = pair;
                }
              } catch {
                // Optional seek or pixel failures leave the original strip intact.
                shared.throwIfAborted();
              }
            } else if (pixels && timedChange) {
              try {
                const budget = AbortSignal.any([
                  shared,
                  AbortSignal.timeout(900),
                ]);
                const probes: PlateFrame[] = [];
                const better = await refineStateChange(
                  frames,
                  pixels,
                  times,
                  async (time, index) => {
                    budget.throwIfAborted();
                    const sourceTime = await readPicture(time, budget, probes);
                    const limit = Math.min(
                      frames[index].url.length,
                      STILL_PACKET / STILL_COUNT
                    );
                    return {
                      sourceTime,
                      pixels: statePixels(context),
                      encode: () => encode(limit),
                    };
                  }
                );
                if (
                  better &&
                  !budget.aborted &&
                  better.frame.url.length <= frames[better.index].url.length
                ) {
                  frames[better.index] = better.frame;
                  pixels = undefined; // A changed PTS invalidates the comparison.
                  const plate = await observedPlate(probes, better.frame.sourceTime);
                  if (plate && !budget.aborted) frames[better.index].plate = plate;
                }
              } catch {
                // Preserve all original samples if optional refinement fails.
                shared.throwIfAborted();
              }
            }
            if (comparePasses && pixels) {
              const replay = replaySamples(frames, pixels, margins);
              if (replay) frames[frames.length - 1].replay = replay;
            }
            return image ? times.map(() => frames[0]) : frames;
          } finally {
            video?.pause();
            media.removeAttribute("src");
            video?.load();
            video?.remove();
            if (objectUrl) URL.revokeObjectURL(objectUrl);
          }
        }),
        planning
      );
  // Single-use blobs and explicit label confirmations need fresh pictures.
  // Cache policy is separate from permission to fetch the bounded original.
  if (localCopyOnly || mode === "confirm-label") return produce(signal);
  return thumbnailCache.get(
    `${planning ? "timed-frames:" : ""}${refine === "state-change" ? "state:" : ""}${stripKey(asset, times)}`,
    produce,
    signal,
    // Share successes and in-flight work. Explicit retries must not replay
    // a rejected one-minute cache entry from the previous Build.
    planning
  );
}
