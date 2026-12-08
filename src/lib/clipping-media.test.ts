import { describe, expect, it } from "vitest";
import {
  rangeMatchesPresentation,
  shortDecodeStart,
  shortMediaArguments,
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
