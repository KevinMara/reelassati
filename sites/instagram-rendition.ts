import { readMp4VideoTiming, sameAnalysisVideoTiming } from "../contracts/analysis-proxy";
import { PUBLIC_VIDEO_MAX_SECONDS } from "../contracts/public-video";

// Optional recovery only. Leave large, fragmented, tail-indexed and unknown
// streams on the normal streaming path. No clone/tee or unbounded arrayBuffer.
const headLimit = 96 * 1024;
const firstLimit = 8 * 1024 * 1024;
const extraLimit = 10 * 1024 * 1024;
let inspecting = false;

function lengthOf(response: Response, limit: number) {
  const size = response.headers.get("content-length");
  if (response.status !== 200 || response.redirected || !response.body ||
      response.headers.has("content-range") || response.headers.has("content-encoding") ||
      response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "video/mp4" ||
      !size || !/^[1-9]\d{0,7}$/.test(size) || Number(size) > limit) return 0;
  return Number(size);
}

type Span = { start: number; end: number };
type Box = Span & { name: string };
function requireBox(ok: boolean): asserts ok {
  if (!ok) throw new Error("Unsupported Instagram movie layout.");
}

// The general timing reader intentionally does not inspect audio samples.
// Restrict recovery to ordinary AVC and embedded AAC with complete, disjoint
// sample tables covering a single mdat. No alternate tracks or external URLs.
function layout(head: Uint8Array, size: number, withAudio: boolean) {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const u32 = (n: number) => view.getUint32(n);
  const type = (n: number) => String.fromCharCode(...head.subarray(n, n + 4));
  let budget = 128;
  function boxes(start: number, end: number) {
    const found: Box[] = [];
    while (start < end) {
      const length = u32(start);
      requireBox(--budget > 0 && length >= 8 && start + length <= end);
      found.push({ name: type(start + 4), start: start + 8, end: start + length });
      start += length;
    }
    return found;
  }
  function one(box: Span, name: string, offset = 0) {
    const found = boxes(box.start + offset, box.end).filter(b => b.name === name);
    requireBox(found.length === 1);
    return found[0];
  }
  const pos = u32(0);
  requireBox(type(4) === "ftyp" && pos >= 16 && type(pos + 4) === "moov");
  const movie = { start: pos + 8, end: pos + u32(pos) };
  let media = movie.end;
  if (type(media + 4) === "free") media += u32(media);
  requireBox(media + 8 <= head.byteLength && type(media + 4) === "mdat" &&
    u32(media) > 8 && media + u32(media) === size);
  const tracks = boxes(movie.start, movie.end).filter(b => b.name === "trak");
  requireBox(tracks.length === (withAudio ? 2 : 1));
  const chunks: Span[] = [], video: Span[] = [];
  let config: Uint8Array | undefined, videoSizes: Uint8Array | undefined;
  let soundSeconds = 0;
  for (const track of tracks) {
    const mdia = one(track, "mdia");
    const kind = type(one(mdia, "hdlr").start + 8);
    const picture = kind === "vide";
    requireBox(picture ? !config : withAudio && kind === "soun");
    const minf = one(mdia, "minf");
    const dref = one(one(minf, "dinf"), "dref");
    requireBox(u32(dref.start + 4) === 1 && u32(one(dref, "url ", 8).start) === 1);
    const table = one(minf, "stbl");
    const descriptions = one(table, "stsd");
    const entry = one(descriptions, picture ? "avc1" : "mp4a", 8);
    requireBox(u32(descriptions.start + 4) === 1 && view.getUint16(entry.start + 6) === 1);
    if (picture) {
      const avc = one(entry, "avcC", 78);
      requireBox(avc.end - avc.start >= 7);
      config = head.subarray(avc.start, avc.end);
    } else {
      const esds = one(entry, "esds", 28);
      requireBox(esds.end - esds.start >= 18 && (u32(one(track, "tkhd").start) & 1) === 1 &&
        head[esds.start + 4] === 3 && head[esds.start + 12] === 4 &&
        head[esds.start + 17] === 0x40); // ordinary four-byte descriptor lengths, MPEG-4 Audio
    }
    function rows(name: string, stride: number, header = 8) {
      const box = one(table, name);
      const n = u32(box.start + header - 4);
      requireBox(n > 0 && n <= 12000 && box.start + header + n * stride === box.end);
      return { n, at: (i: number) => u32(box.start + header + i * stride), box };
    }
    const sizes = rows("stsz", 4, 12), offsets = rows("stco", 4), runs = rows("stsc", 12);
    requireBox(u32(sizes.box.start + 4) === 0 && runs.at(0) === 1);
    if (picture) videoSizes = head.subarray(sizes.box.start, sizes.box.end);
    else {
      const time = one(mdia, "mdhd"), clock = rows("stts", 8);
      let total = 0, duration = 0;
      for (let i = 0; i < clock.n; i++) {
        const n = clock.at(i), delta = u32(clock.box.start + 12 + i * 8);
        requireBox(n > 0 && delta > 0);
        total += n;
        duration += n * delta;
      }
      requireBox(total === sizes.n && head[time.start] === 0 &&
        u32(time.start + 12) > 0 && duration === u32(time.start + 16));
      soundSeconds = duration / u32(time.start + 12);
    }
    let sample = 0, run = 0;
    for (let i = 0; i < offsets.n; i++) {
      if (run + 1 < runs.n && runs.at(run + 1) === i + 1) run++;
      const at = runs.box.start + 8 + run * 12;
      const count = u32(at + 4), start = offsets.at(i);
      requireBox(u32(at + 8) === 1 && count > 0 && sample + count <= sizes.n &&
        (!i || start > offsets.at(i - 1)));
      let end = start;
      for (let j = 0; j < count; j++) {
        const length = sizes.at(sample++);
        requireBox(length > 0);
        end += length;
      }
      const chunk = { start, end };
      if (picture) video.push(chunk);
      chunks.push(chunk);
    }
    requireBox(run === runs.n - 1 && sample === sizes.n);
  }
  requireBox(!!config && !!videoSizes);
  let edge = media + 8;
  for (const chunk of chunks.sort((a, b) => a.start - b.start)) {
    requireBox(chunk.start === edge);
    edge = chunk.end;
  }
  requireBox(edge === size);
  const timing = readMp4VideoTiming(head.slice(pos, movie.end).buffer);
  requireBox(!!timing && timing.duration <= PUBLIC_VIDEO_MAX_SECONDS &&
    Math.abs(timing.duration - timing.videoDuration) <= 0.15 &&
    (withAudio ? timing.audioDuration !== null &&
      Math.abs(soundSeconds - timing.videoDuration) <= 0.15 &&
      Math.abs(timing.audioDuration - timing.videoDuration) <= 0.15 : timing.audioDuration === null));
  return { timing, config, video, videoSizes };
}

function samePicture(first: Uint8Array[], start: number, other: Uint8Array, video: Span[]) {
  // A verified single-track original occupies the entire mdat in order.
  let part = 0, offset = start;
  const right = new DataView(other.buffer, other.byteOffset, other.byteLength);
  const left = first.map(item => new DataView(item.buffer, item.byteOffset, item.byteLength));
  for (const span of video) {
    let i = span.start;
    while (i < span.end) {
      while (part < first.length && offset >= first[part].length) offset -= first[part++].length;
      if (part === first.length) return false;
      const end = Math.min(span.end, i + first[part].length - offset);
      for (; i + 4 <= end; i += 4, offset += 4)
        if (left[part].getUint32(offset) !== right.getUint32(i)) return false;
      while (i < end) if (first[part][offset++] !== other[i++]) return false;
    }
  }
  return part === first.length - 1 && offset === first[part].length;
}

export async function preferInstagramAudio(
  original: Response,
  reader: ReadableStreamDefaultReader<Uint8Array>,
  signal: AbortSignal,
  alternatives: (signal: AbortSignal) => Promise<string[]>,
  fetcher: typeof fetch
): Promise<Uint8Array[]> {
  const size = lengthOf(original, firstLimit);
  if (!size || inspecting) return [];
  inspecting = true;
  const replay: Uint8Array[] = [];
  let bytes = 0;
  const abort = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    if (signal.aborted) abort();
    async function readUntil(limit: number, deadline?: AbortSignal) {
      while (bytes < limit) {
        signal.throwIfAborted();
        if (deadline?.aborted) return false;
        const item = await reader.read();
        if (item.done) return bytes === size && limit === size + 1;
        replay.push(item.value);
        bytes += item.value.byteLength;
        if (bytes > size || replay.length > 1024) return false;
      }
      return true;
    }
    const head = new Uint8Array(Math.min(headLimit, size));
    if (!(await readUntil(head.length))) return replay;
    let used = 0;
    for (const part of replay) {
      head.set(part.subarray(0, head.length - used), used);
      used += part.length;
    }
    const first = layout(head, size, false);
    const optional = AbortSignal.any([signal, AbortSignal.timeout(6000)]);
    const urls = await alternatives(optional);
    let remaining = extraLimit;
    for (const url of urls.slice(0, 3)) {
      optional.throwIfAborted();
      const response = await fetcher(url, { redirect: "manual", signal: optional });
      const length = lengthOf(response, remaining);
      if (!length) {
        await response.body?.cancel();
        if ([401, 403, 429].includes(response.status)) break;
        continue;
      }
      remaining -= length;
      const next = new Uint8Array(length);
      const input = response.body!.getReader();
      const stop = () => { void input.cancel(optional.reason).catch(() => undefined); };
      optional.addEventListener("abort", stop, { once: true });
      let n = 0;
      try {
        for (let pieces = 0; pieces <= 1024; pieces++) {
          optional.throwIfAborted();
          const item = await input.read();
          if (item.done) break;
          if (pieces === 1024 || n + item.value.length > length) return replay;
          next.set(item.value, n);
          n += item.value.length;
        }
      } finally {
        optional.removeEventListener("abort", stop);
        await input.cancel().catch(() => undefined);
      }
      if (n !== length) continue;
      let other;
      try { other = layout(next.subarray(0, headLimit), length, true); }
      catch { continue; }
      if (first.timing.width !== other.timing.width || first.timing.height !== other.timing.height ||
          first.timing.rotation !== other.timing.rotation ||
          !sameAnalysisVideoTiming(first.timing, other.timing) ||
          first.videoSizes.length !== other.videoSizes.length ||
          !first.videoSizes.every((byte, i) => byte === other.videoSizes[i]) ||
          first.config.length !== other.config.length ||
          !first.config.every((byte, i) => byte === other.config[i])) continue;
      if (!(await readUntil(size + 1, optional))) return replay;
      optional.throwIfAborted();
      if (samePicture(replay, first.video[0].start, next, other.video)) {
        optional.throwIfAborted();
        const parts: Uint8Array[] = [];
        for (let i = 0; i < n; i += 65536) parts.push(next.subarray(i, i + 65536));
        return parts;
      }
      return replay;
    }
  } catch {
    // Every byte already read from the initial response is replayed below.
    // The existing body reader continues to enforce its own size/error limits.
  } finally {
    inspecting = false;
    signal.removeEventListener("abort", abort);
    signal.throwIfAborted();
  }
  return replay;
}
