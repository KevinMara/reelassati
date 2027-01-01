import { describe, expect, it } from "vitest";
import { imageContainer, jpegLayout } from "../contracts/image-container";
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

describe("bounded still image validation", () => {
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
