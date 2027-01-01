import { serializeCubeLut } from "@contracts/color-lut";

// Use the bundled core's private temporary directory. The subtitle
// renderer scans the working directory for font files.
const filename = "tmp/source-hlg-to-sdr.cube";

// Resize the opaque picture directly from ten-bit YUV before the lookup.
// Convert before the SDR pad, user looks, grades and overlays. Do not carry
// HLG metadata onto the resulting display RGB or into a transition.
export const hlgDisplayFilter =
  ":in_color_matrix=bt2020:in_range=tv:out_range=full:flags=bicubic+full_chroma_int+accurate_rnd," +
  `format=rgb48le,lut3d=file=${filename}:interp=tetrahedral,format=rgba,` +
  "setparams=range=full:color_primaries=bt709:color_trc=unknown:colorspace=gbr";

// BT.2100 inverse HLG transfer for normalized, nonlinear BT.2020 channels.
function scene(value: number) {
  const a = 0.17883277,
    b = 1 - 4 * a,
    c = 0.5 - a * Math.log(4 * a);
  return value <= 0.5 ? value ** 2 / 3 : (Math.exp((value - c) / a) + b) / 12;
}

// Display-referred SDR projection, not HDR passthrough. Use the same
// signal for tagged 709 and mixed SDR timelines. A near-gamma-2 video
// curve tracks the browser's HLG projection through the HD encoder.
function videoSignal(value: number) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return Math.sqrt(value);
}

function hlgDisplayCube() {
  // A 1,000 nit HLG reference display, system gamma 1.2. A 400 nit SDR
  // mapping puts diffuse white (signal 0.75) near 0.5 in linear light.
  const peak = 1000 / 400,
    knee = 0.4;
  const rolloff = (peak - 1) / ((1 - knee) * (peak - knee));
  const size = 25,
    data = new Float32Array(size ** 3 * 3);
  const levels = Array.from({ length: size }, (_, i) => scene(i / (size - 1)));
  let index = 0;
  for (const b of levels)
    for (const g of levels)
      for (const r of levels) {
        const y = 0.2627 * r + 0.678 * g + 0.0593 * b;
        let gain = peak * y ** 0.2;
        const maximum = gain * Math.max(r, g, b);
        // Compress highlights smoothly to white while preserving channel ratios.
        if (maximum > knee) {
          const above = maximum - knee;
          gain *= (knee + above / (1 + rolloff * above)) / maximum;
        }
        // Linear BT.2020 to BT.709 primaries before the SDR transfer.
        data[index++] = videoSignal(
          gain * (1.660491 * r - 0.587641 * g - 0.07285 * b)
        );
        data[index++] = videoSignal(
          gain * (-0.12455 * r + 1.1329 * g - 0.00835 * b)
        );
        data[index++] = videoSignal(
          gain * (-0.018151 * r - 0.100579 * g + 1.11873 * b)
        );
      }
  return serializeCubeLut({
    dimension: 3,
    size,
    data,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
  });
}

// Each engine owns a separate filesystem. Install once for that render,
// before any native transition or overlay preflight decodes a source.
export function hlgDisplayInstaller(engine: {
  writeFile(name: string, value: string): Promise<unknown>;
}) {
  let ready = false;
  return async () => {
    if (!ready) {
      if ((await engine.writeFile(filename, hlgDisplayCube())) === false)
        throw new Error("The video color conversion could not be prepared.");
      ready = true;
    }
  };
}
