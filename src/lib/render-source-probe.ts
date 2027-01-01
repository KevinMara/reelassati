import type { TimelineClip } from "@contracts/workspace";

type ProbeEngine = {
  ffprobe: (args: string[]) => Promise<number>;
  readFile: (path: string, encoding: "utf8") => Promise<string | Uint8Array>;
  deleteFile: (path: string) => Promise<boolean>;
};

export interface RenderSourceMetadata {
  hasAudio: boolean;
  /** A freshly rendered native effect, never inferred from uploaded media. */
  nativeTransition?: { clipId: string; frames: number; frameRate: number };
  /** False means an AV1 stream outside the verified browser decoder path. */
  av1?: false | {
    width: number; height: number; level: number; ticks: number;
    videoEnd: number; sourceEnd: number; webm: boolean; count?: number;
  };
  /** Local silent picture prepared and re-probed for this export only. */
  av1Picture?: string;
  /** 312 samples of confirmed Opus preroll on a millisecond WebM clock. */
  webmOpusPreroll?: true;
  /** A verified empty Vorbis lead packet before zero-based picture and audio. */
  webmVorbisPreroll?: true;
  /** Latest checked packet end in source seconds, for cuts starting at zero. */
  webmOpusClockThrough?: number;
  /** Only the two input seeks confirmed on the current mounted source. */
  webmVideoSeeks?: { times: readonly number[]; end: number };
  opaquePicture?: { width: number; height: number };
  /** Only the mounted video stream can identify non-square source pixels. */
  nonSquarePixels?: true;
  /** Current render's single, opaque, limited-range 8-bit BT.709 video stream. */
  bt709Sdr?: true;
  /** Verified mounted VP9 Profile 2 limited HLG video, converted per layer. */
  hlgBt2020?: true;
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

export { report as probeSourceReport };

// The shipped Matroska demuxer reports -7 ms for 312 samples at 48 kHz on a
// millisecond clock. By default FFmpeg shifts both streams forward, so even
// a 0 ms picture misses its first tick under fps:round=up. Undo only that
// proven input shift. Preserve the source timestamps, including VFR and cuts.
export function sourceClockArguments(metadata?: RenderSourceMetadata): string[] {
  if (metadata?.webmOpusPreroll) return ["-itsoffset", "-0.007"];
  return metadata?.webmVorbisPreroll ? ["-itsoffset", "-0.002"] : [];
}

// A 312-sample pre-skip leaves a half-millisecond phase. Do not extrapolate
// the second packet's rounding convention through a changing recording. A
// one-tick step could equally be rounding or an intentional gap/overlap.
const OPUS_PACKET_LIMIT = 16_384;
function verifiedOpusClock(packets: unknown, duration: number) {
  if (!Array.isArray(packets) || packets.length < 3 || packets.length >= OPUS_PACKET_LIMIT) return;
  const first = object(packets[0]);
  const step = numeric(first.duration);
  if (first.pts !== -7 || first.side_data_list || ![10, 20, 40, 60].includes(step)) return;
  let previous = -7;
  for (let i = 1; i < packets.length; i++) {
    const row = object(packets[i]);
    const pts = numeric(row.pts);
    const jump = Math.abs(pts - previous - step);
    if (!Number.isSafeInteger(pts) || pts <= previous || pts > duration * 1000 ||
        row.duration !== step || (i === 1 ? pts !== step - 6 : jump === 1 || jump > 1000))
      return;
    if (row.side_data_list) {
      // Only terminal Opus padding is expected. It can leave the video a
      // fraction of one packet longer, including on an uncut source.
      if (i !== packets.length - 1 || !Array.isArray(row.side_data_list) ||
          row.side_data_list.length !== 1) return;
      const side = object(row.side_data_list[0]);
      const padding = numeric(side.discard_padding);
      if (side.skip_samples !== 0 || !Number.isInteger(padding) || padding <= 0 ||
          padding >= step * 48) return;
      if (duration * 1000 <= pts + 2 * step - 0.5) return duration;
    }
    previous = pts;
  }
  return (previous + step - 0.5) / 1000;
}

async function confirmedOpusHead(engine: ProbeEngine, filename: string) {
  const headers = await report(engine, filename, [
    "-show_entries", "stream=codec_name,extradata", "-show_data",
  ]);
  const opus = Array.isArray(headers.streams)
    ? headers.streams.map(object).find(s => s.codec_name === "opus")
    : undefined;
  return typeof opus?.extradata === "string" &&
    /^\s*00000000:\s+4f70 7573 4865 6164 010[12] 3801\s/i.test(opus.extradata);
}

// A negative packet timestamp alone may be intentional. The first Vorbis
// packet here decodes no samples. Require the next packet and the first
// decoded audio to coincide with the picture at zero before undoing the
// demuxer's 2 ms shift, which can move a cut onto the following video tick.
async function confirmedVorbisLead(engine: ProbeEngine, filename: string) {
  const { packets_and_frames: rows } = await report(engine, filename, [
    "-select_streams", "a:0", "-read_intervals", "%+#2", "-show_entries",
    "packet=pts,duration,flags:packet_side_data=discard_padding,skip_samples:frame=pts,nb_samples",
  ]);
  if (!Array.isArray(rows) || rows.length !== 3) return false;
  const [lead, next, decoded] = rows.map(object);
  return lead.type === "packet" && lead.pts === -2 && lead.duration === 2 &&
    lead.flags === "K_" && !lead.side_data_list &&
    next.type === "packet" && next.pts === 0 && next.duration === 13 &&
    next.flags === "K_" && !next.side_data_list &&
    decoded.type === "frame" && decoded.pts === 0 && decoded.nb_samples === 576;
}

type TailRequest = {
  clips: readonly Pick<TimelineClip, "inPoint" | "duration" | "start" | "speed">[];
  frameRate: number;
};

// Matroska DURATION is an absolute end, including any initial picture offset.
// Only accept millisecond clocks and never substitute a tag for a stream duration.
function taggedEnd(stream: Record<string, unknown>) {
  const tag = object(stream.tags).DURATION;
  const time = typeof tag === "string" && /^(\d\d):([0-5]\d):([0-5]\d)\.(\d{3})000000$/.exec(tag);
  return time ? (+time[1] * 3600 + +time[2] * 60 + +time[3]) * 1000 + +time[4] : NaN;
}

// A fractional WebM frame can have a floored packet duration and a
// rounded DURATION tag one millisecond later. Require the whole bounded
// VP8 group to corroborate that rounding, including the final frame.
function vp8RoundedEnd(
  stream: Record<string, unknown>, packets: Record<string, unknown>[], end: number
) {
  if (stream.codec_name !== "vp8" || stream.r_frame_rate !== stream.avg_frame_rate || packets.length < 3)
    return false;
  const rate = /^(\d{1,8})\/(\d{1,8})$/.exec(String(stream.r_frame_rate));
  if (!rate) return false;
  const period = 1000 * Number(rate[2]) / Number(rate[1]);
  const first = numeric(packets[0].pts), last = numeric(packets.at(-1)?.pts);
  return period >= 1000 / 120 && period <= 250 && !Number.isInteger(period) &&
    last + Math.floor(period) + 1 === end && Math.round(last + period) === end &&
    Math.round(first + packets.length * period) === end &&
    packets.every((p, i) => Number.isSafeInteger(p.pts) && p.duration === Math.floor(period) &&
      Math.abs(numeric(p.pts) - first - i * period) < 1);
}

async function verifiedWebmTail(
  engine: ProbeEngine, filename: string, metadata: RenderSourceMetadata,
  video: Record<string, unknown>, audio: Record<string, unknown>,
  format: Record<string, unknown>, request: TailRequest
): Promise<RenderSourceMetadata["terminalVideo"]> {
  const picture = metadata.opaquePicture;
  const videoMs = taggedEnd(video), sourceMs = taggedEnd(audio);
  const videoEnd = videoMs / 1000, sourceEnd = sourceMs / 1000;
  // Recent native FFprobe exposes the same Opus stream at zero. The shipped
  // demuxer reports -7 ms. Only the latter needs sourceClockArguments.
  const origin = metadata.webmOpusPreroll ? -7 : 0;
  if (!picture || Number(object(video.disposition).attached_pic) || format.format_name !== "matroska,webm" ||
      !(numeric(format.size) > 0 && numeric(format.size) <= 64 * 1024 * 1024) ||
      (video.codec_name !== "vp9" && video.codec_name !== "vp8") || audio.codec_name !== "opus" ||
      numeric(audio.sample_rate) !== 48000 || numeric(audio.extradata_size) !== 19 || video.extradata_size ||
      video.time_base !== "1/1000" || audio.time_base !== "1/1000" ||
      ![0, 7].includes(numeric(video.start_pts)) || numeric(video.start_time) !== numeric(video.start_pts) / 1000 ||
      numeric(format.start_time) !== origin / 1000 || numeric(audio.start_time) !== origin / 1000 ||
      audio.start_pts !== origin || numeric(format.duration) !== sourceEnd ||
      !(videoMs > 0 && videoMs < sourceMs && sourceMs - videoMs <= MAX_TERMINAL_MISMATCH * 1000)) return;

  // Mirror the half-open canvas clock. An interior cut, or a gap that falls
  // entirely between sampled frames, needs no packet scan or decode.
  const { frameRate, clips } = request;
  if (!(frameRate > 0) || !clips.some(c => {
    const speed = c.speed ?? 1, end = c.inPoint + c.duration * speed;
    const frame = Math.ceil((c.start + c.duration) * frameRate - 1e-7) - 1;
    return speed > 0 && c.inPoint < videoEnd && end <= sourceEnd + TIME_TOLERANCE &&
      frame / frameRate >= c.start && c.inPoint + (frame / frameRate - c.start) * speed >= videoEnd;
  })) return;
  if (!metadata.webmOpusPreroll && !await confirmedOpusHead(engine, filename)) return;

  // A seek can land on a distant keyframe. Bound the packet report first,
  // then decline long or high-resolution groups before decoding any frames.
  const limit = 1024;
  const interval = ["-read_intervals", Math.max(0, videoEnd - .25).toFixed(6) + "%+#" + limit];
  const { packets } = await report(engine, filename, [
    ...interval, "-show_entries", "packet=codec_type,pts,duration,flags:packet_side_data=discard_padding,skip_samples",
  ]);
  if (!Array.isArray(packets) || packets.length >= limit) return;
  const rows = packets.map(object);
  const v = rows.filter(p => p.codec_type === "video"), a = rows.filter(p => p.codec_type === "audio");
  // The decoder streams the group. Budget the pixel work of a two-second
  // 30 fps Full HD GOP plus four lead-in frames. A safe 44-frame seek
  // previously got no verification and finished on a black canvas.
  const maxGroupPixels = 64 * 1920 * 1080;
  if (!v.length || a.length < 2 || !/^K_{1,2}$/.test(String(v[0].flags)) ||
      v.length * picture.width * picture.height > maxGroupPixels) return;
  const final = v[v.length - 1], last = a[a.length - 1], prior = a[a.length - 2];
  const step = numeric(prior.duration), start = numeric(last.pts);
  const padding = Array.isArray(last.side_data_list) && last.side_data_list.length === 1
    ? object(last.side_data_list[0]) : {};
  const samples = step * 48 - numeric(padding.discard_padding);
  // Check discard padding against the preceding packet and decoded samples.
  // Some demuxers shorten the final packet duration, others leave it intact.
  if ((numeric(final.pts) + numeric(final.duration) !== videoMs && !vp8RoundedEnd(video, v, videoMs)) ||
      ![10, 20, 40, 60].includes(step) || start - numeric(prior.pts) !== step ||
      padding.skip_samples !== 0 || !Number.isInteger(samples) || samples < 1 || samples >= step * 48 ||
      start + Math.round(samples / 48) + 7 !== sourceMs) return;

  const { frames } = await report(engine, filename, [
    ...interval, "-show_entries", "frame=media_type,best_effort_timestamp_time,pkt_duration_time,duration_time,nb_samples",
  ]);
  if (!Array.isArray(frames)) return;
  const decoded = frames.map(object);
  const image = decoded.filter(f => f.media_type === "video").at(-1);
  const sound = decoded.filter(f => f.media_type === "audio").at(-1);
  const lastFrameStart = numeric(image?.best_effort_timestamp_time);
  if (!image || !sound || !(lastFrameStart >= 0 && lastFrameStart < videoEnd) ||
      lastFrameStart !== numeric(final.pts) / 1000 || videoEnd - lastFrameStart > MAX_TERMINAL_MISMATCH ||
      numeric(image.duration_time ?? image.pkt_duration_time) !== numeric(final.duration) / 1000 ||
      numeric(sound.best_effort_timestamp_time) !== start / 1000 || sound.nb_samples !== samples) return;
  return { lastFrameStart, videoEnd, sourceEnd };
}

// The bundled core recognizes AV1 headers but has no software AV1 decoder.
// Its probe may omit pix_fmt, so also check the browser's actual decoded planes.
function av1Header(
  video: Record<string, unknown>, audio: Record<string, unknown> | undefined,
  format: Record<string, unknown>, streams: number
): NonNullable<RenderSourceMetadata["av1"]> {
  const width = numeric(video.width), height = numeric(video.height);
  const level = numeric(video.level);
  const ticks = Number(/^1\/(\d+)$/.exec(String(video.time_base))?.[1]);
  const webm = format.format_name === "matroska,webm";
  const videoEnd = webm ? taggedEnd(video) : numeric(video.duration_ts);
  const sourceEnd = numeric(format.duration);
  if (streams !== (audio ? 2 : 1) || video.profile !== "Main" ||
      !Number.isInteger(level) || level < 0 || level > 23 ||
      !Number.isInteger(width) || !Number.isInteger(height) ||
      width < 2 || height < 2 || width % 2 || height % 2 ||
      width > 4096 || height > 4096 || width * height > 2048 * 1152 ||
      video.coded_width !== width || video.coded_height !== height ||
      video.sample_aspect_ratio !== "1:1" || video.field_order !== "progressive" ||
      video.color_range !== "tv" || video.color_space !== "bt709" ||
      video.color_transfer !== "bt709" || video.color_primaries !== "bt709" ||
      (video.pix_fmt !== undefined && video.pix_fmt !== "yuv420p") ||
      video.side_data_list || Number(object(video.disposition).attached_pic) ||
      Number(object(video.tags).rotate) || Number(object(video.tags).alpha_mode) ||
      video.start_pts !== 0 || numeric(video.start_time) !== 0 ||
      !(numeric(format.size) > 0 && numeric(format.size) <= 64 * 1024 * 1024) ||
      !(ticks >= 100 && ticks <= 1_000_000) ||
      !(sourceEnd > 0 && sourceEnd <= 180) ||
      !(Number.isSafeInteger(videoEnd) && videoEnd > 0 &&
        videoEnd / ticks <= sourceEnd + .001 && sourceEnd - videoEnd / ticks <= MAX_TERMINAL_MISMATCH))
    return false;
  if (webm) {
    if (ticks !== 1000 || numeric(format.start_time) !== (audio ? -.007 : 0) ||
        (audio ? audio.codec_name !== "opus" || audio.start_pts !== -7 ||
          taggedEnd(audio) / 1000 !== sourceEnd : videoEnd / ticks !== sourceEnd)) return false;
  } else if (format.format_name !== "mov,mp4,m4a,3gp,3g2,mj2" ||
      numeric(format.start_time) !== 0 || !Number.isSafeInteger(numeric(video.nb_frames)) ||
      numeric(video.nb_frames) < 1 ||
      (audio ? audio.codec_name !== "aac" || numeric(audio.start_time) !== 0 ||
        !(Math.abs(Math.max(numeric(audio.duration), videoEnd / ticks) - sourceEnd) <= .002)
        : Math.abs(videoEnd / ticks - sourceEnd) > .001)) return false;
  return { width, height, level, ticks, videoEnd, sourceEnd, webm,
    ...(!webm ? { count: numeric(video.nb_frames) } : {}) };
}

/** Header metadata never authorizes a hold by itself. Seek near the final second
 * for a small audio/video mismatch (decoding may start at an earlier keyframe),
 * then require the last frame to reach the declared video end. Unknown timing
 * and truncated streams opt out. */
export async function probeRenderSource(
  engine: ProbeEngine,
  filename: string,
  seekRequest?: readonly number[],
  checkAudioFromZero = false,
  request?: TailRequest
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
    const ratio = /^([1-9]\d{0,8}):([1-9]\d{0,8})$/.exec(String(video.sample_aspect_ratio));
    if (ratio && ratio[1] !== ratio[2]) result.nonSquarePixels = true;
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
      if (
        object(metadata.format).format_name === "matroska,webm" &&
        streams.filter(s => s.codec_type === "video").length === 1 &&
        object(video.disposition).attached_pic === 0 &&
        !video.side_data_list && video.sample_aspect_ratio === "1:1" &&
        !Object.keys(object(video.tags)).some(key => /^(alpha_mode|rotate)$/i.test(key)) &&
        video.codec_name === "vp9" && video.profile === "Profile 2" &&
        video.pix_fmt === "yuv420p10le" && video.field_order === "progressive" &&
        video.chroma_location === "left" && width % 2 === 0 && height % 2 === 0 &&
        video.color_range === "tv" && video.color_space === "bt2020nc" &&
        video.color_transfer === "arib-std-b67" && video.color_primaries === "bt2020"
      )
        result.hlgBt2020 = true;
    }
  }
  const format = object(metadata.format);
  if (video?.codec_name === "av1")
    result.av1 = av1Header(video, audio, format, streams.length);
  if (!video || !audio) return result;
  if (
    streams.length === 2 && format.format_name === "matroska,webm" &&
    numeric(format.start_time) === -0.002 &&
    video.codec_name === "vp8" && !video.extradata_size && result.opaquePicture &&
    video.time_base === "1/1000" && video.start_pts === 0 && numeric(video.start_time) === 0 &&
    audio.codec_name === "vorbis" && numeric(audio.sample_rate) === 44100 &&
    audio.time_base === "1/1000" && audio.start_pts === -2 && numeric(audio.start_time) === -0.002
  ) {
    try {
      if (await confirmedVorbisLead(engine, filename)) result.webmVorbisPreroll = true;
    } catch {
      // Preserve the original input clock when the first samples are unknown.
    }
  }
  if (
    streams.length === 2 && format.format_name === "matroska,webm" &&
    numeric(format.start_time) === -0.007 &&
    // At 25 fps the first picture can also arrive one frame after +7 ms.
    // Keep that full picture offset. Undo only the shared demuxer shift.
    (numeric(video.start_time) === 0 || numeric(video.start_time) === 0.007 ||
      (numeric(video.start_time) === 0.047 && video.start_pts === 47 &&
        audio.start_pts === -7 && video.r_frame_rate === "25/1" &&
        video.avg_frame_rate === "25/1")) &&
    numeric(audio.start_time) === -0.007 &&
    ((video.codec_name === "vp9" && !video.extradata_size) ||
      (video.codec_name === "vp8" && !video.extradata_size && result.opaquePicture &&
        [0, 7].includes(numeric(video.start_pts)) && numeric(video.start_time) === numeric(video.start_pts) / 1000 &&
        audio.start_pts === -7) || result.av1) &&
    audio.codec_name === "opus" && numeric(audio.sample_rate) === 48000 &&
    video.time_base === "1/1000" && audio.time_base === "1/1000" &&
    numeric(audio.extradata_size) === 19
  ) {
    // A negative timestamp alone may be an intentional offset. Confirm
    // OpusHead, version 1, mono/stereo and little-endian pre-skip 0x0138.
    // Ask only for these small codec headers. No extra frame decode.
    if (await confirmedOpusHead(engine, filename))
      result.webmOpusPreroll = true;
  }
  const duration = numeric(format.duration);
  if ((checkAudioFromZero || result.av1) && result.webmOpusPreroll && Number.isFinite(duration) && duration > 0 &&
      numeric(format.size) > 0 && numeric(format.size) <= 64 * 1024 * 1024) {
    try {
      const timing = await report(engine, filename, [
        "-select_streams", "a:0", "-show_entries",
        "packet=pts,duration:packet_side_data=discard_padding,skip_samples",
        "-read_intervals", `%+#${OPUS_PACKET_LIMIT}`,
      ]);
      const through = verifiedOpusClock(timing.packets, duration);
      if (through !== undefined) result.webmOpusClockThrough = through;
    } catch {
      // An unavailable or incomplete packet report keeps the original trim.
    }
  }
  // AV1 tail evidence comes from the actual browser decode, never header duration alone.
  if (result.av1 !== undefined) return result;
  if (
    video.codec_name === "vp9" && result.webmOpusPreroll && result.opaquePicture && seekRequest?.length === 2 &&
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
  if (request && streams.length === 2 && video.duration === undefined && audio.duration === undefined) {
    try {
      const terminalVideo = await verifiedWebmTail(engine, filename, result, video, audio, format, request);
      if (terminalVideo) return { ...result, terminalVideo };
    } catch {
      // Optional WebM evidence. A failed tail seek never authorizes a hold.
    }
    return result;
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
    // Asking for frame fields is sufficient. The extra -show_frames flag
    // stays enabled for later header-only probes in the shipped WASM core.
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
