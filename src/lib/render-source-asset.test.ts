import { createHash } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { loadRenderSource } from "./render-source-asset";
import { platformApi } from "./platform-api";

vi.mock("./platform-api", () => ({
  platformApi: { downloadAssetBlob: vi.fn() },
}));
const signal = new AbortController().signal;
const chunk = 4 * 1024 * 1024;
function source(data: Uint8Array) {
  const sha256 = createHash("sha256").update(data).digest("hex");
  const id = "stock-" + sha256.slice(0, 24);
  return {
    id: "owned",
    variantGroupId: "shared-catalog:" + id,
    catalog: {
      id,
      media: { sha256, bytes: data.length, contentType: "video/mp4" },
    },
  } as Asset;
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
it("joins verified catalog ranges without account credentials or workspace downloads", async () => {
  const data = new Uint8Array(chunk + 9);
  data[chunk] = 14;
  const asset = source(data);
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const offset = url.includes("part=0-") ? 0 : chunk;
    expect(init.credentials).toBe("omit");
    expect(new Headers(init.headers).get("range")).toBe(
      `bytes=${offset}-${Math.min(offset + chunk, data.length) - 1}`
    );
    return new Response(data.slice(offset, offset + chunk), { status: 206 });
  });
  vi.stubGlobal("fetch", fetch);
  expect((await loadRenderSource(asset, signal)).size).toBe(data.length);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(platformApi.downloadAssetBlob).not.toHaveBeenCalled();
});
it("accepts an entire verified file and rejects same-length changed bytes", async () => {
  const data = new Uint8Array([1, 3, 5]),
    asset = source(data);
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response(data))
      .mockResolvedValueOnce(new Response(data.slice().reverse()))
  );
  expect((await loadRenderSource(asset, signal)).size).toBe(3);
  await expect(loadRenderSource(asset, signal)).rejects.toThrow(
    "did not match"
  );
});
it("retains the owned download path for private, generated or unrelated media", async () => {
  const stock = source(new Uint8Array([1]));
  for (const asset of [
    { id: "private" },
    { ...stock, variantGroupId: "other" },
    { ...stock, provenance: {} },
  ]) {
    await loadRenderSource(asset as Asset, signal);
    expect(platformApi.downloadAssetBlob).toHaveBeenLastCalledWith(
      asset.id,
      signal
    );
  }
});
