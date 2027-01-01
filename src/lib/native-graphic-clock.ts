/** Match the half-open canvas frame interval used by footage. A title can
 * start between samples, even if its own duration is frame-aligned. */
export function nativeGraphicClock(
  start: number,
  duration: number,
  rate: number
) {
  const frameAt = (seconds: number) => Math.ceil(seconds * rate - 1e-7);
  const first = frameAt(start);
  const end = frameAt(start + duration);
  // A sub-frame remainder may lie between output samples. Keep one valid
  // intermediate frame for the encoder. The empty overlay gate hides it.
  const frames = Math.max(1, end - first);
  return { first, end, frames };
}
