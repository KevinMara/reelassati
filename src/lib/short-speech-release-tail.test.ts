import { describe, expect, it } from "vitest";
import { decayingShortEnd } from "./short-speech-release";

describe("short endings with a fading consonant", () => {
  // 8 kHz, voiced until about 80 ms before the word clock. A quieter
  // aperiodic tail continues without a gap and fades below the noise floor.
  const edge = 8000;
  let seed = 41;
  const sound = Float32Array.from({ length: 16000 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const t = (i - edge) / 8000;
    const phase = 2 * Math.PI * (165 * t + 90 * t * t);
    return t < -0.08
      ? 0.06 * (Math.sin(phase) + 0.5 * Math.sin(4 * phase))
      : 0.06 * (seed / 2147483648 - 1) * Math.exp(-Math.max(t, 0) * 18);
  });

  it("uses the earlier voiced part only inside the same timed word", () => {
    expect(decayingShortEnd(sound, sound, 1)).toBeUndefined();
    const earlier = decayingShortEnd(sound, sound, 0.96);
    expect(earlier).toBeGreaterThan(1.16);
    const stop = decayingShortEnd(sound, sound, 1, 0.65);
    expect(stop).toBe(earlier);
    for (const start of [0.87, 1, -1, NaN, Infinity])
      expect(decayingShortEnd(sound, sound, 1, start)).toBeUndefined();
  });

  it("still rejects a pause, late attack, channel conflict or missing voicing", () => {
    const gap = sound.slice();
    gap.fill(0, edge - 160, edge);
    const attack = sound.slice();
    attack.set(sound.subarray(edge - 2000, edge - 1600), edge + 1800);
    const noPitch = sound.slice();
    noPitch.fill(0, 0, edge - 640);
    const clipped = sound.slice();
    clipped[edge + 430] = 1;
    for (const bad of [gap, attack, noPitch, clipped, sound.subarray(0, 11600)])
      expect(decayingShortEnd(bad, bad, 1, 0.65)).toBeUndefined();
    expect(decayingShortEnd(sound, sound.map(v => -v), 1, 0.65)).toBeUndefined();
  });
});
