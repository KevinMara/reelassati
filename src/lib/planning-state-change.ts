// Tiny, transient RGB samples for one placement. Nothing is persisted or
// sent as evidence except actual JPEGs with their decoded presentation times.
const side = 48;
const area = side * side;
export function statePixels(ctx: CanvasRenderingContext2D) {
  const { width, height } = ctx.canvas;
  const { data } = ctx.getImageData(0, 0, width, height);
  const samples = new Uint8Array(area * 3);
  for (let i = 0; i < area; i++) {
    const x = Math.floor((((i % side) + 0.5) * width) / side);
    const y = Math.floor(((Math.floor(i / side) + 0.5) * height) / side);
    const from = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) samples[i * 3 + c] = data[from + c];
  }
  return samples;
}

function delta(a: Uint8Array, b: Uint8Array, i: number) {
  const j = i * 3;
  return Math.max(
    Math.abs(a[j] - b[j]),
    Math.abs(a[j + 1] - b[j + 1]),
    Math.abs(a[j + 2] - b[j + 2])
  );
}

// Require two observations of each state, little motion elsewhere, and a
// compact concentration of changed pixels. A cut or moving subject alone
// does not establish a stable change.
function stablePatch(frames: Uint8Array[], index: number) {
  const [a, b, c, d] = frames.slice(index - 2, index + 2);
  const changed: number[] = [];
  const cells = new Uint8Array(64);
  let busiest = 0,
    movement = 0;
  for (let i = 0; i < area; i++) {
    const before = delta(a, b, i),
      after = delta(c, d, i),
      across = delta(b, c, i);
    if (Math.max(before, after, across) > 32 && ++movement > area * 0.12)
      return;
    if (before > 20 || after > 20 || across < 72) continue;
    changed.push(i);
    const cell = Math.floor((i % side) / 6) + Math.floor(i / (6 * side)) * 8;
    if (++cells[cell] > cells[busiest]) busiest = cell;
  }
  const centerX = (busiest % 8) * 6 + 3;
  const centerY = Math.floor(busiest / 8) * 6 + 3;
  const patch = changed.filter(
    i =>
      Math.abs((i % side) - centerX) <= 9 &&
      Math.abs(Math.floor(i / side) - centerY) <= 9
  );
  if (patch.length < area * 0.008 || patch.length < changed.length * 0.7)
    return;
  return patch;
}

type Frame = { sourceTime: number; url: string };
export async function refineStateChange(
  frames: Frame[],
  pixels: Uint8Array[],
  requested: readonly number[],
  probe: (
    t: number,
    index: number
  ) => Promise<{ sourceTime: number; pixels: Uint8Array; encode: () => string }>
) {
  if (
    frames.length !== pixels.length ||
    frames.length !== requested.length ||
    frames.some(
      (f, i) =>
        !Number.isFinite(f.sourceTime) ||
        (i > 0 && f.sourceTime <= frames[i - 1].sourceTime)
    )
  )
    return;
  let change: { index: number; patch: number[] } | undefined;
  for (let index = 2; index + 1 < frames.length; index++) {
    const patch = stablePatch(pixels, index);
    if (!patch) continue;
    if (change) return; // Several possible changes. Keep the original spread.
    change = { index, patch };
  }
  if (!change) return;
  const { index, patch } = change;
  let lo = frames[index - 1].sourceTime,
    hi = frames[index].sourceTime;
  if (
    hi - lo > 1.25 ||
    lo - frames[index - 2].sourceTime < 0.2 ||
    frames[index + 1].sourceTime - hi < 0.2
  )
    return;
  let earlier: Frame | undefined;
  for (let n = 0; n < 4 && hi - lo > 0.05; n++) {
    const test = await probe((lo + hi) / 2, index);
    if (!(lo < test.sourceTime && test.sourceTime < hi)) break;
    const agrees = (frame: Uint8Array) =>
      patch.filter(i => delta(frame, test.pixels, i) <= 28).length >=
      0.9 * patch.length;
    if (agrees(pixels[index - 1])) lo = test.sourceTime;
    else if (agrees(pixels[index])) {
      hi = test.sourceTime;
      // The decoder rounds its initial requests to milliseconds. Leave
      // room for that conversion in the caller's half-second PTS guard.
      if (Math.abs(requested[index] - hi) > 0.499) return;
      earlier = { sourceTime: hi, url: test.encode() };
    } else return; // Fade, occlusion or a third state.
  }
  if (earlier && hi - lo <= 0.1) return { index, frame: earlier };
}
