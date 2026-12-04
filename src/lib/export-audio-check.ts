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
