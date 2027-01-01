import { describe, expect, it } from "vitest";
import { clipControls, frameUrlError } from "./video-controls";

describe("saved clip controls", () => {
  it("uses only the selected saved clip and keeps a new-scene draft intact", () => {
    const frames = {
      firstFrameUrl: "https://cdn.example/one",
      lastFrameUrl: "https://cdn.example/two",
    };
    const previous = { videoGeneration: false, videoContinuation: true };
    expect(clipControls("continue", 3, frames, previous)).toEqual({
      duration: 4,
      minimum: 4,
      videoReady: true,
      firstFrameUrl: "",
      lastFrameUrl: "",
    });
    expect(clipControls("new", 3, frames, previous)).toEqual({
      duration: 3,
      minimum: 3,
      videoReady: false,
      ...frames,
    });
    expect(
      clipControls("continue", 12, frames, { videoGeneration: true })
    ).toMatchObject({
      duration: 12,
      videoReady: true,
    });
    expect(
      clipControls("continue", 8, frames, {
        videoGeneration: true,
        videoContinuation: false,
      }).videoReady
    ).toBe(false);
  });

  it("rejects malformed, local and credential-bearing frame hints before submission", () => {
    for (const url of [
      "https://service.local./a",
      "blob:local",
      "https://127.1",
      "https://192.168.10.2",
      "https://test:example@cdn.example/img",
      "https://[::1]/x",
      "https://100.64.10.1",
      "https://foo.localhost",
    ])
      expect(frameUrlError(url)).toBeTruthy();
    expect(frameUrlError("")).toBeNull();
    expect(frameUrlError("https://cdn.example/img.jpg?version=3")).toBeNull();
  });
});
