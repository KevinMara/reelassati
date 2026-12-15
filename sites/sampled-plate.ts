import type { SourceEvidence } from "../contracts/edit-decision-evidence";
import type { EditProject, EditOperation } from "../contracts/workspace";
import {
  catalogAttackFrame,
  catalogSoundPeakSeconds,
  editorAudioCatalog,
  hasMeasuredSoundPeak,
} from "../contracts/editor-audio-catalog";
import { isGraphicLinkedSound } from "../contracts/edit-effect-evidence";
import { fullSoundSpan } from "../contracts/picture-beats";
import { isNumericGrade } from "../contracts/grade-only";

export const PLATE_DIRECTION = [
  "project.sampledPlate is a client-reported candidate for the first display of one stable status label. Its at value is a timeline second. Confirm the new, readable word in the supplied still against the earlier image. A change alone requires no sound.",
  "For an intentional confirmation only, name that exact uppercase word in both label and reason. Use one short full-length catalog SFX on just its clip with numeric start/end, no cue or fades, and top-level plateAlign=start or peak. Describe the intention without estimated times.",
  "For a surprise prefer plateAlign=start with the file starting at the change and a fast initial attack. Never announce the outcome early. Choose plateAlign=peak only when an intentional lead-in is useful, subtracting peakSeconds from at. Omit the accent if it cannot fit naturally.",
].join(" ");

type Plate = { clipId: string; at: number; tokenHash: string };
const only = <T>(a: T[]) => (a.length === 1 ? a[0] : undefined);

// Only after explicit timed-frame coverage and the owner-scoped silence receipt.
// Keep the digest out of the prompt. No client text is accepted or displayed.
export function sampledPlate(
  project: EditProject,
  input: unknown,
  evidence: SourceEvidence[],
  silence: readonly {
    clipIndex: number;
    sourceStart: number;
    sourceEnd: number;
  }[]
): Plate | undefined {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    project.trackSettings?.length ||
    project.proposedChanges?.length ||
    project.sourceReviews?.length ||
    project.transcript.length ||
    project.clips.some(
      c =>
        c.track !== "video" ||
        c.hidden ||
        c.muted ||
        c.locked ||
        c.graphic ||
        c.groupId ||
        c.linkId ||
        c.shotTransition ||
        c.transitionHandle
    )
  )
    return;
  const { clipId, before, sourceTime, held, tokenHash } = input as Record<
    string,
    unknown
  >;
  if (
    typeof clipId !== "string" ||
    typeof tokenHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(tokenHash) ||
    typeof before !== "number" ||
    typeof sourceTime !== "number" ||
    typeof held !== "number" ||
    ![before, sourceTime, held].every(Number.isFinite) ||
    !(
      before > 0 &&
      before < sourceTime &&
      sourceTime - before <= 0.052 &&
      held - sourceTime >= 0.1 &&
      held - sourceTime <= 1.25
    )
  )
    return;
  const clip = only(project.clips.filter(c => c.id === clipId));
  if (
    !clip?.assetId ||
    clip.inPoint !== 0 ||
    (clip.speed ?? 1) !== 1 ||
    clip.duration !== clip.outPoint ||
    clip.duration > 12 ||
    sourceTime < 0.65 ||
    sourceTime > clip.outPoint - 0.65 ||
    !silence.some(
      s =>
        s.clipIndex === project.clips.indexOf(clip) &&
        s.sourceStart === 0 &&
        s.sourceEnd === clip.duration
    ) ||
    project.clips.some(
      c =>
        c !== clip &&
        (c.assetId === clip.assetId ||
          (c.start < clip.start + clip.duration &&
            c.start + c.duration > clip.start))
    )
  )
    return;
  const packet = only(evidence.filter(e => e.assetId === clip.assetId));
  const times = packet?.times;
  if (
    packet?.input !== "stills" ||
    !times ||
    times.length < 4 ||
    times.length > 18 ||
    times.filter(t => t === sourceTime).length !== 1 ||
    times.filter(t => t <= before).length < 2 ||
    !times.some(t => t > held && t >= sourceTime + 0.2)
  )
    return;
  return {
    clipId,
    at: Math.round((clip.start + sourceTime) * 1e6) / 1e6,
    tokenHash,
  };
}

const words = (s: string) =>
  s.normalize("NFKC").match(/(?<![\p{L}\d])[A-Z]{4,12}(?![\p{L}\d])/gu) ?? [];
type Match = {
  index: number;
  row: unknown;
  at: number;
  clipId: string;
  align: "start" | "peak";
};

// The selected word must be independently present in the planner's sound
// description. The local raster check can only adjust an existing choice.
export async function matchPlateSound(
  plate: Plate,
  raw: unknown,
  hash: (s: string) => Promise<string>
): Promise<Match | undefined> {
  if (
    !Array.isArray(raw) ||
    raw.length > 64 ||
    raw.some(r => !r || r.cue != null) ||
    raw.filter(r => r.type === "sound").length > 2
  )
    return;
  const matches: Match[] = [];
  for (const [index, row] of raw.entries()) {
    if (
      row.type !== "sound" ||
      !Number.isFinite(row.start) ||
      !Number.isFinite(row.end) ||
      row.provenance ||
      row.reviewedAt ||
      row.status ||
      row.mediaExcerptId ||
      typeof row.label !== "string" ||
      row.label.length > 320 ||
      typeof row.reason !== "string" ||
      row.reason.length > 1200 ||
      !Array.isArray(row.targetClipIds) ||
      row.targetClipIds.length !== 1 ||
      row.targetClipIds[0] !== plate.clipId ||
      !row.parameters ||
      Object.keys(row.parameters).some(k => !flat.has(k))
    )
      continue;
    const token = only(words(row.label));
    if (
      !token ||
      only(words(row.reason)) !== token ||
      /\b(?:not|never|avoid|speech|graphic|offset|delay|instead|before|after|earl(?:y|ier)|late|later|precede\w*|senza|non|evita)\b/i.test(
        row.reason
      )
    )
      continue;
    const explicitPeak =
      /\bmeasured peak\b/i.test(row.reason) &&
      /\bfirst appearance\b/i.test(row.reason);
    const align = row.plateAlign ?? (explicitPeak ? "peak" : undefined);
    if (
      (align !== "peak" && align !== "start") ||
      (align === "start" && /\bpeak\b/i.test(row.reason)) ||
      (align === "peak" &&
        /\b(?:first attack|first audible|file onset|anticipat\w*)\b/i.test(
          row.reason
        ))
    )
      continue;
    if ((await hash(token)) === plate.tokenHash)
      matches.push({ index, row, clipId: plate.clipId, at: plate.at, align });
  }
  return only(matches);
}

const flat = new Set(["assetId", "volume", "fadeIn", "fadeOut"]);
const catalog = (op: EditOperation) =>
  editorAudioCatalog.find(s => "catalog:" + s.id === op.parameters?.assetId);

// Only operate before signing, on the same row of an unaltered proposal.
// A steady full-project music bed can coexist. No other sound may move.
export function alignPlateSound(
  project: EditProject,
  changes: EditOperation[],
  raw: unknown,
  match: Match,
  repeated?: Pick<EditOperation, "start" | "end" | "targetClipIds">
) {
  const { index, clipId, at, align } = match;
  const sound = changes[index],
    clip = project.clips.find(c => c.id === clipId);
  if (
    !clip ||
    !Array.isArray(raw) ||
    raw.length !== changes.length ||
    raw[index] !== match.row ||
    changes.filter(c => c.type === "silence").length > 1 ||
    changes.some(
      c =>
        c.status !== "proposed" ||
        c.reviewedAt ||
        c.provenance ||
        !(
          c.type === "sound" ||
          // A full-film color correction leaves the clock untouched. A
          // verified earlier hold ripples the picture and this cue together.
          (c.type === "style" && isNumericGrade(c.parameters) &&
            c.start === 0 && c.end === project.duration &&
            c.targetClipIds.length === project.clips.length &&
            project.clips.every(v => c.targetClipIds.includes(v.id))) ||
          (c.type === "silence" && repeated && c.start === repeated.start &&
            c.end === repeated.end && c.end <= clip.start &&
            c.targetClipIds.length === 1 &&
            c.targetClipIds[0] === repeated.targetClipIds[0]) ||
          (c.type === "style" &&
            c.parameters?.scaleMove &&
            Object.keys(c.parameters).every(
              k => k === "scaleMove" || k === "visual"
            ) &&
            c.targetClipIds.length === 1 &&
            c.targetClipIds[0] === clipId &&
            c.start === clip.start &&
            c.end === clip.start + clip.duration)
        )
    ) ||
    sound?.type !== "sound" ||
    sound.targetClipIds.length !== 1 ||
    sound.targetClipIds[0] !== clipId ||
    sound.start < clip.start ||
    sound.end > clip.start + clip.duration ||
    !((sound.parameters?.volume ?? 0) > 0) ||
    sound.parameters?.fadeIn ||
    sound.parameters?.fadeOut
  )
    return changes;
  const sounds = changes.filter(c => c.type === "sound");
  if (
    sounds.length > 2 ||
    sounds.some(
      c =>
        isGraphicLinkedSound(c) ||
        Object.keys(c.parameters ?? {}).some(k =>
          !flat.has(k) && !(k === "sourceIn" && c.parameters?.sourceIn === 0))
    )
  )
    return changes;
  const fx = catalog(sound);
  if (
    !fx ||
    !hasMeasuredSoundPeak(fx) ||
    fx.duration > 1 ||
    !fullSoundSpan(sound.end - sound.start, fx.duration)
  )
    return changes;
  // Only measured fast attacks (within 2 ms at -20 dB). Start the file
  // exactly on the picture so even its quiet leading samples cannot spoil it.
  if (align === "start" && (catalogAttackFrame(fx) ?? Infinity) > 96)
    return changes;
  const peak = catalogSoundPeakSeconds(fx);
  const start = Math.round((at - (align === "peak" ? peak : 0)) * 1e6) / 1e6;
  const end = Math.round((start + sound.end - sound.start) * 1e6) / 1e6;
  const delta = Math.abs(start - sound.start);
  if (
    start < clip.start ||
    end > clip.start + clip.duration ||
    delta < 0.000001 ||
    (delta > 0.5 &&
      !(
        align === "start" &&
        delta <= fx.duration &&
        Math.abs(sound.start + peak - at) <= 0.25
      ))
  )
    return changes;
  const bed = sounds.find(c => c !== sound);
  if (bed) {
    const music = catalog(bed),
      gain = bed.parameters?.volume ?? 1;
    // Keep both attacks and maxima on the steady bed. A brief natural
    // effect tail can decay into the music's final fade.
    const through =
      Math.max(sound.start, start) + Math.min(fx.duration, peak + 0.05);
    if (
      music?.type !== "music" ||
      music.duration < project.duration ||
      bed.start !== 0 ||
      bed.end !== project.duration ||
      bed.targetClipIds.length !== project.clips.length ||
      !project.clips.every(c => bed.targetClipIds.includes(c.id)) ||
      !(gain > 0 && gain <= 0.25) ||
      !(
        (bed.parameters?.fadeIn ?? 0.25) < Math.min(start, sound.start) -
          (changes.some(c => c.type === "silence") && repeated ? repeated.end - repeated.start : 0) &&
        bed.end - (bed.parameters?.fadeOut ?? 0.75) > through
      )
    )
      return changes;
  }
  const reason = sound.reason.replace(
    /\bfirst appearance around (\d+(?:\.\d+)?)s\b/i,
    (s, t) =>
      Math.abs(Number(t) - (sound.start + peak)) < 0.05
        ? "first appearance at " + at + "s"
        : s
  );
  return changes.map(c => (c === sound ? { ...sound, start, end, reason } : c));
}
