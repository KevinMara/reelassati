import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { downloadLibraryVideo } from "./library-video-transfer";

const identity = vi.hoisted(() => ({ id: "owner", brand: "brand" }));
vi.mock("@/lib/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: {
        user: { id: identity.id, email: "fixture@example.test" },
        access_token: "offline",
      } } }),
    },
  },
}));
vi.mock("@/lib/workspace-scope", () => ({ selectedBrand: () => identity.brand }));
vi.mock("@/lib/runtime", () => ({ platformApiUrl: (path: string) => path }));

const scope = { ownerId: "owner", ownerEmail: "fixture@example.test", brandId: "brand" };
const asset = { id: "saved", size: 12, contentType: "video/mp4" };
const source = Uint8Array.from({ length: 12 }, (_, i) => i + 1);
const fetchMock = vi.fn();
let controller: AbortController;
let current: boolean;
const read = () => downloadLibraryVideo(asset, controller.signal, scope, () => current);
function response(
  start: number,
  options: {
    headers?: Record<string, string>;
    status?: number;
    interrupt?: () => void;
    bytes?: Uint8Array;
  } = {}
) {
  let sent = false;
  const body = new ReadableStream<Uint8Array>({
    pull(stream) {
      if (!sent) {
        sent = true;
        stream.enqueue(options.bytes ?? source.slice(start, options.interrupt ? start + 5 : undefined));
      } else if (options.interrupt) {
        options.interrupt();
        stream.error(new TypeError("Connection lost"));
      } else stream.close();
    },
  });
  const status = options.status ?? 206;
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(source.length - start),
      ...(status === 206 && { "Content-Range": `bytes ${start}-11/12` }),
      ETag: '"v1"',
      ...options.headers,
    },
  });
}
const drop = () => {};
beforeEach(() => {
  identity.id = scope.ownerId;
  identity.brand = scope.brandId;
  controller = new AbortController();
  current = true;
  vi.stubGlobal("fetch", fetchMock.mockReset());
});
afterEach(() => vi.unstubAllGlobals());

describe("saved Library movie recovery", () => {
  it("retains the prefix and requests only the missing bytes once", async () => {
    fetchMock.mockResolvedValueOnce(response(0, { interrupt: drop }))
      .mockResolvedValueOnce(response(5));
    const blob = await read();
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(source);
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init.headers.Range])).toEqual([
      ["/api/assets/saved", "bytes=0-11"], ["/api/assets/saved", "bytes=5-11"],
    ]);
  });
  it("keeps preparation progress on the full movie clock across the suffix retry", async () => {
    const progress: number[] = [];
    fetchMock.mockResolvedValueOnce(response(0, { interrupt: drop }))
      .mockResolvedValueOnce(response(5));
    const blob = await downloadLibraryVideo(asset, controller.signal, scope, () => current, value => progress.push(value));
    expect(progress).toEqual([41, 99]);
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(source);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["cancel", "stale", "changed movie"] as const)(
    "reports no progress beyond the verified prefix after %s", async reason => {
      const progress: number[] = [];
      fetchMock.mockResolvedValueOnce(response(0, { interrupt: drop }))
        .mockResolvedValueOnce(response(5, { headers: { ETag: '"other"' } }));
      await expect(downloadLibraryVideo(asset, controller.signal, scope, () => current, value => {
        progress.push(value);
        if (reason === "cancel") controller.abort();
        if (reason === "stale") current = false;
      })).rejects.toThrow();
      expect(progress).toEqual([41]);
      expect(fetchMock).toHaveBeenCalledTimes(reason === "changed movie" ? 2 : 1);
    }
  );

  it("accepts a complete 200 response when a server ignores Range", async () => {
    fetchMock.mockResolvedValueOnce(response(0, { status: 200 }));
    expect((await read()).size).toBe(12);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["changed ETag", { headers: { ETag: '"v2"' } }],
    ["weak ETag", { headers: { ETag: 'W/"v1"' } }],
    ["wrong offset", { headers: { "Content-Range": "bytes 4-11/12" } }],
    ["wrong total", { headers: { "Content-Range": "bytes 5-11/13" } }],
    ["wrong MIME", { headers: { "Content-Type": "video/webm" } }],
    ["wrong length", { headers: { "Content-Length": "6" } }],
    ["ignored Range", { status: 200 }],
    ["short body", { bytes: source.slice(5, 11) }],
    ["oversize body", { bytes: source.slice(4) }],
    ["second transport failure", { interrupt: drop }],
    ["access denied", { status: 403 }],
  ] as const)("discards the suffix on %s", async (_, options) => {
    fetchMock.mockResolvedValueOnce(response(0, { interrupt: drop }))
      .mockResolvedValueOnce(response(5, options));
    await expect(read()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["cancel", { interrupt: () => controller.abort() }],
    ["stale file", { interrupt: () => { current = false; } }],
    ["changed user", { interrupt: () => { identity.id = "different"; } }],
    ["changed brand", { interrupt: () => { identity.brand = "different"; } }],
    ["weak initial validator", { interrupt: drop, headers: { ETag: 'W/"v1"' } }],
    ["no meaningful validator", { interrupt: drop, headers: { ETag: "" } }],
    ["short clean EOF", { bytes: source.slice(0, 5) }],
    ["first request refused", { status: 401 }],
    ["incomplete 200", { status: 200, interrupt: drop }],
  ] as const)("never automatically retries after %s", async (_, options) => {
    fetchMock.mockResolvedValueOnce(response(0, options));
    await expect(read()).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
