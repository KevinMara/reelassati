import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { ANALYSIS_DIRECT_BYTES } from "./analysis-proxy";
import { analyzerMediaDigest } from "./analyzer-media";
import { deliverBrowserExport } from "./export-delivery";

const file = new File(["movie"], "movie.mp4", { type: "video/mp4" });
const sourceDigest = "0".repeat(64);
const exportDigest = createHash("sha256").update("movie").digest("hex");
const selected = {
  sourceId: "source", sourceKey: "1".repeat(64), sourceDigest, platform: "tiktok" as const,
  moments: [{ id: "2".repeat(64), start: 5, end: 9.245 }],
};
const result = {
  file, width: 720, height: 1280, duration: 9.245,
  analyzerReview: { selected, sourceDigest, exportDigest },
};
function delivery() {
  return {
    destination: "library" as const, requiresMarking: false, projectId: "project",
    upload: vi.fn(async () => ({
      id: "saved", kind: "video", size: file.size, contentType: file.type, status: "ready",
    }) as Asset),
    save: vi.fn(async () => undefined),
    download: vi.fn(async () => new TextEncoder().encode("finalized")),
  };
}

describe("optional Library comparison", () => {
  it("uses bounded chunks and bypasses proxy-size inputs", async () => {
    const data = new Uint8Array(2 ** 20 + 1).fill(81);
    const blob = new Blob([data]);
    const chunks = vi.spyOn(blob, "slice");
    const complete = vi.spyOn(blob, "arrayBuffer");
    const signal = new AbortController().signal;
    expect(await analyzerMediaDigest(blob, signal)).toBe(createHash("sha256").update(data).digest("hex"));
    expect(chunks).toHaveBeenCalledTimes(3);
    expect(complete).not.toHaveBeenCalled();
    const large = { size: ANALYSIS_DIRECT_BYTES + 1, slice: vi.fn() } as unknown as Blob;
    expect(await analyzerMediaDigest(large, signal)).toBeUndefined();
    expect(large.slice).not.toHaveBeenCalled();
  });

  it("keeps disk and Library delivery available after a digest failure", async () => {
    const unreadable = new Blob(["source"]);
    vi.spyOn(unreadable, "slice").mockImplementation(() => { throw new Error("read"); });
    expect(await analyzerMediaDigest(unreadable, new AbortController().signal)).toBeUndefined();
    expect(await analyzerMediaDigest(file, AbortSignal.abort())).toBeUndefined();
    const callbacks = delivery();
    const plain = { ...result, analyzerReview: undefined };
    const download = await deliverBrowserExport(plain, { ...callbacks, destination: "download" });
    expect(download).toEqual({ file, asset: null });
    expect(callbacks.upload).not.toHaveBeenCalled();
    callbacks.download.mockRejectedValue(new Error("offline"));
    const saved = await deliverBrowserExport(plain, callbacks);
    expect(saved.asset).not.toHaveProperty("analyzerReturn");
    expect(saved.file).toBe(file);
    expect(callbacks.save).toHaveBeenCalledOnce();
  });

  it("keeps one upload and one download, and only links a correctly measured unmarked movie", async () => {
    for (const mode of ["same", "other-source", "other-size", "marked"] as const) {
      const callbacks = delivery();
      if (mode === "other-size") callbacks.upload.mockResolvedValue({
        ...await delivery().upload(), size: file.size + 1,
      });
      const rendered = mode === "other-source" ? {
        ...result, analyzerReview: { ...result.analyzerReview, sourceDigest: "4".repeat(64) },
      } : result;
      const saved = await deliverBrowserExport(rendered, { ...callbacks, requiresMarking: mode === "marked" });
      expect(Boolean(saved.asset?.analyzerReturn)).toBe(mode === "same");
      expect(saved.asset?.timelineExport).toBe(true);
      expect(await saved.file?.text()).toBe("finalized");
      for (const fn of [callbacks.upload, callbacks.save, callbacks.download])
        expect(fn).toHaveBeenCalledOnce();
    }
  });
});
