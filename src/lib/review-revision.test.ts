import { describe, expect, it, vi } from "vitest";
import {
  analysisSourceVersion,
  type SourceAnalysis,
} from "@contracts/source-analysis";
import type { Asset } from "@contracts/workspace";
import { requestLibraryVideoRange } from "./platform-api";
import { assertReviewRevision } from "./review-revision";

vi.mock("./platform-api", () => ({ requestLibraryVideoRange: vi.fn() }));
vi.mock("./i18n/ui", () => ({ translateUi: (text: string) => text }));

const source = {
  id: "original",
  size: 77_893_652,
  contentType: "video/webm",
} as Asset;
const scope = {
  ownerId: "owner",
  ownerEmail: "owner@example.com",
  brandId: "brand",
};
const tag = '"version-a"';
const proof = { sourceVersion: analysisSourceVersion(tag) } as SourceAnalysis;
function fixture(change: HeadersInit = {}, status = 206, asset = source) {
  const cancel = vi.fn();
  const controller = new AbortController();
  const checkpoint = vi.fn();
  const headers = new Headers({
    "Content-Range": "bytes 0-0/77893652",
    "Content-Length": "1",
    "Content-Type": asset.contentType,
    ETag: tag,
  });
  new Headers(change).forEach((value, key) => headers.set(key, value));
  const read = vi.mocked(requestLibraryVideoRange).mockReset();
  read.mockResolvedValue(
    new Response(new ReadableStream({ cancel }), { status, headers })
  );
  const run = () =>
    assertReviewRevision(asset, proof, scope, controller.signal, checkpoint);
  return { read, run, cancel, controller, checkpoint };
}
describe("saved review storage revision", () => {
  it("requests one byte under the captured brand and closes the stream", async () => {
    const { read, run, cancel, controller } = fixture();
    await run();
    expect(read).toHaveBeenCalledExactlyOnceWith(
      source.id,
      0,
      0,
      controller.signal,
      scope,
      expect.any(Function)
    );
    expect(cancel).toHaveBeenCalledOnce();
  });
  it.each<Record<string, string>>([
    { ETag: '"another"' },
    { ETag: 'W/"version-a"' },
    { ETag: "version-a" },
    { ETag: "" },
    { "Content-Type": "video/mp4" },
    { "Content-Length": "2" },
    { "Content-Range": "bytes 0-0/77893653" },
    { "Content-Range": "bytes 1-1/77893652" },
  ])(
    "rejects a stale or ambiguous source without another download %o",
    async change => {
      const { read, run, cancel } = fixture(change);
      await expect(run()).rejects.toThrow("changed");
      expect(read).toHaveBeenCalledOnce();
      expect(cancel).toHaveBeenCalledOnce();
    }
  );
  it.each(["video/webm", "video/mp4"])(
    "requires an exact 206 even for %s",
    async contentType => {
      for (const status of [200, 412, 416]) {
        const { run, cancel, read } = fixture({}, status, {
          ...source,
          contentType,
        });
        await expect(run()).rejects.toThrow("changed");
        expect(cancel).toHaveBeenCalledOnce();
        expect(read).toHaveBeenCalledOnce();
      }
    }
  );
  it("checks cancellation and context on both sides of the lookup", async () => {
    const before = fixture();
    before.controller.abort();
    await expect(before.run()).rejects.toThrow();
    expect(before.read).not.toHaveBeenCalled();
    const after = fixture();
    after.checkpoint
      .mockImplementationOnce(() => {})
      .mockImplementation(() => {
        throw Error("switched brand");
      });
    await expect(after.run()).rejects.toThrow("switched brand");
    expect(after.cancel).toHaveBeenCalledOnce();
  });
});
