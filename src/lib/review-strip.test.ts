import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { analysisSourceVersion } from "@contracts/source-analysis";
import { reviewWebmPictures } from "./review-webm-index";
import { createReviewStrip } from "./review-strip";
import { requestLibraryVideoRange } from "./platform-api";

vi.mock("./platform-api", () => ({ requestLibraryVideoRange: vi.fn() }));
vi.mock("./i18n/ui", () => ({ translateUi: (text: string) => text }));

const mib = 1024 * 1024;
const file = {
  id: "original",
  kind: "video",
  status: "ready",
  size: 80 * mib,
  contentType: "video/webm",
  width: 640,
  height: 360,
  duration: 100,
} as Asset;
const scope = { ownerId: "x", ownerEmail: "owner@example.com", brandId: "b" };
const tag = '"version-a"';
const proof = { id: file.id, version: analysisSourceVersion(tag)! };
const times = [16, 50, 84];

// A structural WebM fixture. The payload has a VP8 header only and is never
// used to establish decode quality. Its three real block clocks differ from
// the requested seek times. Nothing allocates a recording-sized buffer.
function fixture(change = "") {
  const num = (v: number, n = 4) =>
    Array.from(
      { length: n },
      (_, i) => Math.floor(v / 256 ** (n - i - 1)) & 255
    );
  const id = (v: number) => num(v, Math.ceil(v.toString(16).length / 2));
  const size = (n: number) => num(0x10000000 + n);
  const el = (key: number, ...data: number[][]) => {
    const body = data.flat();
    return [...id(key), ...size(body.length), ...body];
  };
  const head = el(
    0x1a45dfa3,
    el(0x4282, [...new TextEncoder().encode("webm")])
  );
  const base = head.length + 8;
  const table = file.size - 512;
  const link = (entry: number, at: number) =>
    el(0x4dbb, el(0x53ab, id(entry)), el(0x53ac, num(at - base)));
  const seek = el(
    0x114d9b74,
    link(0x1549a966, 1024),
    link(0x1654ae6b, 2048),
    link(0x1c53bb6b, table)
  );
  const duration = new Uint8Array(8);
  new DataView(duration.buffer).setFloat64(0, 100000);
  const header = new Uint8Array(65536);
  header.set([...head, ...id(0x18538067), ...size(file.size - base), ...seek]);
  header.set(
    el(0x1549a966, el(0x2ad7b1, num(1_000_000)), el(0x4489, [...duration])),
    1024
  );
  const codec = new TextEncoder().encode(
    change === "codec" ? "V_VP9" : "V_VP8"
  );
  header.set(
    el(
      0x1654ae6b,
      el(
        0xae,
        el(0xd7, [1]),
        el(0x83, [1]),
        el(0x86, [...codec]),
        el(
          0xe0,
          el(0xb0, num(640)),
          el(0xba, num(360)),
          change === "crop" ? el(0x54aa, [1]) : []
        )
      )
    ),
    2048
  );
  const parts = new Map<number, Uint8Array>([[0, header]]);
  const cues = new Uint8Array(512);
  cues.set(
    el(
      0x1c53bb6b,
      ...[15004, 51004, change === "sparse" ? 89004 : 82004].map((time, i) => {
        const at = (i + 1) * 20 * mib;
        const clock = el(0xe7, num(time - 4));
        const key = [0x10, 0, 0, 0x9d, 1, 0x2a, 128, 2, 104, 1, 0, 0, 0];
        const block = el(
          0xa3,
          [0x81, 0, change === "clock" ? 3 : 4, change === "delta" ? 0 : 128],
          key
        );
        const bytes = new Uint8Array(262144);
        bytes.set(el(0x1f43b675, clock, block));
        parts.set(at, bytes);
        return el(
          0xbb,
          el(0xb3, num(time)),
          el(
            0xb7,
            el(0xf7, [1]),
            el(0xf1, num(at - base)),
            el(0xf0, num(clock.length))
          )
        );
      })
    )
  );
  parts.set(table, cues);
  return vi.fn(async (at: number, length: number) => {
    expect(at).toBeGreaterThanOrEqual(0);
    expect(at + length).toBeLessThanOrEqual(file.size);
    const bytes = parts.get(at)!;
    expect(bytes.byteLength).toBe(length);
    return change === "partial" && at === table ? bytes.slice(0, 20) : bytes;
  });
}

afterEach(() => vi.unstubAllGlobals());
describe("a reopened source above the filmstrip limit", () => {
  it("uses the actual cluster and block clocks within five bounded reads", async () => {
    const range = fixture();
    const result = await reviewWebmPictures(file, times, range);
    expect(result.frames.map(row => row.time)).toEqual([15004, 51004, 82004]);
    expect(range).toHaveBeenCalledTimes(5);
    expect(
      range.mock.calls.reduce((sum, [, length]) => sum + length, 0)
    ).toBeLessThan(mib);
  });

  it.each(["clock", "sparse", "partial", "crop", "codec", "delta"])(
    "rejects %s",
    async change => {
      await expect(
        reviewWebmPictures(file, times, fixture(change))
      ).rejects.toThrow("Unverified");
    }
  );

  it("rejects a changed sequence, stale size or other duration", async () => {
    for (const delta of [
      { height: 359 },
      { duration: 99 },
      { size: file.size + 1 },
    ])
      await expect(
        reviewWebmPictures({ ...file, ...delta }, times, fixture())
      ).rejects.toThrow("Unverified");
    await expect(
      reviewWebmPictures(file, [16, 84, 50], fixture())
    ).rejects.toThrow("Unverified");
  });

  it.each([
    "stale",
    "ignored",
    "412",
    "416",
    "truncated",
    "offline",
    "wrong size",
    "unsupported",
  ])(
    "distinguishes an unverified second read from an unsupported codec (%s)",
    async change => {
      vi.stubGlobal("document", {});
      vi.stubGlobal("VideoDecoder", class {});
      vi.stubGlobal("EncodedVideoChunk", class {});
      const range = fixture(change === "unsupported" ? "codec" : "");
      const request = vi.mocked(requestLibraryVideoRange).mockReset();
      request.mockImplementation(
        async (key, from, last, _signal, captured, current) => {
          expect(key).toBe(file.id);
          expect(captured).toBe(scope);
          expect(current()).toBe(true);
          const content = await range(from, last - from + 1);
          if (from && change === "offline") throw Error("offline");
          const status = !from
            ? 206
            : change === "ignored"
              ? 200
              : ["412", "416"].includes(change)
                ? Number(change)
                : 206;
          const body =
            from && change === "truncated" ? content.slice(0, -1) : content;
          return new Response(new Uint8Array(body), {
            status,
            headers: {
              "Content-Range": "bytes " + from + "-" + last + "/" + file.size,
              "Content-Type": file.contentType,
              "Content-Length":
                from && change === "wrong size"
                  ? "1"
                  : String(content.byteLength),
              ETag:
                from && ["stale", "ignored"].includes(change)
                  ? '"version-b"'
                  : tag,
            },
          });
        }
      );
      const check = createReviewStrip(proof, scope, () => {});
      const read = (asset: Asset) =>
        check.read(asset, times, new AbortController().signal);
      expect(await read({ ...file, id: "another" })).toEqual([]);
      expect(await read({ ...file, size: mib })).toEqual([]);
      expect(request).not.toHaveBeenCalled();
      await expect(read(file)).rejects.toThrow();
      if (change === "unsupported") {
        expect(check.assertCurrent).not.toThrow();
        expect(request).toHaveBeenCalledOnce();
      } else {
        expect(check.assertCurrent).toThrow("changed");
        expect(request).toHaveBeenCalledTimes(2);
      }
      expect(await read(file)).toEqual([]);
    }
  );
});
