type Frame = { time: number; pixels: Uint8ClampedArray; width: number; height: number };
type Point = { time: number; x: number; y: number };
type Highlight = { x: number; y: number; peak: number; count: number; color: number[]; luma: Uint8Array };

// Pixel coordinates inside this module refer to pixel centres. Discard frames where
// the entire near-peak population cannot be explained by one isolated small core.
function highlight({ pixels, width, height }: Frame): Highlight | undefined {
  const size = width * height;
  const luma = new Uint8Array(size);
  let peak = 0;
  let sum = 0;
  for (let i = 0; i < size; i++) {
    const j = i * 4;
    if (pixels[j + 3] !== 255) return;
    const value = (77 * pixels[j] + 150 * pixels[j + 1] + 29 * pixels[j + 2] + 128) >> 8;
    luma[i] = value;
    peak = Math.max(peak, value);
    sum += value;
  }
  if (peak < 200 || peak - sum / size < 60) return;

  let left = width, right = 0, top = height, bottom = 0;
  const color = [0, 0, 0];
  let count = 0, weight = 0, sx = 0, sy = 0;
  for (let i = 0; i < size; i++) {
    const w = luma[i] - peak + 15;
    if (w <= 0) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    for (let k = 0; k < 3; k++) color[k] += pixels[4 * i + k] * w;
    count++;
    weight += w;
    sx += w * x;
    sy += w * y;
  }
  const spanX = right - left + 1;
  const spanY = bottom - top + 1;
  const diameter = Math.max(spanX, spanY);
  if (count < Math.max(6, size * 0.00015) || count > size * 0.01 ||
      count < 0.4 * spanX * spanY || diameter > 2.4 * Math.min(spanX, spanY) ||
      diameter > 0.16 * Math.min(width, height) ||
      !left || !top || right === width - 1 || bottom === height - 1) return;

  const x = sx / weight, y = sy / weight;
  const core = Math.round(y) * width + Math.round(x);
  if (luma[core] < peak - 14) return;
  // A bounding box and a bright centroid alone can hide a second, smaller source.
  const seen = new Set([core]);
  for (const i of seen) {
    for (const j of [i - 1, i + 1, i - width, i + width]) {
      if (luma[j] >= peak - 14) seen.add(j);
    }
  }
  if (seen.size < count * 0.96) return;
  // A second slightly dimmer light can become the brightest after a small exposure change.
  let other = 0;
  for (let i = 0; i < size; i++) {
    if (luma[i] < peak - 30) continue;
    if (Math.abs(i % width - x) > diameter || Math.abs(Math.floor(i / width) - y) > diameter) {
      if (++other > Math.max(2, count * 0.04)) return;
    }
  }
  return { x, y, peak, count, color: color.map(c => c / weight), luma };
}

// Compare the background at fixed coordinates and after following the highlight.
// A much better match after translation is evidence of camera motion.
function stable(a: Frame, b: Frame, p: Highlight, q: Highlight, endpoints: boolean): boolean {
  const { width, height } = a;
  const dx = Math.round(q.x - p.x), dy = Math.round(q.y - p.y);
  if (p.color.some((c, i) => Math.abs(c - q.color[i]) > 24)) return false;
  const delta = dy * width + dx;
  let n = 0, textured = 0, changed = 0, fixed = 0, shifted = 0;
  let red = 0, green = 0, blue = 0, rgb = 0;
  let still = 0, left = 0, right = 0, up = 0, down = 0;
  for (let y = Math.max(1, -dy); y < height - Math.max(0, dy); y++) {
    for (let x = Math.max(1, -dx); x < width - Math.max(0, dx); x++) {
      const i = y * width + x;
      if (p.luma[i] > p.peak - 44 || q.luma[i] > q.peak - 44 || q.luma[i + delta] > q.peak - 44) continue;
      const j = i * 4;
      const r = a.pixels[j] - b.pixels[j];
      const g = a.pixels[j + 1] - b.pixels[j + 1];
      const v = a.pixels[j + 2] - b.pixels[j + 2];
      red += r;
      green += g;
      blue += v;
      const diff = Math.abs(r) + Math.abs(g) + Math.abs(v);
      rgb += diff;
      if (diff > 75) changed++;
      const l = p.luma[i];
      if (Math.max(Math.abs(l - p.luma[i - 1]), Math.abs(l - p.luma[i - width])) >= 10) textured++;
      fixed += Math.abs(l - q.luma[i]);
      shifted += Math.abs(l - q.luma[i + delta]);
      // Test a small camera wobble independently of the direction of the core.
      if ((x + y) % 4 === 0 && x < width - 1 && y < height - 1) {
        still += Math.abs(l - q.luma[i]);
        left += Math.abs(l - q.luma[i - 1]);
        right += Math.abs(l - q.luma[i + 1]);
        up += Math.abs(l - q.luma[i - width]);
        down += Math.abs(l - q.luma[i + width]);
      }
      n++;
    }
  }
  return n > width * height * 0.5 && textured >= 0.015 * n &&
    fixed <= (endpoints ? 16 : 6) * n && changed <= (endpoints ? 0.2 : 0.04) * n &&
    Math.max(Math.abs(red), Math.abs(green), Math.abs(blue)) <= (endpoints ? 10 : 4) * n &&
    rgb <= (endpoints ? 48 : 20) * n && Math.min(left, right, up, down) >= still * 0.45 &&
    shifted >= fixed * 0.48;
}

/** Sparse screen-space evidence only. Abstain on weak, competing or inconsistent tracks. */
export function measureSubjectTravel(frames: Frame[]): { points: Point[] } | undefined {
  if (!Array.isArray(frames) || frames.length < 7 || frames.length > 12 || !frames[0]) return;
  const { width, height } = frames[0];
  if (![width, height].every(n => Number.isInteger(n) && n >= 48 && n <= 640)) return;
  const track: Highlight[] = [];
  for (const [i, frame] of frames.entries()) {
    if (!frame || frame.width !== width || frame.height !== height ||
        !(frame.pixels instanceof Uint8ClampedArray) || frame.pixels.length !== width * height * 4 ||
        !Number.isFinite(frame.time) || frame.time < 0 || (i && frame.time <= frames[i - 1].time)) return;
    const point = highlight(frame);
    if (!point) return;
    track.push(point);
  }
  const sizes = track.map(p => p.count);
  const peaks = track.map(p => p.peak);
  if (Math.max(...sizes) > Math.min(...sizes) * 1.65 || Math.max(...peaks) - Math.min(...peaks) > 10) return;

  const start = track[0], end = track[track.length - 1];
  const dx = end.x - start.x, dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  const travel = Math.hypot(dx / width, dy / height);
  if (distance < 3 || travel < 0.028 || travel > 0.2) return;

  const last = frames.length - 1;
  const duration = frames[last].time - frames[0].time;
  let length = 0;
  for (let i = 1; i <= last; i++) {
    const p = track[i - 1], q = track[i];
    const step = Math.hypot(q.x - p.x, q.y - p.y);
    const progress = ((q.x - p.x) * dx + (q.y - p.y) * dy) / distance;
    const t = (frames[i].time - frames[0].time) / duration;
    if (progress <= 0.05 || step > 0.32 * distance ||
        Math.hypot(q.x - start.x - t * dx, q.y - start.y - t * dy) > distance * 0.2 ||
        !stable(frames[i - 1], frames[i], p, q, false)) return;
    length += step;
  }
  if (length > distance * 1.12 || !stable(frames[0], frames[last], start, end, true)) return;

  return { points: track.map(({ x, y }, i) => ({
    time: frames[i].time, x: (x + 0.5) / width, y: (y + 0.5) / height,
  })) };
}
