import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import type { Asset } from "@contracts/workspace";
import { withFfmpegLease } from "./ffmpeg-lease";
import { renderEngineBytes } from "./render-engine-bytes";
import { boundedSource } from "./timeline-media";

const path = "/source/media";
const maxFrames = 480;
const planes = ["y", "u", "v"] as const;
const record = (v: unknown) =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

/** A packet inventory is independent of the decoder. Require exactly one
 * opaque, square-pixel, limited-range source and every presentation timestamp.
 * B-frame packet order is not presentation order. */
export function pillarboxClock(input: unknown, asset: Asset) {
  const { streams, packets, format, error } = record(input);
  if (
    error ||
    !Array.isArray(streams) ||
    streams.length !== 1 ||
    !Array.isArray(packets) ||
    packets.length < 24 ||
    packets.length > maxFrames
  )
    return;
  const s = record(streams[0]);
  const { width, height, duration } = asset;
  if (
    !width ||
    !height ||
    !duration ||
    s.width !== width ||
    s.height !== height ||
    width * height * packets.length > 360 * 1920 * 1080 ||
    !(
      (asset.contentType === "video/webm" && s.codec_name === "vp9") ||
      (asset.contentType === "video/mp4" && s.codec_name === "h264")
    ) ||
    s.sample_aspect_ratio !== "1:1" ||
    s.field_order !== "progressive" ||
    s.pix_fmt !== "yuv420p" ||
    s.color_range !== "tv" ||
    s.side_data_list ||
    Object.keys(record(s.tags)).length ||
    (s.nb_frames && Number(s.nb_frames) !== packets.length) ||
    !(Math.abs(Number(record(format).duration) - duration) < 0.05) ||
    !/^1\/[1-9]\d{0,6}$/.test(String(s.time_base))
  )
    return;
  const rate = Number(String(s.time_base).slice(2));
  if (
    record(packets[0]).flags !== "K_" ||
    packets.some(
      p => !Number.isSafeInteger(p?.pts) || !["K_", "__"].includes(p.flags)
    )
  )
    return;
  const times = packets.map(p => p.pts as number).sort((a, b) => a - b);
  const end = times[times.length - 1] / rate;
  if (
    times[0] < 0 ||
    times[0] / rate > 0.05 ||
    end > duration ||
    duration - end > 0.15 ||
    times.some(
      (t, i) => i && (t <= times[i - 1] || t - times[i - 1] > 0.1 * rate)
    )
  )
    return;
  return times;
}

function readBounds(
  data: string | Uint8Array,
  times: number[],
  width: number,
  height: number
) {
  if (typeof data !== "string" || data.length > 128_000) return;
  const [prefix, ...frames] = data.split("frame:");
  if (prefix || frames.length !== times.length) return;
  const rows = [];
  for (const [index, frame] of frames.entries()) {
    const header = /^(\d+)\s+pts:\s*(\d+)\s/.exec(frame);
    const fields = [
      ...frame.matchAll(/^lavfi\.bbox\.(x1|x2|y1|y2|w|h)=(\d+)$/gm),
    ];
    if (
      !header ||
      +header[1] !== index ||
      +header[2] !== times[index] ||
      fields.length !== 6
    )
      return;
    const { x1, x2, y1, y2, w, h } = Object.fromEntries(
      fields.map(m => [m[1], +m[2]])
    );
    if (!(
      x1 >= 0 &&
      x2 < width &&
      y1 >= 0 &&
      y2 < height &&
      w > 0 &&
      h > 0 &&
      x2 - x1 + 1 === w &&
      y2 - y1 + 1 === h
    ))
      return;
    rows.push({ left: x1, right: width - 1 - x2, height: h });
  }
  return rows;
}

/** Never average the borders. A single non-black pixel, including a change
 * in chroma alone, is part of the picture. Each 4:2:0 sample spans two columns. */
export function pillarboxColumns(
  planes: (string | Uint8Array)[],
  times: number[],
  width: number,
  height: number
) {
  const [y, u, v] = planes.map((data, i) =>
    readBounds(data, times, width / (i ? 2 : 1), height / (i ? 2 : 1))
  );
  if (!y || !u || !v || !times.length) return;
  let columns = width;
  for (const [i, row] of y.entries()) {
    const left = Math.min(row.left, 2 * u[i].left, 2 * v[i].left);
    const right = Math.min(row.right, 2 * u[i].right, 2 * v[i].right);
    const active = width - left - right;
    if (
      row.height !== height ||
      Math.abs(left - right) > width * 0.04 ||
      active < 0.35 * height ||
      active > 0.96 * height ||
      Math.min(left, right) < 0.18 * width
    )
      return;
    columns = Math.min(columns, left, right);
  }
  return columns;
}

// Binary lookup on the original samples before extracting any plane. No RGB
// conversion, frame sampling, lossy scaling or luma-only crop detection.
const mask = (value: number) => "'if(eq(val," + value + "),0,255)'";
const graph = [
  "[0:v:0]lut=y=" +
    mask(16) +
    ":u=" +
    mask(128) +
    ":v=" +
    mask(128) +
    ",extractplanes=y+u+v[y][u][v]",
  ...planes.map(
    k =>
      "[" +
      k +
      "]bbox=min_val=1,metadata=mode=print:file=" +
      k +
      ".txt[" +
      k +
      "1]"
  ),
].join(";");

async function inspect(asset: Asset, blob: Blob, signal: AbortSignal) {
  const bytes = await renderEngineBytes(signal);
  signal.throwIfAborted();
  const ffmpeg = new FFmpeg();
  const wasmURL = URL.createObjectURL(bytes);
  const stop = () => ffmpeg.terminate();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await ffmpeg.load({
      classWorkerURL: new URL("/vendor/render/worker.js", location.origin).href,
      coreURL: new URL("/vendor/render/core.js", location.origin).href,
      wasmURL,
    });
    signal.throwIfAborted();
    await ffmpeg.createDir("/source");
    if (
      !(await ffmpeg.mount(
        FFFSType.WORKERFS,
        {
          blobs: [{ name: "media", data: blob }],
        },
        "/source"
      ))
    )
      return;
    const code = await ffmpeg.ffprobe([
      "-v",
      "error",
      "-show_error",
      "-select_streams",
      "v",
      "-read_intervals",
      "%+#" + (maxFrames + 1),
      "-show_entries",
      "stream=codec_name,width,height,sample_aspect_ratio,pix_fmt,color_range,field_order,time_base,nb_frames:stream_tags=alpha_mode,rotate:stream_side_data=rotation:format=duration:packet=pts,flags",
      "-of",
      "json",
      path,
      "-o",
      "video.json",
    ]);
    // The local ffprobe also returns -1 on success. Validate the fresh file.
    if (code !== 0 && code !== -1) return;
    const report = await ffmpeg.readFile("video.json", "utf8");
    if (typeof report !== "string" || report.length > 128_000) return;
    const times = pillarboxClock(JSON.parse(report), asset);
    if (!times) return;
    const status = await ffmpeg.exec(
      [
        "-v",
        "error",
        "-xerror",
        "-err_detect",
        "explode",
        "-threads",
        "1",
        "-noautorotate",
        "-copyts",
        "-i",
        path,
        "-an",
        "-filter_complex_threads",
        "1",
        "-filter_complex",
        graph,
        ...planes.flatMap(k => ["-map", "[" + k + "1]"]),
        "-vsync",
        "0",
        "-frames:v",
        String(times.length + 1),
        "-f",
        "null",
        "-",
      ],
      10_000
    );
    if (status !== 0) return;
    const reports = await Promise.all(
      planes.map(k => ffmpeg.readFile(k + ".txt", "utf8"))
    );
    const columns = pillarboxColumns(
      reports,
      times,
      asset.width!,
      asset.height!
    );
    if (columns) return { columns, frames: times.length };
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
    URL.revokeObjectURL(wasmURL);
  }
}

/** Optional local proof. An unavailable source, timing ambiguity or timeout
 * leaves the existing framing intact. The user's Stop must still propagate. */
export async function inspectPillarbox(asset: Asset, signal: AbortSignal) {
  signal.throwIfAborted();
  try {
    const budget = AbortSignal.any([signal, AbortSignal.timeout(14_000)]);
    const source = await boundedSource(asset, budget, 24 * 1024 * 1024);
    if (source.size !== asset.size) return;
    const result = await withFfmpegLease(budget, () =>
      inspect(asset, source, budget)
    );
    budget.throwIfAborted();
    return result;
  } catch {
    signal.throwIfAborted();
  }
}
