import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { measureNewProjectMedia } from "./new-project-media";

const library: Asset = {
  id: "original",
  name: "Footage.mp4",
  kind: "video",
  status: "ready",
  duration: 10.773333,
  size: 413,
  url: "/owned/movie",
  contentType: "video/mp4",
  createdAt: "",
};
const run = (
  sources: (Asset | File)[],
  query = "",
  template = "blank",
  controller = new AbortController()
) =>
  measureNewProjectMedia(
    sources,
    template,
    new URLSearchParams(query),
    controller.signal
  );

function video(...sizes: (number[] | "error" | "stall")[]) {
  const createElement = vi.fn(() => {
    const dim = sizes.shift() ?? "error";
    const media = {
      duration: 10.78,
      videoWidth: Array.isArray(dim) ? dim[0] : 0,
      videoHeight: Array.isArray(dim) ? dim[1] : 0,
      onloadedmetadata: null as (() => void) | null,
      onerror: null as (() => void) | null,
      removeAttribute: vi.fn(),
      load: vi.fn(),
      set src(_url: string) {
        if (dim !== "stall")
          queueMicrotask(() => {
            if (dim === "error") media.onerror?.();
            else media.onloadedmetadata?.();
          });
      },
    };
    return media;
  });
  vi.stubGlobal("document", { createElement });
  return createElement;
}

function local(type = "video/mp4") {
  const create = vi
    .spyOn(URL, "createObjectURL")
    .mockReturnValue("blob:temporary");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  return { file: { type, name: "source", size: 32 } as File, create, revoke };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("new timelines from imported media", () => {
  it.each([
    [1920, 1080, "16:9"],
    [720, 1280, "9:16"],
    [1080, 1080, "1:1"],
    [800, 600, "16:9"],
  ] as const)(
    "starts on the displayed %i x %i picture and preserves source precision",
    async (width, height, ratio) => {
      const probe = video([width, height]);
      const measured = await run([library], "asset=original");
      expect(measured.aspectRatio).toBe(ratio);
      expect(measured.metadata.get(library)).toEqual({
        width,
        height,
        duration: 10.773333,
      });
      expect(library.width).toBeUndefined();
      expect(probe.mock.results[0].value.removeAttribute).toHaveBeenCalledWith(
        "src"
      );
    }
  );

  it("uses the displayed rotation, including when a legacy record contains coded dimensions", async () => {
    const coded = { ...library, width: 1920, height: 1080 };
    video([1080, 1920]);
    const result = await run([coded]);
    expect(result.aspectRatio).toBe("9:16");
    expect(result.metadata.get(coded)).toMatchObject({
      width: 1080,
      height: 1920,
    });
    expect(coded.width).toBe(1920);
  });

  it("opens a finished Library movie with the same canvas as a source video", async () => {
    video([1920, 1080]);
    const result = await run([{ ...library, kind: "export" }]);
    expect(result.aspectRatio).toBe("16:9");
  });

  it("reuses upload duration and geometry without leaking file URLs", async () => {
    const { file, create, revoke } = local();
    const probe = video([1920, 1080], [1280, 720]);
    const result = await run([{ ...library, kind: "audio" }, file, library]);
    expect(result.aspectRatio).toBe("16:9");
    expect(result.metadata.get(file)).toEqual({
      width: 1920,
      height: 1080,
      duration: 10.78,
    });
    expect(create).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith("blob:temporary");
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("uses image display dimensions and leaves the still hold untouched", async () => {
    const { file, revoke } = local("image/jpeg");
    vi.stubGlobal(
      "Image",
      class {
        naturalWidth = 800;
        naturalHeight = 800;
        onload?: () => void;
        set src(_url: string) {
          queueMicrotask(() => this.onload?.());
        }
        removeAttribute() {}
      }
    );
    const result = await run([file]);
    expect(result.aspectRatio).toBe("1:1");
    expect(result.metadata.get(file)).toEqual({ width: 800, height: 800 });
    expect(revoke).toHaveBeenCalledOnce();
  });

  it("has no canvas hint without a picture", async () => {
    const probe = video();
    expect((await run([])).aspectRatio).toBeUndefined();
    expect(
      (await run([{ ...library, kind: "audio" }])).aspectRatio
    ).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
  });

  it("leaves mixed and partly unmeasured selections on the old canvas", async () => {
    video([1920, 1080], [720, 1280], [1080, 1080], "error", [0, 0]);
    const other = { ...library, id: "other" };
    expect((await run([library, other])).aspectRatio).toBeUndefined();
    expect((await run([library, other])).aspectRatio).toBeUndefined();
    expect((await run([library])).aspectRatio).toBeUndefined();
  });

  it("falls back to stored Library dimensions only if both are credible", async () => {
    video("error", "error");
    expect(
      (await run([{ ...library, width: 1920, height: 1080 }])).aspectRatio
    ).toBe("16:9");
    expect(
      (await run([{ ...library, width: Infinity, height: 1080 }])).aspectRatio
    ).toBeUndefined();
  });

  it.each([
    "platform=instagram",
    "aspectRatio=1%3A1",
    "template=story",
    "savedStyle=s1",
    "format=short",
  ])("does not override explicit input %s", async query => {
    const probe = video([1920, 1080]);
    expect((await run([library], query)).aspectRatio).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
  });

  it("does not override a sequence or a nonblank template", async () => {
    const probe = video();
    expect(
      (await run([library], "", "talking-head")).aspectRatio
    ).toBeUndefined();
    expect(probe).not.toHaveBeenCalled();
  });

  it("cancels a stalled metadata read without creating a fallback or leaking the URL", async () => {
    const { file, revoke } = local();
    const probe = video("stall");
    const controller = new AbortController();
    const result = run([file], "", "blank", controller);
    controller.abort();
    await expect(result).rejects.toMatchObject({ name: "AbortError" });
    expect(probe.mock.results[0].value.load).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
  });
});
