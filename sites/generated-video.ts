import { ROUTE_MODELS } from "../contracts/model-plan";

/** A confirmed job and a signed download do not prove that the ordered
 * picture and sound arrived. Check the stored bytes as the existing
 * provenance hash consumes them. No second read, tee or media buffer. */
export const VIDEO_DELIVERY_VERSION = "mp4-controls-v1";

export class VideoDeliveryMismatch extends Error {
  constructor() {
    super("Unverified generated video");
  }
}

function requireMatch(ok: unknown): asserts ok {
  if (!ok) throw new VideoDeliveryMismatch();
}

type Span = { start: number; end: number };
type Box = Span & { type: string };
type Order = Record<string, unknown>;

// A movie can advance its audio clock with no usable picture. AVC samples
// need a length prefix description and, for avc1, out-of-band parameter sets.
// Check the small existing metadata view without buffering any media bytes.
function checkAvcSetup(bytes: Uint8Array, setup: Box, inBand: boolean) {
  const { start, end } = setup;
  requireMatch(bytes[start] === 1 && (bytes[start + 4] & 3) !== 2);
  let at = start + 6;
  function sets(count: number, kind: number) {
    requireMatch(inBand || count > 0);
    for (let i = 0; i < count; i++) {
      requireMatch(at + 2 <= end);
      const length = bytes[at] * 256 + bytes[at + 1];
      at += 2;
      requireMatch(length >= 2 && at + length <= end && (bytes[at] & 0x9f) === kind);
      at += length;
    }
  }
  sets(bytes[start + 5] & 31, 7);
  requireMatch(at < end);
  sets(bytes[at++], 8);
}

// Merge repeated regions before intersecting the edit list with samples in
// presentation order. An empty edit, a repeated clip or a span beyond the
// last frame must not inflate the duration of a paid picture or audio track.
function backedTicks(edits: Span[], samples: Span[]) {
  function merged(input: Span[]) {
    const output: Span[] = [];
    for (const span of input.sort((a, b) => a.start - b.start)) {
      const previous = output.at(-1);
      if (previous && span.start <= previous.end) previous.end = Math.max(previous.end, span.end);
      else output.push(span);
    }
    return output;
  }
  const spans = merged(samples);
  let covered = 0, index = 0;
  for (const edit of merged(edits)) {
    while (index < spans.length && spans[index].end <= edit.start) index++;
    for (let i = index; i < spans.length && spans[i].start < edit.end; i++) {
      covered += Math.min(spans[i].end, edit.end) - Math.max(spans[i].start, edit.start);
    }
  }
  return covered;
}

// Compressed pictures (including black frames) need coded bytes. Keep only
// offsets of long zero runs as mdat streams past; moov may arrive last.
function emptyPictureRanges() {
  const runs: Span[] = [];
  let start = -1;
  const minimum = 16;
  function finish(end: number) {
    if (start >= 0 && end - start >= minimum) {
      requireMatch(runs.length < 16384);
      runs.push({ start, end });
    }
    start = -1;
  }
  function inspect(chunk: Uint8Array, from: number, take: number, pos: number, last: boolean) {
    const limit = from + take;
    for (let i = from; i < limit; i++) {
      // One nonzero byte at the end rules out every full run in this block.
      if (start < 0 && i + minimum <= limit && chunk[i + minimum - 1]) {
        i += minimum - 1;
      } else if (chunk[i]) {
        if (start >= 0) finish(pos + i - from);
      } else if (start < 0) start = pos + i - from;
    }
    if (last) finish(pos + take);
  }
  function empty(from: number, end: number) {
    let lo = 0, hi = runs.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1, run = runs[mid];
      if (run.end <= from) lo = mid + 1;
      else if (run.start > from) hi = mid;
      else return run.end >= end;
    }
    return false;
  }
  return { inspect, empty };
}

// Parse ordinary self-contained MP4s, including tail moov, extended sizes,
// edits, rotated pictures, variable sample durations and interleaved tracks.
// These are container checks. They do not decode a frame or infer audibility.
function verifyMovie(bytes: Uint8Array, data: Span[], order: Order, empty: (start: number, end: number) => boolean) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const number = (at: number, wide = false) => {
    const n = wide ? Number(view.getBigUint64(at)) : view.getUint32(at);
    requireMatch(Number.isSafeInteger(n));
    return n;
  };
  const code = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  let budget = 512;
  function boxes(parent: Span, prefix = 0) {
    const items: Box[] = [];
    let pos = parent.start + prefix;
    while (pos < parent.end) {
      requireMatch(--budget >= 0 && pos + 8 <= parent.end);
      const wide = number(pos) === 1;
      const start = pos + (wide ? 16 : 8);
      requireMatch(start <= parent.end);
      const end = pos + (wide ? number(pos + 8, true) : number(pos));
      requireMatch(end >= start && end <= parent.end);
      items.push({ type: code(pos + 4), start, end });
      pos = end;
    }
    return items;
  }
  const one = (items: Box[], type: string, length = 0) => {
    const hits = items.filter(b => b.type === type);
    requireMatch(hits.length === 1 && hits[0].end - hits[0].start >= length);
    return hits[0];
  };
  const clock = (box: Box) => {
    const version = bytes[box.start];
    const at = box.start + (version ? 20 : 12);
    requireMatch(version <= 1 && at + (version ? 12 : 8) <= box.end);
    const scale = number(at);
    const seconds = number(at + 4, !!version) / scale;
    requireMatch(scale > 0 && seconds > 0 && seconds <= 60);
    return { scale, seconds };
  };
  const movie = boxes({ start: 0, end: bytes.length });
  requireMatch(!movie.some(b => b.type === "mvex"));
  const head = clock(one(movie, "mvhd"));
  const wanted = order.duration;
  requireMatch(typeof wanted === "number" && Number.isInteger(wanted) && wanted >= 3 && wanted <= 15);
  // Allow frame rounding, export timebase rounding and AAC priming.
  const tolerance = 0.15;
  requireMatch(Math.abs(head.seconds - wanted) <= tolerance);
  const tracks = movie.filter(b => b.type === "trak");
  requireMatch(tracks.length <= 8 && typeof order.generateAudio === "boolean");
  let videos = 0, sounds = 0;
  const chunks: Span[] = [];
  for (const track of tracks) {
    const parts = boxes(track);
    const media = boxes(one(parts, "mdia"));
    const kind = code(one(media, "hdlr", 12).start + 8);
    if (kind !== "vide" && kind !== "soun") continue;
    const picture = kind === "vide";
    requireMatch(picture ? ++videos === 1 : ++sounds === 1 && order.generateAudio);
    const tk = one(parts, "tkhd", 4);
    const version = bytes[tk.start];
    const matrix = tk.start + (version ? 52 : 40);
    requireMatch(version <= 1 && matrix + 44 <= tk.end && (bytes[tk.start + 3] & 1));
    const duration = number(tk.start + (version ? 28 : 20), !!version) / head.scale;
    const time = clock(one(media, "mdhd"));
    requireMatch(Math.abs(duration - wanted) <= tolerance && time.seconds >= wanted - tolerance);
    const windows: Span[] = [];
    let total = 0;
    // A track may include encoder priming or a short lead-in. Empty edits
    // are gaps, not delivered samples, even if the track clock looks right.
    if (parts.some(b => b.type === "edts")) {
      const edits = one(boxes(one(parts, "edts")), "elst", 8);
      const version = bytes[edits.start];
      const width = version ? 20 : 12;
      const count = number(edits.start + 4);
      requireMatch(version <= 1 && count <= 128 && edits.start + 8 + count * width <= edits.end);
      for (let i = 0; i < count; i++) {
        const at = edits.start + 8 + i * width;
        const span = number(at, !!version) / head.scale;
        const offset = version ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
        requireMatch(number(at + width - 4) === 65536 && span <= 60);
        total += span;
        if (offset === -1) continue;
        requireMatch(offset >= 0 && offset / time.scale < time.seconds);
        windows.push({ start: offset, end: offset + span * time.scale });
      }
      requireMatch(Math.abs(total - duration) <= tolerance && Math.abs(total - wanted) <= tolerance);
    } else {
      windows.push({ start: 0, end: duration * time.scale });
    }
    const info = boxes(one(media, "minf"));
    const refs = one(boxes(one(info, "dinf")), "dref", 8);
    const local = one(boxes(refs, 8), "url ", 4);
    requireMatch(number(refs.start + 4) === 1 && (number(local.start) & 1));
    const samples = boxes(one(info, "stbl"));
    const description = one(samples, "stsd", 8);
    const entries = boxes(description, 8);
    requireMatch(number(description.start + 4) === 1 && entries.length === 1);
    const entry = entries[0];
    requireMatch(entry.end - entry.start >= (picture ? 78 : 28) && view.getUint16(entry.start + 6) === 1);
    if (picture) {
      requireMatch(["avc1", "avc3", "hvc1", "hev1", "av01", "vp09", "mp4v"].includes(entry.type));
      const w = view.getUint16(entry.start + 24), h = view.getUint16(entry.start + 26);
      const edge = order.resolution === "1080p" ? 1080 : order.resolution === "720p" ? 720 : 0;
      requireMatch(edge);
      const options = boxes(entry, 78);
      if (entry.type === "avc1" || entry.type === "avc3")
        checkAvcSetup(bytes, one(options, "avcC", 7), entry.type === "avc3");
      const aspect = options.some(b => b.type === "pasp") ? one(options, "pasp", 8) : undefined;
      const pixel = aspect ? number(aspect.start) / number(aspect.start + 4) : 1;
      const [a, b, c, d] = [0, 4, 12, 16].map(k => view.getInt32(matrix + k) / 65536);
      const turned = !a && !d && b === -c && Math.abs(b) === 1;
      requireMatch(turned || (!b && !c && a === d && Math.abs(a) === 1));
      requireMatch(order.aspectRatio === "9:16" || order.aspectRatio === "16:9" || order.aspectRatio === "1:1");
      const width = order.aspectRatio === "16:9" ? edge * 16/9 : edge;
      const height = order.aspectRatio === "9:16" ? edge * 16/9 : edge;
      // These routes specify a tier without an exact pixel list. Allow up
      // to one 16-pixel alignment step on aligned outputs only. Seedance
      // publishes sizes for both axes. Rotation never buys extra pixels.
      const tier = order.model === ROUTE_MODELS.video || order.model === ROUTE_MODELS.controlledVideo;
      const block = tier && !(w % 16) && !(h % 16) ? 16 : 0;
      const checkSize = (x: number, y: number) => {
        const [wide, high] = turned ? [y, x] : [x, y];
        requireMatch(wide >= width - block && high >= height - block);
        const skew = Math.abs(wide * height - high * width) / Math.max(width, height);
        requireMatch(skew <= (block || 1));
      };
      checkSize(w, h);
      checkSize(w * pixel, h);
      checkSize(number(matrix + 36) / 65536, number(matrix + 40) / 65536);
    } else {
      requireMatch(["mp4a", "Opus", "ac-3", "ec-3"].includes(entry.type));
    }
    // Prove each sample is actually backed by bytes inside mdat. A copied
    // duration header, empty audio track or truncated payload is not enough.
    function table(type: string, width: number, prefix = 8) {
      const box = one(samples, type, prefix);
      const n = number(box.start + prefix - 4);
      requireMatch(n > 0 && n <= 8192 && box.start + prefix + n * width <= box.end);
      return { n, at: (i: number) => box.start + prefix + i * width };
    }
    const fixed = number(one(samples, "stsz", 12).start + 4);
    const sizes = table("stsz", fixed ? 0 : 4, 12);
    const ticks = table("stts", 8);
    // B-frames change presentation order. Apply signed (v1) or unsigned
    // (v0) composition offsets before comparing edits to actual samples.
    const composition = samples.some(b => b.type === "ctts") ? table("ctts", 8) : undefined;
    const offsetsBySample = new Float64Array(sizes.n);
    if (composition) {
      const version = bytes[composition.at(0) - 8];
      requireMatch(version <= 1);
      let offsetCount = 0;
      for (let i = 0; i < composition.n; i++) {
        const n = number(composition.at(i)), pos = composition.at(i) + 4;
        requireMatch(n && offsetCount + n <= sizes.n);
        offsetsBySample.fill(version ? view.getInt32(pos) : number(pos), offsetCount, offsetCount + n);
        offsetCount += n;
      }
      requireMatch(offsetCount === sizes.n);
    }
    const spans: Span[] = [];
    let count = 0, durationTicks = 0;
    for (let i = 0; i < ticks.n; i++) {
      const n = number(ticks.at(i)), length = number(ticks.at(i) + 4);
      requireMatch(n && length && count + n <= sizes.n);
      for (let j = 0; j < n; j++) {
        const start = durationTicks + offsetsBySample[count++];
        spans.push({ start, end: start + length });
        durationTicks += length;
      }
    }
    requireMatch(count === sizes.n && Math.abs(durationTicks / time.scale - time.seconds) <= tolerance);
    const wide = samples.some(b => b.type === "co64");
    requireMatch(!wide || !samples.some(b => b.type === "stco"));
    const offsets = table(wide ? "co64" : "stco", wide ? 8 : 4);
    const runs = table("stsc", 12);
    requireMatch(number(runs.at(0)) === 1);
    let run = 0, sample = 0;
    for (let i = 0; i < offsets.n; i++) {
      if (run + 1 < runs.n && number(runs.at(run + 1)) === i + 1) run++;
      const n = number(runs.at(run) + 4);
      requireMatch(n && sample + n <= sizes.n && number(runs.at(run) + 8) === 1);
      const start = number(offsets.at(i), wide);
      let end = start;
      for (let j = 0; j < n; j++) {
        const length = fixed || number(sizes.at(sample));
        requireMatch(length);
        // Check the referenced picture itself. Audio, padding and packets
        // outside the presented edits cannot supply missing picture time.
        if (picture && empty(end, end + length)) spans[sample].end = spans[sample].start;
        end += length;
        sample++;
      }
      requireMatch(data.some(span => start >= span.start && end <= span.end));
      chunks.push({ start, end });
    }
    requireMatch(run + 1 === runs.n && sample === sizes.n);
    const backed = backedTicks(windows, spans) / time.scale;
    requireMatch(Math.max(total, duration, head.seconds, wanted) - backed <= tolerance);
  }
  requireMatch(videos === 1 && !!sounds === order.generateAudio);
  chunks.sort((a, b) => a.start - b.start);
  requireMatch(chunks.every((span, i) => !i || span.start >= chunks[i-1].end));
}

/** Forward unmodified bytes on demand. Retain one bounded metadata box
 * and bounded offsets only, even when a large mdat precedes moov. */
export function checkedGeneratedVideo(body: ReadableStream<Uint8Array>, size: number, order: Order) {
  const reader = body.getReader();
  const header = new Uint8Array(16);
  const view = new DataView(header.buffer);
  const data: Span[] = [];
  const pictures = emptyPictureRanges();
  let pos = 0, buffered = 0, remaining = 0, count = 0;
  let movie: Uint8Array | undefined, collecting = false, media = false;
  function feed(chunk: Uint8Array) {
    let i = 0;
    while (i < chunk.length) {
      if (remaining) {
        const take = Math.min(remaining, chunk.length - i);
        if (collecting) movie!.set(chunk.subarray(i, i + take), movie!.length - remaining);
        if (media) pictures.inspect(chunk, i, take, pos, take === remaining);
        remaining -= take;
        pos += take;
        i += take;
        continue;
      }
      header[buffered++] = chunk[i++];
      if (buffered < 8 || (view.getUint32(0) === 1 && buffered < 16)) continue;
      const length = buffered === 16 ? Number(view.getBigUint64(8)) : view.getUint32(0);
      const name = String.fromCharCode(...header.subarray(4, 8));
      requireMatch(++count <= 128 && length >= buffered && length <= size - pos);
      requireMatch((count === 1 ? name === "ftyp" && length >= 16 : name !== "ftyp") && name !== "moof");
      remaining = length - buffered;
      pos += buffered;
      buffered = 0;
      collecting = name === "moov";
      if (collecting) {
        requireMatch(!movie && remaining > 0 && remaining <= 2 * 1024 * 1024);
        movie = new Uint8Array(remaining);
      }
      media = name === "mdat";
      if (media && remaining) data.push({ start: pos, end: pos + remaining });
    }
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reader.read();
        if (!next.done) {
          feed(next.value);
          controller.enqueue(next.value);
          return;
        }
        requireMatch(movie && data.length && pos === size && !remaining && !buffered);
        verifyMovie(movie, data, order, pictures.empty);
        reader.releaseLock();
        controller.close();
      } catch (cause) {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
        controller.error(cause);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason).finally(() => reader.releaseLock());
    },
  });
}
