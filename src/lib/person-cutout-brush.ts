import {
  personCutoutPixels,
  type StillImageInference,
} from "./still-image-rendering";

export interface BrushPoint {
  x: number;
  y: number;
}

export interface CutoutStroke {
  mode: "erase" | "restore";
  radius: number;
  points: BrushPoint[];
}

/**
 * Paint the capsule between consecutive samples in source pixels. The edge
 * ramps in from the original alpha. Repeated samples cannot overpaint a soft
 * pixel or make a translucent source opaque. Returns the dirty canvas region.
 */
export function paintCutoutSegment(
  image: StillImageInference,
  pixels: Uint8ClampedArray,
  brush: Pick<CutoutStroke, "mode" | "radius">,
  start: BrushPoint,
  end: BrushPoint
) {
  const { width, height, rgba } = image;
  const { radius, mode } = brush;
  const x = Math.max(0, Math.floor(Math.min(start.x, end.x) - radius));
  const y = Math.max(0, Math.floor(Math.min(start.y, end.y) - radius));
  const right = Math.min(width, Math.ceil(Math.max(start.x, end.x) + radius));
  const bottom = Math.min(height, Math.ceil(Math.max(start.y, end.y) + radius));
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  const feather = Math.min(radius, Math.max(1, radius * 0.18));

  for (let row = y; row < bottom; row++) {
    for (let col = x; col < right; col++) {
      const px = col + 0.5 - start.x;
      const py = row + 0.5 - start.y;
      const t = lengthSquared
        ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared))
        : 0;
      const distance2 = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (distance2 >= radius * radius) continue;
      const k = Math.min(1, (radius - Math.sqrt(distance2)) / feather);
      const weight = k * k * (3 - 2 * k);
      const a = (row * width + col) * 4 + 3;
      pixels[a] =
        mode === "restore"
          ? Math.max(pixels[a], Math.round(rgba[a] * weight))
          : Math.min(pixels[a], Math.round(rgba[a] * (1 - weight)));
    }
  }
  return { x, y, width: right - x, height: bottom - y };
}

export function refinedCutoutPixels(
  image: StillImageInference,
  threshold: number,
  softness: number,
  strokes: readonly CutoutStroke[] = []
) {
  const pixels = personCutoutPixels(image, threshold, softness);
  for (const stroke of strokes) {
    stroke.points.forEach((point, index) =>
      paintCutoutSegment(
        image,
        pixels,
        stroke,
        stroke.points[index - 1] ?? point,
        point
      )
    );
  }
  return pixels;
}
