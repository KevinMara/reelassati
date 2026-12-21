import type { TimelineClip } from "@contracts/workspace";

type ProbeEngine = {
  ffprobe: (args: string[]) => Promise<number>;
  readFile: (path: string, encoding: "utf8") => Promise<string | Uint8Array>;
  deleteFile: (path: string) => Promise<boolean>;
};

export interface RenderSourceMetadata {
  hasAudio: boolean;
  /** 312 samples of confirmed Opus preroll on a millisecond WebM clock. */
  webmOpusPreroll?: true;
  /** Only the two input seeks confirmed on the current mounted source. */
  webmVideoSeeks?: { times: readonly number[]; end: number };
  opaquePicture?: { width: number; height: number };
  /** Current render's single, opaque, limited-range 8-bit BT.709 video stream. */
  bt709Sdr?: true;
  /** Only present after decoding the terminal video frames in this render. */
  terminalVideo?: {
    lastFrameStart: number;
    videoEnd: number;
    sourceEnd: number;
  };
}

const MAX_TERMINAL_MISMATCH = 0.25;
const TIME_TOLERANCE = 0.0001;
let sequence = 0;
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
const numeric = (value: unknown) =>
  typeof value === "number" || (typeof value === "string" && value.trim())
    ? Number(value)
    : NaN;

async function report(engine: ProbeEngine, filename: string, args: string[]) {
  const path = `source-probe-${++sequence}.json`;
  try {
    const code = await engine.ffprobe([
      "-v",
      "error",
      "-show_error",
      ...args,
      "-of",
      "json",
      filename,
      "-o",
      path,
    ]);
    // The shipped 0.12.10 core leaves ffprobe's success return at -1.
    // A fresh, parseable report without an error is required in either case.
    if (code !== 0 && code !== -1) throw new Error("Source probe failed");
    const json = await engine.readFile(path, "utf8");
    if (typeof json !== "string") throw new Error("Missing source probe");
    const value = object(JSON.parse(json));
    if (!Object.keys(value).length || "error" in value)
      throw new Error("Invalid source probe");
    return value;
  } finally {
    await engine.deleteFile(path).catch(() => false);
  }
}

// The shipped Matroska demuxer reports -7 ms for 312 samples at 48 kHz on a
// millisecond clock. By default FFmpeg shifts both streams forward, so even
// a 0 ms picture misses its first tick under fps:round=up. Undo only that
// proven input shift. Preserve the source timestamps, including VFR and cuts.
export function sourceClockArguments(metadata?: RenderSourceMetadata): string[] {
  return metadata?.webmOpusPreroll ? ["-itsoffset", "-0.007"] : [];
}

/** Header metadata never authorizes a hold by itself. Seek near the final second
 * for a small audio/video mismatch (decoding may start at an earlier keyframe),
 * then require the last frame to reach the declared video end. Unknown timing
 * and truncated streams opt out. */
export async function probeRenderSource(
  engine: ProbeEngine,
  filename: string,
  seekRequest?: readonly number[]
): Promise<RenderSourceMetadata> {
  const metadata = await report(engine, filename, [
    "-show_streams",
    "-show_format",
  ]);
  if (!Array.isArray(metadata.streams))
    throw new Error("Missing source streams");
  const streams = metadata.streams.map(object);
  const video = streams.find(stream => stream.codec_type === "video");
  const audio = streams.find(stream => stream.codec_type === "audio");
  const result: RenderSourceMetadata = { hasAudio: Boolean(audio) };
  if (video) {
    const width = numeric(video.width),
      height = numeric(video.height);
    const rotation =
      Array.isArray(video.side_data_list) &&
      video.side_data_list.some(side => Number(object(side).rotation));
    if (
      Number.isSafeInteger(width) &&
      width > 0 &&
      Number.isSafeInteger(height) &&
      height > 0 &&
      !rotation &&
      !Number(object(video.tags).rotate) &&
      !Number(object(video.tags).alpha_mode) &&
      [undefined, "1:1", "N/A", "0:1"].includes(
        video.sample_aspect_ratio as string | undefined
      ) &&
      /^(?:yuvj?(?:420|422|444)p(?:10le|12le)?|nv12|rgb24|bgr24)$/.test(
        String(video.pix_fmt)
      )
    ) {
      result.opaquePicture = { width, height };
      if (
        streams.filter(s => s.codec_type === "video").length === 1 &&
        !Number(object(video.disposition).attached_pic) &&
        video.codec_name === "h264" &&
        video.pix_fmt === "yuv420p" &&
        video.color_range === "tv" &&
        video.color_space === "bt709" &&
        video.color_transfer === "bt709" &&
        video.color_primaries === "bt709"
      )
        result.bt709Sdr = true;
    }
  }
  if (!video || !audio) return result;
  const format = object(metadata.format);
  if (
    streams.length === 2 && format.format_name === "matroska,webm" &&
    numeric(format.start_time) === -0.007 &&
    // At 25 fps the first picture can also arrive one frame after +7 ms.
    // Keep that full picture offset. Undo only the shared demuxer shift.
    (numeric(video.start_time) === 0 || numeric(video.start_time) === 0.007 ||
      (numeric(video.start_time) === 0.047 && video.start_pts === 47 &&
        audio.start_pts === -7 && video.r_frame_rate === "25/1" &&
        video.avg_frame_rate === "25/1")) &&
    numeric(audio.start_time) === -0.007 && video.codec_name === "vp9" &&
    audio.codec_name === "opus" && numeric(audio.sample_rate) === 48000 &&
    video.time_base === "1/1000" && audio.time_base === "1/1000" &&
    numeric(audio.extradata_size) === 19 && !video.extradata_size
  ) {
    // A negative timestamp alone may be an intentional offset. Confirm
    // OpusHead, version 1, mono/stereo and little-endian pre-skip 0x0138.
    // Ask only for these small codec headers. No extra frame decode.
    const headers = await report(engine, filename, [
      "-show_entries", "stream=codec_name,extradata", "-show_data",
    ]);
    const opus = Array.isArray(headers.streams)
      ? headers.streams.map(object).find(s => s.codec_name === "opus")
      : undefined;
    if (typeof opus?.extradata === "string" &&
        /^\s*00000000:\s+4f70 7573 4865 6164 010[12] 3801\s/i.test(opus.extradata))
      result.webmOpusPreroll = true;
  }
  if (
    result.webmOpusPreroll && result.opaquePicture && seekRequest?.length === 2 &&
    seekRequest.every(s => Number.isSafeInteger(s) && s >= 14 && s < 170) &&
    result.opaquePicture.width * result.opaquePicture.height <= 1280 * 720 &&
    video.pix_fmt === "yuv420p" && video.profile === "Profile 0" &&
    video.r_frame_rate === "24/1" && video.avg_frame_rate === "24/1" &&
    numeric(format.size) > 0 && numeric(format.size) <= 16 * 1024 * 1024 &&
    numeric(format.duration) > 0 && numeric(format.duration) <= 170
  ) {
    // A nominal frame rate or a keyframe flag alone cannot establish
    // regular timing or that both seeks actually reach the expected GOP.
    const packets = async (intervals: string) => {
      const value = await report(engine, filename, [
        "-select_streams", "v:0", "-show_entries", "packet=pts,flags",
        "-read_intervals", intervals,
      ]);
      return Array.isArray(value.packets) ? value.packets.map(object) : [];
    };
    try {
      const rows = await packets("%+#4096");
      const first = Math.round(numeric(video.start_time) * 1000);
      const end = first / 1000 + rows.length / 24;
      if (
        rows.length < 4096 && Math.abs(end - numeric(format.duration)) < 0.05 &&
        rows.every((p, i) => (p.flags === "K_" || p.flags === "__") &&
          Number.isSafeInteger(p.pts) && Math.abs(Number(p.pts) - first - i * 1000 / 24) <= 1)
      ) {
        const landed = await packets(seekRequest.map(s => s + "%+#1").join(","));
        if (landed.length === 2 && seekRequest.every((s, i) => {
          const key = rows.filter(p => p.flags === "K_" && Number(p.pts) <= s * 1000).at(-1);
          const lead = s * 1000 - Number(key?.pts);
          return lead >= 100 && lead <= 6000 &&
            landed[i].flags === "K_" && landed[i].pts === key?.pts;
        })) result.webmVideoSeeks = { times: [...seekRequest], end };
      }
    } catch {
      // Optional probe. Keep the unseeked path on any incomplete report.
    }
  }
  const videoEnd = numeric(video.duration);
  const audioEnd = numeric(audio.duration);
  const containerEnd = numeric(object(metadata.format).duration);
  // This deliberately excludes shifted/unknown stream clocks and containers
  // whose extra duration is unrelated to the first audio stream being rendered.
  if (
    ![videoEnd, audioEnd, containerEnd].every(Number.isFinite) ||
    videoEnd <= 0 ||
    Math.abs(numeric(video.start_time)) > TIME_TOLERANCE ||
    Math.abs(numeric(audio.start_time)) > TIME_TOLERANCE ||
    !Number.isFinite(numeric(video.start_time)) ||
    !Number.isFinite(numeric(audio.start_time)) ||
    Math.abs(audioEnd - containerEnd) > 0.002
  )
    return result;
  const sourceEnd = Math.min(audioEnd, containerEnd);
  const mismatch = sourceEnd - videoEnd;
  if (mismatch <= TIME_TOLERANCE || mismatch > MAX_TERMINAL_MISMATCH)
    return result;
  const tail = await report(engine, filename, [
    "-select_streams",
    "v:0",
    "-read_intervals",
    `${Math.max(0, videoEnd - 1).toFixed(6)}%`,
    "-show_frames",
    "-show_entries",
    "frame=best_effort_timestamp_time,pkt_duration_time,duration_time",
  ]);
  if (!Array.isArray(tail.frames) || !tail.frames.length) return result;
  const last = object(tail.frames.at(-1));
  const lastFrameStart = numeric(last.best_effort_timestamp_time);
  const frameDuration = numeric(last.duration_time ?? last.pkt_duration_time);
  if (
    !Number.isFinite(lastFrameStart) ||
    lastFrameStart < 0 ||
    !Number.isFinite(frameDuration) ||
    frameDuration <= 0 ||
    frameDuration > MAX_TERMINAL_MISMATCH ||
    Math.abs(lastFrameStart + frameDuration - videoEnd) > 0.002
  )
    return result;
  return { ...result, terminalVideo: { lastFrameStart, videoEnd, sourceEnd } };
}

/** Applied before visual animation/fades and clipped again to the exact clip
 * duration. Overlay EOF policy stays pass-through, including all timeline gaps. */
export function terminalVideoPadding(
  clip: Pick<TimelineClip, "inPoint" | "duration" | "speed">,
  metadata: RenderSourceMetadata | undefined,
  frameRate: number
): string {
  const tail = metadata?.terminalVideo;
  const speed = clip.speed ?? 1;
  const end = clip.inPoint + clip.duration * speed;
  if (
    !tail ||
    ![
      tail.lastFrameStart,
      tail.videoEnd,
      tail.sourceEnd,
      end,
      speed,
      frameRate,
    ].every(Number.isFinite) ||
    speed <= 0 ||
    frameRate <= 0 ||
    tail.lastFrameStart < 0 ||
    tail.lastFrameStart >= tail.videoEnd ||
    tail.sourceEnd <= tail.videoEnd ||
    tail.sourceEnd - tail.videoEnd > MAX_TERMINAL_MISMATCH ||
    // Match the render plan's source-trim precision. A rounded in-point beyond
    // the actual last decoded frame leaves no frame that can safely be held.
    Number(clip.inPoint.toFixed(4)) > tail.lastFrameStart ||
    end <= tail.videoEnd + TIME_TOLERANCE ||
    end > tail.sourceEnd + TIME_TOLERANCE
  )
    return "";
  // Use a finite padding budget followed immediately by the exact local end.
  // A shortfall-only budget is unsafe: trim/STARTPTS and fps can remove a partial
  // input frame, amplified at slow speed. This does not assume constant frame
  // rate, and neither the trim nor the half-open overlay can extend the clip.
  const duration = clip.duration.toFixed(6);
  // fps uses a frame-sized timebase; restore microseconds before trim so a
  // fractional-frame end is not rounded down and dropped prematurely.
  return `tpad=stop_mode=clone:stop_duration=${duration},settb=AVTB,trim=duration=${duration},`;
}
