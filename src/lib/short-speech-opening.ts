import type { ShortClipCandidate, ShortClipPreset } from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset, WorkspaceDocument } from "@contracts/workspace";
import { captionPeriodicity } from "./caption-pulse";
import type { ShortUpload } from "./short-canvas-sampling";
import { boundedSource, pausedPicture, TIMELINE_MEDIA_LIMITS, waitMedia } from "./timeline-media";

// A subtitle's first display time can fall inside its first word. Only
// invite comparison on an uncut original, never change the proposed start.
export function shortOpening(
  asset: Asset, speech: SourceSpeech | undefined, first: ShortClipCandidate | undefined,
  preset: ShortClipPreset, workspace: Pick<WorkspaceDocument, "projects" | "analyzerReports">
) {
  const cue = speech?.segments[0], duration = asset.duration;
  if (!speech || speech.provenance || speech.range || speech.assetId !== asset.id ||
      !cue || cue.words?.length || !first || first.needsContext || first.evidence !== "speech" ||
      !(cue.start >= .24 && cue.start <= .9 && cue.start === first.start &&
        cue.end >= cue.start + .35 && first.end >= cue.end && duration && first.end <= duration &&
        first.end <= (preset === "interview" ? 75 : 60)) ||
      speech.segments.slice(1).some(s => s.start < cue.end) ||
      !/\p{L}.*\p{L}/u.test(cue.text) ||
      /[♪♫[\](){}]|^\s*\d|\b(?:countdown|credits?|title|intro|music|slate|three[, ]+two|tre[, ]+due|tres[, ]+dos)\b/iu.test(cue.text) ||
      asset.kind !== "video" || asset.status !== "ready" || asset.parentAssetId || asset.timelineExport ||
      !/^video\/(?:mp4|webm)$/iu.test(asset.contentType) || !asset.url ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size > TIMELINE_MEDIA_LIMITS.audioBytes ||
      duration > TIMELINE_MEDIA_LIMITS.audioSeconds || !asset.width || !asset.height ||
      asset.width * asset.height > TIMELINE_MEDIA_LIMITS.sourcePixels) return;
  const through = cue.start + .15;
  const early = (row: { start: number }) => row.start < through;
  const priorSpeech = (row: SourceSpeech) => row.assetId === asset.id &&
    row.segments.some(s => s.start < cue.start);
  for (const project of workspace.projects) {
    if (project.sourceSpeech?.some(priorSpeech) || project.clips?.some(c => c.assetId === asset.id &&
        (c.locked || c.inPoint > 0 && c.inPoint < through || c.outPoint < through))) return;
    if (project.sourceReviews?.some(r => r.assetId === asset.id &&
        (r.audio === "absent" || r.observations?.some(early) || r.moments?.some(early) ||
          r.visualProtection?.observedText?.some(early)))) return;
  }
  if (workspace.analyzerReports?.some(r => r.assetId === asset.id &&
      ((r.sourceSpeech && priorSpeech(r.sourceSpeech)) ||
        r.result.review?.audio === "absent" || r.result.insights?.some(early) ||
        r.result.review?.visualProtection?.observedText?.some(early)))) return;
  return { start: cue.start, previewEnd: Math.min(cue.end + .25, cue.start + 2.5, first.end) };
}

// This is continuity evidence for an optional review, not speech recognition.
// Require a quiet lead-in and a connected, varying periodic sound on both
// sides of the cue. A loud transient or a steady tone is insufficient.
export function openingVoice(left: Float32Array, right: Float32Array, start: number) {
  const edge = Math.round(start * 8000), block = 160;
  if (!(start >= .24 && start <= .9) || left.length !== right.length ||
      left.length < edge + block * 6) return false;
  const mid = new Float32Array(block * 12);
  let ll = 0, rr = 0, lr = 0;
  const levels = [];
  for (let i = 0; i < edge + block * 6; i += block) {
    let power = 0;
    for (let t = i; t < Math.min(i + block, edge + block * 6); t++) {
      const l = left[t], r = right[t];
      const peak = Math.max(Math.abs(l), Math.abs(r));
      if (!(peak < .995)) return false;
      power += peak * peak;
      if (t >= edge - block * 6) {
        mid[t - edge + block * 6] = (l + r) / 2;
        ll += l * l; rr += r * r; lr += l * r;
      }
    }
    levels.push(Math.sqrt(power / block));
  }
  if (!(lr > .85 * Math.sqrt(ll * rr))) return false;
  const body = levels.slice(-12, -1), quiet = Math.max(...levels.slice(0, 4));
  const high = Math.max(...body), low = Math.min(...body);
  if (low < .01 || low < high * .12 || high < .02 || high < quiet * 4) return false;
  const attack = levels.findIndex(x => x >= high * .22);
  if (attack < 4 || levels.slice(attack, -1).some(x => x < high * .06)) return false;
  const periodic = new Uint8Array(12);
  captionPeriodicity(periodic, mid, 8000, 0, mid.length);
  return [0, 4, 8].every(i => periodic.slice(i, Math.min(11, i + 4)).some(p => p >= 75 && p < 99));
}

// Exposure can rise during a natural fade. Compare the pattern of light
// and dark to a fixed reference across the cue. Reject flat slates and
// obvious picture changes. The user still previews the actual recording.
export function openingPicture(frames: Uint8Array[]) {
  if (frames.length !== 5) return false;
  const ref = frames[4];
  return frames.every(pixels => {
    const n = pixels.length;
    if (n !== 64 * 36 || ref.length !== n) return false;
    let x = 0, y = 0, xy = 0, xx = 0, yy = 0, flat = 0;
    for (let i = 0; i < n; i++) {
      const a = ref[i], b = pixels[i];
      x += a; y += b; xy += a * b; xx += a * a; yy += b * b;
      if (Math.abs(b - pixels[0]) < 5) flat++;
    }
    const a = xx - x * x / n, b = yy - y * y / n;
    return flat < n * .6 && b > n * 49 && xy - x * y / n > .9 * Math.sqrt(a * b);
  });
}

export async function readShortOpening(
  asset: Asset, start: number, upload: ShortUpload | undefined, signal: AbortSignal
) {
  signal.throwIfAborted();
  if (!(start >= .24 && start <= .9) || !asset.duration || asset.duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
      asset.size > TIMELINE_MEDIA_LIMITS.audioBytes) return false;
  const local = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const source = upload?.id === asset.id && upload.createdAt === asset.createdAt
    ? upload.file : await boundedSource(asset, local, TIMELINE_MEDIA_LIMITS.audioBytes);
  if (source.size !== asset.size) return false;
  local.throwIfAborted();
  const decode = new OfflineAudioContext(1, 1, 8000);
  const buffer = await decode.decodeAudioData(await source.arrayBuffer());
  local.throwIfAborted();
  if (buffer.sampleRate !== 8000 || ![1, 2].includes(buffer.numberOfChannels) ||
      Math.abs(buffer.duration - asset.duration) > .12 ||
      !openingVoice(buffer.getChannelData(0), buffer.getChannelData(buffer.numberOfChannels - 1), start)) return false;
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 36;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return false;
  const video = document.createElement("video");
  const url = URL.createObjectURL(source);
  try {
    video.muted = true;
    video.playsInline = true;
    await waitMedia(video, "loadedmetadata", local, () => { video.src = url; });
    if (video.videoWidth !== asset.width || video.videoHeight !== asset.height ||
        Math.abs(video.duration - asset.duration) > .05) return false;
    const frames: Uint8Array[] = [];
    let prior = -1;
    for (const t of [start / 4, start / 2, start * .75, start, start + .12]) {
      await waitMedia(video, "seeked", local, () => { video.currentTime = t; });
      const frame = await pausedPicture(video, local, prior);
      try {
        const pts = frame.timestamp / 1e6;
        if (!(pts >= 0 && pts > prior && Math.abs(pts - t) < .07)) return false;
        prior = pts;
        context.drawImage(frame, 0, 0, 64, 36);
        const { data } = context.getImageData(0, 0, 64, 36);
        const gray = new Uint8Array(64 * 36);
        for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4] + 2 * data[i * 4 + 1] + data[i * 4 + 2]) / 4;
        frames.push(gray);
      } finally { frame.close(); }
    }
    return openingPicture(frames);
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
