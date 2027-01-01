import { expect, it } from "vitest";
import type { Asset } from "@contracts/workspace";
import { pillarboxClock, pillarboxColumns } from "./pillarbox-scan";

const asset = {
  width: 640,
  height: 360,
  duration: 2,
  contentType: "video/webm",
} as Asset;
const video = {
  width: 640,
  height: 360,
  codec_name: "vp9",
  pix_fmt: "yuv420p",
  color_range: "tv",
  field_order: "progressive",
  sample_aspect_ratio: "1:1",
  time_base: "1/1000",
};
const times = Array.from(
  { length: 60 },
  (_, i) => 7 + Math.round((1000 * i) / 30)
);
const packets = times.map((pts, i) => ({ pts, flags: i ? "__" : "K_" }));
const probe = { streams: [video], packets, format: { duration: "2.000" } };

function evidence(
  plane: number,
  patch: (
    i: number
  ) => Partial<{ left: number; right: number; height: number }> = () => ({})
) {
  return times
    .map((pts, i) => {
      const k = plane ? 2 : 1;
      const edge = 220 - 2 * Math.floor(i / 3);
      const { left, right, height } = {
        left: edge,
        right: edge,
        height: 360,
        ...patch(i),
      };
      return [
        "frame:" + i + "    pts:" + pts + "  pts_time:" + pts / 1000,
        "lavfi.bbox.x1=" + left / k,
        "lavfi.bbox.x2=" + ((640 - right) / k - 1),
        "lavfi.bbox.y1=0",
        "lavfi.bbox.y2=" + (height / k - 1),
        "lavfi.bbox.w=" + (640 - left - right) / k,
        "lavfi.bbox.h=" + height / k,
        "",
      ].join("\n");
    })
    .join("");
}
const planes = [0, 1, 2].map(p => evidence(p));
const read = (reports = planes) => pillarboxColumns(reports, times, 640, 360);

it("takes the least clearance over the complete presentation clock, including chroma at either end", () => {
  expect(pillarboxClock(probe, asset)).toEqual(times);
  expect(read()).toBe(182);
  const clipped = [
    planes[0],
    evidence(1, i => (i === 59 ? { left: 174 } : {})),
    planes[2],
  ];
  expect(read(clipped)).toBe(174);
  for (const plane of [0, 1, 2]) {
    for (const i of [0, 30, 59]) {
      const altered = planes.slice();
      altered[plane] = evidence(plane, j => (i === j ? { right: 2 } : {}));
      expect(read(altered)).toBeUndefined();
    }
  }
});

it("declines full-width slates, boxed subjects, missing frames, altered clocks or partial bounds", () => {
  for (const report of [
    evidence(0, i => (i === 30 ? { left: 0, right: 0 } : {})),
    evidence(0, i => (i === 58 ? { height: 320 } : {})),
    planes[0].replace("pts:7 ", "pts:9 "),
    planes[0].replace("frame:1 ", "frame:0 "),
    planes[0].replace("lavfi.bbox.x1=220", "lavfi.bbox.x1=219"),
    planes[0].replace("lavfi.bbox.w=200", "lavfi.bbox.x1=220"),
    planes[0].slice(0, -40),
    "",
    "frame:0",
  ])
    expect(read([report, ...planes.slice(1)])).toBeUndefined();
  expect(read(planes.slice(0, 2))).toBeUndefined();
});

it("requires a bounded, single opaque track with consistent dimensions and source coverage", () => {
  for (const patch of [
    { field_order: "tt" },
    { color_range: "pc" },
    { color_range: undefined },
    { width: 642 },
    { pix_fmt: "yuva420p" },
    { pix_fmt: "yuv420p10le" },
    { sample_aspect_ratio: "4:3" },
    { side_data_list: [{ rotation: 90 }] },
    { tags: { alpha_mode: "1" } },
    { time_base: "0/1" },
    { codec_name: "av1" },
    { nb_frames: "61" },
  ])
    expect(
      pillarboxClock({ ...probe, streams: [{ ...video, ...patch }] }, asset)
    ).toBeUndefined();
  for (const patch of [
    { streams: [video, video] },
    { packets: packets.slice(0, -6) },
    { packets: [...packets, packets[0]] },
    { error: {} },
    { format: { duration: "8" } },
    { packets: [...packets.slice(0, 20), ...packets.slice(30)] },
    { packets: [{ pts: 7, flags: "__" }, ...packets.slice(1)] },
    {
      packets: Array.from({ length: 481 }, (_, pts) => ({ pts, flags: "K_" })),
    },
  ])
    expect(pillarboxClock({ ...probe, ...patch }, asset)).toBeUndefined();
  const mp4 = {
    ...probe,
    streams: [{ ...video, codec_name: "h264" }],
    packets: [packets[0], packets[2], packets[1], ...packets.slice(3)],
  };
  expect(pillarboxClock(mp4, { ...asset, contentType: "video/mp4" })).toEqual(
    times
  );
});
