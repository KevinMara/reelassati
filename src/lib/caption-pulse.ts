// Optional local evidence from samples already decoded for a waveform. A high
// normalized autocorrelation can corroborate an onset, never identify a word.
export function captionPeriodicity(
  bins: Uint8Array, pcm: Float32Array, sampleRate: number, from: number, to: number
) {
  const stride = Math.floor(sampleRate / 4000);
  if (stride < 1) return;
  const rate = sampleRate / stride;
  const frame = new Float32Array(Math.round(rate * 0.04));
  const size = frame.length * stride;
  for (let bin = Math.ceil(from * bins.length / pcm.length);
    bin < Math.ceil(to * bins.length / pcm.length); bin++) {
    const start = Math.round(bin * pcm.length / bins.length);
    if (start + size > pcm.length) break;
    let mean = 0;
    for (let i = 0, index = start; i < frame.length; i++) {
      let sum = 0;
      for (let k = 0; k < stride; k++) sum += pcm[index++];
      frame[i] = sum / stride;
      mean += frame[i];
    }
    mean /= frame.length;
    let power = 0;
    for (let i = 0; i < frame.length; i++) {
      frame[i] -= mean;
      power += frame[i] * frame[i];
    }
    if (power < frame.length * 0.000025) continue;
    let best = 0;
    for (let lag = Math.floor(rate / 330); lag <= rate / 80; lag++) {
      let xx = 0, yy = 0, xy = 0;
      for (let i = lag; i < frame.length; i++) {
        const a = frame[i], b = frame[i - lag];
        xx += a * a;
        yy += b * b;
        xy += a * b;
      }
      if (xx > 0 && yy > 0) best = Math.max(best, xy / Math.sqrt(xx * yy));
    }
    bins[bin] = Math.max(bins[bin], Math.round(100 * best));
  }
}
