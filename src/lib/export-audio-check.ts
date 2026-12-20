export const exportAudioCheckFilter =
  "astats=measure_perchannel=none:measure_overall=Peak_level+Number_of_samples";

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
