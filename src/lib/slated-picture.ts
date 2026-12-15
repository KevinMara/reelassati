import { hasRepeatPrompt } from "./repeated-prompt";

type Box = { x: number; y: number; width: number; height: number };

// The review must already identify 1, 2 and 3. Check that the isolated,
// rightmost change has the strokes of those digits in that order. Accept
// narrow and heavy upright numerals, declining uncertain shapes.
const shapes = [
  ["00100/01100/00100/00100/00100/00100/01110", "00110/01110/00110/00110/00110/00110/00110"],
  ["01110/10001/00001/00010/00100/01000/11111", "01110/10011/00011/00110/01100/11000/11111"],
  ["11110/00001/00001/01110/00001/00001/11110", "01110/00011/00011/01110/00011/00011/01110"],
].map(group => group.map(s => s.replaceAll("/", "")));

function numeral(
  anchors: Uint8Array[], base: Uint8Array, width: number, plate: Box
): Box | undefined {
  const { x, y } = plate;
  let left = x + plate.width, top = y + plate.height, right = -1, bottom = -1;
  let first = left, low = 255, high = 0;
  const ink = (frame: Uint8Array, p: number) => Math.abs(frame[p] - base[p]) > 64;
  const columns = new Set<number>();
  for (let j = y; j < y + plate.height; j++) for (let i = x; i < x + plate.width; i++) {
    const p = j * width + i;
    low = Math.min(low, base[p]);
    high = Math.max(high, base[p]);
    const a = anchors[0][p], b = anchors[1][p], c = anchors[2][p];
    if (Math.max(a, b, c) - Math.min(a, b, c) > 64) {
      left = Math.min(left, i);
      right = Math.max(right, i);
      top = Math.min(top, j);
      bottom = Math.max(bottom, j);
    }
    if (anchors.some(frame => ink(frame, p))) {
      columns.add(i);
      first = Math.min(first, i);
    }
  }
  const w = right - left + 1, h = bottom - top + 1;
  if (high - low > 12 || h < 7 || w < 4 || w > h || w < h * .35 || w * h > base.length * .003 ||
      top <= y || bottom + 1 >= y + plate.height || right + 1 >= x + plate.width ||
      left - first < 2 * h || columns.size - w < 2 * h || columns.has(left - 1) ||
      [...columns].some(i => i > right)) return;

  for (const [k, frame] of anchors.entries()) {
    let glyph = "";
    for (let j = 0; j < 7; j++) for (let i = 0; i < 5; i++) {
      const row = top + Math.floor((j + .5) * h / 7);
      const col = left + Math.floor((i + .5) * w / 5);
      glyph += ink(frame, row * width + col) ? "1" : "0";
    }
    const errors = shapes.map(group => Math.min(...group.map(pattern =>
      [...pattern].filter((bit, i) => bit !== glyph[i]).length
    )));
    if (errors[k] > 4 || errors.some((n, i) => i !== k && n < errors[k] + 4)) return;
  }
  // One antialiasing pixel around the changing stroke. Never omit chroma.
  return { x: left - 1, y: top - 1, width: w + 2, height: h + 2 };
}

/** Veto only. The caller verifies the three numbered labels, permission,
 * audio identity and other protected events on the original timeline. */
export function findTakeFrames(
  data: Uint8Array, width: number, height: number, times: Float64Array,
  approximate: readonly number[], rect: Box, lead: number
): { starts: number[]; cutStart: number } | undefined {
  const area = width * height, stride = area * 1.5;
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n % 2 === 0) ||
      !times.length || times.length > 300 || data.length !== times.length * stride ||
      data.length > 48 * 1024 * 1024 || approximate.length !== 3 ||
      ![...approximate, lead, rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
      rect.x < 0 || rect.y < 0 || rect.width <= 0 || rect.height <= 0 ||
      rect.x + rect.width > 1 || rect.y + rect.height > 1 || rect.width * rect.height > .1 ||
      times[0] < 0 || times[0] > lead || lead >= approximate[0] ||
      approximate[0] >= approximate[1] || approximate[1] >= approximate[2]) return;
  const interval = times[1] - times[0];
  if (!(interval >= 1 / 65 && interval <= 1 / 15 + .001) ||
      times.some((t, i) => !Number.isFinite(t) || Math.abs(t - times[0] - i * interval) > .001)) return;
  const cut = times.findIndex(t => t >= lead);
  if (cut < 0) return;
  const x = Math.floor(rect.x * width), y = Math.floor(rect.y * height);
  const plate = { x, y, width: Math.ceil((rect.x + rect.width) * width) - x,
    height: Math.ceil((rect.y + rect.height) * height) - y };
  const plane = (i: number) => data.subarray(i * stride, i * stride + area);
  // Locate changes from pixels. Reported cue times only bound the search.
  const changes: number[] = [];
  for (let i = cut + 1; i < times.length && times[i] <= approximate[2] + .36; i++) {
    let changed = 0;
    for (let j = y; j < y + plate.height; j++) for (let k = x; k < x + plate.width; k++) {
      const p = i * stride + j * width + k;
      if (Math.abs(data[p] - data[p - stride]) > 64) changed++;
    }
    if (changed >= 5) changes.push(i);
  }
  const [a, b, c] = changes, period = b - a;
  const gap = changes.length === 4 && changes[3] === c + 1;
  if ((!gap && changes.length !== 3) || a - cut < 2 || period < 6 ||
      c - b !== period || c + period > times.length ||
      [a, b, c].some((i, k) => Math.abs(times[i] - approximate[k]) > .32)) return;
  const anchors = [a, b, c + Number(gap)];
  const digit = numeral(anchors.map(plane), plane(cut), width, plate);
  if (!digit) return;

  // Raw peaks catch a small unique mark. Also reject coherent low-contrast
  // detail even when individual pixels could be codec ringing.
  function matches(i: number, j: number, omit?: Box) {
    const l = i * stride, r = j * stride;
    let total = 0;
    for (let p = 0; p < area; p++) {
      const delta = Math.abs(data[l + p] - data[r + p]);
      if (!delta) continue;
      const col = p % width, row = Math.floor(p / width);
      if (omit && col >= omit.x && col < omit.x + omit.width &&
          row >= omit.y && row < omit.y + omit.height) continue;
      if (delta > 48) return false;
      if (delta > 18) {
        if (!row || !col || row + 1 === height || col + 1 === width) return false;
        let local = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const q = p + dy * width + dx;
          local += Math.abs(data[l + q] - data[r + q]);
        }
        if (local > 18 * 9) return false;
      }
      total += delta;
    }
    if (total > .2 * (area - (omit ? omit.width * omit.height : 0))) return false;
    for (let start = area; start < stride; start += area / 4) {
      let sum = 0;
      for (let p = start; p < start + area / 4; p++) {
        const d = Math.abs(data[l + p] - data[r + p]);
        if (d > 12) return false;
        sum += d;
      }
      if (sum > .25 * area / 4) return false;
    }
    return true;
  }

  // Verify the last retained pre-cut frame too when it is in the decode.
  for (let i = Math.max(0, cut - 1); i < a; i++) if (i !== cut && !matches(i, cut)) return;
  if ((gap && !matches(c, cut)) || !matches(anchors[2], cut, plate)) return;
  for (const [k, start] of anchors.entries()) {
    const end = [b, c, c + period][k];
    for (let i = start + 1; i < end; i++) {
      for (let j = digit.y; j < digit.y + digit.height; j++)
        for (let u = digit.x; u < digit.x + digit.width; u++) {
          const p = j * width + u;
          if (Math.abs(data[i * stride + p] - data[start * stride + p]) > 12) return;
        }
    }
  }

  // A monotone alignment with a one-frame band permits duplicate holds
  // at caption boundaries. Both sides must be covered, including flashes.
  for (const start of [a, b]) {
    let previous = new Set([anchors[2] - 1]);
    for (let i = 0; i < period; i++) {
      const next = new Set<number>();
      for (let j = Math.max(anchors[2], c + i - 1); j <= Math.min(c + period - 1, c + i + 1); j++) {
        if ((previous.has(j - 1) || previous.has(j) || next.has(j - 1)) &&
            matches(start + i, j, digit)) next.add(j);
      }
      if (!next.size) return;
      previous = next;
    }
    if (!previous.has(c + period - 1)) return;
  }
  if ([cut, a, a + Math.floor(period / 2)].some(i => hasRepeatPrompt(plane(i), width, height))) return;
  return { starts: [times[a], times[b], times[c]], cutStart: times[cut] };
}
