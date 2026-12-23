import { normalizeVisual } from "@contracts/clip-visual";
import type { TimelineClip } from "@contracts/workspace";

const designWidth = 720;
const designHeight = 1280;
const slack = 4;
const panelHeight = 500;

export function twoViewMask(width: number, height: number, left: boolean, upper: boolean) {
  const h = designWidth * height / width + slack;
  const scale = panelHeight / h;
  const top = 50 - h * 50 / designHeight;
  const x = left ? 0 : 50;
  return {
    x: (25 - x) * scale, y: upper ? -30 : 30, scale, mask: "polygon",
    polygon: [
      { x, y: top }, { x: x + 50, y: top },
      { x: x + 50, y: 100 - top }, { x, y: 100 - top },
    ],
  };
}

// A source with a different coded aspect needs fitting by display aspect.
// Recognize the generated half masks without adding any saved-project fields.
// Preserve the normal pipeline for a verified matching square-pixel source.
export function twoViewPanelHeight(
  clip: TimelineClip,
  canvasWidth: number,
  square?: { width: number; height: number }
) {
  if (clip.track !== "video" || clip.fit !== "contain" || clip.visual?.mask !== "polygon") return;
  const v = normalizeVisual(clip.visual);
  if (v.polygon.length !== 4) return;
  const [a, b, c, d] = v.polygon;
  if ((a.x !== 0 && a.x !== 50) || b.x !== a.x + 50 || c.x !== b.x || d.x !== a.x ||
      a.y !== b.y || c.y !== d.y || Math.abs(a.y + c.y - 100) > 1e-6) return;
  const h = (c.y - a.y) * designHeight / 100;
  const fitted = h - slack;
  if (fitted < designWidth / 2.4 - 1e-6 || fitted > designWidth / 1.6 + 1e-6 ||
      Math.abs(h * v.scale - panelHeight) > 1e-5 ||
      Math.abs(v.x - (25 - a.x) * v.scale) > 1e-5 || Math.abs(v.y) !== 30) return;
  if (square && Math.abs(designWidth * square.height / square.width - fitted) <= 1) return;
  // Allow for integer rounding, while keeping both edges inside the mask.
  return Math.floor((fitted + slack / 2) * canvasWidth / designWidth);
}
