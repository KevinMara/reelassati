import { jpegLayout } from "../contracts/image-container";
import { AI_BINARY_MARKER_PREFIX } from "../contracts/compliance";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const MP4_PROVENANCE_UUID = new Uint8Array([
  0x72, 0x65, 0x65, 0x6c, 0x61, 0x73, 0x73, 0x61, 0x74, 0x69, 0x2d, 0x61, 0x69,
  0x2d, 0x76, 0x31,
]);
const ID3_OWNER = encoder.encode("com.reelassati.provenance");
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{16,96}$/;

export type EmbeddedMediaMarkingMethod =
  | "mp4-uuid-box"
  | "webm-simple-tag"
  | "mp3-id3v2-private-frame"
  | "jpeg-comment"
  | "png-text-chunk"
  | "wav-provenance-chunk";

// WebM is an EBML document. Keep Segment offsets unchanged: a finite size is
// rewritten at its existing width; the new global Tags element goes at EOF.
// Matroska RFC 9559 §§5.1.8/6.8 and EBML RFC 8794 §6 define these elements.
export const WEBM_HEADER_LIMIT = 64 * 1024;
const WEBM_TAG_NAME = "REELASSATI_PROVENANCE";
const WEBM_TOP_LEVEL_IDS = new Set([
  0x114d9b74, 0x1549a966, 0x1654ae6b, 0x1f43b675, 0x1c53bb6b, 0x1941a469,
  0x1043a770, 0x1254c367, 0xec,
]);

export interface EbmlElementHeader {
  id: number;
  dataOffset: number;
  sizeOffset: number;
  sizeLength: number;
  size: number | null;
}

/** null means an incomplete header. Invalid encodings fail closed. */
export function readEbmlElementHeader(
  bytes: Uint8Array,
  offset: number
): EbmlElementHeader | null {
  if (offset >= bytes.length) return null;
  const vintLength = (first: number, max: number) => {
    for (let length = 1; length <= max; length++)
      if (first & (0x80 >> (length - 1))) return length;
    throw new Error("Invalid WebM EBML header");
  };
  const idLength = vintLength(bytes[offset], 4);
  if (offset + idLength >= bytes.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + bytes[offset + i];
  const sizeOffset = offset + idLength;
  const sizeLength = vintLength(bytes[sizeOffset], 8);
  if (sizeOffset + sizeLength > bytes.length) return null;
  let value = BigInt(bytes[sizeOffset] & ((0x80 >> (sizeLength - 1)) - 1));
  for (let i = 1; i < sizeLength; i++)
    value = value * 256n + BigInt(bytes[sizeOffset + i]);
  const unknown = (1n << BigInt(7 * sizeLength)) - 1n;
  if (value !== unknown && value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error("The WebM element exceeds the supported byte range");
  return {
    id,
    dataOffset: sizeOffset + sizeLength,
    sizeOffset,
    sizeLength,
    size: value === unknown ? null : Number(value),
  };
}

export function ebmlSize(value: number, width?: number): Uint8Array {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new Error("Invalid WebM element size");
  let length = width ?? 1;
  while (
    width === undefined &&
    BigInt(value) >= (1n << BigInt(7 * length)) - 1n
  )
    length++;
  if (
    length < 1 ||
    length > 8 ||
    BigInt(value) >= (1n << BigInt(7 * length)) - 1n
  )
    throw new Error("The WebM Segment size cannot be extended in place");
  const output = new Uint8Array(length);
  let remaining = BigInt(value);
  for (let i = length - 1; i >= 0; i--) {
    output[i] = Number(remaining & 255n);
    remaining >>= 8n;
  }
  output[0] |= 0x80 >> (length - 1);
  return output;
}

export function readWebmSegmentHeader(
  bytes: Uint8Array
): EbmlElementHeader | null {
  const ebml = readEbmlElementHeader(bytes, 0);
  if (!ebml) return null;
  if (ebml.id !== 0x1a45dfa3 || ebml.size === null)
    throw new Error("The timeline upload is not a WebM document");
  const end = ebml.dataOffset + ebml.size;
  if (end > WEBM_HEADER_LIMIT) throw new Error("The WebM header is too large");
  if (bytes.length < end) return null;
  let webm = false;
  for (let offset = ebml.dataOffset; offset < end;) {
    const element = readEbmlElementHeader(bytes, offset);
    if (
      !element ||
      element.size === null ||
      element.dataOffset + element.size > end
    )
      throw new Error("Invalid WebM document header");
    if (element.id === 0x4282) {
      if (
        webm ||
        decoder.decode(
          bytes.subarray(element.dataOffset, element.dataOffset + element.size)
        ) !== "webm"
      )
        throw new Error("The timeline upload must use the WebM document type");
      webm = true;
    }
    offset = element.dataOffset + element.size;
  }
  if (!webm) throw new Error("The WebM document type is missing");
  const segment = readEbmlElementHeader(bytes, end);
  if (!segment) return null;
  if (segment.id !== 0x18538067)
    throw new Error("The WebM Segment header is missing");
  return segment;
}

export function validateWebmTopLevelHeader(element: EbmlElementHeader): void {
  if (!WEBM_TOP_LEVEL_IDS.has(element.id) || element.size === null)
    throw new Error(
      "Render WebM with finite clusters and no Segment checksum before saving"
    );
}

function ebmlElement(id: number[], data: Uint8Array): Uint8Array {
  return concatBytes(new Uint8Array(id), ebmlSize(data.length), data);
}

export function webmMarker(token: string): Uint8Array {
  if (!TOKEN_PATTERN.test(token))
    throw new Error("Invalid video provenance token");
  const simple = ebmlElement(
    [0x67, 0xc8],
    concatBytes(
      ebmlElement([0x45, 0xa3], encoder.encode(WEBM_TAG_NAME)),
      ebmlElement(
        [0x44, 0x87],
        encoder.encode(`${AI_BINARY_MARKER_PREFIX}${token}`)
      )
    )
  );
  // Empty Targets applies the tag to the whole Segment. Language/default fields
  // use their schema defaults (und/1), avoiding a nonstandard private element.
  const tag = ebmlElement(
    [0x73, 0x73],
    concatBytes(ebmlElement([0x63, 0xc0], new Uint8Array()), simple)
  );
  return ebmlElement([0x12, 0x54, 0xc3, 0x67], tag);
}

export function inspectWebmMarkerTail(bytes: Uint8Array): {
  token: string;
  offset: number;
  method: "webm-simple-tag";
} | null {
  const prefix = encoder.encode(AI_BINARY_MARKER_PREFIX);
  for (
    let offset = Math.max(0, bytes.length - 512);
    offset + 4 <= bytes.length;
    offset++
  ) {
    if (
      bytes[offset] !== 0x12 ||
      bytes[offset + 1] !== 0x54 ||
      bytes[offset + 2] !== 0xc3 ||
      bytes[offset + 3] !== 0x67
    )
      continue;
    const value = bytes.subarray(offset);
    const text = decoder.decode(value);
    const markerStart = text.lastIndexOf(AI_BINARY_MARKER_PREFIX);
    if (markerStart < 0) continue;
    const token = text.slice(markerStart + prefix.length);
    if (TOKEN_PATTERN.test(token) && equalBytes(value, webmMarker(token)))
      return { token, offset, method: "webm-simple-tag" };
  }
  return null;
}

function inspectWebm(bytes: Uint8Array): InspectedMediaMark | null {
  try {
    const segment = readWebmSegmentHeader(bytes);
    if (
      !segment ||
      (segment.size !== null &&
        segment.dataOffset + segment.size !== bytes.length)
    )
      return null;
    const marker = inspectWebmMarkerTail(bytes);
    if (!marker) return null;
    let found = false;
    for (let offset = segment.dataOffset; offset < bytes.length;) {
      const element = readEbmlElementHeader(bytes, offset);
      if (!element) return null;
      validateWebmTopLevelHeader(element);
      const end = element.dataOffset + element.size!;
      if (end > bytes.length) return null;
      if (offset === marker.offset) found = end === bytes.length;
      offset = end;
    }
    if (!found) return null;
    const original = bytes.slice(0, marker.offset);
    if (segment.size !== null)
      original.set(
        ebmlSize(original.length - segment.dataOffset, segment.sizeLength),
        segment.sizeOffset
      );
    return {
      token: marker.token,
      unmarkedBytes: arrayBuffer(original),
      method: marker.method,
    };
  } catch {
    return null;
  }
}

function embedWebm(bytes: Uint8Array, token: string): EmbeddedMediaMark | null {
  try {
    const segment = readWebmSegmentHeader(bytes);
    if (
      !segment ||
      (segment.size !== null &&
        segment.dataOffset + segment.size !== bytes.length)
    )
      return null;
    for (let offset = segment.dataOffset; offset < bytes.length;) {
      const element = readEbmlElementHeader(bytes, offset);
      if (!element) return null;
      validateWebmTopLevelHeader(element);
      offset = element.dataOffset + element.size!;
      if (offset > bytes.length) return null;
    }
    const output = concatBytes(bytes, webmMarker(token));
    if (segment.size !== null)
      output.set(
        ebmlSize(output.length - segment.dataOffset, segment.sizeLength),
        segment.sizeOffset
      );
    return { bytes: arrayBuffer(output), method: "webm-simple-tag" };
  } catch {
    return null;
  }
}

function wave(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 44 &&
    decoder.decode(bytes.subarray(0, 4)) === "RIFF" &&
    decoder.decode(bytes.subarray(8, 12)) === "WAVE" &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      4,
      true
    ) ===
      bytes.length - 8
  );
}
function embedWave(bytes: Uint8Array, token: string): EmbeddedMediaMark {
  const data = encoder.encode(`${AI_BINARY_MARKER_PREFIX}${token}`);
  const chunk = new Uint8Array(8 + data.length + (data.length % 2));
  chunk.set(encoder.encode("rlst"));
  new DataView(chunk.buffer).setUint32(4, data.length, true);
  chunk.set(data, 8);
  const output = concatBytes(bytes, chunk);
  new DataView(output.buffer).setUint32(4, output.length - 8, true);
  return { bytes: arrayBuffer(output), method: "wav-provenance-chunk" };
}
function inspectWave(bytes: Uint8Array): InspectedMediaMark | null {
  if (!wave(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset + 4, true),
      end = offset + 8 + length + (length % 2);
    if (end > bytes.length) return null;
    if (decoder.decode(bytes.subarray(offset, offset + 4)) === "rlst") {
      const value = decoder.decode(
        bytes.subarray(offset + 8, offset + 8 + length)
      );
      if (!value.startsWith(AI_BINARY_MARKER_PREFIX)) return null;
      const token = value.slice(AI_BINARY_MARKER_PREFIX.length);
      if (!TOKEN_PATTERN.test(token)) return null;
      const original = concatBytes(
        bytes.subarray(0, offset),
        bytes.subarray(end)
      );
      new DataView(original.buffer).setUint32(4, original.length - 8, true);
      return {
        token,
        unmarkedBytes: arrayBuffer(original),
        method: "wav-provenance-chunk",
      };
    }
    offset = end;
  }
  return null;
}

export interface EmbeddedMediaMark {
  bytes: ArrayBuffer;
  method: EmbeddedMediaMarkingMethod;
}

export interface InspectedMediaMark {
  token: string;
  unmarkedBytes: ArrayBuffer;
  method: EmbeddedMediaMarkingMethod;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const output = new Uint8Array(
    parts.reduce((length, part) => length + part.byteLength, 0)
  );
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.byteLength;
  }
  return output;
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const output = new Uint8Array(bytes.byteLength);
  output.set(bytes);
  return output.buffer;
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return (
    left.byteLength === right.byteLength &&
    left.every((value, index) => value === right[index])
  );
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function isPng(bytes: Uint8Array, contentType: string): boolean {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  return (
    contentType.toLowerCase() === "image/png" &&
    bytes.byteLength >= signature.byteLength &&
    equalBytes(bytes.slice(0, signature.byteLength), signature)
  );
}

function embedPng(bytes: Uint8Array, token: string): EmbeddedMediaMark | null {
  const marker = encoder.encode(
    `reelassati\0${AI_BINARY_MARKER_PREFIX}${token}`
  );
  const chunk = new Uint8Array(12 + marker.byteLength);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, marker.byteLength, false);
  chunk.set(encoder.encode("tEXt"), 4);
  chunk.set(marker, 8);
  view.setUint32(
    8 + marker.byteLength,
    crc32(chunk.slice(4, 8 + marker.byteLength)),
    false
  );

  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const length = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset,
      4
    ).getUint32(0, false);
    const end = offset + 12 + length;
    if (end > bytes.byteLength) return null;
    if (decoder.decode(bytes.slice(offset + 4, offset + 8)) === "IEND") {
      return {
        bytes: arrayBuffer(
          concatBytes(bytes.slice(0, offset), chunk, bytes.slice(offset))
        ),
        method: "png-text-chunk",
      };
    }
    offset = end;
  }
  return null;
}

function syncSafeBytes(value: number): Uint8Array {
  return new Uint8Array([
    (value >>> 21) & 0x7f,
    (value >>> 14) & 0x7f,
    (value >>> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function syncSafeValue(bytes: Uint8Array): number {
  if (bytes.byteLength !== 4 || bytes.some(value => value > 0x7f)) return -1;
  return (bytes[0] << 21) | (bytes[1] << 14) | (bytes[2] << 7) | bytes[3];
}

function isMp4(bytes: Uint8Array, contentType: string): boolean {
  return (
    contentType.toLowerCase() === "video/mp4" ||
    (bytes.byteLength >= 12 && decoder.decode(bytes.slice(4, 8)) === "ftyp")
  );
}

function isMp3(bytes: Uint8Array, contentType: string): boolean {
  return (
    ["audio/mpeg", "audio/mp3"].includes(contentType.toLowerCase()) ||
    decoder.decode(bytes.slice(0, 3)) === "ID3" ||
    (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  );
}

function embedMp4(bytes: Uint8Array, token: string): EmbeddedMediaMark {
  const payload = encoder.encode(`${AI_BINARY_MARKER_PREFIX}${token}`);
  const box = new Uint8Array(24 + payload.byteLength);
  new DataView(box.buffer).setUint32(0, box.byteLength, false);
  box.set(encoder.encode("uuid"), 4);
  box.set(MP4_PROVENANCE_UUID, 8);
  box.set(payload, 24);
  return {
    bytes: arrayBuffer(concatBytes(bytes, box)),
    method: "mp4-uuid-box",
  };
}

function embedMp3(bytes: Uint8Array, token: string): EmbeddedMediaMark {
  const marker = encoder.encode(`${AI_BINARY_MARKER_PREFIX}${token}`);
  const framePayload = concatBytes(ID3_OWNER, new Uint8Array([0]), marker);
  const frame = new Uint8Array(10 + framePayload.byteLength);
  frame.set(encoder.encode("PRIV"), 0);
  frame.set(syncSafeBytes(framePayload.byteLength), 4);
  frame.set(framePayload, 10);

  const hasId3 =
    bytes.byteLength >= 10 && decoder.decode(bytes.slice(0, 3)) === "ID3";
  const existingSize = hasId3 ? syncSafeValue(bytes.slice(6, 10)) : -1;
  const validExistingTag =
    existingSize >= 0 && 10 + existingSize <= bytes.byteLength;
  const existingPayload = validExistingTag
    ? bytes.slice(10, 10 + existingSize)
    : new Uint8Array();
  const rest = validExistingTag ? bytes.slice(10 + existingSize) : bytes;
  const payload = concatBytes(existingPayload, frame);
  const header = new Uint8Array(10);
  header.set(encoder.encode("ID3"), 0);
  header[3] = validExistingTag ? bytes[3] : 4;
  header[4] = validExistingTag ? bytes[4] : 0;
  header[5] = validExistingTag ? bytes[5] : 0;
  header.set(syncSafeBytes(payload.byteLength), 6);
  return {
    bytes: arrayBuffer(concatBytes(header, payload, rest)),
    method: "mp3-id3v2-private-frame",
  };
}

/**
 * EU-AI-04 — Embed a compact, machine-readable token into the final media
 * bytes without re-encoding audio or video. Unsupported formats return null
 * so generation can fail closed instead of silently producing an unmarked
 * output.
 */
export function embedMediaProvenanceMarker(
  value: ArrayBuffer,
  contentType: string,
  token: string
): EmbeddedMediaMark | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  const existing = inspectMediaProvenanceMarker(value);
  if (existing) {
    return existing.token === token
      ? { bytes: value, method: existing.method }
      : null;
  }
  const bytes = new Uint8Array(value);
  if (contentType.toLowerCase() === "video/webm")
    return embedWebm(bytes, token);
  if (isMp4(bytes, contentType)) return embedMp4(bytes, token);
  if (isMp3(bytes, contentType)) return embedMp3(bytes, token);
  if (contentType === "audio/wav" && wave(bytes))
    return embedWave(bytes, token);
  if (contentType.toLowerCase() === "image/jpeg") {
    const layout = jpegLayout(bytes);
    if (!layout) return null;
    // Place a standard COM segment before the first scan. Keep JFIF, EXIF,
    // quantization tables and the compressed picture exactly as received.
    const marker = encoder.encode(AI_BINARY_MARKER_PREFIX + token);
    const comment = new Uint8Array([0xff, 0xfe, 0, marker.length + 2, ...marker]);
    return {
      method: "jpeg-comment",
      bytes: arrayBuffer(concatBytes(bytes.subarray(0, layout.scan), comment, bytes.subarray(layout.scan))),
    };
  }
  if (isPng(bytes, contentType)) return embedPng(bytes, token);
  return null;
}

function inspectPng(bytes: Uint8Array): InspectedMediaMark | null {
  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  if (
    bytes.byteLength < signature.byteLength ||
    !equalBytes(bytes.slice(0, signature.byteLength), signature)
  ) {
    return null;
  }
  const prefix = `reelassati\0${AI_BINARY_MARKER_PREFIX}`;
  let offset = 8;
  while (offset + 12 <= bytes.byteLength) {
    const length = new DataView(
      bytes.buffer,
      bytes.byteOffset + offset,
      4
    ).getUint32(0, false);
    const end = offset + 12 + length;
    if (end > bytes.byteLength) return null;
    const type = decoder.decode(bytes.slice(offset + 4, offset + 8));
    if (type === "tEXt") {
      const value = decoder.decode(
        bytes.slice(offset + 8, offset + 8 + length)
      );
      if (value.startsWith(prefix)) {
        const token = value.slice(prefix.length).trim();
        if (!TOKEN_PATTERN.test(token)) return null;
        return {
          token,
          unmarkedBytes: arrayBuffer(
            concatBytes(bytes.slice(0, offset), bytes.slice(end))
          ),
          method: "png-text-chunk",
        };
      }
    }
    offset = end;
  }
  return null;
}

function inspectMp4(bytes: Uint8Array): InspectedMediaMark | null {
  const prefix = encoder.encode(AI_BINARY_MARKER_PREFIX);
  const minimumStart = Math.max(24, bytes.byteLength - 160);
  for (
    let markerStart = bytes.byteLength - prefix.byteLength;
    markerStart >= minimumStart;
    markerStart -= 1
  ) {
    if (
      !equalBytes(
        bytes.slice(markerStart, markerStart + prefix.byteLength),
        prefix
      )
    ) {
      continue;
    }
    const boxStart = markerStart - 24;
    if (boxStart < 0) continue;
    const boxSize = new DataView(
      bytes.buffer,
      bytes.byteOffset + boxStart,
      4
    ).getUint32(0, false);
    if (
      boxStart + boxSize !== bytes.byteLength ||
      decoder.decode(bytes.slice(boxStart + 4, boxStart + 8)) !== "uuid" ||
      !equalBytes(bytes.slice(boxStart + 8, boxStart + 24), MP4_PROVENANCE_UUID)
    ) {
      continue;
    }
    const token = decoder
      .decode(bytes.slice(markerStart + prefix.byteLength))
      .trim();
    if (!TOKEN_PATTERN.test(token)) return null;
    return {
      token,
      unmarkedBytes: arrayBuffer(bytes.slice(0, boxStart)),
      method: "mp4-uuid-box",
    };
  }
  return null;
}

function inspectMp3(bytes: Uint8Array): InspectedMediaMark | null {
  if (bytes.byteLength < 10 || decoder.decode(bytes.slice(0, 3)) !== "ID3") {
    return null;
  }
  const tagSize = syncSafeValue(bytes.slice(6, 10));
  const tagEnd = 10 + tagSize;
  if (tagSize < 10 || tagEnd > bytes.byteLength) return null;
  const markerPrefix = concatBytes(
    ID3_OWNER,
    new Uint8Array([0]),
    encoder.encode(AI_BINARY_MARKER_PREFIX)
  );
  const markerStartMinimum = Math.max(10, tagEnd - 180);
  for (
    let markerStart = tagEnd - markerPrefix.byteLength;
    markerStart >= markerStartMinimum;
    markerStart -= 1
  ) {
    if (
      !equalBytes(
        bytes.slice(markerStart, markerStart + markerPrefix.byteLength),
        markerPrefix
      )
    ) {
      continue;
    }
    const frameStart = markerStart - 10;
    if (
      frameStart < 10 ||
      decoder.decode(bytes.slice(frameStart, frameStart + 4)) !== "PRIV"
    ) {
      continue;
    }
    const frameSize = syncSafeValue(
      bytes.slice(frameStart + 4, frameStart + 8)
    );
    if (frameSize < 0 || frameStart + 10 + frameSize !== tagEnd) continue;
    const tokenStart = markerStart + markerPrefix.byteLength;
    const token = decoder.decode(bytes.slice(tokenStart, tagEnd)).trim();
    if (!TOKEN_PATTERN.test(token)) return null;

    const originalPayload = bytes.slice(10, frameStart);
    const rest = bytes.slice(tagEnd);
    const unmarked = originalPayload.byteLength
      ? concatBytes(
          bytes.slice(0, 6),
          syncSafeBytes(originalPayload.byteLength),
          originalPayload,
          rest
        )
      : rest;
    return {
      token,
      unmarkedBytes: arrayBuffer(unmarked),
      method: "mp3-id3v2-private-frame",
    };
  }
  return null;
}

export function inspectMediaProvenanceMarker(
  value: ArrayBuffer
): InspectedMediaMark | null {
  const bytes = new Uint8Array(value);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const layout = jpegLayout(bytes);
    if (!layout) return null;
    const matches = layout.comments.filter(([start, end]) =>
      end - start <= 128 && decoder.decode(bytes.subarray(start + 4, end)).startsWith(AI_BINARY_MARKER_PREFIX)
    );
    if (matches.length !== 1) return null;
    const [start, end] = matches[0];
    const token = decoder.decode(bytes.subarray(start + 4, end)).slice(AI_BINARY_MARKER_PREFIX.length);
    if (!TOKEN_PATTERN.test(token)) return null;
    return {
      token,
      method: "jpeg-comment",
      unmarkedBytes: arrayBuffer(concatBytes(bytes.subarray(0, start), bytes.subarray(end))),
    };
  }
  return (
    inspectWebm(bytes) ||
    inspectMp4(bytes) ||
    inspectMp3(bytes) ||
    inspectPng(bytes) ||
    inspectWave(bytes)
  );
}
