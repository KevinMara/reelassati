import { vi, it, expect, beforeEach } from "vitest";
import type { Asset } from "@contracts/workspace";
import { directAnalyzerDigest } from "@contracts/analyzer-return";
import {
  analysisSourceVersion,
  type SourceAnalysis,
} from "@contracts/source-analysis";
import { makeFullReviewCopy } from "./analyze-media";
import { rebuildPlanningReview } from "./rebuild-planning-review";
import {
  requestLibraryVideoRange,
  verifyUploadRequestScope,
  platformApi,
} from "./platform-api";

vi.mock("./analyze-media", () => ({ makeFullReviewCopy: vi.fn() }));
vi.mock("./platform-api", () => ({
  platformApi: { downloadAssetBlob: vi.fn() },
  requestLibraryVideoRange: vi.fn(),
  verifyUploadRequestScope: vi.fn(),
}));
vi.mock("./i18n/ui", () => ({ translateUi: (text: string) => text }));

const tag = '"verified"';
const asset = {
  id: "film",
  status: "ready",
  contentType: "video/webm",
  size: 8,
  duration: 12,
} as Asset;
const original = new Blob(["12345678"], { type: asset.contentType });
const encoded = new TextEncoder().encode("private movie test").buffer;
const proof = {
  sourceVersion: analysisSourceVersion(tag),
  reviewedSha256: directAnalyzerDigest(encoded),
} as SourceAnalysis;
const scope = {
  ownerId: "owner",
  ownerEmail: "owner@test.invalid",
  brandId: "brand",
};

function begin(check = () => {}, control = new AbortController()) {
  return rebuildPlanningReview(
    { asset, proof },
    scope,
    control.signal,
    check,
    vi.fn()
  );
}
function versionResponse(etag: string) {
  return new Response(new Uint8Array([0]), {
    status: 206,
    headers: {
      ETag: etag,
      "Content-Type": asset.contentType,
      "Content-Range": "bytes 0-0/8",
      "Content-Length": "1",
    },
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(platformApi.downloadAssetBlob).mockImplementation(
    async (_id, _signal, options) => {
      options?.onVersion?.(tag);
      return original;
    }
  );
  vi.mocked(makeFullReviewCopy).mockImplementation(
    async (_a, source, _s, _progress, checked) => {
      const file = await source();
      checked?.(encoded, 360, true);
      return {
        file: new File([encoded], "review.mp4", { type: "video/mp4" }),
        duration: 12,
        sourceSize: file.size,
        hasAudio: true,
      };
    }
  );
  vi.mocked(requestLibraryVideoRange).mockResolvedValue(versionResponse(tag));
});

it("rebuilds the verified recording only on demand and checks the owner and revision at completion", async () => {
  const copy = await begin();
  expect(await copy.file.arrayBuffer()).toEqual(encoded);
  expect(platformApi.downloadAssetBlob).toHaveBeenCalledWith(
    "film",
    expect.any(AbortSignal),
    expect.objectContaining({ scope, expectedBytes: 8 })
  );
  expect(verifyUploadRequestScope).toHaveBeenCalledWith(scope);
  expect(requestLibraryVideoRange).toHaveBeenCalledOnce();
});
it.each(['"replaced"', null, 'W/"verified"'])(
  "refuses a changed or unprovable full download (%s)",
  async etag => {
    vi.mocked(platformApi.downloadAssetBlob).mockImplementation(
      async (_id, _s, o) => {
        o?.onVersion?.(etag);
        return original;
      }
    );
    await expect(begin()).rejects.toThrow("The video or analysis copy changed");
    expect(requestLibraryVideoRange).not.toHaveBeenCalled();
  }
);
it.each([
  new Blob(["short"], { type: "video/webm" }),
  new Blob(["12345678"], { type: "video/mp4" }),
])("refuses wrong original length or type", async file => {
  vi.mocked(platformApi.downloadAssetBlob).mockImplementation(
    async (_id, _s, o) => {
      o?.onVersion?.(tag);
      return file;
    }
  );
  await expect(begin()).rejects.toThrow("The video or analysis copy changed");
});
it("refuses another encoding even when dimension, duration and source match", async () => {
  const changed = encoded.slice(0);
  new Uint8Array(changed)[0] ^= 1;
  vi.mocked(makeFullReviewCopy).mockImplementation(
    async (_a, source, _s, _progress, checked) => {
      await source();
      checked?.(changed, 360, true);
      return {
        file: new File([changed], "other.mp4", { type: "video/mp4" }),
        duration: 12,
        sourceSize: 8,
        hasAudio: true,
      };
    }
  );
  await expect(begin()).rejects.toThrow("The video or analysis copy changed");
});
it("checks for a replaced Library object after the local encode", async () => {
  vi.mocked(requestLibraryVideoRange).mockResolvedValue(
    versionResponse('"replaced"')
  );
  await expect(begin()).rejects.toThrow("The video or analysis copy changed");
});
it("checks for lost authority after the local encode", async () => {
  vi.mocked(verifyUploadRequestScope).mockRejectedValue(new Error("New owner"));
  await expect(begin()).rejects.toThrow("New owner");
  expect(requestLibraryVideoRange).not.toHaveBeenCalled();
});
it("does no work for an already stopped run", async () => {
  const control = new AbortController();
  control.abort();
  await expect(begin(undefined, control)).rejects.toMatchObject({
    name: "AbortError",
  });
  expect(makeFullReviewCopy).not.toHaveBeenCalled();
});
it("catches an edit made during the slow download", async () => {
  let edited = false;
  vi.mocked(platformApi.downloadAssetBlob).mockImplementation(
    async (_id, _s, o) => {
      o?.onVersion?.(tag);
      edited = true;
      return original;
    }
  );
  await expect(
    begin(() => {
      if (edited) throw new Error("Timeline changed");
    })
  ).rejects.toThrow("Timeline changed");
  expect(requestLibraryVideoRange).not.toHaveBeenCalled();
});
