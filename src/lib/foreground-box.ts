import type { ForegroundBox } from "@contracts/edge-passage";

// A compact color population can sometimes be tracked through an approach.
// Use all six channel contrasts, no specific hue or object class. A wide sky,
// a nearly solid title card or several scattered patches give no usable box.
export function foregroundBox(ctx: CanvasRenderingContext2D, image?: ImageData): ForegroundBox | undefined {
  const { width: w, height: h } = ctx.canvas;
  if (w < 96 || h < 60 || w > 240 || h > 240) return;
  const rgba = (image ?? ctx.getImageData(0, 0, w, h)).data;
  const rows = new Uint16Array(h * 6),
    cols = new Uint16Array(w * 6),
    count = new Uint32Array(6);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      for (let k = 0; k < 3; k++) {
        const a = rgba[i + k],
          b = rgba[i + ((k + 1) % 3)],
          c = rgba[i + ((k + 2) % 3)];
        const band = a - Math.max(b, c) > 32 ? k : Math.min(b, c) - a > 32 ? k + 3 : -1;
        if (band < 0) continue;
        count[band]++;
        rows[band * h + y]++;
        cols[band * w + x]++;
      }
    }
  let best: ForegroundBox | undefined;
  const bounds = (bins: Uint16Array, size: number, band: number) => {
    const trim = count[band] * 0.025;
    let left = 0,
      right = size - 1,
      n = 0;
    while (left < right && (n += bins[size * band + left]) < trim) left++;
    n = 0;
    while (right > left && (n += bins[size * band + right]) < trim) right--;
    return [left / size, (right + 1) / size];
  };
  for (let band = 0; band < 6; band++) {
    const mass = count[band] / (w * h);
    if (mass < 0.035 || mass > 0.27 || (best && best.mass >= mass)) continue;
    const [left, right] = bounds(cols, w, band),
      [top, bottom] = bounds(rows, h, band);
    const width = right - left,
      height = bottom - top,
      density = mass / (width * height);
    if (width < 0.24 || width > 0.76 || height < 0.18 || height > 0.72 || density < 0.2 || density > 0.82)
      continue;
    best = { left, right, top, bottom, mass, band };
  }
  return best;
}
