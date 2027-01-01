import { describe, expect, it } from "vitest";
import { crc32 } from "node:zlib";
import { deliversPicture, imageContainer, imageDescription, jpegLayout } from "../contracts/image-container";
import { testPng } from "./__fixtures__/generated-picture";
import {
  embedMediaProvenanceMarker,
  inspectMediaProvenanceMarker,
} from "./media-provenance";

const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC"
  ),
  c => c.charCodeAt(0)
);
const jpeg = Uint8Array.from(
  atob(
    "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABwEBAQEAAAAAAAAAAAAAAAAAAAUHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAIAAwAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AjgDf0oAAAAAAAAAB/9k="
  ),
  c => c.charCodeAt(0)
);
const token = "local-provenance-test";

function tiff(orientation: number, little = false) {
  const b = Buffer.from(little
    ? "49492a0008000000010012010300010000000000000000000000"
    : "4d4d002a00000008000101120003000000010000000000000000", "hex");
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint16(18, orientation, little);
  return b;
}

function jpegExif(data: Buffer) {
  return Buffer.concat([Buffer.from([255, 225, 0, data.length + 8]), Buffer.from("Exif\0\0"), data]);
}

function pngExif(data: Buffer, late = false) {
  const bytes = Buffer.from(testPng(1024, 576), "base64");
  const offset = late ? bytes.length - 12 : 33;
  const chunk = Buffer.concat([Buffer.from("eXIf"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(chunk));
  return Buffer.concat([bytes.subarray(0, offset), Buffer.from([0, 0, 0, data.length]),
    chunk, checksum, bytes.subarray(offset)]);
}

describe("bounded still image validation", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("uses display axes for orientation %i", orientation => {
    const data = tiff(orientation, orientation % 2 === 0);
    const adorned = Uint8Array.from([...jpeg.subarray(0, 2), ...jpegExif(data), ...jpeg.subarray(2)]);
    const { width, height } = jpegLayout(jpeg)!;
    expect(width).not.toBe(height);
    expect(imageDescription(adorned)).toEqual({
      type: "image/jpeg",
      width: orientation >= 5 ? height : width,
      height: orientation >= 5 ? width : height,
    });
    const png = pngExif(data);
    expect(imageContainer(png)).toBe("image/png");
    if (orientation === 1) {
      expect(deliversPicture(imageDescription(png)!, "1K", "16:9")).toBe(true);
    } else {
      expect(imageDescription(png)).toBeUndefined();
    }
    const marked = embedMediaProvenanceMarker(adorned.buffer, "image/jpeg", token)!;
    expect(imageDescription(new Uint8Array(marked.bytes))).toEqual(imageDescription(adorned));
  });

  it("declines ambiguous display axes and ignores other APP1 metadata", () => {
    const wrap = (...chunks: Buffer[]) =>
      Uint8Array.from([...jpeg.subarray(0, 2), ...Buffer.concat(chunks), ...jpeg.subarray(2)]);
    expect(imageDescription(wrap(Buffer.from([255, 225, 0, 5, 88, 77, 80])))).toEqual(imageDescription(jpeg));
    const truncated = tiff(6).subarray(0, 18);
    for (const bad of [truncated, tiff(0), tiff(9)]) {
      expect(imageDescription(wrap(jpegExif(bad)))).toBeUndefined();
      expect(imageDescription(pngExif(bad))).toBeUndefined();
    }
    expect(imageDescription(wrap(jpegExif(tiff(1)), jpegExif(tiff(6))))).toBeUndefined();
    expect(imageDescription(pngExif(tiff(6), true))).toBeUndefined();
  });

  it.each([
    ["image/png", png],
    ["image/jpeg", jpeg],
  ] as const)(
    "checks all boundaries and strips only our marker (%s)",
    (type, bytes) => {
      expect(imageContainer(bytes)).toBe(type);
      const marked = embedMediaProvenanceMarker(bytes.buffer, type, token)!;
      expect(imageContainer(new Uint8Array(marked.bytes))).toBe(type);
      expect(
        embedMediaProvenanceMarker(marked.bytes, type, token + "-other")
      ).toBeNull();
      const inspected = inspectMediaProvenanceMarker(marked.bytes)!;
      expect(inspected.token).toBe(token);
      expect(new Uint8Array(inspected.unmarkedBytes)).toEqual(bytes);
      for (let length = 0; length < bytes.length; ++length)
        expect(imageContainer(bytes.subarray(0, length))).toBeUndefined();
      expect(imageContainer(new Uint8Array([...bytes, 0]))).toBeUndefined();
    }
  );

  it("rejects a damaged PNG or missing JPEG tables even with the right signatures", () => {
    const damaged = png.slice();
    damaged[45] ^= 1;
    expect(imageContainer(damaged)).toBeUndefined();
    for (const tag of [0xc0, 0xc4, 0xdb]) {
      const bad = jpeg.slice();
      const pos = bad.findIndex(
        (byte, i) => byte === tag && bad[i - 1] === 255
      );
      expect(pos).toBeGreaterThan(1);
      bad[pos] = 0xfe;
      expect(imageContainer(bad)).toBeUndefined();
    }
  });

  it("preserves existing JPEG comments and rejects ambiguous or truncated markings", () => {
    const before = jpegLayout(jpeg)!;
    expect(before.comments).toHaveLength(1);
    const marked = embedMediaProvenanceMarker(
      jpeg.buffer,
      "image/jpeg",
      token
    )!;
    const bytes = new Uint8Array(marked.bytes);
    const after = jpegLayout(bytes)!;
    expect(after.comments).toHaveLength(2);
    expect(bytes.slice(after.scan)).toEqual(jpeg.slice(before.scan));
    const twice = new Uint8Array([
      ...bytes.slice(0, after.scan),
      ...bytes.slice(before.scan),
    ]);
    expect(inspectMediaProvenanceMarker(twice.buffer)).toBeNull();
    expect(inspectMediaProvenanceMarker(bytes.slice(0, -1).buffer)).toBeNull();
  });
});
