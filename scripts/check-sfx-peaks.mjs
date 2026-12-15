// Run node scripts/check-sfx-peaks.mjs with a local FFmpeg (reference 8.1.1).
// No files are written. Pass --print to list the measured zero-based sample frames.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildSync } from "esbuild";

const root = resolve(import.meta.dirname, "..");
const { outputFiles } = buildSync({
  entryPoints: [resolve(root, "contracts/editor-audio-catalog.ts")],
  platform: "node",
  bundle: true,
  format: "esm",
  write: false,
});
const { editorAudioCatalog, catalogSoundPeaks, catalogAttackFrame } = await import(
  "data:text/javascript;base64," +
    Buffer.from(outputFiles[0].contents).toString("base64")
);

const rate = 48000;
function measure(file, attack) {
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
  const measured = measure(file, catalogAttackFrame(entry));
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
    `Verified ${effects.length} CC0 files and peak positions at ${rate} Hz.`
  );
