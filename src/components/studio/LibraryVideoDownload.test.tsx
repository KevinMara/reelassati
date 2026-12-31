import { resolveObjectURL } from "node:buffer";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { prepareLibraryVideoDownload } from "@/lib/library-video-download";
import {
  LibraryVideoDownload,
  PreparedVideoLink,
} from "./LibraryVideoDownload";

const scope = {
  ownerId: "owner",
  ownerEmail: "owner@example.test",
  brandId: "brand",
};
const { fetchBlob, user } = vi.hoisted(() => ({
  fetchBlob: vi.fn(),
  user: vi.fn(),
}));
vi.mock("@/lib/library-video-transfer", () => ({
  downloadLibraryVideo: fetchBlob,
}));
vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: user() }) }));
vi.mock("@/lib/workspace-scope", () => ({
  selectedBrand: () => scope.brandId,
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: { profile: { email: scope.ownerEmail } } }),
}));

const mp4 = new Blob(
  [
    Uint8Array.of(0, 0, 0, 16),
    "ftypisom",
    new Uint8Array(4),
    Uint8Array.of(0, 0, 0, 12),
    "mdat",
    "data",
    "final marker",
  ],
  { type: "video/mp4" }
);
const webm = new Blob(
  [
    Uint8Array.of(0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84),
    "webm",
    Uint8Array.of(0x18, 0x53, 0x80, 0x67),
    "data",
  ],
  { type: "video/webm" }
);
const asset: Asset = {
  id: "saved",
  kind: "video",
  status: "ready",
  name: "Final.webm",
  url: "expired-preview",
  contentType: mp4.type,
  size: mp4.size,
  createdAt: "2026-12-13",
};

describe("saved Library videos", () => {
  beforeEach(() => {
    fetchBlob.mockReset();
    user.mockReturnValue({ id: scope.ownerId, email: scope.ownerEmail });
  });

  it("offers a user action for either saved kind without starting a download or trusting the preview URL", () => {
    const render = (patch: Partial<Asset>) =>
      renderToStaticMarkup(
        <LibraryVideoDownload asset={{ ...asset, ...patch }} />
      );
    for (const kind of ["export", "video"] as const) {
      const html = render({ kind });
      expect(html).toContain("Download video");
      expect(html).not.toMatch(/<a |href=|expired-preview/);
    }
    expect(render({ kind: "audio" })).toBe("");
    expect(render({ status: "processing" })).toBe("");
    expect(render({ contentType: "video/quicktime" })).toBe("");
    expect(render({ size: 0 })).toBe("");
    user.mockReturnValue({ id: "other", email: "someone@example.test" });
    expect(render({})).toBe("");
    user.mockReturnValue(null);
    expect(render({})).toBe("");
    expect(fetchBlob).not.toHaveBeenCalled();
  });

  it.each([
    [mp4, "Final.webm", "Final.mp4", "MP4"],
    [webm, "L'été: Cut/1.MP4", "L'été_ Cut_1.webm", "WebM"],
    [mp4, "CON.mp4", "REELASSATI.mp4", "MP4"],
  ] as const)(
    "prepares the exact server bytes as a native, revocable link (%s, %s)",
    async (blob, name, filename, label) => {
      const controller = new AbortController();
      const progress = vi.fn();
      fetchBlob.mockResolvedValue(blob);
      const link = await prepareLibraryVideoDownload(
        { ...asset, name, size: blob.size, contentType: blob.type },
        scope,
        controller.signal,
        () => true,
        progress
      );
      try {
        expect(fetchBlob).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ id: asset.id, size: blob.size }),
          controller.signal,
          scope,
          expect.any(Function),
          progress
        );
        expect(link.name).toBe(filename);
        expect(await resolveObjectURL(link.url)?.arrayBuffer()).toEqual(
          await blob.arrayBuffer()
        );
        const html = renderToStaticMarkup(
          <PreparedVideoLink
            link={link}
            current={() => true}
            onExpired={vi.fn()}
          />
        );
        expect(html).toContain('href="' + link.url + '"');
        expect(html).toContain(
          'download="' + filename.replaceAll("'", "&#x27;") + '"'
        );
        expect(html).toContain("Download " + label);
        expect(html).not.toMatch(/target=|expired-preview/);
      } finally {
        controller.abort();
      }
      expect(resolveObjectURL(link.url)).toBeUndefined();
    }
  );

  it("blocks stale selection, rejected access, wrong MIME, partial bodies and invalid headers", async () => {
    const prepare = (current = () => true) =>
      prepareLibraryVideoDownload(
        asset,
        scope,
        new AbortController().signal,
        current
      );
    await expect(prepare(() => false)).rejects.toThrow();
    expect(fetchBlob).not.toHaveBeenCalled();
    fetchBlob.mockRejectedValueOnce(new Error("403"));
    await expect(prepare()).rejects.toThrow();
    for (const response of [
      mp4.slice(0, mp4.size - 1, mp4.type),
      mp4.slice(0, mp4.size, "text/html"),
      new Blob([new Uint8Array(mp4.size)], { type: mp4.type }),
      new Blob([webm, new Uint8Array(mp4.size - webm.size)], {
        type: mp4.type,
      }),
    ]) {
      fetchBlob.mockResolvedValueOnce(response);
      await expect(prepare()).rejects.toThrow();
    }
    fetchBlob.mockResolvedValueOnce(mp4);
    await expect(
      prepare(vi.fn().mockReturnValueOnce(true).mockReturnValue(false))
    ).rejects.toThrow();
  });

  it("discards a late response after cancellation", async () => {
    const controller = new AbortController();
    fetchBlob.mockResolvedValue(mp4);
    const pending = prepareLibraryVideoDownload(
      asset,
      scope,
      controller.signal,
      () => true
    );
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
