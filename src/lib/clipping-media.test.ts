import { describe, expect, it } from "vitest";
import { rangeEndsInFinalPacket } from "./clipping-media";

describe("bounded short display and audio clocks", () => {
  const lastPicture = {
    codec_type: "video",
    pts_time: "11.000000",
    duration_time: "0.166667",
  };
  const lastAudio = {
    codec_type: "audio",
    pts_time: "10.986667",
    duration_time: "0.015333",
  };
  it("allows the measured hold of the last source picture at six frames per second", () => {
    expect(
      rangeEndsInFinalPacket(11.002, 11.166667, [lastPicture, lastAudio])
    ).toBe(true);
  });
  it("rejects later pictures or audio and an unexplained overrun", () => {
    for (const codec_type of ["video", "audio"]) {
      expect(
        rangeEndsInFinalPacket(11.002, 11.166667, [
          lastPicture,
          { ...lastAudio, codec_type, pts_time: "11.050000" },
        ])
      ).toBe(false);
    }
    expect(rangeEndsInFinalPacket(11.002, 11.5, [lastPicture, lastAudio])).toBe(
      false
    );
    expect(
      rangeEndsInFinalPacket(11.5, 11.166667, [lastPicture, lastAudio])
    ).toBe(false);
  });
});
