/** A small, deliberately narrow WebM reader for three independent VP8 pictures.
 * No range is trusted to be a keyframe on the strength of the seek table.
 * Unsupported containers, unusual transforms or timing stay uncovered. */
export type ReviewRange = (
  offset: number,
  length: number
) => Promise<Uint8Array>;
type Box = { id: number; start: number; body: number; end: number };
type Cue = { offset: number; time: number; relative: number };
type Track = { width: number; height: number; number: number };
function requireData(ok: unknown): asserts ok {
  if (!ok) throw new Error("Unverified WebM sample");
}

function uint(b: Uint8Array, from: number, to: number) {
  requireData(to > from && from >= 0 && to - from <= 8 && to <= b.length);
  let value = 0;
  for (let i = from; i < to; i++) value = value * 256 + b[i];
  requireData(Number.isSafeInteger(value));
  return value;
}

function element(b: Uint8Array, at: number): Box {
  const width = Math.clz32(b[at]) - 23;
  requireData(at >= 0 && width <= 4 && at + width < b.length);
  const id = uint(b, at, at + width);
  const sizeAt = at + width;
  const bytes = Math.clz32(b[sizeAt]) - 23;
  const body = sizeAt + bytes;
  requireData(bytes <= 8 && body <= b.length);
  let length = b[sizeAt] - 2 ** (8 - bytes);
  for (let i = sizeAt + 1; i < body; i++) length = length * 256 + b[i];
  const end = body + length;
  requireData(
    length >= 0 && length < 2 ** (7 * bytes) - 1 && Number.isSafeInteger(end)
  );
  return { id, start: at, body, end };
}

function children(b: Uint8Array, parent: Box) {
  requireData(parent.end <= b.length);
  const result: Box[] = [];
  for (let at = parent.body; at < parent.end;) {
    const row = element(b, at);
    requireData(row.end <= parent.end && result.length < 4096);
    result.push(row);
    at = row.end;
  }
  return result;
}
function only(list: Box[], id: number) {
  const values = list.filter(row => row.id === id);
  requireData(values.length === 1);
  return values[0];
}
function number(b: Uint8Array, list: Box[], id: number) {
  const { body, end } = only(list, id);
  return uint(b, body, end);
}
function text(b: Uint8Array, list: Box[], id: number) {
  const { body, end } = only(list, id);
  requireData(end - body <= 16);
  return new TextDecoder().decode(b.subarray(body, end));
}

function header(
  b: Uint8Array,
  file: { size: number; width?: number; height?: number; duration?: number }
) {
  const head = element(b, 0),
    segment = element(b, head.end);
  requireData(
    head.id === 0x1a45dfa3 &&
      text(b, children(b, head), 0x4282) === "webm" &&
      segment.id === 0x18538067 &&
      segment.end === file.size
  );
  const seek = element(b, segment.body);
  requireData(seek.id === 0x114d9b74);
  const entries = children(b, seek)
    .filter(s => s.id === 0x4dbb)
    .map(s => children(b, s));
  const offset = (id: number) => {
    const found = entries.filter(row => number(b, row, 0x53ab) === id);
    requireData(found.length === 1);
    const at = segment.body + number(b, found[0], 0x53ac);
    requireData(at >= seek.end && at < segment.end);
    return at;
  };
  const tracks = element(b, offset(0x1654ae6b)),
    info = element(b, offset(0x1549a966));
  requireData(tracks.id === 0x1654ae6b && info.id === 0x1549a966);
  const meta = children(b, info),
    time = only(meta, 0x4489);
  requireData(
    number(b, meta, 0x2ad7b1) === 1_000_000 && time.end - time.body === 8
  );
  const duration =
    new DataView(b.buffer, b.byteOffset, b.byteLength).getFloat64(time.body) /
    1000;
  requireData(
    file.duration &&
      duration > 0 &&
      duration <= 1800 &&
      Math.abs(duration - file.duration) <= 0.002
  );
  const video = children(b, tracks)
    .filter(t => t.id === 0xae)
    .map(t => children(b, t))
    .filter(row => number(b, row, 0x83) === 1);
  requireData(video.length === 1 && text(b, video[0], 0x86) === "V_VP8");
  // No track offsets, private codec state, encodings, cropped, stereo or projected pictures.
  requireData(
    !video[0].some(t =>
      [0x537f, 0x23314f, 0x56aa, 0x56bb, 0x63a2, 0x6d80].includes(t.id)
    )
  );
  const display = children(b, only(video[0], 0xe0));
  requireData(display.every(t => [0xb0, 0xba, 0x55b0].includes(t.id)));
  const track = {
    width: number(b, display, 0xb0),
    height: number(b, display, 0xba),
    number: number(b, video[0], 0xd7),
  };
  requireData(
    track.width === file.width &&
      track.height === file.height &&
      track.width > 0 &&
      track.height > 0 &&
      track.width * track.height <= 4096 * 2160 &&
      track.number > 0 &&
      track.number < 127
  );
  return { track, duration, segment, table: offset(0x1c53bb6b) };
}

function index(b: Uint8Array, info: ReturnType<typeof header>) {
  const cues = element(b, 0);
  requireData(cues.id === 0x1c53bb6b);
  const entries: Cue[] = [];
  for (const point of children(b, cues)) {
    if (point.id !== 0xbb) continue;
    const fields = children(b, point);
    const track = children(b, only(fields, 0xb7));
    if (number(b, track, 0xf7) !== info.track.number) continue;
    requireData(!track.some(t => t.id === 0xdb || t.id === 0xea));
    const time = number(b, fields, 0xb3);
    const offset = info.segment.body + number(b, track, 0xf1);
    const relative = number(b, track, 0xf0);
    const last = entries.at(-1);
    requireData(
      offset < info.table &&
        time < info.duration * 1000 &&
        (!last || (last.time < time && last.offset < offset))
    );
    entries.push({ time, offset, relative });
  }
  requireData(entries.length >= 3);
  return entries;
}

function picture(b: Uint8Array, cue: Cue, track: Track, fileSize: number) {
  const cluster = element(b, 0);
  requireData(
    cluster.id === 0x1f43b675 && cluster.end <= fileSize - cue.offset
  );
  const target = cluster.body + cue.relative;
  requireData(target < b.length && target < cluster.end);
  const before = children(b, { ...cluster, end: target });
  const base = number(b, before, 0xe7);
  const block = element(b, target),
    start = block.body;
  requireData(
    block.id === 0xa3 &&
      block.end <= Math.min(cluster.end, b.length) &&
      block.end - start > 14 &&
      b[start] === 128 + track.number &&
      b[start + 3] === 0x80
  );
  const time =
    base +
    new DataView(b.buffer, b.byteOffset, b.byteLength).getInt16(start + 1);
  requireData(time === cue.time);
  const data = b.subarray(start + 4, block.end);
  const size = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // A displayed intra frame with VP8 sync code, no scaling or hidden frame.
  requireData(
    (data[0] & 0x11) === 0x10 &&
      data[3] === 0x9d &&
      data[4] === 1 &&
      data[5] === 0x2a &&
      size.getUint16(6, true) === track.width &&
      size.getUint16(8, true) === track.height
  );
  return { data, time };
}

/** A single ordinary three-sample strip. Decline sparse or repeated cues and
 * report the actual presentation time. Do not claim exact cut boundaries. */
export async function reviewWebmPictures(
  file: { size: number; width?: number; height?: number; duration?: number },
  times: readonly number[],
  read: ReviewRange
) {
  const span = Math.min(times[1] - times[0], times[2] - times[1]);
  requireData(
    Number.isSafeInteger(file.size) &&
      file.size > 65536 &&
      times.length === 3 &&
      times.every(
        t => Number.isFinite(t) && t >= 0 && t < (file.duration ?? 0)
      ) &&
      span > 0
  );
  const info = header(await read(0, 65536), file);
  const cues = index(
    await read(info.table, Math.min(65536, file.size - info.table)),
    info
  );
  const chosen = times.map(time => {
    const distance = (x: Cue) => Math.abs(time - x.time / 1000);
    const nearest = cues.reduce((a, b) => (distance(a) <= distance(b) ? a : b));
    requireData(distance(nearest) <= Math.min(3, span / 4));
    return nearest;
  });
  const frames = [];
  for (const cue of chosen) {
    const bytes = await read(
      cue.offset,
      Math.min(262144, file.size - cue.offset)
    );
    frames.push(picture(bytes, cue, info.track, file.size));
  }
  return { width: info.track.width, height: info.track.height, frames };
}
