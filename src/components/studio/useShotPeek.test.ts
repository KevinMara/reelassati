import { describe, expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { normalizeVisual } from "@contracts/clip-visual";
import type { Asset, TimelineClip } from "@contracts/workspace";
import { previewSourceTime } from "@/lib/preview-media";
import { editorReceiptUi } from "@/lib/i18n/locales/ui-editor-receipts";
import { canPeekShot } from "./useShotPeek";

const source: Asset = {
  id: "source",
  name: "shot",
  kind: "video",
  url: "/shot.mp4",
  status: "ready",
  contentType: "video/mp4",
  size: 100,
  duration: 16,
  createdAt: "2026-12-15",
};
const shot: TimelineClip = {
  id: "clip",
  assetId: source.id,
  label: "Shot",
  track: "video",
  start: 2,
  duration: 5,
  inPoint: 4,
  outPoint: 14,
  speed: 2,
  color: "#000",
  locked: false,
};
const grade = { ...shot, contrast: 1.15 };

describe("paused single-shot picture comparison", () => {
  it("uses the current picture pose and leaves all source and audio clocks alone", () => {
    const clip = {
      ...shot,
      muted: true,
      linkId: "av",
      fit: "cover" as const,
      visual: normalizeVisual({
        keyframes: [
          { at: 0, scale: 1 },
          { at: 1, scale: 1.2 },
        ],
      }),
    };
    const before = structuredClone(clip);
    expect(canPeekShot(clip, source, 2)).toBe(false);
    expect(canPeekShot(clip, source, 3.3)).toBe(true);
    expect(previewSourceTime(clip, 3.3)).toBeCloseTo(6.6);
    expect(canPeekShot(clip, source, 7)).toBe(false);
    expect(clip).toEqual(before);
  });

  it("recognizes edits through the same color matrix and tone curves as the preview", () => {
    expect(canPeekShot(shot, source, 4)).toBe(false);
    expect(
      canPeekShot(
        { ...shot, saturation: 1, contrast: 1, brightness: 0 },
        source,
        4
      )
    ).toBe(false);
    for (const edit of [
      { contrast: 1.1 },
      { saturation: 0 },
      { tint: 0.1 },
      { shadows: 0.4 },
      { whites: -0.2 },
    ])
      expect(canPeekShot({ ...shot, ...edit }, source, 4)).toBe(true);
    expect(canPeekShot(grade, { ...source, kind: "image" }, 4)).toBe(true);
  });

  it("excludes ambiguous sources, hidden pictures, locks, fades and unsupported layers", () => {
    for (const asset of [
      undefined,
      { ...source, url: "" },
      { ...source, id: "other" },
      { ...source, status: "processing" as const },
      { ...source, kind: "audio" as const },
    ])
      expect(canPeekShot(grade, asset, 3)).toBe(false);
    for (const change of [
      { track: "audio" as const },
      { track: "overlay" as const },
      { locked: true },
      { hidden: true },
      { fadeIn: 0.4 },
      { fadeOut: 0.2 },
      { colorLut: { amount: 1 } as TimelineClip["colorLut"] },
    ])
      expect(canPeekShot({ ...grade, ...change }, source, 3)).toBe(false);
    for (const raw of [
      { mask: "ellipse" },
      { crop: { left: 5 } },
      { opacity: 0.75 },
      { blendMode: "screen" },
      { flipX: true },
      { entrance: { kind: "wipe-left" } },
      { exit: { kind: "zoom" } },
    ])
      expect(
        canPeekShot({ ...grade, visual: normalizeVisual(raw) }, source, 3)
      ).toBe(false);
  });

  it("labels the single-shot control in every interface language", () => {
    const key = "Hold to see this shot without color or motion edits";
    for (const code of INTERFACE_LANGUAGE_CODES) {
      const label = editorReceiptUi[code][key];
      expect(label?.trim()).toBeTruthy();
      if (code !== "en") expect(label).not.toBe(key);
    }
    expect(editorReceiptUi.it[key]).toContain("inquadratura");
  });
});
