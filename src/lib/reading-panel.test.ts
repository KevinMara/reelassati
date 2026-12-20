import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { measureShotLight } from "./shot-light";
import { readingPanel } from "./reading-panel";

type Version =
  "page" | "negative" | "footer" | "credits" | "captions" | "hold" | "swap";
function strip(version: Version = "page") {
  const width = 135,
    height = 240;
  return Array.from({ length: 12 }, (_, i) => {
    const data = new Uint8ClampedArray(width * height * 4);
    const lines =
      version === "footer"
        ? 6
        : version === "captions"
          ? 1 + (i % 2)
          : 1 + (i % 5);
    for (let y = 0; y < height; y++) {
      const row = y - 126 + (version === "credits" ? i * 5 : 0);
      for (let x = 0; x < width; x++) {
        const k = (y * width + x) * 4;
        const edge = (x + (version === "swap" ? i * 3 : 0)) % 6 < 3;
        const mark = row >= 0 && row < lines * 17 && row % 17 < 8 && edge;
        const upper = version === "hold" ? 48 : i % 2 ? 80 : 160;
        const level = y < 120 ? upper : mark ? 140 : 20;
        data.fill(version === "negative" ? 255 - level : level, k, k + 3);
        data[k + 3] = 255;
      }
    }
    return {
      time: 4.5 + i,
      low: 0,
      mid: 15,
      high: 48,
      nearBlack: 0,
      nearWhite: 0,
      image: { data, width, height } as ImageData,
    };
  });
}
describe("a returning picture with an advancing lower panel", () => {
  it("reports brackets on the retained clock, without predicting exact cut frames", () => {
    const result = readingPanel(strip(), 4, 12);
    expect(result).toContain("[0.5,1.5]");
    expect(result).toContain("[10.5,11.5]");
    expect(result).not.toContain("[4.5,5.5]");
    expect(readingPanel(strip("negative"), 4, 12)).toBe(result);
  });
  it.each(["hold", "swap", "credits", "footer", "captions"] as const)(
    "abstains for %s",
    kind => expect(readingPanel(strip(kind), 4, 12)).toBe("")
  );
  it("requires complete regular samples and opaque aligned pictures", () => {
    const frames = strip();
    expect(readingPanel(frames.slice(1), 4, 12)).toBe("");
    expect(readingPanel(frames, 3, 12)).toBe("");
    expect(readingPanel([...frames].reverse(), 4, 12)).toBe("");
    frames[4].image.data[3] = 0;
    expect(readingPanel(frames, 4, 12)).toBe("");
  });
  it("uses the light pass once, with no second seek or automatic exposure suggestion", async () => {
    const asset = {
      id: "p",
      duration: 16,
      kind: "video",
      status: "ready",
      size: 60000,
    } as Asset;
    const project = {
      aspectRatio: "9:16",
      duration: 12,
      clips: [
        {
          id: "v",
          assetId: "p",
          track: "video",
          inPoint: 4,
          outPoint: 16,
          duration: 12,
          start: 0,
        },
      ],
    } as EditProject;
    const read = vi.fn(async () => strip());
    const measure = (p: EditProject) =>
      measureShotLight(p, [asset], new AbortController().signal, read);
    const result = await measure(project);
    expect(result).toContain("two-panel");
    expect(result).not.toContain("exposure");
    expect(read).toHaveBeenCalledTimes(1);
    expect(await measure({ ...project, aspectRatio: "16:9" })).not.toContain(
      "two-panel"
    );
    expect(
      await measure({ ...project, referenceStyleBrief: "specified" })
    ).toBe("");
    expect(
      await measure({
        ...project,
        transcript: [{ id: "c", text: "keep", start: 0, end: 1 }],
      })
    ).not.toContain("two-panel");
  });
});
