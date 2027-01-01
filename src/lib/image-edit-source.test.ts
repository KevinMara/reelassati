import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  editableImage,
  IMAGE_EDIT_MAX_BYTES,
  type ImageEditRequest,
} from "@contracts/image-edit";
import type { Asset } from "@contracts/workspace";
import { supabase } from "./supabase/client";
import { imageEditSource } from "./image-edit-source";
import { platformApi } from "./platform-api";

const png = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC"
  ),
  c => c.charCodeAt(0)
);
const asset: Asset = {
  id: "local",
  kind: "image",
  name: "Original",
  status: "ready",
  createdAt: "2026-01-02",
  url: "https://untrusted.example/should-never-load",
  size: png.length,
  contentType: "image/png",
};
const quote = { ownerEmail: "creator@example.com", brandId: "demo" };
const network = vi.fn();
const decode = vi.fn();
const original = () =>
  new Response(png, { headers: { "content-type": "image/png" } });
let brand = quote.brandId;

beforeEach(() => {
  brand = quote.brandId;
  vi.stubGlobal("sessionStorage", { getItem: () => brand });
  vi.spyOn(supabase.auth, "getSession").mockResolvedValue({
    data: {
      session: {
        access_token: "unit-test-only",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { id: "session-owner", email: quote.ownerEmail },
      },
    },
    error: null,
  } as never);
  vi.stubGlobal("fetch", network.mockReset());
  decode.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal(
    "Image",
    class {
      decode = decode;
    }
  );
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a preview bound to one Library image", () => {
  it("uses only the authenticated asset route, decodes locally and binds the actual file", async () => {
    const controller = new AbortController();
    network.mockResolvedValueOnce(original());
    const loaded = await imageEditSource(asset, quote, controller.signal);
    expect(network).toHaveBeenCalledTimes(1);
    expect(network).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/assets\/local$/),
      expect.objectContaining({
        headers: {
          Authorization: "Bearer unit-test-only",
          "X-Reelassati-Brand": quote.brandId,
        },
      })
    );
    expect(loaded.scope).toEqual({ ...quote, ownerId: "session-owner" });
    expect(loaded.sourceSha256).toBe(
      "c47dd9465c00e9a0c8b85e9ea58d3034a0d23b9cf926113602f3460752a4eb96"
    );
    expect(decode).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    controller.abort();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(loaded.url);
  });

  it("excludes ineligible images and changed workspaces before any fetch", async () => {
    const signal = new AbortController().signal;
    for (const patch of [
      { size: 0 },
      { size: IMAGE_EDIT_MAX_BYTES + 1 },
      { kind: "video" },
      { contentType: "image/svg+xml" },
      { stock: {} },
      { catalog: {} },
      { status: "processing" },
    ]) {
      const bad = { ...asset, ...patch } as Asset;
      expect(editableImage(bad)).toBe(false);
      await expect(imageEditSource(bad, quote, signal)).rejects.toThrow();
    }
    await expect(
      imageEditSource(
        asset,
        { ...quote, ownerEmail: "other@example.com" },
        signal
      )
    ).rejects.toThrow();
    brand = "other";
    await expect(imageEditSource(asset, quote, signal)).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
  });

  it("rejects a changed type, byte count or corrupt container before displaying anything", async () => {
    const damaged = png.slice();
    damaged[45] ^= 1;
    for (const response of [
      new Response(png, { headers: { "content-type": "image/jpeg" } }),
      new Response(damaged, { headers: { "content-type": "image/png" } }),
      new Response(png.slice(1), { headers: { "content-type": "image/png" } }),
      new Response(png, {
        headers: {
          "content-type": "image/png",
          "content-length": String(png.length + 1),
        },
      }),
    ]) {
      network.mockResolvedValueOnce(response);
      await expect(
        imageEditSource(asset, quote, new AbortController().signal)
      ).rejects.toThrow();
    }
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it.each(["workspace", "selection", "decoder"])(
    "cleans up an interrupted preview after a %s change",
    async kind => {
      const controller = new AbortController();
      network.mockResolvedValueOnce(original());
      decode.mockImplementationOnce(async () => {
        if (kind === "decoder") throw new Error("Cannot decode");
        if (kind === "selection") controller.abort();
        else brand = "switched";
      });
      await expect(
        imageEditSource(asset, quote, controller.signal)
      ).rejects.toThrow();
      controller.abort();
      expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(network).toHaveBeenCalledTimes(1);
    }
  );

  it("sends only an explicit edit request and cannot fall back to ordinary generation on rollback", async () => {
    const controller = new AbortController();
    network.mockResolvedValueOnce(original());
    const source = await imageEditSource(asset, quote, controller.signal);
    const input: ImageEditRequest = {
      requestId: "unit-test-request-id",
      sourceAssetId: source.id,
      sourceSha256: source.sourceSha256,
      editConfirmed: true,
      acceptedCredits: 20,
      prompt: "Change the background",
      assetName: "Revised",
      resolution: "1K",
      aspectRatio: "1:1",
      rightsConfirmed: true,
      referenceContainsRealPerson: false,
      realPersonConsentConfirmed: false,
    };
    const options = {
      quotedFor: quote,
      scope: source.scope,
      signal: controller.signal,
    };
    network.mockResolvedValueOnce(
      Response.json({ error: "Action unavailable" }, { status: 404 })
    );
    await expect(platformApi.editImage(input, options)).rejects.toMatchObject({
      status: 404,
    });
    expect(network).toHaveBeenCalledTimes(2);
    const [url, init] = network.mock.calls[1];
    expect(url).toMatch(/\/api\/ai\/image-edit$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual(input);
    await expect(
      platformApi.editImage(input, {
        ...options,
        quotedFor: { ...quote, brandId: "stale" },
      })
    ).rejects.toMatchObject({ status: 409 });
    brand = "other";
    await expect(platformApi.editImage(input, options)).rejects.toMatchObject({
      status: 409,
    });
    expect(network).toHaveBeenCalledTimes(2);
    controller.abort();
  });
});
