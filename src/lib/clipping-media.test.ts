import { describe, expect, it } from "vitest";
import {
  rangeMatchesPresentation,
  shortDecodeStart,
  shortMediaArguments,
  shortWebmDecodeStart,
} from "./clipping-media";

function timing(
  duration: number,
  lastFrame: number,
  audioDuration: number | null
) {
  return {
    duration,
    videoDuration: duration,
    frameTimes: new Float64Array([0, lastFrame]),
    audioDuration,
  };
}

describe("bounded WebM playback", () => {
  const verified = {
    hasAudio: true,
    webmOpusPreroll: true as const,
    webmOpusClockThrough: 133.361,
  };
  const packets = [21340, 24048, 24090, 24132].map((pts, i) => ({
    pts, dts: pts, flags: i === 0 ? "K_" : "__",
  }));

  it("uses the frame covering the starting instant, including the exact next frame", () => {
    expect(shortWebmDecodeStart(24.07, packets)).toBe(24.048);
    expect(shortWebmDecodeStart(24.09, packets)).toBe(24.09);
    expect(shortWebmDecodeStart(24.132, packets)).toBeUndefined();
    for (const origin of [7, 47]) {
      expect(shortWebmDecodeStart(0, [{ pts: origin, dts: origin, flags: "K_" }])).toBe(0);
    }
  });

  it("requires a real keyframe, ordered presentation times and an enclosing interval", () => {
    const [key, frame, next] = packets;
    for (const values of [
      null, [], [null], [frame, next], [key, frame], [key, frame, frame, next],
      [key, { ...frame, dts: 24047 }, next], [key, { ...frame, flags: "_D" }, next],
      [key, { pts: 42, dts: 42, flags: "__" }, next],
    ]) expect(shortWebmDecodeStart(24.07, values)).toBeUndefined();
    expect(shortWebmDecodeStart(1, packets)).toBeUndefined();
  });

  it("seeks picture only and trims the independent 48 kHz audio by sample", () => {
    const start = 24.07;
    const args = shortMediaArguments(start, 38.32, shortWebmDecodeStart(start, packets), verified);
    expect(args.filter(v => v === "-ss")).toHaveLength(1);
    expect(args.filter(v => v === "/source/media")).toHaveLength(2);
    expect(args.filter(v => v === "-0.007")).toHaveLength(2);
    expect(args[args.indexOf("-ss") + 1]).toBe("24.048");
    expect(args[args.indexOf("-vf") + 1]).toContain("setpts=max");
    expect(args).toContain("1:a:0");
    const sound = args[args.indexOf("-af") + 1];
    expect(sound).toContain("asettb=1/48000,asetpts='PTS-mod(N,48)'");
    expect(sound).toContain("atrim=end_pts=2994720,aresample=48000:async=1:first_pts=0");
    expect(sound).toContain(
      "apad=whole_len=2994720,atrim=start_sample=1155360:end_sample=2994720,asetpts=PTS-STARTPTS"
    );
  });

  it("keeps the fractional 30 fps sample phase and an end inside a timestamp gap", () => {
    const args = shortMediaArguments(1 + 1 / 30, 0.125, 1.007, verified);
    expect(args[args.indexOf("-af") + 1]).toContain(
      "apad=whole_len=55600,atrim=start_sample=49600:end_sample=55600"
    );
    const zero = shortMediaArguments(0, 2, 0, verified);
    expect(zero[zero.indexOf("-af") + 1]).toContain("atrim=start_sample=0:end_sample=96000");
  });

  it("keeps the previous seek and optional audio without verified packet coverage", () => {
    const baseline = shortMediaArguments(24.07, 38.32);
    expect(baseline.filter(v => v === "/source/media")).toHaveLength(1);
    expect(baseline).toContain("0:a:0?");
    expect(baseline).not.toContain("-af");
    for (const metadata of [
      { hasAudio: false },
      { ...verified, webmOpusPreroll: undefined },
      { ...verified, webmOpusClockThrough: 62.389 },
    ]) expect(shortMediaArguments(24.07, 38.32, 24.07, metadata)).toEqual(baseline);
  });
});

describe("bounded short display and audio clocks", () => {
  it("allows the measured hold of the last source picture at six frames per second", () => {
    expect(
      rangeMatchesPresentation(11.002, 11.166667, timing(11.167, 11, 11.002))
    ).toBe(true);
  });

  it("reads a nonzero-start MP4 using its presentation edit list", () => {
    // The shipped WASM MOV demuxer reports the final packet ends at 13.000
    // even though the saved file's last picture displays through 13.166.
    const real = timing(13.167, 12.999349, 13.108);
    expect(rangeMatchesPresentation(13.108, 13.166016, real)).toBe(true);
    expect(rangeMatchesPresentation(13.108, 13.5, real)).toBe(false);
  });

  it("rejects later pictures or audio and an unexplained overrun", () => {
    const expected = 11.002,
      measured = 11.166667;
    expect(
      rangeMatchesPresentation(
        expected,
        measured,
        timing(measured, 11.05, expected)
      )
    ).toBe(false);
    expect(
      rangeMatchesPresentation(expected, measured, timing(measured, 11, 11.05))
    ).toBe(false);
    expect(
      rangeMatchesPresentation(expected, 11.5, timing(measured, 11, expected))
    ).toBe(false);
    expect(
      rangeMatchesPresentation(11.5, measured, timing(measured, 11, expected))
    ).toBe(false);
    expect(rangeMatchesPresentation(expected, measured, null)).toBe(false);
  });

  it("seeks to the already displayed frame and trims video and audio on their original clocks", () => {
    const frames = new Float64Array([
      0,
      17.5,
      17 + 2 / 3,
      17 + 5 / 6,
      18,
      30.75,
    ]);
    const start = 17.75,
      decode = shortDecodeStart(start, {
        videoDuration: 32,
        frameTimes: frames,
      });
    expect(decode).toBe(17.666666);
    const args = shortMediaArguments(start, 13.108, decode);
    expect(Number(args[args.indexOf("-ss") + 1])).toBe(decode);
    expect(args[args.indexOf("-vf") + 1]).toContain("setpts=max");
    expect(args[args.indexOf("-af") + 1]).toContain("atrim=start=");
    expect(args[args.indexOf("-enc_time_base:v") + 1]).toBe("1/90000");
    expect(shortDecodeStart(start, null)).toBe(start);
    expect(shortDecodeStart(0, { videoDuration: 32, frameTimes: frames })).toBe(
      0
    );
  });
});
