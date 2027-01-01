import type { EditorAudioCatalogEntry } from "../contracts/editor-audio-catalog";

// Loudest 20 ms of each short CC0 master with the timeline's default fades.
// Key by the file digest. Offsets are stereo sample pairs at 48 kHz, not
// amplitude peaks or onsets. Reproduce with node scripts/check-sfx-peaks.mjs.
const windows = new Map<string, readonly [duration: number, frame: number, rmsDbfs: number]>([
  ["b1e0d611b585760e83fc5661d287460251768d1262d08cfbe075847a074a4609", [0.26229, 2673, -21.039]], // zen-check
  ["50c332e62db4ffb1b08b3ed5481ac14cc0cd086309c69313a58e2540bf9a59cc", [0.636984, 16728, -19.193]], // zen-complete
  ["db2e532e969cde14c5a15182a8213a9ff389325003731e791ba760a0bdc5c729", [0.302789, 2118, -19.173]], // zen-close
  ["aa5d63f6a0b2090789b098abdcd254f3cb1627ed4b2901fdfc834747cb2cc802", [0.310998, 3729, -19]], // zen-collapse
  ["a08ef03690a3f3558067e701d9112ae3f05808b35d059bef70a3758593824f1a", [0.525102, 6694, -19.739]], // zen-connect
  ["55542a3dd4aa94f8b4e2a111e20649d0c14c1f9c478e95a143c5ed23f5869b90", [0.27, 285, -21.247]], // zen-copy
  ["6e91ff577aa011e48d9557d566fb258e242d61da3915ec3151efe71c7214dfea", [0.433991, 5241, -20.199]], // zen-checkpoint
  ["bce4bd4abc21de63decb728b5f4087f0a37148c2068be147d88f4c9f765fe7fc", [0.911179, 26792, -19.485]], // zen-achievement
  ["80e96881049373a3deb9fc16cc6e1eac37698608bce78b1233117fec373b06d4", [0.126032, 2385, -9.894]], // swish-01
  ["72b9a26fd27d5bc0c0c3c6610ff92fd0d78525eaae0d709e4dfa83d2905290f8", [0.095828, 1663, -9.792]], // swish-02
  ["329975a59fe03ed8cf477cf71b6d22c3baa11c69bd8c84443d898725a9b3b464", [0.14585, 2506, -6.53]], // swish-03
  ["e5552682ecff481205bf06f352d982161d8e74fe9c7798a40396ca35e9bf59eb", [0.145828, 2404, -9.079]], // swish-04
  ["f0f3b86e78543757d9e2af742090804c9dd43c5233308d02ae1d2eb683e303fa", [0.127075, 1905, -8.514]], // swish-05
  ["9f982aa9df81f4db19d15c1622205a983ceaa3a2a21bd9680094df00478e9acc", [0.138005, 1701, -9.208]], // swish-06
  ["40f224ef26bc7396c1dd5ecbbc7d75fcca2eb6b28a3023ef73d47900af34a449", [0.187483, 1727, -7.397]], // swish-07
  ["35732664e9e5466033c68384fa8e8c1b44e726b69ebb019021f5257a48fadfe6", [0.153651, 2972, -9.13]], // swish-08
  ["a9cd3fbd1615ff2ab1465029068d8b020fa6edb55d04ad3e167469cb629b6b14", [0.196871, 3378, -8.96]], // swish-09
  ["e15871a7129b590b97b2fdd4b60bccc66e4afe9440f477fd157ebafff9b985e5", [0.124989, 889, -10.689]], // swish-10
  ["a6e9e1a87f5c8bb8ddb19952b920a53d22eabb193794e4f9a9c1703a65249ecb", [0.104172, 1413, -9.055]], // swish-11
  ["ddbaf144aea68facee5527ba5a68df1a9f2b6f19f286d5e8a2b2e6f8cc5ca5da", [0.076032, 682, -11.158]], // swish-12
  ["4411a066c7710be1ccc2ce0e2472e9be781664995bf7b0550889b9dd0f46889e", [0.070839, 571, -10.445]], // swish-13
  ["c11bf7627e0a16ba2ae81bf57249c7c8a129c693cb03760bc564d7723e5153ad", [0.719819, 2932, -7.868]], // recorded-bing1
  ["d5f45f04127741cb88b5fbd1e718c7ce44915d87508138da72b15b7903ad302d", [0.313469, 1593, -13.114]], // recorded-clink1
  ["49e080c4ddc5abddc8e56ab3a352c16beb3af60311d28d2409bcbe0127ad903f", [0.25542, 2017, -11.843]], // recorded-clink2
  ["b3b095371facc538efaaaa49d306a9888db8239aee72c43d519f8f2496eb0e85", [0.290249, 1310, -10.087]], // recorded-clink3
  ["8ffc516de67a7d0c42cd4e1564c6df7267535354366a685e03a95b4eed29972a", [0.580499, 1635, -19.148]], // recorded-thud2
  ["e84167f2899779e025437ef5002e28a2c69601003e04877f36947d9d2ccfc861", [0.417959, 1173, -14.52]], // recorded-thud3
  ["844612bed9fdeb52e9c221678d2281a6a3b851a5f8c74606520efde6540a084a", [0.5, 7296, -17.877]], // qubodupimpactmeat01
  ["5fc1b631b4bb18255f78c68395ba3f452a5bab4e52336d50662ba59400c02050", [0.5, 777, -14.467]], // qubodupimpactmeat02
  ["523843b26fd6dae2e211d1d096a2a5a6adb6b20134dda26adb8f10d47ec03293", [0.497098, 423, -16.887]], // qubodupimpactmetal
  ["a930b21c01d3c341dd028898411dfef5542c17b167a2e640b01650bdaee14455", [0.497098, 195, -16.426]], // qubodupimpactstone
  ["e0ea6e556ed58e5e53b8eaf77f45045e4f3db0e4f55a258305b099ad44ba2a35", [0.451746, 519, -13.566]], // qubodupimpactwood
]);

export function accentWindow(entry: EditorAudioCatalogEntry) {
  const reading = windows.get(entry.sha256);
  if (reading && entry.duration === reading[0] && entry.type === "sfx" && entry.license === "CC0-1.0")
    return { frame: reading[1], rmsDbfs: reading[2] };
}
