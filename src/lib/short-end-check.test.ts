import { afterEach, describe, expect, it, vi } from "vitest";
import { checkShortEnds } from "./short-speech-release";

const video = { kind: "video", size: 7 * 1024 * 1024 } as const;
const ends = new Map([["second", 62.39]]);
const delayed = (ms: number) => async () => {
  await new Promise(resolve => setTimeout(resolve, ms));
  return ends;
};

describe("checking cuts from a signed source", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("uses a measured ending even when a small video takes longer than six seconds", async () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    checkShortEnds(video, delayed(9800), publish);
    await vi.advanceTimersByTimeAsync(6001);
    expect(publish).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(publish.mock.calls).toEqual([[{ ends }]]);
  });
  it("allows retry after a bounded wait and ignores the earlier response", async () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const read = vi.fn(async (signal: AbortSignal) => {
      expect(signal.aborted).toBe(false);
      return delayed(50000)();
    });
    checkShortEnds({ ...video, size: 64 * 1024 * 1024 }, read, publish);
    await vi.advanceTimersByTimeAsync(45000);
    expect(read.mock.calls[0][0].aborted).toBe(true);
    expect(publish.mock.calls).toEqual([[{ retry: true }]]);
    checkShortEnds(video, delayed(80), publish);
    await vi.runAllTimersAsync();
    expect(publish.mock.calls).toEqual([[{ retry: true }], [{ ends }]]);
  });
  it("cancels on replacement and offers retry only on failure, never for a valid no-op", async () => {
    vi.useFakeTimers();
    const publish = vi.fn();
    const stop = checkShortEnds(video, delayed(22), publish);
    stop();
    checkShortEnds(video, async () => { throw new Error("transport"); }, publish);
    checkShortEnds(video, async () => undefined, publish);
    checkShortEnds(video, async () => new Map(), publish);
    await vi.runAllTimersAsync();
    expect(publish.mock.calls).toEqual([[{ retry: true }], [{ ends: undefined }], [{ ends: new Map() }]]);
  });
});
