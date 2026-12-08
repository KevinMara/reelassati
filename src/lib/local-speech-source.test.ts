import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { localSpeechSource } from "./local-speech-source";
const api = vi.hoisted(() => ({
  downloadAssetBlob: vi.fn(),
  verifyUploadRequestScope: vi.fn(),
}));
vi.mock("./platform-api", () => ({
  platformApi: api,
  verifyUploadRequestScope: api.verifyUploadRequestScope,
}));
vi.mock("./runtime", () => ({ platformApiUrl: () => "https://api.example/" }));
const scope = {
  ownerId: "owner",
  ownerEmail: "owner@example.com",
  brandId: "brand",
};
const n = 1024 * 1024,
  bytes = Uint8Array.from({ length: n + 13 }, (_, i) => (i * 31 + 1) % 256);
const signed =
  "https://api.example/api/media/source?expires=4294967295&token=fixture";
const asset = {
  id: "source",
  size: bytes.length,
  url: signed,
  contentType: "video/mp4",
} as Asset;
let network: ReturnType<typeof vi.fn>;
const response = (
  part: Uint8Array<ArrayBuffer>,
  range: string,
  etag = "file-version"
) =>
  new Response(part, {
    status: 206,
    headers: { "Content-Range": range, ETag: etag },
  });
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("window", { location: { origin: "https://app.example" } });
  api.downloadAssetBlob.mockRejectedValue(new TypeError("Failed to fetch"));
  network = vi
    .fn()
    .mockResolvedValueOnce(
      response(bytes.slice(0, n), `bytes 0-${n - 1}/${bytes.length}`)
    )
    .mockResolvedValueOnce(
      response(bytes.slice(n), `bytes ${n}-${bytes.length - 1}/${bytes.length}`)
    );
  vi.stubGlobal("fetch", network);
});
afterEach(() => vi.unstubAllGlobals());
describe("local speech original media delivery", () => {
  it("returns the full owner-scoped file without any second request", async () => {
    api.downloadAssetBlob.mockResolvedValue(new Blob([bytes]));
    const result = await localSpeechSource(
      asset,
      new AbortController().signal,
      scope
    );
    expect(result.size).toBe(bytes.length);
    expect(network).not.toHaveBeenCalled();
  });
  it.each(["interrupted", "truncated"])(
    "reassembles exact bytes of the signed playable source (%s)",
    async mode => {
      if (mode === "truncated")
        api.downloadAssetBlob.mockResolvedValue(new Blob([bytes.slice(0, 20)]));
      const result = await localSpeechSource(
        asset,
        new AbortController().signal,
        scope
      );
      // A full byte comparison exposes dropped, repeated and out-of-order ranges.
      expect(
        Buffer.compare(
          Buffer.from(await result.arrayBuffer()),
          Buffer.from(bytes)
        )
      ).toBe(0);
      expect(network).toHaveBeenCalledTimes(2);
      expect(network.mock.calls.map(call => call[1].headers.Range)).toEqual([
        `bytes=0-${n - 1}`,
        `bytes=${n}-${bytes.length - 1}`,
      ]);
      for (const [url, options] of network.mock.calls) {
        expect(String(url)).toBe(signed);
        expect(options.credentials).toBe("omit");
        expect(options.redirect).toBe("error");
        expect(Object.keys(options.headers)).toEqual(["Range"]);
      }
    }
  );
  it.each(["foreign", "wrong id", "expired", "denied", "brand changed"])(
    "never reads an ineligible signed link (%s)",
    async mode => {
      let url = signed;
      if (mode === "foreign")
        url = url.replace("api.example", "elsewhere.example");
      if (mode === "wrong id")
        url = url.replace("/media/source", "/media/unrelated");
      if (mode === "expired") url = url.replace("4294967295", "1");
      if (mode === "denied")
        api.downloadAssetBlob.mockRejectedValue(new Error("Access denied"));
      if (mode === "brand changed")
        api.verifyUploadRequestScope.mockRejectedValue(
          new Error("Brand changed")
        );
      await expect(
        localSpeechSource(
          { ...asset, url },
          new AbortController().signal,
          scope
        )
      ).rejects.toThrow();
      expect(network).not.toHaveBeenCalled();
    }
  );
  it.each(["repeated range", "new version", "short body", "full body"])(
    "stops before recognizing malformed source bytes (%s)",
    async mode => {
      const firstRange = `bytes 0-${n - 1}/${bytes.length}`,
        lastRange = `bytes ${n}-${bytes.length - 1}/${bytes.length}`;
      network
        .mockReset()
        .mockResolvedValueOnce(response(bytes.slice(0, n), firstRange));
      network.mockResolvedValueOnce(
        mode === "full body"
          ? new Response(bytes)
          : response(
              mode === "short body" ? bytes.slice(n + 1) : bytes.slice(n),
              mode === "repeated range" ? firstRange : lastRange,
              mode === "new version" ? "new" : "file-version"
            )
      );
      await expect(
        localSpeechSource(asset, new AbortController().signal, scope)
      ).rejects.toThrow();
    }
  );
  it("stops remaining transfers when the foreground caller cancels", async () => {
    const control = new AbortController();
    network.mockReset().mockImplementationOnce(() => {
      control.abort();
      return Promise.resolve(
        response(bytes.slice(0, n), `bytes 0-${n - 1}/${bytes.length}`)
      );
    });
    await expect(
      localSpeechSource(asset, control.signal, scope)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(network).toHaveBeenCalledTimes(1);
  });
});
