import type { Asset } from "@contracts/workspace";
import { describe, expect, it } from "vitest";
import {
  borderClearance,
  pillarboxClock,
  inspectPillarbox,
} from "./pillarbox-scan";

function planes() {
  const w = 80,
    h = 48,
    n = w * h;
  const raw = new Uint8Array(n * 1.5).fill(128);
  raw.fill(16, 0, n);
  for (let y = 0; y < h; y++) raw.fill(84, w * y + 26, w * y + 54);
  return { w, h, n, raw, check: () => borderClearance(raw, w, h) };
}

describe("including a longer portrait inside a wide recording", () => {
  it("takes the widest visible edge, including an odd left edge and chroma with no luma", () => {
    const { w, n, raw, check } = planes();
    expect(check()).toBe(26);
    raw[11 * w + 25] = 15;
    expect(check()).toBe(25);
    raw[n + 12] = 127;
    expect(check()).toBe(24);
    raw[n + n / 4 + 28] = 129;
    expect(check()).toBe(22);
    raw[n + n / 4 + 28] = 128;
    expect(check()).toBe(24);
  });
  it("detects one changed byte in any plane on the first, interior or final row, on either side", () => {
    for (const plane of [0, 1, 2])
      for (const side of [0, 1, 2, 3])
        for (const row of [0, 0.5, 1]) {
          const { w, h, n, raw, check } = planes();
          const stride = plane ? w / 2 : w;
          const start =
            (plane ? n + ((plane - 1) * n) / 4 : 0) +
            stride * Math.floor(((plane ? h / 2 : h) - 1) * row);
          for (const i of [start + side, start + stride - 1 - side]) {
            raw[i]--;
            expect(check()).toBeUndefined();
            raw[i]++;
            expect(check()).toBe(26);
          }
        }
  });
  it("requires a complete rectangle and exact 4:2:0 storage", () => {
    const { w, h, n, raw, check } = planes();
    for (const bad of [
      raw.slice(0, -1),
      new Uint8Array(raw.length + 2),
      new Uint8Array(raw.length + 1).subarray(1),
    ])
      expect(borderClearance(bad, w, h)).toBeUndefined();
    expect(borderClearance(raw, 78, h)).toBeUndefined();
    raw.fill(16, n - w);
    expect(check()).toBeUndefined();
    const other = planes();
    other.raw.fill(16, 0, w);
    expect(other.check()).toBeUndefined();
  });
  it("requires one presentation clock for all packets, and rejects excess work", () => {
    const asset = {
      width: 1280,
      height: 720,
      duration: 105.565,
      contentType: "video/webm",
    } as Asset;
    const source = {
      codec_name: "vp9",
      width: asset.width,
      height: asset.height,
      pix_fmt: "yuv420p",
      color_range: "tv",
      time_base: "1/1000",
      sample_aspect_ratio: "1:1",
    };
    const clock = Array.from(
      { length: 3162 },
      (_, i) => 7 + Math.round((i * 1001) / 30)
    );
    const packets = clock.map((pts, i) => ({ pts, flags: i ? "__" : "K_" }));
    const input = {
      streams: [source],
      packets,
      format: { duration: String(asset.duration) },
    };
    expect(pillarboxClock(input, asset)).toEqual(clock);
    for (const patch of [
      { field_order: "tt" },
      { codec_name: "h264" },
      { time_base: "1/60000" },
      { tags: { alpha_mode: "1" } },
      { color_range: "pc" },
    ])
      expect(
        pillarboxClock({ ...input, streams: [{ ...source, ...patch }] }, asset)
      ).toBeUndefined();
    for (const [width, height] of [
      [1920, 1080],
      [1278, 720],
    ]) {
      expect(
        pillarboxClock(
          { ...input, streams: [{ ...source, width, height }] },
          { ...asset, width, height }
        )
      ).toBeUndefined();
    }
    for (const changed of [
      packets.slice(0, -5),
      [...packets.slice(0, 502), ...packets.slice(525)],
      packets.concat(packets),
    ])
      expect(
        pillarboxClock({ ...input, packets: changed }, asset)
      ).toBeUndefined();
  });
  it("propagates Stop rather than treating it as an unavailable proof", async () => {
    await expect(
      inspectPillarbox({ duration: 100 } as Asset, AbortSignal.abort())
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
