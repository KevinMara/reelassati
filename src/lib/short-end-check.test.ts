import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { checkShortEnds, readShortEnds } from "./short-speech-release";

const video = { kind: "video", size: 7 * 1024 * 1024 } as const;
const ends = new Map([["second", 62.39]]);
const delayed = (ms: number) => async () => {
  await new Promise(resolve => setTimeout(resolve, ms));
  return { ends };
};

describe("checking cuts from a signed source", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it.each([
    ["export", "video/webm", 6_998_681, 22_000],
    ["export", "video/mp4", 20_399_986, 35_000],
    ["export", "video/mp4", 64 * 1024 * 1024, 45_000],
    ["audio", "audio/webm", 6_998_681, 6_000],
  ] as const)("bounds %s %s (%i bytes) at %i ms", async (kind, contentType, size, ms) => {
    vi.useFakeTimers();
    const publish = vi.fn();
    checkShortEnds({ kind, size, contentType }, delayed(ms + 1), publish);
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(publish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(publish.mock.calls).toEqual([[{ retry: true }]]);
    await vi.runAllTimersAsync();
    expect(publish).toHaveBeenCalledTimes(1);
  });
  it("offers Retry for an N−1 response without decoding, but not for complete mono audio", async () => {
    const asset = {
      kind: "export", contentType: "video/webm", url: "blob:local", duration: 10, size: 32,
    } as Asset;
    const targets = [{ id: "cut", start: 5.6, end: 6, record: "local" }];
    const bytes = (size: number) => new Response(new Uint8Array(size), {
      headers: { "Content-Length": String(asset.size) },
    });
    const fetch = vi.fn().mockResolvedValueOnce(bytes(31)).mockResolvedValueOnce(bytes(32));
    vi.stubGlobal("fetch", fetch);
    const decode = vi.fn(async () => ({ numberOfChannels: 1, duration: 10, sampleRate: 8000 }));
    const close = vi.fn(async () => undefined);
    vi.stubGlobal("AudioContext", class {
      sampleRate = 8000;
      decodeAudioData = decode;
      close = close;
    });
    const check = () => new Promise(resolve => {
      checkShortEnds(asset, signal => readShortEnds(asset, targets, signal), resolve);
    });
    expect(await check()).toEqual({ retry: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(decode).not.toHaveBeenCalled();
    expect(await check()).toEqual({ ends: undefined });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });
  it("lets a large video export reach the bounded reader without relaxing the cap", async () => {
    vi.stubGlobal("AudioContext", class {});
    const fetch = vi.fn(async () => new Response(new Uint8Array(1)));
    vi.stubGlobal("fetch", fetch);
    const read = (size: number) => readShortEnds(
      { kind: "export", contentType: "video/mp4", url: "blob:local", size } as Asset,
      [{ id: "cut", start: 5.6, end: 6, record: "local" }],
      new AbortController().signal
    );
    await expect(read(20_399_986)).rejects.toThrow("Incomplete source download");
    await expect(read(64 * 1024 * 1024 + 1)).rejects.toThrow("size limit");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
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
    checkShortEnds(video, async () => ({ ends: new Map() }), publish);
    await vi.runAllTimersAsync();
    expect(publish.mock.calls).toEqual([[{ retry: true }], [{ ends: undefined }], [{ ends: new Map() }]]);
  });
});
