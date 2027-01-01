import type {
  ShortClipCandidate,
  ShortClipPreset,
} from "@contracts/short-clips";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset, WorkspaceDocument } from "@contracts/workspace";
import { shortReleaseTargets, type ShortRelease } from "./short-speech-release";
import { captionPeriodicity } from "./caption-pulse";
import type { ShortUpload } from "./short-canvas-sampling";
import { boundedSource, TIMELINE_MEDIA_LIMITS } from "./timeline-media";

export type ShortEnding = {
  end: number;
  until: number;
  last: boolean;
  previewStart: number;
  measured?: true;
  automatic?: true;
};

// Imported subtitle clocks describe text, not the end of the recorded sound.
// The two lengths here are listening alternatives only. The numeric range
// remains authoritative and users can always choose a different endpoint.
export function shortEnding(
  asset: Asset,
  speech: SourceSpeech | undefined,
  clip: ShortClipCandidate,
  suggestions: readonly ShortClipCandidate[],
  preset: ShortClipPreset,
  workspace: Pick<WorkspaceDocument, "projects" | "analyzerReports">,
  comparison?: ShortRelease
): ShortEnding | undefined {
  const duration = asset.duration;
  if (
    !speech ||
    (!!speech.provenance !== !!comparison) ||
    speech.range ||
    speech.assetId !== asset.id ||
    clip.evidence !== "speech" ||
    clip.needsContext ||
    !(clip.start >= 0 && clip.end - clip.start >= 0.6) ||
    asset.kind !== "video" ||
    asset.status !== "ready" ||
    asset.parentAssetId ||
    asset.timelineExport ||
    !/^video\/(?:mp4|webm)$/iu.test(asset.contentType) ||
    !asset.url ||
    !Number.isSafeInteger(asset.size) ||
    asset.size <= 0 ||
    asset.size > TIMELINE_MEDIA_LIMITS.audioBytes ||
    !duration ||
    duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
    !asset.width ||
    !asset.height ||
    asset.width * asset.height > TIMELINE_MEDIA_LIMITS.sourcePixels
  )
    return;
  const end = clip.end;
  const cue = speech.segments.find(s => s.end === end);
  if (
    !cue ||
    cue.start < clip.start ||
    cue.end - cue.start < 0.25 ||
    !/\p{L}.*\p{L}/u.test(cue.text) ||
    /[♪♫[\](){}]|\b(?:credits?|countdown|outro|slate|music|musica|titoli di coda)\b/iu.test(
      cue.text
    ) ||
    speech.segments.some(
      s => (!comparison && s.words?.length) || (s !== cue && s.start <= end && s.end >= end)
    )
  )
    return;
  const last = cue === speech.segments.at(-1);
  const horizon = last ? duration : Math.round((end + 0.4) * 1000) / 1000;
  if (comparison) {
    // Match the exact current word, original recording and verified local
    // receipt. An adjusted default still needs the entire clear interval.
    if (last || comparison.id !== clip.id || comparison.end !== end ||
        !shortReleaseTargets(asset, speech, suggestions, preset).some(t =>
          t.id === clip.id && t.start === comparison.start && t.end === end &&
          t.record === comparison.record && !t.terminal && !t.nearNext && !t.atEnd
        )) return;
    if (comparison.until !== undefined && comparison.until > end + .32) return;
  }
  const until = comparison?.until ?? horizon;
  if (!(
    until - end >= (comparison ? 0.14 - 1e-9 : 0.14) &&
    until - end <= 2 &&
    until <= duration &&
    until - clip.start <= (preset === "interview" ? 75 : 60)
  ))
    return;
  if (!last && !speech.segments.some(s => s.start >= horizon + 0.32)) return;
  const after = (r: { start: number; end: number }) =>
    r.start < horizon + 0.32 && r.end > end;
  if (
    speech.segments.some(after) ||
    suggestions.some(s => s.id !== clip.id && after(s))
  )
    return;
  const other = (s: SourceSpeech) =>
    s.assetId === asset.id && s.segments.some(after);
  // An intentional cut exactly on the word clock prevents automatic
  // extension. A previously saved cut ending at the proposed release
  // does not cross it. Keep that range so Save can identify the project.
  const inside = (time: number) => time < until && (comparison ? time >= end : time > end);
  for (const p of workspace.projects) {
    if (
      p.sourceSpeech?.some(other) ||
      p.clips?.some(
        c =>
          c.assetId === asset.id &&
          (c.locked || inside(c.inPoint) || inside(c.outPoint))
      ) ||
      p.sourceReviews?.some(
        r =>
          r.assetId === asset.id &&
          (r.audio === "absent" ||
            r.observations?.some(after) ||
            r.moments?.some(after) ||
            r.visualProtection?.observedText?.some(after))
      )
    )
      return;
  }
  if (
    workspace.analyzerReports?.some(
      r =>
        r.assetId === asset.id &&
        ((r.sourceSpeech && other(r.sourceSpeech)) ||
          r.result.review?.audio === "absent" ||
          r.result.insights?.some(after) ||
          r.result.review?.visualProtection?.observedText?.some(after))
    )
  )
    return;
  return {
    end, until, last, previewStart: Math.max(clip.start, end - 1.6),
    ...(comparison && { measured: true as const }),
    ...(comparison?.until && { automatic: true as const }),
  };
}

// Use a short stereo window from the original recording. A decaying word,
// a breath or a second voice can all satisfy these tests. Only the person
// listening can decide whether to include the sound. Do not label its words.
export function audibleEnding(
  left: Float32Array,
  right: Float32Array,
  choice: ShortEnding
) {
  const { end, until, last } = choice;
  if (
    !(
      end >= 0.32 &&
      until > end &&
      until - end <= 2 &&
      until <= left.length / 8000 + 0.05
    ) ||
    left.length !== right.length
  )
    return false;
  const step = 160;
  const cut = Math.round(end * 8000);
  const n = Math.floor(
    (Math.min(left.length, Math.round(until * 8000)) - cut) / step
  );
  if (n < 5 || (!last && n < 18)) return false;
  const before = 16;
  const mid = new Float32Array((before + n) * step);
  const levels: number[] = [];
  let ll = 0,
    rr = 0,
    lr = 0;
  for (let i = 0; i < mid.length; i += step) {
    let power = 0;
    for (let j = i; j < i + step; j++) {
      const t = cut - before * step + j;
      const l = left[t],
        r = right[t];
      if (!(Math.max(Math.abs(l), Math.abs(r)) < 0.995)) return false;
      mid[j] = (l + r) / 2;
      if (j < before * step) {
        ll += l * l;
        rr += r * r;
        lr += l * r;
      }
      power += mid[j] * mid[j];
    }
    levels.push(Math.sqrt(power / step));
  }
  if (!(lr > 0.8 * Math.sqrt(ll * rr))) return false;
  const voice = new Uint8Array(levels.length);
  captionPeriodicity(voice, mid, 8000, 0, mid.length);
  const speech = voice
    .slice(0, before)
    .filter((x, i) => x >= 65 && x < 99 && levels[i] > 0.006);
  if (
    speech.length < 2 ||
    Math.max(...levels.slice(before - 5, before)) < 0.003
  )
    return false;
  const tail = levels.slice(before);
  const peak = Math.max(...tail);
  if (!(peak > 0.007 && Math.min(...tail) < peak * 0.6)) return false;
  // At an interior boundary do not suggest stopping in a new sustained
  // sound. The preview ends comfortably before the next imported line.
  return last || Math.max(...tail.slice(-4)) < peak * 0.5;
}

export async function readShortEnding(
  asset: Asset,
  choice: ShortEnding,
  upload: ShortUpload | undefined,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const length = asset.duration;
  if (
    !length ||
    length > TIMELINE_MEDIA_LIMITS.audioSeconds ||
    asset.size > TIMELINE_MEDIA_LIMITS.audioBytes ||
    !(
      choice.end > 0 &&
      choice.until > choice.end &&
      choice.until <= length &&
      choice.until - choice.end <= 2
    ) ||
    (choice.last && choice.until !== length)
  )
    return false;
  const local = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
  const source =
    upload?.id === asset.id && upload.createdAt === asset.createdAt
      ? upload.file
      : await boundedSource(asset, local, TIMELINE_MEDIA_LIMITS.audioBytes);
  if (source.size !== asset.size) return false;
  local.throwIfAborted();
  const decode = new OfflineAudioContext(1, 1, 8000);
  const buffer = await decode.decodeAudioData(await source.arrayBuffer());
  local.throwIfAborted();
  return (
    buffer.sampleRate === 8000 &&
    [1, 2].includes(buffer.numberOfChannels) &&
    Math.abs(buffer.duration - length) <= 0.12 &&
    audibleEnding(
      buffer.getChannelData(0),
      buffer.getChannelData(buffer.numberOfChannels - 1),
      choice
    )
  );
}
