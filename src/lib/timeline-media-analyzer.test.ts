import { afterEach, describe, expect, it, vi } from "vitest";
import { measureAnalyzerSourceAudio } from "@contracts/analyzer-report";
import type { Asset } from "@contracts/workspace";
import { cachedTimelineWaveform, timelineWaveform, TIMELINE_MEDIA_LIMITS } from "./timeline-media";

const download = vi.hoisted(() => vi.fn());
vi.mock("./platform-api", () => ({ platformApi: { downloadAssetBlob: download } }));

function source(id: string): Asset {
  return { id, kind: "video", status: "ready", name: "test.mp4", contentType: "video/mp4",
    url: "https://example.invalid/" + id, size: 17_137_506, duration: 28.245, createdAt: "now" };
}
const signal = () => new AbortController().signal;
const measure = (a: Asset, stop = signal()) => timelineWaveform(a, stop, "analyzer");

function fixture(id: string) {
  const asset = source(id);
  const get = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async () => new Response(null, { status: 403 })
  );
  vi.stubGlobal("fetch", get);
  // Stub the container and browser decode separately, without allocating a large video.
  download.mockResolvedValue({ size: asset.size, arrayBuffer: async () => new ArrayBuffer(8) });
  const samples = new Float32Array(225_960);
  samples[8000] = .25;
  const right = samples.slice();
  right[8000] = -.25;
  right[16000] = -.875;
  const audio = { duration: asset.duration!, length: samples.length, numberOfChannels: 2,
    sampleRate: 8000, getChannelData: (i: number) => i ? right : samples };
  const decode = vi.fn(async () => audio), close = vi.fn(async () => {});
  vi.stubGlobal("AudioContext", class {
    sampleRate = 8000;
    decodeAudioData = decode;
    close = close;
  });
  return { asset, get, audio, decode, close };
}

afterEach(() => {
  download.mockReset();
  vi.unstubAllGlobals();
});

describe("explicit Analyzer source audio", () => {
  it("measures a larger video after a failed preview without making those peaks available to automatic cuts", async () => {
    const { asset, get, decode, close } = fixture("large");
    await expect(timelineWaveform(asset, signal())).rejects.toThrow("size limit");
    expect(get).not.toHaveBeenCalled();
    const [wave, second] = await Promise.all([measure(asset), measure(asset)]);
    expect(wave).toBe(second);
    expect(await measure(asset)).toBe(wave);
    expect(cachedTimelineWaveform(asset)).toBeUndefined();
    await expect(timelineWaveform(asset, signal())).rejects.toThrow("size limit");
    expect(get).toHaveBeenCalledOnce();
    expect(download).toHaveBeenCalledWith(asset.id, expect.any(AbortSignal), { maxBytes: asset.size });
    expect(decode).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(measureAnalyzerSourceAudio(asset.id, wave.duration, wave.peaks))
      .toMatchObject({ assetId: asset.id, duration: 28.245, peak: .875, quietIntervalCount: 3 });
  });

  it("keeps the original byte cap for non-video sources and the video byte and audio duration caps", async () => {
    const { asset, get } = fixture("bounds");
    for (const patch of [
      { kind: "audio" as const }, { status: "failed" as const },
      { size: TIMELINE_MEDIA_LIMITS.videoBytes + 1 }, { size: Infinity },
      { duration: 301 }, { duration: undefined },
    ]) await expect(measure({ ...asset, ...patch })).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it("rejects oversized or truncated responses and retries only on a fresh measurement", async () => {
    const { asset, get, decode } = fixture("stale");
    get.mockResolvedValueOnce(new Response("test", { headers: { "content-length": String(asset.size + 1) } }));
    await expect(measure(asset)).rejects.toThrow("too large");
    expect(download).not.toHaveBeenCalled();
    get.mockResolvedValueOnce(new Response("truncated"));
    await expect(measure(asset)).rejects.toThrow("size has changed");
    expect(decode).not.toHaveBeenCalled();
    expect((await measure(asset)).duration).toBeCloseTo(28.245);
  });

  it("applies the decoded limits and closes the audio context", async () => {
    const { asset, audio, close, decode } = fixture("decoded");
    for (const patch of [{ duration: 301 }, { numberOfChannels: 3 }, { length: 4_800_001 }]) {
      decode.mockResolvedValueOnce({ ...audio, ...patch });
      await expect(measure(asset)).rejects.toThrow("waveform limit");
    }
    expect(close).toHaveBeenCalledTimes(3);
  });

  it("stops an abandoned measurement before decoding and leaves an explicit retry available", async () => {
    const { asset, get, decode } = fixture("cancel");
    const stop = new AbortController();
    let active: AbortSignal | undefined;
    get.mockImplementationOnce(async (_, init) => {
      active = init.signal ?? undefined;
      stop.abort();
      throw new DOMException("Aborted", "AbortError");
    });
    await expect(measure(asset, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(active?.aborted).toBe(true);
    expect(download).not.toHaveBeenCalled();
    expect(decode).not.toHaveBeenCalled();
    await expect(measure(asset)).resolves.toMatchObject({ duration: 28.245 });
  });
});
