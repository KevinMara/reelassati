// Optional local veto on a static lesson slide. No text leaves the function.
// Render the glyphs with the device's existing fonts. No OCR model or download.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const cue = /\b(?:TWICE|AGAIN|REPEAT|REPLAY|REFRAIN|CHORUS|KARAOKE|PRONUNCIATION|RIPETI|RIPETETE|RITORNELLO|DUE VOLTE|DOS VECES|DEUX FOIS|ZWEIMAL)\b/u;
const cell = 44;
const fonts = ["32px sans-serif", "bold 32px sans-serif", "32px serif", "bold 32px serif"];
const across = 8, down = 12;

interface Shape {
  aspect: number;
  pixels: Float32Array;
}

// Normalize a high-contrast ink shape into a small coverage grid. The
// tight crop removes font bearings. Keep the aspect as a separate feature.
function shape(mask: Uint8Array, width: number, x: number, y: number, w: number, h: number): Shape | undefined {
  let left = x + w, right = -1, top = y + h, bottom = -1;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) {
    if (!mask[j * width + i]) continue;
    left = Math.min(left, i);
    right = Math.max(right, i);
    top = Math.min(top, j);
    bottom = Math.max(bottom, j);
  }
  if (bottom < 0) return;
  w = right - left + 1;
  h = bottom - top + 1;
  const pixels = new Float32Array(across * down);
  for (let j = 0; j < 3 * down; j++) for (let i = 0; i < 3 * across; i++) {
    const row = top + Math.floor((j + .5) * h / (3 * down));
    const col = left + Math.floor((i + .5) * w / (3 * across));
    if (mask[row * width + col]) pixels[Math.floor(j / 3) * across + Math.floor(i / 3)] += 1 / 9;
  }
  return { aspect: w / h, pixels };
}

type Alphabet = Array<Shape & { letter: string }>;
let reference: Alphabet | undefined;
function letters() {
  if (reference) return reference;
  const width = alphabet.length * cell, height = fonts.length * cell;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  for (const [j, font] of fonts.entries()) {
    ctx.font = font;
    for (let i = 0; i < alphabet.length; i++) ctx.fillText(alphabet[i], i * cell + 4, j * cell + 34);
  }
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = Number(rgba[i * 4 + 3] >= 128);
  const result: Alphabet = [];
  for (let j = 0; j < fonts.length; j++) for (let i = 0; i < alphabet.length; i++) {
    const value = shape(mask, width, i * cell, j * cell, cell, cell);
    if (value) result.push({ ...value, letter: alphabet[i].toUpperCase() });
  }
  return reference = result;
}

function classify(value: Shape, samples: Alphabet) {
  let best = .15, letter = "?";
  for (const sample of samples) {
    const ratio = value.aspect / sample.aspect;
    if (ratio < .6 || ratio > 1.65) continue;
    let distance = .08 * Math.log(ratio) ** 2;
    for (let i = 0; i < value.pixels.length; i++)
      distance += (sample.pixels[i] - value.pixels[i]) ** 2 / value.pixels.length;
    if (distance < best) {
      best = distance;
      letter = sample.letter;
    }
  }
  return letter;
}

// Share the local character classifier with the sampled status reader.
export function readPlateLetter(
  mask: Uint8Array, width: number, x: number, y: number, w: number, h: number
) {
  const value = shape(mask, width, x, y, w, h);
  return value ? classify(value, letters()) : "?";
}

/** One source luma plane. Only a clear instruction can veto an otherwise
 * eligible copy. Motion and copy evidence remain separate mandatory checks. */
export function hasRepeatPrompt(data: Uint8Array, width: number, height: number) {
  if (data.length !== width * height || data.length > 1280 * 720 ||
      typeof OffscreenCanvas === "undefined") return false;
  const hist = new Uint32Array(16);
  for (const pixel of data) hist[pixel >> 4]++;
  const peak = Math.max(...hist);
  if (peak < .45 * data.length) return false;
  const dark = hist.indexOf(peak) < 8;
  const mask = new Uint8Array(data.length);
  const lines: number[][] = [];
  for (let y = 0; y < height; y++) {
    let count = 0;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (dark ? data[i] > 142 : data[i] < 108) {
        mask[i] = 1;
        if (!x || !mask[i - 1]) count++;
      }
    }
    if (count < 4) continue;
    const prev = lines.at(-1);
    if (prev && y - prev[1] <= 3) prev[1] = y;
    else lines.push([y, y]);
  }
  let remaining = 160;
  for (const [top, bottom] of lines) {
    const h = bottom - top + 1;
    if (h < 10 || h > 180) continue;
    let start = -1, end = -1, text = "";
    for (let x = 0; x <= width; x++) {
      let ink = false;
      if (x < width) for (let y = top; y <= bottom; y++) {
        if (mask[y * width + x]) { ink = true; break; }
      }
      if (ink && start < 0) start = x;
      if (ink || start < 0) continue;
      if (--remaining < 0) return false;
      if (start - end > .3 * h) text += " ";
      const glyph = shape(mask, width, start, top, x - start, h);
      text += glyph ? classify(glyph, letters()) : "?";
      end = x;
      start = -1;
    }
    if (cue.test(text)) return true;
  }
  return false;
}
