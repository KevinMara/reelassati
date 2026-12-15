import { zenAudioCatalog } from "./editor-audio-zen";
import { licensedAudioCatalog } from "./editor-audio-licensed";
/** Real, zero-credit audio. Public-domain attribution stays public; purchased
 * source provenance remains in the private ingestion records. */
export interface EditorAudioCatalogEntry {
  id: string;
  name: string;
  category: string;
  type: "sfx" | "music";
  file: string;
  duration: number;
  author?: string;
  source?: string;
  tags: readonly string[];
  originalFile?: string;
  license: "CC0-1.0" | "platform-licensed";
  licenseUrl?: string;
  creditCost: 0;
  sha256: string;
  originalSha256: string;
  modifications: string;
  waveform: readonly number[];
}

// Zero-based frames of the loudest absolute sample across both channels at
// 48 kHz, keyed by the shipped bytes. To verify, run node scripts/check-sfx-peaks.mjs.
// The optional earlier local maximum reaches >=99% of the peak amplitude.
// Optional third frame measures the first sample at 10% of the maximum.
const peakFrames = new Map<string, readonly [number, number?, number?]>([
  ["b1e0d611b585760e83fc5661d287460251768d1262d08cfbe075847a074a4609", [2775, undefined, 18]], // check.mp3
  ["50c332e62db4ffb1b08b3ed5481ac14cc0cd086309c69313a58e2540bf9a59cc", [16808, 8117, 18]], // complete.mp3
  ["db2e532e969cde14c5a15182a8213a9ff389325003731e791ba760a0bdc5c729", [2180, undefined, 51]], // close.mp3
  ["aa5d63f6a0b2090789b098abdcd254f3cb1627ed4b2901fdfc834747cb2cc802", [3808, undefined, 53]], // collapse.mp3
  ["a08ef03690a3f3558067e701d9112ae3f05808b35d059bef70a3758593824f1a", [6778, undefined, 17]], // connect.mp3
  ["55542a3dd4aa94f8b4e2a111e20649d0c14c1f9c478e95a143c5ed23f5869b90", [191, undefined, 18]], // copy.mp3
  ["6e91ff577aa011e48d9557d566fb258e242d61da3915ec3151efe71c7214dfea", [5324, undefined, 16]], // checkpoint.mp3
  ["bce4bd4abc21de63decb728b5f4087f0a37148c2068be147d88f4c9f765fe7fc", [26854, undefined, 20]], // achievement.mp3
  ["80e96881049373a3deb9fc16cc6e1eac37698608bce78b1233117fec373b06d4", [2821]], // swish-01.wav
  ["72b9a26fd27d5bc0c0c3c6610ff92fd0d78525eaae0d709e4dfa83d2905290f8", [1885]], // swish-02.wav
  ["329975a59fe03ed8cf477cf71b6d22c3baa11c69bd8c84443d898725a9b3b464", [3328]], // swish-03.wav
  ["e5552682ecff481205bf06f352d982161d8e74fe9c7798a40396ca35e9bf59eb", [3233]], // swish-04.wav
  ["f0f3b86e78543757d9e2af742090804c9dd43c5233308d02ae1d2eb683e303fa", [2131]], // swish-05.wav
  ["9f982aa9df81f4db19d15c1622205a983ceaa3a2a21bd9680094df00478e9acc", [2433]], // swish-06.wav
  ["40f224ef26bc7396c1dd5ecbbc7d75fcca2eb6b28a3023ef73d47900af34a449", [2667]], // swish-07.wav
  ["35732664e9e5466033c68384fa8e8c1b44e726b69ebb019021f5257a48fadfe6", [3683]], // swish-08.wav
  ["a9cd3fbd1615ff2ab1465029068d8b020fa6edb55d04ad3e167469cb629b6b14", [3752]], // swish-09.wav
  ["e15871a7129b590b97b2fdd4b60bccc66e4afe9440f477fd157ebafff9b985e5", [1060]], // swish-10.wav
  ["a6e9e1a87f5c8bb8ddb19952b920a53d22eabb193794e4f9a9c1703a65249ecb", [1673]], // swish-11.wav
  ["ddbaf144aea68facee5527ba5a68df1a9f2b6f19f286d5e8a2b2e6f8cc5ca5da", [1224]], // swish-12.wav
  ["4411a066c7710be1ccc2ce0e2472e9be781664995bf7b0550889b9dd0f46889e", [1104]], // swish-13.wav
  ["c11bf7627e0a16ba2ae81bf57249c7c8a129c693cb03760bc564d7723e5153ad", [5403]], // recorded-bing1.wav
  ["90325b61a77ef96b6566b944754416211ea30d010d36224191baff2530b96720", [4894]], // recorded-bong1.wav
  ["d5f45f04127741cb88b5fbd1e718c7ce44915d87508138da72b15b7903ad302d", [2072]], // recorded-clink1.wav
  ["49e080c4ddc5abddc8e56ab3a352c16beb3af60311d28d2409bcbe0127ad903f", [2095]], // recorded-clink2.wav
  ["b3b095371facc538efaaaa49d306a9888db8239aee72c43d519f8f2496eb0e85", [2305]], // recorded-clink3.wav
  ["8ffc516de67a7d0c42cd4e1564c6df7267535354366a685e03a95b4eed29972a", [1942]], // recorded-thud2.wav
  ["e84167f2899779e025437ef5002e28a2c69601003e04877f36947d9d2ccfc861", [1880]], // recorded-thud3.wav
  ["844612bed9fdeb52e9c221678d2281a6a3b851a5f8c74606520efde6540a084a", [4359, 826]], // qubodupimpactmeat01.wav
  ["5fc1b631b4bb18255f78c68395ba3f452a5bab4e52336d50662ba59400c02050", [828]], // qubodupimpactmeat02.wav
  ["523843b26fd6dae2e211d1d096a2a5a6adb6b20134dda26adb8f10d47ec03293", [1149]], // qubodupimpactmetal.wav
  ["a930b21c01d3c341dd028898411dfef5542c17b167a2e640b01650bdaee14455", [182]], // qubodupimpactstone.wav
  ["e0ea6e556ed58e5e53b8eaf77f45045e4f3db0e4f55a258305b099ad44ba2a35", [152]], // qubodupimpactwood.wav
  ["f578ae67317a507b064c1f3c7aec7cba6c30e42957adabba5e967e5111cd9535", [114330, 59556]], // air-whoosh-loop.wav
  ["d176b64340b485bacb8f14bb44069bca71ba789e60a38ac7cf285fdf0455f458", [673303]], // wilhelm-original-takes.wav
]);

type SoundPeaks = { peakSeconds: number; nearPeakSeconds?: number };
const frameTime = (frame: number) => Math.round((frame / 48000) * 1e6) / 1e6;

export function hasMeasuredSoundPeak(entry: EditorAudioCatalogEntry) {
  const frames = peakFrames.get(entry.sha256);
  return entry.type === "sfx" && entry.license === "CC0-1.0" &&
    frames !== undefined && frameTime(frames[0]) < entry.duration;
}

export function catalogAttackFrame(entry: EditorAudioCatalogEntry) {
  return hasMeasuredSoundPeak(entry) ? peakFrames.get(entry.sha256)?.[2] : undefined;
}

export function catalogSoundPeaks(entry: EditorAudioCatalogEntry): SoundPeaks {
  const measured = entry.type === "sfx" && entry.license === "CC0-1.0"
    ? peakFrames.get(entry.sha256)
    : undefined;
  if (measured && frameTime(measured[0]) < entry.duration) {
    const [frame, earlier] = measured;
    return {
      peakSeconds: frameTime(frame),
      ...(earlier === undefined ? {} : { nearPeakSeconds: frameTime(earlier) }),
    };
  }
  // Keep the display-waveform estimate for unmeasured or replaced files.
  const peak = Math.max(...entry.waveform);
  const index = entry.waveform.indexOf(peak);
  const peakSeconds = entry.waveform.length > 1 && peak > 0
    ? Math.round((index / (entry.waveform.length - 1)) * entry.duration * 1e6) / 1e6
    : 0;
  return { peakSeconds };
}

export function catalogSoundPeakSeconds(entry: EditorAudioCatalogEntry) {
  return catalogSoundPeaks(entry).peakSeconds;
}

/** Prefer the global maximum. Preserve an earlier near-equal attack if the
 * opening or the requested clip length would otherwise exclude the hit. */
export function soundCuePeak(sound: SoundPeaks, leadIn: number, duration = Infinity) {
  const earlier = sound.nearPeakSeconds;
  const fits = sound.peakSeconds <= Math.round(leadIn * 1e6) / 1e6 &&
    sound.peakSeconds < duration;
  return earlier !== undefined && !fits
    ? { seconds: earlier, nearPeak: true }
    : { seconds: sound.peakSeconds, nearPeak: false };
}

export const editorAudioCatalog: readonly EditorAudioCatalogEntry[] = [
  ...zenAudioCatalog,
  ...licensedAudioCatalog,
  {
    id: "swish-01",
    name: "Swish 01",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-1.wav",
    file: "sfx/swish-01.wav",
    duration: 0.126032,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "80e96881049373a3deb9fc16cc6e1eac37698608bce78b1233117fec373b06d4",
    originalSha256:
      "9a15c881345c1ce1c39cc31f52f081c8c4dc81fa41111e0079400f39d3ba0e45",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.001, 0.002, 0.003, 0.003, 0.002, 0.015,
      0.036, 0.075, 0.115, 0.184, 0.167, 0.215, 0.206, 0.297, 0.125, 0.212,
      0.235, 0.204, 0.296, 0.407, 0.262, 0.5, 0.765, 1.0, 0.997, 0.914, 0.448,
      0.379, 0.356, 0.411, 0.265, 0.296, 0.294, 0.274, 0.227, 0.27, 0.098,
      0.136, 0.149, 0.097, 0.084, 0.06, 0.077, 0.102, 0.086, 0.054, 0.047,
      0.056, 0.055, 0.062, 0.048, 0.032, 0.022, 0.016, 0.011, 0.008, 0.006,
      0.003,
    ],
  },
  {
    id: "swish-02",
    name: "Swish 02",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-2.wav",
    file: "sfx/swish-02.wav",
    duration: 0.095828,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "72b9a26fd27d5bc0c0c3c6610ff92fd0d78525eaae0d709e4dfa83d2905290f8",
    originalSha256:
      "1ce7752cce3d43f16fc222ad7f7ffb69d9a5fc01e64b93d205765fc37b8e9b0d",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.001, 0.002, 0.002, 0.004, 0.011,
      0.01, 0.04, 0.102, 0.14, 0.204, 0.092, 0.207, 0.114, 0.155, 0.194, 0.37,
      0.855, 0.864, 1.0, 0.848, 0.77, 0.493, 0.264, 0.253, 0.425, 0.392, 0.422,
      0.401, 0.401, 0.407, 0.21, 0.268, 0.185, 0.217, 0.14, 0.139, 0.075, 0.027,
      0.109, 0.092, 0.063, 0.041, 0.038, 0.042, 0.051, 0.021, 0.061, 0.076,
      0.082, 0.041, 0.023, 0.019, 0.013, 0.009, 0.009, 0.005,
    ],
  },
  {
    id: "swish-03",
    name: "Swish 03",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-3.wav",
    file: "sfx/swish-03.wav",
    duration: 0.14585,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "329975a59fe03ed8cf477cf71b6d22c3baa11c69bd8c84443d898725a9b3b464",
    originalSha256:
      "55b100e2c67fa43dad8510e31e85bbd51a68d5ce84a6e0259e21e19030083e24",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.001, 0.002, 0.007, 0.007,
      0.021, 0.077, 0.217, 0.286, 0.343, 0.431, 0.685, 0.829, 0.893, 0.69,
      0.854, 0.926, 0.883, 0.86, 0.802, 0.847, 0.946, 1.0, 0.794, 0.611, 0.526,
      0.494, 0.387, 0.375, 0.277, 0.136, 0.149, 0.105, 0.053, 0.054, 0.073,
      0.094, 0.085, 0.061, 0.07, 0.045, 0.033, 0.025, 0.023, 0.02, 0.02, 0.022,
      0.017, 0.016, 0.011, 0.008, 0.006, 0.005, 0.004, 0.001, 0.001,
    ],
  },
  {
    id: "swish-04",
    name: "Swish 04",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-4.wav",
    file: "sfx/swish-04.wav",
    duration: 0.145828,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "e5552682ecff481205bf06f352d982161d8e74fe9c7798a40396ca35e9bf59eb",
    originalSha256:
      "0060f4a7040edce4cc50d1daa10a9cb76764128a942e4688339e69cd1d5d784c",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.003, 0.005, 0.01, 0.033, 0.056,
      0.067, 0.083, 0.118, 0.132, 0.204, 0.333, 0.306, 0.411, 0.529, 0.571,
      0.436, 0.653, 0.693, 0.559, 0.518, 0.933, 1.0, 0.704, 0.302, 0.323, 0.448,
      0.262, 0.332, 0.28, 0.191, 0.212, 0.135, 0.085, 0.094, 0.088, 0.073,
      0.061, 0.066, 0.045, 0.022, 0.025, 0.018, 0.023, 0.021, 0.01, 0.007,
      0.006, 0.005, 0.003, 0.001, 0.001, 0.001, 0.0, 0.0, 0.0, 0.0,
    ],
  },
  {
    id: "swish-05",
    name: "Swish 05",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-5.wav",
    file: "sfx/swish-05.wav",
    duration: 0.127075,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "f0f3b86e78543757d9e2af742090804c9dd43c5233308d02ae1d2eb683e303fa",
    originalSha256:
      "4db41f2d2f97caf94627be05ff2870217fecc86534cf30f2aab413b847a0d50a",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.001, 0.002, 0.002, 0.007, 0.012, 0.015, 0.029,
      0.041, 0.066, 0.067, 0.105, 0.132, 0.142, 0.094, 0.125, 0.175, 0.506,
      0.866, 1.0, 0.974, 0.761, 0.576, 0.511, 0.554, 0.561, 0.478, 0.149, 0.108,
      0.328, 0.327, 0.391, 0.245, 0.402, 0.244, 0.106, 0.202, 0.145, 0.146,
      0.068, 0.028, 0.044, 0.062, 0.047, 0.079, 0.08, 0.027, 0.031, 0.022,
      0.019, 0.009, 0.009, 0.009, 0.009, 0.008, 0.003, 0.003, 0.002, 0.002,
      0.001, 0.001,
    ],
  },
  {
    id: "swish-06",
    name: "Swish 06",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-6.wav",
    file: "sfx/swish-06.wav",
    duration: 0.138005,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "9f982aa9df81f4db19d15c1622205a983ceaa3a2a21bd9680094df00478e9acc",
    originalSha256:
      "edcaacf008da7ae692566f4fe0d6023ea68d0a014149889e95209be7ee0b746d",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.002, 0.002, 0.004, 0.014, 0.028, 0.051, 0.096,
      0.118, 0.112, 0.051, 0.308, 0.596, 0.663, 0.316, 0.443, 0.79, 0.703,
      0.866, 1.0, 0.695, 0.497, 0.449, 0.375, 0.34, 0.286, 0.306, 0.249, 0.267,
      0.314, 0.299, 0.162, 0.097, 0.082, 0.089, 0.034, 0.045, 0.068, 0.063,
      0.075, 0.064, 0.034, 0.023, 0.051, 0.03, 0.017, 0.017, 0.014, 0.008,
      0.007, 0.008, 0.006, 0.002, 0.004, 0.003, 0.002, 0.001, 0.001, 0.0, 0.0,
    ],
  },
  {
    id: "swish-07",
    name: "Swish 07",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-7.wav",
    file: "sfx/swish-07.wav",
    duration: 0.187483,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "40f224ef26bc7396c1dd5ecbbc7d75fcca2eb6b28a3023ef73d47900af34a449",
    originalSha256:
      "e6de737a34de16afed094d6170d7679149022f149e0a8356d2f029b0e8f4a4d7",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.002, 0.002, 0.005, 0.008, 0.016, 0.034, 0.18, 0.317, 0.425, 0.601,
      0.596, 0.682, 0.923, 0.747, 0.829, 0.851, 0.997, 1.0, 0.802, 0.553, 0.453,
      0.478, 0.428, 0.146, 0.16, 0.175, 0.166, 0.074, 0.1, 0.033, 0.046, 0.038,
      0.027, 0.044, 0.037, 0.042, 0.033, 0.021, 0.029, 0.029, 0.026, 0.025,
      0.014, 0.009, 0.007, 0.003, 0.003, 0.003, 0.003, 0.002, 0.002, 0.002,
      0.002, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.0, 0.0, 0.0, 0.0,
    ],
  },
  {
    id: "swish-08",
    name: "Swish 08",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-8.wav",
    file: "sfx/swish-08.wav",
    duration: 0.153651,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "35732664e9e5466033c68384fa8e8c1b44e726b69ebb019021f5257a48fadfe6",
    originalSha256:
      "113a3709ad889ad2fcf38eaceaf4eb9d67ffe1e96713fed93a6f0aed08769980",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.002, 0.003, 0.006, 0.007,
      0.008, 0.018, 0.027, 0.027, 0.084, 0.212, 0.395, 0.454, 0.543, 0.297,
      0.292, 0.46, 0.738, 0.876, 0.633, 0.265, 0.283, 0.469, 1.0, 0.987, 0.706,
      0.731, 0.367, 0.516, 0.494, 0.409, 0.142, 0.081, 0.057, 0.068, 0.075,
      0.081, 0.07, 0.074, 0.082, 0.032, 0.032, 0.028, 0.02, 0.023, 0.018, 0.017,
      0.016, 0.015, 0.008, 0.002, 0.002, 0.001, 0.001, 0.002, 0.008,
    ],
  },
  {
    id: "swish-09",
    name: "Swish 09",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-9.wav",
    file: "sfx/swish-09.wav",
    duration: 0.196871,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "a9cd3fbd1615ff2ab1465029068d8b020fa6edb55d04ad3e167469cb629b6b14",
    originalSha256:
      "123883f006ce55feecbff11eea5f87c4493df4399989983037144570a23723c1",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.001, 0.001, 0.002, 0.006, 0.005, 0.027, 0.042,
      0.099, 0.148, 0.23, 0.231, 0.13, 0.193, 0.386, 0.564, 0.442, 0.441, 0.38,
      0.705, 0.891, 1.0, 0.972, 0.388, 0.541, 0.513, 0.29, 0.419, 0.464, 0.289,
      0.179, 0.19, 0.156, 0.145, 0.131, 0.067, 0.05, 0.041, 0.032, 0.04, 0.02,
      0.021, 0.019, 0.01, 0.006, 0.007, 0.009, 0.009, 0.003, 0.002, 0.003,
      0.001, 0.001, 0.001, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    ],
  },
  {
    id: "swish-10",
    name: "Swish 10",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-10.wav",
    file: "sfx/swish-10.wav",
    duration: 0.124989,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "e15871a7129b590b97b2fdd4b60bccc66e4afe9440f477fd157ebafff9b985e5",
    originalSha256:
      "4f7381a76f280d3f36f962ac3f44f16f77eec44797f30715d063c81ea3859024",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.009, 0.086, 0.198, 0.198, 0.223, 0.551, 0.812, 1.0,
      0.459, 0.571, 0.456, 0.911, 0.724, 0.713, 0.439, 0.298, 0.358, 0.239,
      0.188, 0.267, 0.073, 0.076, 0.086, 0.106, 0.087, 0.112, 0.084, 0.05,
      0.052, 0.067, 0.041, 0.033, 0.025, 0.024, 0.021, 0.022, 0.021, 0.017,
      0.014, 0.017, 0.011, 0.009, 0.009, 0.006, 0.005, 0.004, 0.002, 0.003,
      0.003, 0.002, 0.002, 0.002, 0.002, 0.001, 0.001, 0.001, 0.0, 0.0, 0.0,
      0.0,
    ],
  },
  {
    id: "swish-11",
    name: "Swish 11",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-11.wav",
    file: "sfx/swish-11.wav",
    duration: 0.104172,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "a6e9e1a87f5c8bb8ddb19952b920a53d22eabb193794e4f9a9c1703a65249ecb",
    originalSha256:
      "9e81d548d8215fbb36f7a41b5771d4b52c2fd02fbb9b5ff9a4c65118fd88ee4d",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.002, 0.005, 0.017, 0.03, 0.071, 0.241, 0.266, 0.356,
      0.386, 0.257, 0.204, 0.228, 0.3, 0.29, 0.61, 0.816, 0.956, 1.0, 0.925,
      0.811, 0.809, 0.675, 0.194, 0.337, 0.57, 0.423, 0.334, 0.108, 0.068,
      0.101, 0.099, 0.064, 0.056, 0.044, 0.029, 0.057, 0.053, 0.062, 0.065,
      0.057, 0.04, 0.031, 0.03, 0.032, 0.015, 0.011, 0.007, 0.007, 0.007, 0.006,
      0.004, 0.003, 0.002, 0.002, 0.002, 0.001, 0.001, 0.001, 0.0, 0.0,
    ],
  },
  {
    id: "swish-12",
    name: "Swish 12",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-12.wav",
    file: "sfx/swish-12.wav",
    duration: 0.076032,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "ddbaf144aea68facee5527ba5a68df1a9f2b6f19f286d5e8a2b2e6f8cc5ca5da",
    originalSha256:
      "0513a86d428d9ed8601e93b8554580a5932c6c1a82d39d81a8f48883f1807a67",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.007, 0.047, 0.077, 0.031, 0.048,
      0.165, 0.221, 0.309, 0.253, 0.385, 0.549, 0.638, 0.625, 0.777, 1.0, 0.978,
      0.577, 0.477, 0.475, 0.401, 0.173, 0.109, 0.14, 0.207, 0.203, 0.313,
      0.334, 0.337, 0.166, 0.31, 0.254, 0.098, 0.052, 0.047, 0.051, 0.037,
      0.062, 0.037, 0.042, 0.032, 0.084, 0.102, 0.081, 0.058, 0.048, 0.063,
      0.04, 0.017, 0.018, 0.015, 0.013, 0.017, 0.008, 0.006, 0.002, 0.002,
      0.002,
    ],
  },
  {
    id: "swish-13",
    name: "Swish 13",
    category: "Whooshes",
    type: "sfx",
    author: "artisticdude",
    source: "https://opengameart.org/content/swishes-sound-pack",
    tags: ["swing", "transition", "short", "organic"],
    originalFile: "swishes/swish-13.wav",
    file: "sfx/swish-13.wav",
    duration: 0.070839,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "4411a066c7710be1ccc2ce0e2472e9be781664995bf7b0550889b9dd0f46889e",
    originalSha256:
      "698230ba3fe05a68c18d68cd6b3a07fb98e6c1198bb1a4238592ee9912c02c77",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.90 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.008, 0.04, 0.12, 0.201, 0.201, 0.248,
      0.369, 0.381, 0.443, 0.436, 0.698, 0.709, 0.87, 1.0, 0.892, 0.953, 0.763,
      0.445, 0.369, 0.339, 0.339, 0.233, 0.187, 0.215, 0.277, 0.272, 0.249,
      0.206, 0.202, 0.235, 0.221, 0.109, 0.162, 0.216, 0.128, 0.125, 0.07,
      0.095, 0.087, 0.09, 0.104, 0.066, 0.04, 0.098, 0.058, 0.061, 0.059, 0.047,
      0.05, 0.031, 0.03, 0.016, 0.017, 0.015, 0.021, 0.012, 0.005,
    ],
  },
  {
    id: "recorded-bing1",
    name: "Metal Ping",
    category: "Pings",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "bright", "notification"],
    originalFile: "bing1.wav",
    file: "sfx/recorded-bing1.wav",
    duration: 0.719819,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "c11bf7627e0a16ba2ae81bf57249c7c8a129c693cb03760bc564d7723e5153ad",
    originalSha256:
      "d14941ce27e6b409e0cd941eaad7201d613070a4c3eb9c3627fec4cf3ae686e4",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.98 dB; source duration and channels preserved.",
    waveform: [
      0.01, 0.023, 0.617, 0.775, 0.817, 0.901, 0.914, 0.959, 0.968, 0.986, 1.0,
      0.772, 0.641, 0.532, 0.377, 0.3, 0.196, 0.178, 0.152, 0.146, 0.132, 0.128,
      0.123, 0.113, 0.11, 0.102, 0.099, 0.091, 0.087, 0.079, 0.076, 0.07, 0.065,
      0.06, 0.054, 0.051, 0.046, 0.043, 0.038, 0.036, 0.032, 0.03, 0.027, 0.026,
      0.023, 0.022, 0.018, 0.018, 0.015, 0.015, 0.013, 0.012, 0.011, 0.01,
      0.009, 0.009, 0.008, 0.008, 0.008, 0.007, 0.007, 0.006, 0.006, 0.006,
    ],
  },
  {
    id: "recorded-bong1",
    name: "Resonant Metal",
    category: "Impacts",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "resonance", "accent"],
    originalFile: "bong1.wav",
    file: "sfx/recorded-bong1.wav",
    duration: 2.113016,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "90325b61a77ef96b6566b944754416211ea30d010d36224191baff2530b96720",
    originalSha256:
      "a6558d186f2843aefa212d567963b0ad79a6f78614bcf650f519620fc1549a6d",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.16 dB; source duration and channels preserved.",
    waveform: [
      0.665, 0.964, 0.991, 1.0, 0.843, 0.649, 0.56, 0.32, 0.366, 0.39, 0.298,
      0.181, 0.305, 0.278, 0.199, 0.142, 0.171, 0.186, 0.15, 0.083, 0.112,
      0.145, 0.115, 0.061, 0.085, 0.091, 0.065, 0.042, 0.069, 0.066, 0.055,
      0.035, 0.056, 0.061, 0.045, 0.03, 0.045, 0.041, 0.035, 0.023, 0.033, 0.03,
      0.024, 0.02, 0.029, 0.028, 0.019, 0.017, 0.021, 0.023, 0.015, 0.012,
      0.015, 0.015, 0.011, 0.008, 0.011, 0.011, 0.006, 0.008, 0.01, 0.01, 0.005,
      0.007,
    ],
  },
  {
    id: "recorded-clink1",
    name: "Clink 01",
    category: "Clicks",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "short", "light"],
    originalFile: "clink1_0.wav",
    file: "sfx/recorded-clink1.wav",
    duration: 0.313469,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "d5f45f04127741cb88b5fbd1e718c7ce44915d87508138da72b15b7903ad302d",
    originalSha256:
      "0d439cd2b1f36f501b94c39661e39f91d160affe25c79f77dff7a2cd0ed7eadd",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain 0.00 dB; source duration and channels preserved.",
    waveform: [
      0.002, 0.008, 0.013, 0.015, 0.018, 0.018, 0.843, 0.936, 1.0, 0.864, 0.766,
      0.666, 0.613, 0.362, 0.203, 0.25, 0.207, 0.203, 0.146, 0.188, 0.183,
      0.133, 0.165, 0.138, 0.1, 0.109, 0.111, 0.051, 0.037, 0.049, 0.043, 0.033,
      0.053, 0.042, 0.023, 0.034, 0.032, 0.022, 0.028, 0.02, 0.012, 0.012,
      0.016, 0.016, 0.01, 0.016, 0.015, 0.012, 0.01, 0.015, 0.015, 0.009, 0.012,
      0.014, 0.011, 0.012, 0.011, 0.009, 0.009, 0.008, 0.008, 0.008, 0.008,
      0.007,
    ],
  },
  {
    id: "recorded-clink2",
    name: "Clink 02",
    category: "Clicks",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "short", "light"],
    originalFile: "clink2.wav",
    file: "sfx/recorded-clink2.wav",
    duration: 0.25542,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "49e080c4ddc5abddc8e56ab3a352c16beb3af60311d28d2409bcbe0127ad903f",
    originalSha256:
      "ecbf5a221f2aff32376b8584eea875d0b7d9963d22f6c16e237f5e7b63f51dc2",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -0.40 dB; source duration and channels preserved.",
    waveform: [
      0.002, 0.013, 0.022, 0.033, 0.057, 0.053, 0.06, 0.047, 0.039, 0.055, 1.0,
      0.921, 0.922, 0.688, 0.814, 0.891, 0.8, 0.548, 0.686, 0.682, 0.432, 0.478,
      0.312, 0.285, 0.223, 0.211, 0.162, 0.171, 0.168, 0.152, 0.118, 0.106,
      0.085, 0.051, 0.061, 0.043, 0.038, 0.04, 0.035, 0.03, 0.033, 0.028, 0.026,
      0.02, 0.015, 0.017, 0.018, 0.018, 0.013, 0.013, 0.011, 0.01, 0.011, 0.011,
      0.01, 0.01, 0.008, 0.006, 0.005, 0.005, 0.005, 0.004, 0.004, 0.003,
    ],
  },
  {
    id: "recorded-clink3",
    name: "Clink 03",
    category: "Clicks",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "short", "light"],
    originalFile: "clink3.wav",
    file: "sfx/recorded-clink3.wav",
    duration: 0.290249,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "b3b095371facc538efaaaa49d306a9888db8239aee72c43d519f8f2496eb0e85",
    originalSha256:
      "dd07516e51e9092efc36d13668de7d29d096955a437894cedeb5064933e2650f",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -0.41 dB; source duration and channels preserved.",
    waveform: [
      0.022, 0.033, 0.042, 0.036, 0.031, 0.029, 0.932, 0.952, 0.961, 0.971,
      0.991, 1.0, 0.998, 0.581, 0.752, 0.627, 0.557, 0.432, 0.487, 0.374, 0.328,
      0.206, 0.268, 0.224, 0.183, 0.13, 0.158, 0.145, 0.104, 0.081, 0.087,
      0.072, 0.062, 0.056, 0.061, 0.042, 0.039, 0.059, 0.039, 0.036, 0.038,
      0.032, 0.025, 0.019, 0.02, 0.021, 0.02, 0.019, 0.013, 0.011, 0.011, 0.009,
      0.008, 0.008, 0.007, 0.006, 0.005, 0.005, 0.006, 0.005, 0.003, 0.004,
      0.003, 0.003,
    ],
  },
  {
    id: "recorded-thud2",
    name: "Metal Thud 01",
    category: "Impacts",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "thud", "accent"],
    originalFile: "thud2.wav",
    file: "sfx/recorded-thud2.wav",
    duration: 0.580499,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "8ffc516de67a7d0c42cd4e1564c6df7267535354366a685e03a95b4eed29972a",
    originalSha256:
      "5fb5c1b37a95cb6716d0bb529a0b9fe1ae9f3e2228b8f30c5c3dcbb1b570a3af",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain 0.00 dB; source duration and channels preserved.",
    waveform: [
      0.01, 0.025, 0.038, 0.519, 1.0, 0.587, 0.453, 0.513, 0.309, 0.288, 0.215,
      0.245, 0.217, 0.146, 0.163, 0.154, 0.09, 0.065, 0.07, 0.061, 0.059, 0.027,
      0.043, 0.029, 0.024, 0.028, 0.039, 0.031, 0.033, 0.023, 0.024, 0.021,
      0.017, 0.022, 0.015, 0.028, 0.024, 0.013, 0.019, 0.016, 0.021, 0.024,
      0.017, 0.018, 0.018, 0.009, 0.014, 0.014, 0.009, 0.015, 0.013, 0.011,
      0.012, 0.009, 0.008, 0.007, 0.003, 0.006, 0.006, 0.004, 0.004, 0.003,
      0.005, 0.005,
    ],
  },
  {
    id: "recorded-thud3",
    name: "Metal Thud 02",
    category: "Impacts",
    type: "sfx",
    author: "Brian MacIntosh",
    source: "https://opengameart.org/content/metal-impact-sounds",
    tags: ["metal", "thud", "accent"],
    originalFile: "thud3.wav",
    file: "sfx/recorded-thud3.wav",
    duration: 0.417959,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "e84167f2899779e025437ef5002e28a2c69601003e04877f36947d9d2ccfc861",
    originalSha256:
      "3aa636679ffdc9602d27655ca59a7c7342ae137b68e54c61aad0fb3c414506ca",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain 0.00 dB; source duration and channels preserved.",
    waveform: [
      0.007, 0.01, 0.671, 0.645, 0.794, 1.0, 0.901, 0.643, 0.579, 0.379, 0.392,
      0.271, 0.327, 0.257, 0.283, 0.218, 0.212, 0.144, 0.129, 0.119, 0.096,
      0.083, 0.072, 0.077, 0.07, 0.058, 0.052, 0.052, 0.063, 0.051, 0.047,
      0.027, 0.024, 0.029, 0.035, 0.029, 0.022, 0.023, 0.018, 0.016, 0.027,
      0.014, 0.013, 0.021, 0.017, 0.011, 0.014, 0.011, 0.009, 0.008, 0.006,
      0.007, 0.009, 0.003, 0.005, 0.003, 0.003, 0.005, 0.009, 0.009, 0.005,
      0.006, 0.006, 0.005,
    ],
  },
  {
    id: "qubodupimpactmeat01",
    name: "Punch Impact 01",
    category: "Impacts",
    type: "sfx",
    author: "Iwan 'qubodup' Gabovitch",
    source: "https://opengameart.org/content/impact",
    tags: ["impact", "hit", "accent"],
    originalFile: "impact/qubodupImpactMeat01.ogg",
    file: "sfx/qubodupimpactmeat01.wav",
    duration: 0.5,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "844612bed9fdeb52e9c221678d2281a6a3b851a5f8c74606520efde6540a084a",
    originalSha256:
      "1a3ef408f784204053bc1606c39bcad9dacce4bfb30f30980d0ba51ef1ca1379",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.76 dB; source duration and channels preserved.",
    waveform: [
      0.015, 0.05, 0.901, 0.097, 0.148, 0.051, 0.063, 0.745, 0.354, 0.205,
      0.647, 1.0, 0.473, 0.501, 0.419, 0.165, 0.151, 0.331, 0.495, 0.424, 0.867,
      0.726, 0.185, 0.266, 0.248, 0.315, 0.157, 0.077, 0.083, 0.079, 0.037,
      0.037, 0.084, 0.048, 0.035, 0.022, 0.025, 0.02, 0.034, 0.055, 0.065,
      0.025, 0.067, 0.041, 0.03, 0.036, 0.018, 0.02, 0.021, 0.027, 0.019, 0.013,
      0.024, 0.019, 0.032, 0.017, 0.008, 0.008, 0.001, 0.0, 0.0, 0.0, 0.0, 0.0,
    ],
  },
  {
    id: "qubodupimpactmeat02",
    name: "Punch Impact 02",
    category: "Impacts",
    type: "sfx",
    author: "Iwan 'qubodup' Gabovitch",
    source: "https://opengameart.org/content/impact",
    tags: ["impact", "hit", "accent"],
    originalFile: "impact/qubodupImpactMeat02.ogg",
    file: "sfx/qubodupimpactmeat02.wav",
    duration: 0.5,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "5fc1b631b4bb18255f78c68395ba3f452a5bab4e52336d50662ba59400c02050",
    originalSha256:
      "44fb337b317e95c32531be17173b5a533e1513a80d5f889b477770a65fbc6b5e",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.44 dB; source duration and channels preserved.",
    waveform: [
      0.824, 0.751, 1.0, 0.772, 0.753, 0.571, 0.372, 0.64, 0.336, 0.153, 0.551,
      0.793, 0.401, 0.37, 0.333, 0.111, 0.122, 0.26, 0.402, 0.344, 0.717, 0.6,
      0.15, 0.213, 0.199, 0.25, 0.122, 0.061, 0.067, 0.062, 0.03, 0.029, 0.071,
      0.039, 0.027, 0.017, 0.02, 0.016, 0.028, 0.044, 0.05, 0.021, 0.054, 0.032,
      0.024, 0.029, 0.014, 0.016, 0.017, 0.022, 0.016, 0.01, 0.019, 0.016,
      0.026, 0.014, 0.007, 0.007, 0.001, 0.0, 0.0, 0.0, 0.0, 0.0,
    ],
  },
  {
    id: "qubodupimpactmetal",
    name: "Metal Impact",
    category: "Impacts",
    type: "sfx",
    author: "Iwan 'qubodup' Gabovitch",
    source: "https://opengameart.org/content/impact",
    tags: ["impact", "hit", "accent"],
    originalFile: "impact/qubodupImpactMetal.ogg",
    file: "sfx/qubodupimpactmetal.wav",
    duration: 0.497098,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "523843b26fd6dae2e211d1d096a2a5a6adb6b20134dda26adb8f10d47ec03293",
    originalSha256:
      "a76a4dd2ac5bf8df841a9af3c21fc55623900757556a64c2ff9804a70cd46786",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -2.33 dB; source duration and channels preserved.",
    waveform: [
      0.888, 0.797, 0.773, 1.0, 0.338, 0.311, 0.206, 0.181, 0.125, 0.112, 0.099,
      0.083, 0.078, 0.075, 0.045, 0.042, 0.034, 0.033, 0.025, 0.027, 0.03,
      0.026, 0.013, 0.013, 0.014, 0.01, 0.011, 0.013, 0.014, 0.009, 0.007,
      0.007, 0.006, 0.006, 0.008, 0.006, 0.007, 0.006, 0.005, 0.005, 0.003,
      0.003, 0.004, 0.003, 0.003, 0.003, 0.004, 0.002, 0.001, 0.002, 0.002,
      0.001, 0.001, 0.001, 0.001, 0.001, 0.0, 0.001, 0.001, 0.0, 0.0, 0.0, 0.0,
      0.0,
    ],
  },
  {
    id: "qubodupimpactstone",
    name: "Stone Impact",
    category: "Impacts",
    type: "sfx",
    author: "Iwan 'qubodup' Gabovitch",
    source: "https://opengameart.org/content/impact",
    tags: ["impact", "hit", "accent"],
    originalFile: "impact/qubodupImpactStone.ogg",
    file: "sfx/qubodupimpactstone.wav",
    duration: 0.497098,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "a930b21c01d3c341dd028898411dfef5542c17b167a2e640b01650bdaee14455",
    originalSha256:
      "d4d9026b983bfbe2fb54c6d767777d2ab63fced846d3529212350ced10c9aa9b",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -2.50 dB; source duration and channels preserved.",
    waveform: [
      1.0, 0.928, 0.733, 0.447, 0.193, 0.115, 0.107, 0.15, 0.067, 0.073, 0.088,
      0.06, 0.051, 0.053, 0.027, 0.025, 0.018, 0.013, 0.025, 0.025, 0.021,
      0.015, 0.006, 0.007, 0.005, 0.008, 0.009, 0.008, 0.005, 0.005, 0.007,
      0.004, 0.003, 0.005, 0.006, 0.005, 0.004, 0.004, 0.005, 0.005, 0.003,
      0.002, 0.003, 0.003, 0.002, 0.001, 0.002, 0.002, 0.001, 0.001, 0.001,
      0.001, 0.0, 0.001, 0.0, 0.0, 0.0, 0.001, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    ],
  },
  {
    id: "qubodupimpactwood",
    name: "Wood Impact",
    category: "Impacts",
    type: "sfx",
    author: "Iwan 'qubodup' Gabovitch",
    source: "https://opengameart.org/content/impact",
    tags: ["impact", "hit", "accent"],
    originalFile: "impact/qubodupImpactWood.ogg",
    file: "sfx/qubodupimpactwood.wav",
    duration: 0.451746,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "e0ea6e556ed58e5e53b8eaf77f45045e4f3db0e4f55a258305b099ad44ba2a35",
    originalSha256:
      "58aae44cb6edfe78d72a1854c83786fc8084ca87c6603d44905773e812cb101a",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -2.12 dB; source duration and channels preserved.",
    waveform: [
      1.0, 0.977, 0.911, 0.903, 0.791, 0.883, 0.595, 0.367, 0.542, 0.371, 0.221,
      0.172, 0.179, 0.201, 0.085, 0.159, 0.121, 0.06, 0.171, 0.081, 0.075,
      0.092, 0.048, 0.064, 0.037, 0.031, 0.058, 0.05, 0.044, 0.037, 0.049,
      0.033, 0.026, 0.022, 0.019, 0.018, 0.011, 0.007, 0.013, 0.007, 0.006,
      0.003, 0.009, 0.009, 0.006, 0.003, 0.005, 0.003, 0.002, 0.002, 0.003,
      0.003, 0.002, 0.001, 0.001, 0.001, 0.001, 0.001, 0.0, 0.001, 0.001, 0.0,
      0.0, 0.0,
    ],
  },
  {
    id: "air-whoosh-loop",
    name: "Air Whoosh Loop",
    category: "Whooshes",
    type: "sfx",
    author: "pyranostudios",
    source: "https://opengameart.org/content/air-whoosh",
    tags: ["air", "loop", "swing"],
    originalFile: "air-whoosh.wav",
    file: "sfx/air-whoosh-loop.wav",
    duration: 5.246599,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "f578ae67317a507b064c1f3c7aec7cba6c30e42957adabba5e967e5111cd9535",
    originalSha256:
      "d3fbff5bb78b289af16b2dfa29083f07ef83b0cbaff4514c48dfda16d082b468",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain 0.00 dB; source duration and channels preserved.",
    waveform: [
      0.526, 0.914, 0.952, 0.948, 0.79, 0.653, 0.444, 0.292, 0.151, 0.104,
      0.129, 0.231, 0.366, 0.541, 0.742, 1.0, 0.904, 0.886, 0.648, 0.477, 0.286,
      0.155, 0.101, 0.13, 0.216, 0.394, 0.593, 0.715, 0.874, 0.996, 0.809,
      0.643, 0.425, 0.322, 0.139, 0.102, 0.138, 0.222, 0.376, 0.602, 0.726,
      0.956, 0.999, 0.776, 0.646, 0.421, 0.253, 0.155, 0.102, 0.133, 0.222,
      0.379, 0.554, 0.863, 0.917, 0.962, 0.827, 0.693, 0.381, 0.257, 0.133,
      0.109, 0.173, 0.266,
    ],
  },
  {
    id: "chill-lofi",
    name: "Chill Lofi",
    category: "Lo-fi / Jazz",
    type: "music",
    author: "OMF-Games (omfgdude)",
    source: "https://opengameart.org/content/chill-lofi-inspired",
    tags: ["piano", "drums", "warm", "relaxed"],
    originalFile: "ChillLofiR_0.mp3",
    file: "music/chill-lofi.mp3",
    duration: 123.193469,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "335ecc8bbbc5bc0a95ba505500ff7bd66d025be190ff4e2fb0cf974b7ffe1d7f",
    originalSha256:
      "1796a480e3db0c02d5e58059b2ae7cfbeab344f95e0443496790da022cbe91b5",
    modifications:
      "Converted to 192 kbps MP3; constant gain -2.07 dB; source duration and channels preserved.",
    waveform: [
      0.299, 0.454, 0.496, 0.604, 0.658, 0.452, 0.606, 0.711, 0.518, 0.788,
      0.576, 0.642, 0.75, 0.593, 0.998, 0.778, 0.712, 0.995, 0.997, 0.685,
      0.995, 0.851, 0.843, 0.996, 0.761, 0.713, 0.868, 0.752, 0.883, 0.703,
      0.957, 0.831, 0.749, 0.979, 0.996, 0.594, 0.844, 0.979, 0.782, 0.838,
      0.996, 0.904, 0.992, 0.977, 0.925, 1.0, 0.986, 0.83, 0.866, 0.836, 0.768,
      0.674, 0.524, 0.184, 0.339, 0.171, 0.349, 0.2, 0.283, 0.169, 0.173, 0.07,
      0.005, 0.0,
    ],
  },
  {
    id: "lofi-hip-hop",
    name: "Lofi Hip Hop",
    category: "Lo-fi / Hip-hop",
    type: "music",
    author: "OMF-Games (omfgdude)",
    source: "https://opengameart.org/content/lofi-hip-hop",
    tags: ["beats", "relaxed", "hip-hop"],
    originalFile: "lofihiphop.ogg",
    file: "music/lofi-hip-hop.mp3",
    duration: 150.177959,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "c5217fa77b612d3d627a5400e28133df7a90aed4a479faf3d4240e02e4908219",
    originalSha256:
      "8641e8203d0e7dc06db0276b69fc15f59e9f45faf76d2d647bc076a3339c1ef1",
    modifications:
      "Converted to 192 kbps MP3; constant gain -0.61 dB; source duration and channels preserved.",
    waveform: [
      0.318, 0.428, 0.324, 0.237, 0.41, 0.283, 0.718, 0.496, 0.803, 0.785,
      0.661, 0.801, 0.918, 0.675, 0.486, 0.584, 0.734, 0.544, 0.773, 0.796,
      0.682, 0.633, 0.627, 0.772, 0.882, 0.784, 0.78, 0.73, 0.646, 0.755, 0.673,
      0.68, 0.928, 0.849, 0.713, 0.685, 0.954, 0.54, 0.794, 0.783, 0.984, 0.693,
      0.622, 0.741, 0.607, 0.746, 0.741, 0.851, 0.567, 0.649, 0.719, 0.605,
      0.789, 1.0, 0.707, 0.422, 0.609, 0.717, 0.764, 0.703, 0.407, 0.07, 0.032,
      0.004,
    ],
  },
  {
    id: "subtle-bass",
    name: "Subtle Bass",
    category: "Minimal",
    type: "music",
    author: "TinyWorlds",
    source: "https://opengameart.org/content/subtle-bass",
    tags: ["bass", "minimal", "loop"],
    originalFile: "bassy_tune.ogg",
    file: "music/subtle-bass.mp3",
    duration: 60.682449,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "efbd5f34c988e69e516d2af0769c795134f710cae8f035a80ddb565e505e6690",
    originalSha256:
      "2739e35bbf2dd29e8b1cfba7d322698f6682795f5377a2cfcf1df3fbf62832ce",
    modifications:
      "Converted to 192 kbps MP3; constant gain -2.47 dB; source duration and channels preserved.",
    waveform: [
      0.896, 0.484, 0.541, 0.682, 0.543, 0.846, 0.707, 0.968, 0.972, 0.602,
      0.945, 0.485, 0.43, 0.659, 0.51, 0.86, 0.763, 0.954, 0.898, 0.956, 0.943,
      0.966, 0.721, 0.783, 0.901, 0.711, 0.892, 0.821, 0.913, 0.965, 0.775,
      0.801, 0.739, 0.395, 0.952, 0.562, 0.056, 0.582, 0.162, 0.656, 0.603,
      0.08, 0.656, 0.76, 0.629, 1.0, 0.167, 0.29, 0.585, 0.386, 0.662, 0.599,
      0.07, 0.969, 0.726, 0.777, 0.929, 0.711, 0.905, 0.822, 0.908, 0.997, 0.79,
      0.809,
    ],
  },
  {
    id: "midnight-cruiser",
    name: "Midnight Cruiser",
    category: "Jazz / Funk",
    type: "music",
    author: "Zane Little Music",
    source: "https://opengameart.org/content/midnight-cruiser",
    tags: ["funk", "energetic", "driving", "retro"],
    originalFile: "midnight_cruiser_0.mp3",
    file: "music/midnight-cruiser.mp3",
    duration: 144.432,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "9662c96676cf1c392644264f2ec12929b94c320b92eaec7a25e2be61d76367da",
    originalSha256:
      "be0285ba239d85c47c6a0de6466123e3fe8dbc4ad4d9419ccd224ab8ea2b54fc",
    modifications:
      "Converted to 192 kbps MP3; constant gain -0.38 dB; source duration and channels preserved.",
    waveform: [
      0.786, 0.776, 0.83, 0.992, 0.992, 0.914, 0.894, 0.856, 0.88, 0.826, 0.888,
      0.866, 0.91, 0.989, 0.99, 0.911, 0.991, 0.988, 0.994, 0.991, 0.99, 0.993,
      0.993, 0.988, 0.992, 0.993, 0.993, 0.993, 0.995, 0.995, 0.871, 0.826,
      0.897, 0.989, 0.828, 0.865, 0.896, 0.992, 0.994, 0.986, 0.99, 0.991,
      0.955, 0.992, 0.925, 0.991, 0.996, 0.994, 0.993, 0.998, 0.997, 0.992,
      0.992, 0.994, 0.995, 0.994, 1.0, 0.997, 0.994, 0.992, 0.99, 0.991, 0.991,
      0.856,
    ],
  },
  {
    id: "enchanted-tiki-86",
    name: "Enchanted Tiki 86",
    category: "Ambient",
    type: "music",
    author: "cynicmusic",
    source: "https://opengameart.org/content/enchanted-tiki-86",
    tags: ["moody", "dark", "hypnotic", "ambient"],
    originalFile: "enchanted tiki 86_0.mp3",
    file: "music/enchanted-tiki-86.mp3",
    duration: 117.446531,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "5ce9df7becca8d7707a407090ea3124f2c7a6de4cb85b4ecd57124bcb19e9000",
    originalSha256:
      "3d6a51a5f20e885d93f2c8e8ef7ea189fca701063ab7f72aa37d114701c32dcf",
    modifications:
      "Converted to 192 kbps MP3; constant gain -2.19 dB; source duration and channels preserved.",
    waveform: [
      0.931, 0.965, 0.922, 0.965, 0.965, 0.965, 0.967, 0.966, 0.97, 0.973,
      0.972, 0.971, 0.971, 0.967, 0.974, 0.965, 0.972, 0.976, 0.972, 0.971, 1.0,
      0.694, 0.674, 0.739, 0.838, 0.617, 0.647, 0.571, 0.688, 0.829, 0.7, 0.963,
      0.971, 0.971, 0.968, 0.966, 0.964, 0.966, 0.966, 0.967, 0.834, 0.967,
      0.965, 0.82, 0.902, 0.872, 0.965, 0.964, 0.957, 0.965, 0.929, 0.965,
      0.924, 0.874, 0.966, 0.964, 0.89, 0.936, 0.788, 0.962, 0.965, 0.844,
      0.352, 0.081,
    ],
  },
  {
    id: "wilhelm-original-takes",
    name: "Wilhelm Scream \u00b7 Original Takes",
    category: "Classic / Comedy",
    type: "sfx",
    author: "USC / Sunset Editorial \u00b7 digitized by Craig Smith",
    source: "https://freesound.org/people/craigsmith/sounds/675810/",
    tags: ["wilhelm", "scream", "classic", "vintage", "multiple takes"],
    originalFile:
      "S38-01 Man eaten by alligator; screams [Wilhelm screams].wav",
    file: "sfx/wilhelm-original-takes.wav",
    duration: 39.275438,
    license: "CC0-1.0",
    licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
    creditCost: 0,
    sha256: "d176b64340b485bacb8f14bb44069bca71ba789e60a38ac7cf285fdf0455f458",
    originalSha256:
      "7556ab21a83cdb92628aad4bcec7f6951a7258614e49458df880b87a14ae7b13",
    modifications:
      "Converted to 16-bit PCM WAV; constant gain -1.02 dB; source duration and channels preserved.",
    waveform: [
      0.0, 0.0, 0.201, 0.178, 0.178, 0.178, 0.001, 0.0, 0.0, 0.007, 0.856,
      0.861, 0.644, 0.551, 0.37, 0.117, 0.185, 0.278, 0.244, 0.107, 0.137,
      0.301, 1.0, 0.93, 0.044, 0.004, 0.005, 0.918, 0.581, 0.004, 0.012, 0.078,
      0.114, 0.045, 0.005, 0.009, 0.003, 0.919, 0.094, 0.199, 0.199, 0.156,
      0.066, 0.065, 0.816, 0.689, 0.122, 0.006, 0.008, 0.004, 0.745, 0.583,
      0.013, 0.013, 0.005, 0.002, 0.689, 0.707, 0.069, 0.138, 0.009, 0.029,
      0.001, 0.0,
    ],
  },
];

export function editorAudioUrl(
  entry: Pick<EditorAudioCatalogEntry, "file">
): string {
  return `/shared-assets/audio/${entry.file}`;
}
