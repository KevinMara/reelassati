import { readPlateLetter } from "./repeated-prompt";

export type PlateFrame = { w: number; h: number; y: Uint8Array; pts: number };

// Only consume frames already decoded by the bounded state-change search.
// No extra seek. The 240-pixel preview is too small to verify the lettering.
export function capturePlate(frame: VideoFrame, probes: PlateFrame[]) {
  const w = frame.displayWidth,
    h = frame.displayHeight;
  if (
    !w ||
    !h ||
    w * h > 720 * 480 ||
    Math.max(w, h) > 1280 ||
    probes.length >= 4 ||
    typeof OffscreenCanvas === "undefined"
  )
    return;
  try {
    const ctx = new OffscreenCanvas(w, h).getContext("2d", {
      willReadFrequently: true,
    });
    if (!ctx) return;
    ctx.drawImage(frame, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const y = new Uint8Array(w * h);
    for (let i = 0; i < y.length; i++) {
      const j = i * 4;
      y[i] = (77 * rgba[j] + 150 * rgba[j + 1] + 29 * rgba[j + 2] + 128) >> 8;
    }
    probes.push({ w, h, y, pts: frame.timestamp / 1e6 });
  } catch {
    // A failed optional read must never displace a planning still.
  }
}

// Require a newly drawn, flat, isolated plate. Never treat a generic visual
// difference, a preprinted panel or an animation as a named event.
function newPlate(before: PlateFrame, after: PlateFrame) {
  const { w, h, y } = after;
  if (
    before.w !== w ||
    before.h !== h ||
    y.length !== w * h ||
    before.y.length !== w * h ||
    w * h > 720 * 480 ||
    w < 32 ||
    h < 16 ||
    typeof OffscreenCanvas === "undefined"
  )
    return;
  const rows = new Uint16Array(h),
    cols = new Uint16Array(w);
  let changed = 0;
  for (let i = 0; i < y.length; i++)
    if (Math.abs(y[i] - before.y[i]) >= 90) {
      rows[Math.floor(i / w)]++;
      cols[i % w]++;
      changed++;
    }
  if (changed < 0.005 * w * h || changed > 0.09 * w * h) return;
  const span = (v: Uint16Array) => {
    const cut = 0.35 * Math.max(...v);
    const l = v.findIndex(n => n > cut);
    let r = v.length - 1;
    while (r >= 0 && v[r] <= cut) r--;
    return [l, r] as const;
  };
  if (w > 1280 || h > 1280) return;
  const [l, r] = span(cols),
    [t, b] = span(rows);
  const a = r - l + 1,
    d = b - t + 1;
  if (
    l < 1 ||
    t < 1 ||
    r >= w - 1 ||
    b >= h - 1 ||
    a < 32 ||
    d < 14 ||
    a / d < 1.5 ||
    a / d > 7 ||
    a * d > 0.1 * w * h
  )
    return;
  const old = new Uint32Array(16),
    next = new Uint32Array(16);
  let inside = 0;
  for (let j = t; j <= b; j++)
    for (let i = l; i <= r; i++) {
      const u = j * w + i;
      old[before.y[u] >> 4]++;
      next[y[u] >> 4]++;
      if (Math.abs(y[u] - before.y[u]) >= 90) inside++;
    }
  if (inside < changed * 0.88 || inside < a * d * 0.7) return;
  const count = (arr: Uint32Array) =>
    Math.max(...Array.from(arr, (n, i) => n + (arr[i + 1] || 0)));
  if (count(old) < a * d * 0.98 || count(next) < a * d * 0.74) return;
  const light = next.indexOf(Math.max(...next)) >= 8;
  const read = (cut: number) => {
    const mask = new Uint8Array(a * d);
    let top = d,
      bot = -1;
    const columns = new Uint8Array(a);
    for (let j = 2; j < d - 2; j++)
      for (let i = 2; i < a - 2; i++) {
        const v = y[(t + j) * w + l + i];
        if (light ? v > cut : v < 255 - cut) continue;
        top = Math.min(top, j);
        bot = Math.max(bot, j);
        mask[j * a + i] = 1;
        columns[i] = 1;
      }
    const height = bot - top + 1;
    if (height < 10 || height > d * 0.84) return;
    let text = "",
      start = -1,
      last = -1;
    for (let i = 0; i < a; i++) {
      if (columns[i] && start < 0) start = i;
      if (columns[i] || start < 0) continue;
      if (text.length >= 12 || (last >= 0 && start - last > height * 0.55))
        return;
      const c = readPlateLetter(mask, a, start, top, i - start, height);
      if (!/^[A-Z]$/.test(c)) return;
      text += c;
      start = -1;
      last = i;
    }
    if (text.length >= 4) return text;
  };
  const labels = [90, 104, 118].map(read).filter(Boolean);
  if (labels.length >= 2 && labels.every(x => x === labels[0]))
    return labels[0];
}

// The coarse state search already established two observations on each
// side. Require the exact word again in a separate, later decoded probe.
export async function observedPlate(probes: PlateFrame[], at: number) {
  if (
    probes.length < 3 ||
    probes.length > 4 ||
    new Set(probes.map(p => p.pts)).size !== probes.length
  )
    return;
  const ordered = [...probes].sort((a, b) => a.pts - b.pts);
  const i = ordered.findIndex(p => p.pts === at);
  const before = ordered[i - 1],
    after = ordered[i],
    held = ordered.at(-1)!;
  if (
    !before ||
    !after ||
    !(
      at - before.pts > 0 &&
      at - before.pts <= 0.052 &&
      held.pts - at >= 0.1 &&
      held.pts - at <= 1.25
    )
  )
    return;
  try {
    const token = newPlate(before, after);
    if (!token || token !== newPlate(before, held)) return;
    const hash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(token)
    );
    const tokenHash = [...new Uint8Array(hash)]
      .map(n => n.toString(16).padStart(2, "0"))
      .join("");
    return { before: before.pts, held: held.pts, tokenHash };
  } catch {
    return;
  }
}
