import { samePictureRatio } from "@contracts/title-surface";

type Frame = {
  time: number;
  image?: Pick<ImageData, "data" | "width" | "height">;
};

/** Look for new lines BELOW still-visible detail while the top picture
 * changes independently. A passing subtitle or a large fixed footer is
 * insufficient. Reuse the existing twelve light samples. Never infer copy,
 * the first readable frame or an exact cut from these sparse observations. */
export function readingPanel(
  frames: Frame[],
  inPoint: number,
  duration: number
) {
  const image = frames[0]?.image;
  if (
    !image ||
    frames.length !== 12 ||
    !Number.isFinite(inPoint) ||
    inPoint < 0 ||
    !Number.isFinite(duration) ||
    duration < 6
  )
    return "";
  const { width, height } = image;
  if (!samePictureRatio(width / height, "9:16") || width < 90 || height > 240)
    return "";
  const top = Math.ceil(height * 0.52);
  const base = Math.floor(height * 0.96);
  const line = Math.ceil(height * 0.025);
  const probes = [];
  for (const [i, f] of frames.entries()) {
    if (
      !f.image ||
      f.image.width !== width ||
      f.image.height !== height ||
      f.image.data.length !== width * height * 4 ||
      !Number.isFinite(f.time) ||
      Math.abs(f.time - inPoint - ((i + 0.5) * duration) / 12) > 0.12
    )
      return "";
    const data = f.image.data;
    const y = new Uint8Array(width * height);
    for (let j = 0; j < y.length; j++) {
      if (data[j * 4 + 3] !== 255) return "";
      y[j] =
        (54 * data[4 * j] + 183 * data[4 * j + 1] + 19 * data[4 * j + 2]) >> 8;
    }
    const rows: number[] = [];
    for (let r = top; r < base; r++) {
      let edges = 0;
      for (let x = 1; x < width; x++) {
        const k = r * width + x;
        if (Math.abs(y[k] - y[k - 1]) >= 32) edges++;
      }
      if (edges >= width * 0.06) rows.push(r);
    }
    probes.push({ y, rows, at: Math.round((f.time - inPoint) * 100) / 100 });
  }
  const growth: number[][] = [];
  for (const [i, a] of probes.slice(0, -1).entries()) {
    const b = probes[i + 1];
    if (a.rows.length < line || a.rows[0] > top + 2 * line) continue;
    const last = a.rows.at(-1)!;
    if (
      b.rows.filter(r => r > last).length < line ||
      b.rows.at(-1)! - last < 2 * line
    )
      continue;
    // Exclude scrolling, swaps, ordinary dialogue captions and camera motion.
    // Check the earlier ink itself so a large flat margin cannot mask a change.
    let delta = 0,
      upper = 0;
    for (const r of a.rows)
      for (let x = 0; x < width; x++) {
        const k = r * width + x;
        delta += Math.abs(a.y[k] - b.y[k]);
      }
    const count = Math.floor(height * 0.45) * width;
    for (let k = 0; k < count; k++) upper += Math.abs(a.y[k] - b.y[k]);
    if (delta / (a.rows.length * width) <= 7 && upper / count >= 15)
      growth.push([a.at, b.at]);
  }
  // A common subtitle treatment alternates between one and two lines.
  // Require successive additions and at least one substantially filled page.
  if (
    growth.length < 3 ||
    !growth.some(([start], i) => i > 0 && growth[i - 1][1] === start) ||
    !probes.some(
      p => p.rows.length >= 5 * line && growth.some(([, end]) => end === p.at)
    )
  )
    return "";
  return (
    " Portrait layout check. The upper picture changes as detail accumulates below earlier lines in the lower half. " +
    "Sample pairs in timeline seconds: " +
    JSON.stringify(growth) +
    ". Check for a running article or demonstration. These samples do not establish the wording or exact timing. " +
    "Compare a clean two-panel cut. A returning shot can carry new information below. If confirmed, preserve each new line, its sound and final reading time. Keep overlays and reframing clear of both panels."
  );
}
