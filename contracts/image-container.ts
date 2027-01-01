// Check actual structure before sending private bytes or accepting an output.
// This is a bounded container check. Full decoding happens in the preview.
export const PICTURE_SIZE_MISMATCH =
  "The image didn’t match the requested size or shape. No image was saved.";

const pngMagic = [137, 80, 78, 71, 13, 10, 26, 10];
const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; ++i)
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});
const validSize = (w: number, h: number) =>
  w > 0 && h > 0 && w * h <= 50_000_000;

function stillPng(bytes: Uint8Array) {
  if (!pngMagic.every((v, i) => bytes[i] === v)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let pixelBytes = 0;
  let palette = false;
  let color = -1;
  let pixelsEnded = false;
  for (
    let start = 8, count = 0;
    start + 12 <= bytes.length && count < 8192;
    count++
  ) {
    const length = view.getUint32(start);
    const end = start + length + 12;
    if (end > bytes.length) return false;
    const type = view.getUint32(start + 4);
    if (start === 8) {
      if (
        type !== 0x49484452 ||
        length !== 13 ||
        !validSize(view.getUint32(start + 8), view.getUint32(start + 12))
      )
        return false;
      const depth = bytes[start + 16];
      color = bytes[start + 17];
      if (
        ![0, 2, 3, 4, 6].includes(color) ||
        ![1, 2, 4, 8, 16].includes(depth) ||
        (depth < 8 && color !== 0 && color !== 3) ||
        (depth === 16 && color === 3) ||
        bytes[start + 18] ||
        bytes[start + 19] ||
        bytes[start + 20] > 1
      )
        return false;
    } else if (type === 0x504c5445) {
      // PLTE
      if (
        palette ||
        pixelBytes ||
        !length ||
        length > 768 ||
        length % 3 ||
        color === 0 ||
        color === 4
      )
        return false;
      palette = true;
    } else if (type === 0x49444154) {
      // IDAT
      if (pixelsEnded || (color === 3 && !palette)) return false;
      pixelBytes += length;
    } else if (type !== 0x49454e44) {
      // Reject unexpected critical chunks and animation controls.
      if (
        !(bytes[start + 4] & 32) ||
        [0x6163544c, 0x6663544c, 0x66644154].includes(type)
      )
        return false;
      pixelsEnded ||= pixelBytes > 0;
    }
    let crc = 0xffffffff;
    for (let i = start + 4; i < end - 4; i++)
      crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
    if (~crc >>> 0 !== view.getUint32(end - 4)) return false;
    if (type === 0x49454e44)
      return pixelBytes >= 6 && !length && end === bytes.length; // IEND
    start = end;
  }
  return false;
}

export function jpegLayout(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let frame: { width: number; height: number } | undefined;
  let quantization = false;
  let huffman = false;
  let scan = 0;
  const comments: [number, number][] = [];
  let pos = 2;
  for (let count = 0; pos + 2 <= bytes.length && count < 4096; ++count) {
    if (bytes[pos++] !== 0xff) return;
    while (bytes[pos] === 0xff) ++pos;
    const start = pos - 1;
    const tag = bytes[pos++];
    if (tag === 0xd9)
      return scan && frame && pos === bytes.length
        ? { scan, comments, ...frame }
        : undefined;
    if (tag === 0xd8 || tag === 0 || pos + 2 > bytes.length) return;
    const length = view.getUint16(pos);
    const end = pos + length;
    if (length < 2 || end > bytes.length) return;
    if (tag === 0xdb && length >= 67) quantization = true;
    if (tag === 0xc4 && length >= 20) huffman = true;
    if (tag === 0xfe && !scan) comments.push([start, end]);
    if (tag === 0xc0 || tag === 0xc1 || tag === 0xc2) {
      if (
        frame ||
        length < 11 ||
        bytes[pos + 2] !== 8 ||
        length !== 8 + 3 * bytes[pos + 7] ||
        !validSize(view.getUint16(pos + 3), view.getUint16(pos + 5))
      )
        return;
      frame = {
        width: view.getUint16(pos + 5),
        height: view.getUint16(pos + 3),
      };
    }
    pos = end;
    if (tag !== 0xda) continue;
    if (
      !frame ||
      !quantization ||
      !huffman ||
      length < 8 ||
      length !== 6 + 2 * bytes[start + 4]
    )
      return;
    scan ||= start;
    // Skip entropy-coded bytes, escaped FF and restart markers. A progressive
    // file may contain several more scans before its end-of-image marker.
    while (pos < bytes.length) {
      if (bytes[pos] !== 0xff) {
        ++pos;
        continue;
      }
      const next = bytes[pos + 1];
      if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
      pos += 2;
    }
    if (pos === end) return;
  }
}

export function imageDescription(bytes: Uint8Array) {
  if (stillPng(bytes)) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      type: "image/png" as const,
      width: view.getUint32(16),
      height: view.getUint32(20),
    };
  }
  const jpeg = jpegLayout(bytes);
  if (jpeg)
    return {
      type: "image/jpeg" as const,
      width: jpeg.width,
      height: jpeg.height,
    };
}

export function imageContainer(bytes: Uint8Array) {
  return imageDescription(bytes)?.type;
}

/** Some models use a long-edge resolution, others use an area bucket.
 * Allow common block alignment, never a thumbnail, a lower tier or a
 * different canvas. Source references may have arbitrary dimensions. */
export function deliversPicture(
  picture: { width: number; height: number },
  resolution: string,
  aspectRatio: string
) {
  const [x, y] = aspectRatio.split(":").map(Number);
  const { width, height } = picture;
  const edge = resolution === "2K" ? 2048 : resolution === "1K" ? 1024 : NaN;
  return (
    Math.max(width, height) >= edge * 0.875 &&
    Math.abs(width * y - height * x) <= Math.min(width * y, height * x) * 0.08
  );
}
