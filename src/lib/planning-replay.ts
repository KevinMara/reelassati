import { STILL_COUNT, type ReplaySamples } from "@contracts/planning-footage";

// Compare existing pictures. No OCR, new seeks, waveform guesses or changes
// to the filmstrip. Only report times of actual pictures.
const side = 48;
const area = side * side;
type RGB = Uint8Array;
type Clock = (i: number) => number;
function delta(a: RGB, b: RGB, i: number, k = i) {
  const x = i * 3, y = k * 3;
  return Math.max(Math.abs(a[x] - b[y]), Math.abs(a[x + 1] - b[y + 1]),
    Math.abs(a[x + 2] - b[y + 2]));
}

function different(a: RGB, b: RGB, from = 0, to = area) {
  const changes: number[] = [];
  for (let i = from; i < to; i++)
    if (delta(a, b, i) >= 45) changes.push(i);
  return changes;
}

// A small high-contrast mark on a uniform field. This does not read the
// mark or even establish that it is text. Reject blank fields and bars.
function card(p: RGB) {
  let marks = 0;
  for (let i = 0; i < area; i++) {
    const d = delta(p, p, i, 0);
    if (d < 40) continue;
    const x = i % side, y = Math.floor(i / side);
    if (x < 2 || x >= side - 2 || y < 2 || y >= side - 2) return 0;
    if (d > 100) marks++;
  }
  return marks >= area * 0.005 && marks <= area * 0.16 ? marks : 0;
}

// Measure only a localized change in a textured scene. Broad cuts and
// solid badges over a detailed background are insufficient.
function region(p: RGB[], start: number, changed: number, from = 0, to = area) {
  const setup = p[start];
  let edges = 0;
  for (let i = from + 1; i < to; i++)
    if (i % side && delta(setup, setup, i, i - 1) > 32) edges++;
  if (edges < area * 0.07) return;
  const patch = different(setup, p[changed], from, to);
  if (patch.length < area * 0.025 || patch.length > area * 0.2) return;
  const x = patch.reduce((sum, i) => sum + i % side, 0) / patch.length;
  const y = patch.reduce((sum, i) => sum + Math.floor(i / side), 0) / patch.length;
  const inside = (i: number) => Math.abs(i % side - x) <= 11 &&
    Math.abs(Math.floor(i / side) - y) <= 11;
  const core = patch.filter(inside);
  if (core.length < patch.length * 0.85) return;
  const covered = new Set(core);
  for (const image of [setup, p[changed]]) {
    let details = 0;
    for (const i of core)
      for (const d of [1, side])
        if (covered.has(i + d) && delta(image, image, i, i + d) >= 35) details++;
    if (details < core.length * 0.1) return;
  }
  const distance = (i: number, j: number) =>
    core.reduce((sum, k) => sum + delta(p[i], p[j], k), 0) / core.length;
  const contrast = distance(start, changed);
  if (contrast < 65) return;
  const intermediate = (i: number) => {
    const a = distance(start, i), b = distance(changed, i);
    return Math.min(a, b) >= contrast * 0.35 && a + b >= contrast * 1.08; // Reject dissolves.
  };
  const returned = (i: number) => distance(i, start) <= contrast * 0.4 &&
    distance(i, changed) >= contrast * 0.65;
  const consistent = (i: number) => different(setup, p[i], from, to)
    .filter(k => !inside(k)).length <= area * 0.09;
  return { distance, intermediate, returned, consistent };
}

type Pass = { card: number; start: number; end: number };
function compare(p: RGB[], passes: Pass[], time: Clock): ReplaySamples | undefined {
  const b = passes.at(-1), a = passes.at(-2);
  if (!a || !b || a.end - a.start < 2 || b.end - b.start < 5 ||
      b.end - b.start <= a.end - a.start) return;
  const distinct = (i: number, j: number) => different(p[i], p[j]).length >=
    Math.max(8, Math.min(card(p[i]), card(p[j])) * 0.2);
  const near = (x: number, y: number) => different(p[x], p[y]).length < area * 0.01;
  if (!distinct(a.card, b.card)) return;

  // If a sampled panel displaced the middle lead-in, seek independent
  // matches to BOTH ends of the long view in a separate, earlier passage.
  // Never borrow its first picture as the middle passage's setup.
  const prior = a.end - a.start === 2 ? passes.at(-3) : undefined;
  const tail = b.end - 1;
  if (prior && (prior.end - prior.start !== 2 ||
      !distinct(prior.card, a.card) || !distinct(prior.card, b.card) ||
      !near(prior.end - 1, tail) || near(prior.start, prior.end - 1))) return;
  const start = prior?.start ?? a.start;
  const first = a.end - 1;
  if (!near(start, b.start) || !near(first - 1, first)) return;
  let changed = false;
  for (let i = a.start + 1; i < first - 1; i++) {
    if (near(i, first)) changed = true;
    else if (changed || !near(i, start)) return;
  }
  const view = region(p, start, first);
  if (!view) return;
  let second = b.start + 1;
  while (second < b.end && !near(first, second)) second++;
  if (second < b.start + 2 || second + 2 >= b.end || !near(first, second + 1)) return;
  let held = second + 1;
  while (held + 1 < b.end && near(first, held + 1)) held++;
  const middle = second - 1;
  if (!view.intermediate(middle) || !view.returned(tail)) return;
  for (let i = b.start; i < b.end; i++) {
    if (i < middle && !near(i, b.start)) return;
    if (i > held && view.distance(i, start) >= view.distance(i, first)) return;
    if (!view.consistent(i)) return;
  }
  const later: ReplaySamples["later"] = [time(b.card), time(b.start), time(middle),
    time(second), time(held), time(tail)];
  if (prior) return {
    earlier: [time(prior.card), time(prior.start), time(prior.end - 1), time(a.card),
      time(first - 1), time(first)], later,
  };
  if (a.end - a.start < 3) return;
  return { earlier: [time(a.card), time(a.start), time(first - 1), time(first)], later };
}

// Fine markings on a matte margin can fall between 48 x 48 samples.
// Use the same readback as the foreground measurement. Retain only the
// locations of high-contrast marks within a separated top or bottom band.
type Band = { extent: number; marks: number[] };
export type ReplayMargins = { top?: Band; bottom?: Band };
export function replayMargins(w: number, h: number, rgba: Uint8ClampedArray): ReplayMargins | undefined {
  if (w < 96 || h < 96 || w > 240 || h > 240 || rgba.length !== 4 * w * h) return;
  const edge = (bottom: boolean): Band | undefined => {
    const origin = bottom ? 4 * w * (h - 1) : 0;
    const contrast = (i: number) => Math.max(Math.abs(rgba[i] - rgba[origin]),
      Math.abs(rgba[i + 1] - rgba[origin + 1]), Math.abs(rgba[i + 2] - rgba[origin + 2]));
    const marks: number[] = [];
    let last = -1;
    for (let y = 0; y < h / 3; y++) {
      const row = origin + (bottom ? -1 : 1) * 4 * y * w;
      const before = marks.length;
      const filled = contrast(row) >= 32 || contrast(row + (w - 1) * 4) >= 32;
      if (!filled)
        for (let x = 1; x < w - 1; x++)
          if (contrast(row + 4 * x) >= 85) marks.push(y * w + x);
      // The scene can meet a dark corner of the matte. A mostly occupied
      // row also ends the margin, even if its outermost pixels match.
      if (filled || marks.length - before > w / 2) {
        if (last < 0 || y - last < 2 || before < w * 0.25 || before > y * w * 0.2) return;
        marks.length = before;
        return { extent: Math.ceil(y * side / h), marks };
      }
      if (marks.length > before) last = y;
    }
  };
  const top = edge(false), bottom = edge(true);
  if (top || bottom) return { top, bottom };
}

function markerChange(margins: ReplayMargins[], edge: keyof ReplayMargins) {
  const first = margins[0][edge], last = margins.at(-1)?.[edge];
  if (!first || !last) return;
  const similarity = (a: Band, b: Band) => {
    let i = 0, j = 0, shared = 0;
    while (i < a.marks.length && j < b.marks.length) {
      if (a.marks[i] < b.marks[j]) i++;
      else if (a.marks[i] > b.marks[j]) j++;
      else { shared++; i++; j++; }
    }
    return shared / (a.marks.length + b.marks.length - shared);
  };
  if (similarity(first, last) > 0.8) return;
  let split = 0;
  for (const [i, margin] of margins.entries()) {
    const band = margin[edge];
    if (!band || band.extent !== first.extent) return;
    if (!split && similarity(first, band) >= 0.94) continue;
    if (!split) split = i;
    if (similarity(last, band) < 0.94) return;
  }
  if (split >= 3 && split < margins.length / 2) return split;
}

function overlaid(p: RGB[], margins: ReplayMargins[], time: Clock): ReplaySamples | undefined {
  const top = markerChange(margins, "top"), bottom = markerChange(margins, "bottom");
  if (top && bottom && top !== bottom) return;
  const split = top ?? bottom;
  if (!split) return;
  // Only ignore margins that consistently stay outside the scene.
  const extent = (edge: keyof ReplayMargins) => margins.every(m =>
    m[edge]?.extent === margins[0][edge]?.extent) ? margins[0][edge]?.extent ?? 0 : 0;
  const from = extent("top") * side, to = area - extent("bottom") * side;
  const changes = (i: number, j: number) => different(p[i], p[j], from, to).length;
  const near = (i: number, j: number) => changes(i, j) < area * 0.01;
  // A brief departure under the first mark, then the original view under
  // the second. Both need at least two sampled setup pictures.
  const brief = split - 1, tail = p.length - 1;
  for (let i = 1; i < brief; i++) if (!near(0, i)) return;
  if (!near(0, split) || !near(0, split + 1) || changes(0, brief) < area * 0.025) return;
  let middle = split + 2;
  while (middle < tail && near(0, middle)) middle++;
  const changed = middle + 1;
  if (changed + 3 >= tail || !near(changed, changed + 1)) return;
  let held = changed + 1;
  while (held + 1 < tail && near(changed, held + 1)) held++;
  const view = region(p, 0, changed, from, to);
  if (!view || !view.intermediate(middle) ||
      !view.returned(tail) || !view.returned(tail - 1)) return;
  for (let i = brief; i <= tail; i++) if (!view.consistent(i)) return;
  // A sparse earlier sample may resemble the approach, the held view
  // or part of the return. Report a match only when it clearly beats the
  // other phases and both resting views. Never infer movement direction.
  const returning = held + 1;
  if (returning >= tail - 1 || near(returning, tail)) return;
  const candidates = [middle, changed, returning];
  const [best, next] = candidates
    .map(i => ({ i, difference: changes(brief, i) }))
    .sort((a, b) => a.difference - b.difference);
  if (best.difference >= 0.75 * Math.min(next.difference, changes(brief, 0), changes(brief, tail)))
    return;
  // A non-intermediate, isolated picture needs a close direct match.
  if (!view.intermediate(brief) && best.difference >= area * 0.01 &&
      view.distance(brief, best.i) > view.distance(0, changed) * 0.25) return;
  for (let i = returning; i <= tail; i++)
    if (view.distance(i, 0) >= view.distance(i, changed)) return;
  // The composition and the moving detail can look alike at different
  // times. Leave the phase unresolved unless both agree.
  const local = view.distance(brief, best.i);
  const agrees = candidates.every(i => i === best.i || local < view.distance(brief, i) * 0.75);
  return {
    earlier: [time(0), time(brief)], resembles: agrees ? time(best.i) : null,
    later: [time(split), time(middle), time(changed), time(held), time(returning), time(tail)],
  };
}

export function replaySamples(
  frames: readonly { sourceTime: number }[], pixels: RGB[], margins?: ReplayMargins[]
): ReplaySamples | undefined {
  if (frames.length !== STILL_COUNT || pixels.length !== frames.length ||
      pixels.some(p => p.length !== area * 3) ||
      frames.some(({ sourceTime: t }, i) => !Number.isFinite(t) || t < 0 ||
        (i > 0 && (t <= frames[i - 1].sourceTime || t - frames[i - 1].sourceTime > 1.5))))
    return;
  if (margins?.length === frames.length && !card(pixels[0]))
    return overlaid(pixels, margins, index => frames[index].sourceTime);
  const passes: Pass[] = [];
  let i = 0;
  while (i < frames.length) {
    if (!card(pixels[i])) return;
    const marker = i++;
    while (i < frames.length && card(pixels[i])) {
      if (different(pixels[marker], pixels[i]).length > 4) return;
      i++;
    }
    const start = i;
    while (i < frames.length && !card(pixels[i])) i++;
    if (i === start) return;
    passes.push({ card: marker, start, end: i });
  }
  return compare(pixels, passes, index => frames[index].sourceTime);
}
