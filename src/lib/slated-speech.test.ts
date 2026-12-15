import { expect, it } from "vitest";
import { matchesTakeAudio } from "./repeated-speech";

const rate = 16_000, duration = 15.52;
const starts = [4.72, 6.72, 8.72], cut = 3.32;
const sample = (t: number) => Math.round(t * rate);

// Modulated phrase with interior rests. Take boundaries precede the sound.
function samples(noise = 0) {
  const x = new Float32Array(sample(duration));
  x.fill(.1, sample(1), sample(2.9));
  x.fill(-.1, sample(11.2), sample(12.6));
  for (const start of starts) {
    for (let i = sample(.38); i < sample(1.58); i++) {
      const t = i / rate;
      if ((t > .8 && t < .92) || (t > 1.21 && t < 1.31)) continue;
      x[sample(start) + i] = .14 * Math.sin(2 * Math.PI * (190 * t + 62 * t * t)) +
        .08 * Math.cos(2 * Math.PI * 467 * t) + noise * Math.sin(i + start);
    }
  }
  return x;
}

function source(...channels: Float32Array<ArrayBuffer>[]) {
  return { sampleRate: rate, numberOfChannels: channels.length, length: channels[0].length,
    getChannelData: (i: number) => channels[i] };
}

it("accepts three aligned, complete takes in mono and stereo, with small decode differences", () => {
  const x = samples(), y = samples(.0005);
  expect(matchesTakeAudio(source(x), duration, starts, cut)).toBe(true);
  expect(matchesTakeAudio(source(x, y), duration, starts, starts[0])).toBe(true);
  expect(matchesTakeAudio(source(y), duration, starts, cut)).toBe(true);
});

it.each(starts)("rejects an edit to any one take at %s even on the second channel alone", start => {
  const x = samples(.0005), offset = sample(start);
  for (const change of [
    (v: Float32Array) => v.fill(0),
    (v: Float32Array) => v.fill(0, sample(1.4)),
    (v: Float32Array) => v.copyWithin(1, 0),
    (v: Float32Array) => v.forEach((s, i) => v[i] = s * 1.01),
    (v: Float32Array) => v.fill(0, 10000, 10400),
    (v: Float32Array) => v.copyWithin(10001, 10000, 10399),
    (v: Float32Array) => v.subarray(10000, 10400).forEach((_, i) => v[10000 + i] += .015 * Math.sin(.7 * i)),
    (v: Float32Array) => v.subarray(10000, 10400).forEach((s, i) => v[10000 + i] = s * .93),
  ]) {
    const y = x.slice();
    change(y.subarray(offset, offset + sample(2)));
    expect(matchesTakeAudio(source(x, y), duration, starts, cut)).toBe(false);
  }
});

it("rejects an isolated changed sample or block in otherwise identical PCM", () => {
  for (const count of [1, 400]) {
    const x = samples();
    const start = sample(starts[1] + .57);
    for (let i = start; i < start + count; i++) x[i] += .0001;
    expect(matchesTakeAudio(source(x), duration, starts, cut)).toBe(false);
  }
});

it("protects the previous phrase, all of the static lead and every take's quiet handles", () => {
  const x = samples();
  for (const t of [cut - .08, cut, 4.5, ...starts.flatMap(s => [s + .06, s + .25, s + 1.8, s + 1.94])]) {
    const y = x.slice();
    y[sample(t)] = .01;
    expect(matchesTakeAudio(source(x, y), duration, starts, cut)).toBe(false);
  }
  for (const t of [0, 2.8, 2.94, 4.73, NaN]) {
    expect(matchesTakeAudio(source(x), duration, starts, t)).toBe(false);
  }
});

it("rejects silence, a sustained tone, weak speech and invalid or clipped samples", () => {
  const x = samples(), tone = new Float32Array(x.length);
  for (const start of starts) {
    for (let i = sample(.4); i < sample(1.6); i++) tone[sample(start) + i] = .15 * Math.cos(i * .15);
  }
  for (const y of [new Float32Array(x.length), tone, x.map(s => s * .01)]) {
    expect(matchesTakeAudio(source(y, x), duration, starts, cut)).toBe(false);
  }
  for (const value of [NaN, Infinity, -1, 1]) {
    for (const t of [4, 5.3]) {
      const y = x.slice();
      y[sample(t)] = value;
      expect(matchesTakeAudio(source(y), duration, starts, cut)).toBe(false);
    }
  }
});

it("requires a bounded, fresh 16 kHz source and exactly three equally spaced, complete takes", () => {
  const x = samples(), pcm = source(x);
  for (const times of [[], starts.slice(1), [...starts, 10.72], [4.72, 6.76, 8.72],
    [4.72, 6.72, 8.72001], [4.72, 4.72, 4.72], [4.72, NaN, 8.72], [8.72, 6.72, 4.72]]) {
    expect(matchesTakeAudio(pcm, duration, times, cut)).toBe(false);
  }
  for (const seconds of [NaN, Infinity, 0, duration - .1, duration + .1]) {
    expect(matchesTakeAudio(pcm, seconds, starts, cut)).toBe(false);
  }
  for (const bad of [{ ...pcm, sampleRate: 48000 }, source(x, x, x), source(x, x.slice(1)),
    { ...pcm, getChannelData: () => { throw new Error("detached"); } }]) {
    expect(matchesTakeAudio(bad, duration, starts, cut)).toBe(false);
  }
  const short = x.slice(0, sample(10.71));
  expect(matchesTakeAudio(source(short), 10.71, starts, cut)).toBe(false);
  const long = new Float32Array(sample(121));
  long.set(x);
  expect(matchesTakeAudio(source(long), 121, starts, cut)).toBe(false);
});
