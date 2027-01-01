export const exportAudioCheckFilter =
  "astats=measure_perchannel=none:measure_overall=Peak_level+Number_of_samples";

/** Count frames and stereo sample pairs during the existing verification
 * decode. A middle packet loss can keep both end timestamps, the peak and a
 * successful decoder exit. Intentional silence still has a full sample clock.
 * This is a completeness check on the encoded tracks, not a loudness test. */
export function decodedExportMatches(
  lines: readonly string[],
  expected: { duration: number; frameRate: number }
): boolean {
  let frames: number | undefined, samples: number | undefined;
  for (const line of lines) {
    // Only the final FFmpeg null-muxer summary belongs to this decode.
    const picture = /^frame=\s*(\d+)\s+fps=.*\bLsize=N\/A(?:\s|$)/.exec(line);
    if (picture) {
      if (frames !== undefined) return false;
      frames = Number(picture[1]);
    }
    const audio = /^\[Parsed_astats_[^\]]*\] Number of samples: (\d+)\s*$/.exec(line);
    if (audio) {
      if (samples !== undefined) return false;
      samples = Number(audio[1]);
    }
  }
  // An endpoint can land between two video frames. The last compressed
  // audio packet can extend the decoded 48 kHz bed by up to 1,023 samples.
  const pictures = expected.duration * expected.frameRate;
  const pairs = Math.round(expected.duration * 48_000);
  return frames !== undefined && frames > 0 &&
    frames >= Math.floor(pictures + 1e-6) && frames <= Math.ceil(pictures - 1e-6) &&
    samples !== undefined && samples > 0 &&
    samples >= pairs - 1 && samples <= pairs + 1024;
}

/** Read the sample peak from the verification decode of the encoded file. */
export function exportAudioPeak(lines: readonly string[]): number | undefined {
  let peak: number | undefined;
  let sampleCount = 0;
  for (const line of lines) {
    if (!line.startsWith("[Parsed_astats_")) continue;
    const level = /\] Peak level dB: (-inf|[-+]?\d+(?:\.\d+)?)\s*$/.exec(
      line
    )?.[1];
    if (level !== undefined)
      peak = level === "-inf" ? -Infinity : Number(level);
    const samples = /\] Number of samples: (\d+)\s*$/.exec(line)?.[1];
    if (samples !== undefined) sampleCount = Number(samples);
  }
  return sampleCount > 0 ? peak : undefined;
}

/** The decoded sample peak can differ from the limiter ceiling. Keep the
 * sign of small excursions instead of rounding both sides to zero. */
export function exportAudioNotice(peak: number | undefined, locale: string) {
  if (peak == null || Number.isNaN(peak) || peak === Infinity) return;
  if (peak <= -60) return { kind: "quiet" as const };
  const magnitude = Math.abs(peak);
  const digits = magnitude > 0 && magnitude < .001 ? 6 : magnitude > 0 && magnitude < .1 ? 3 : 1;
  return {
    kind: peak >= 0 ? "full" as const : "level" as const,
    level: new Intl.NumberFormat(locale, {
      signDisplay: "exceptZero",
      minimumFractionDigits: 1,
      maximumFractionDigits: digits,
    }).format(peak),
  };
}
