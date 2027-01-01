// Run node scripts/check-sfx-peaks.mjs with a local FFmpeg (reference 8.1.1).
// No files are written. Pass --print to list the measured zero-based sample frames.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildSync } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const { outputFiles } = buildSync({
  stdin: {
    contents: 'export * from "./contracts/editor-audio-catalog"; export { accentWindow } from "./sites/accent-windows";',
    resolveDir: root,
  },
  platform: "node",
  bundle: true,
  format: "esm",
  write: false,
});
const { editorAudioCatalog, catalogSoundPeaks, catalogAttackFrame, accentWindow } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);

const rate = 48000;
// Stereo RMS after the default timeline fades. An attack can be quieter than a second larger hit.
// Compare every 20 ms window, keeping the maximum. Use the actual 48 kHz media clock.
function loudestWindow(pcm, duration) {
  const count = Math.round(duration * rate);
  const windowSize = rate / 50;
  if (pcm.length < 8 * count) throw Error("Incomplete effect");
  const power = new Float64Array(count);
  let frame = 0, max = 0, sum = 0;
  for (let i = 0; i < count; i++) {
    const l = pcm.readFloatLE(i * 8), r = pcm.readFloatLE(i * 8 + 4);
    const fade = Math.min(1, i / (rate * 0.015)) * Math.min(1, (count - i) / (rate * 0.04));
    power[i] = ((l * l + r * r) / 2) * fade * fade;
    sum += power[i];
    if (i >= windowSize) sum -= power[i - windowSize];
    if (i + 1 >= windowSize && sum > max) {
      frame = i + 1 - windowSize;
      max = sum;
    }
  }
  return [frame, Math.round(1000 * 10 * Math.log10(max / windowSize)) / 1000];
}

function measure(file, attack, entry) {
  const pcm = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-nostdin",
      "-xerror",
      "-i",
      file,
      "-map",
      "0:a:0",
      "-ac",
      "2",
      "-ar",
      String(rate),
      "-f",
      "f32le",
      "pipe:1",
    ],
    { maxBuffer: 64 * 1024 * 1024, windowsHide: true }
  );
  if (entry.duration <= 1) {
    const expected = accentWindow(entry);
    const [frame, db] = loudestWindow(pcm, entry.duration);
    if (process.argv.includes("--print"))
      console.log(`["${entry.sha256}", [${entry.duration}, ${frame}, ${db}]], // ${entry.id}`);
    if (!expected || expected.frame !== frame || expected.rmsDbfs !== db)
      throw new Error(`The loudest 20 ms changed for ${entry.id} (frame ${frame}, ${db} dBFS)`);
  }
  const samples = new Float32Array(pcm.length / 8);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.max(
      Math.abs(pcm.readFloatLE(8 * i)),
      Math.abs(pcm.readFloatLE(8 * i + 4))
    );
    if (samples[i] > samples[peak]) peak = i;
  }
  if (!(samples[peak] > 0)) throw new Error(`No audio peak in ${file}`);
  if (attack !== undefined && samples.findIndex(value => value >= samples[peak] * 0.1) !== attack)
    throw new Error(`Measured attack changed in ${file}`);
  // First qualifying attack, refined to its local maximum. Treat hits less
  // than a video frame apart at 24 fps as a single event.
  let early = samples.findIndex(value => value >= samples[peak] * 0.99);
  while (early < peak && samples[early + 1] > samples[early]) early++;
  return peak - early >= rate / 24 ? [peak, early] : [peak];
}

const effects = editorAudioCatalog.filter(
  entry => entry.type === "sfx" && entry.license === "CC0-1.0"
);
if (!effects.length) throw new Error("Missing CC0 sound catalog");
for (const entry of effects) {
  const file = resolve(root, "public/shared-assets/audio", entry.file);
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  if (hash !== entry.sha256) throw new Error(`File changed: ${entry.file}`);
  const measured = measure(file, catalogAttackFrame(entry), entry);
  const { peakSeconds, nearPeakSeconds } = catalogSoundPeaks(entry);
  const expected = [peakSeconds, nearPeakSeconds]
    .filter(seconds => seconds !== undefined)
    .map(seconds => Math.round(seconds * rate));
  if (process.argv.includes("--print"))
    console.log(`["${hash}", [${measured.join(", ")}]], // ${entry.file}`);
  if (measured.join() !== expected.join()) {
    console.error(
      `${entry.file}: decoded [${measured}], catalog [${expected}]`
    );
    process.exitCode = 1;
  }
}
if (!process.exitCode)
  console.log(
    `Verified ${effects.length} CC0 files and peak positions at ${rate} Hz, including ${effects.filter(e => e.duration <= 1).length} short effect windows.`
  );
