import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import type { EditorChatAction } from "@contracts/editor-chat";
import { PAUSE_HELD, SPEECH_TRIM_HELD, VISUAL_PAUSE_HELD } from "@contracts/editor-errors";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { SPEECH_HANDLE, speechTrimEdges } from "./speech-cut-safety";
import type { TimelineWaveform } from "./timeline-media";
import { projectChatRippleEdit } from "./editor-chat-ripple";
import { timelineFingerprint } from "./autonomous-live-publish";

type ReadWave = (
  asset: Asset,
  signal: AbortSignal
) => Promise<TimelineWaveform>;
const loadWave: ReadWave = async (asset, signal) =>
  (await import("./timeline-media")).timelineWaveform(asset, signal);

// Only a literal removal in the human's own instruction can authorize cutting
// audible material here. Model labels, rationales and timestamps are not consent.
const clock = String.raw`((?:\d{1,2}:){0,2}\d+(?:[.,]\d+)?)\s*(?:seconds?|secondi|secs?|s)?`;
const removal = new RegExp(
  String.raw`(?:^|[.!?;\n])\s*(?:please\s+|per favore\s+)?(?:ripple[- ]delete|remove|delete|cut(?: out)?|taglia|elimina|rimuovi)\s+(?:(?:exactly|from|esattamente|da)\s+)*` +
    clock +
    String.raw`\s*(?:[-–—]|to|through|a)\s*` +
    clock +
    String.raw`\s*(?=$|[.!?;\n](?!\d))`,
  "giu"
);
const retention = new RegExp(
  String.raw`(?:^|[.!?;\n])\s*(?:please\s+|per favore\s+)?(?:keep|retain|trim to|tieni|mantieni|conserva)\s+(?:(?:exactly|from|esattamente|da)\s+)*` +
    clock +
    String.raw`\s*(?:[-–—]|to|through|a)\s*` +
    clock +
    String.raw`\s*(?=$|[.!?;\n](?!\d))`,
  "giu"
);

function seconds(value: string) {
  return value
    .replace(",", ".")
    .split(":")
    .reduce((n, part) => n * 60 + Number(part), 0);
}

function exactRange(
  prompt: string,
  pattern: RegExp,
  operation: Pick<EditOperation, "start" | "end">
) {
  if (prompt.trimStart().startsWith("ANALYZER OPTIMIZATION BRIEF"))
    return false;
  return Array.from(prompt.matchAll(pattern)).some(
    ([, start, end]) =>
      Math.abs(seconds(start) - operation.start) < 0.0005 &&
      Math.abs(seconds(end) - operation.end) < 0.0005
  );
}

export function exactRemoval(prompt: string, operation: EditOperation) {
  return exactRange(prompt, removal, operation);
}

// A moved trim with local finishing is planned as original-clock ripples.
// Recognize a literal keep order only when the complete set of cuts removes
// exactly its two outside ranges (or the single one at an edge).
function exactRetainedTake(
  project: EditProject,
  operations: EditOperation[],
  prompt: string
) {
  const [clip] = project.clips;
  if (
    !prompt ||
    project.clips.length !== 1 ||
    clip.track !== "video" ||
    !clip.assetId ||
    clip.locked ||
    clip.hidden ||
    clip.graphic ||
    clip.transitionHandle ||
    clip.start !== 0 ||
    clip.duration !== project.duration ||
    operations.some(op =>
      !["silence", "style", "audio", "sound", "caption", "graphic", "broll"].includes(op.type)
    )
  )
    return false;
  const request = prompt.trimStart();
  const matches = Array.from(request.matchAll(retention));
  if (matches.length !== 1 || matches[0].index !== 0 || request.match(removal))
    return false;
  const cuts = operations.filter(op => op.type === "silence");
  if (!cuts.length || cuts.length > 2 || cuts.some(cut =>
    cut.targetClipIds.some(id => id !== clip.id) || !(cut.end > cut.start)
  )) return false;
  const head = cuts.find(cut => cut.start === 0);
  const tail = cuts.find(cut => cut.end === project.duration);
  if (cuts.some(cut => cut !== head && cut !== tail)) return false;
  const start = head?.end ?? 0;
  const end = tail?.start ?? project.duration;
  return start < end && exactRange(request, retention, { start, end });
}

function deliberateTrim(
  prompt: string,
  { clip, retained }: ReturnType<typeof speechTrimEdges>[number]
) {
  if (exactRange(prompt, retention, retained)) return true;
  const end = clip.start + clip.duration;
  // A request to remove one side never authorizes shortening the other.
  return (
    (Math.abs(retained.start - clip.start) < 1e-6 &&
      exactRange(prompt, removal, { start: retained.end, end })) ||
    (Math.abs(retained.end - end) < 1e-6 &&
      exactRange(prompt, removal, { start: clip.start, end: retained.start }))
  );
}

// Keep the release and the next onset. An ASR gap alone can contain both.
// Match the conservative quiet level already used by speech-cut-boundaries.
function uniformLevel(
  wave: TimelineWaveform,
  from: number,
  to: number,
  level: "quiet" | "audible"
) {
  const step = wave.duration / wave.peaks.length;
  if (
    !Number.isFinite(step) ||
    step <= 0 ||
    step > 0.035 ||
    !(from >= 0 && to > from && to <= wave.duration + 0.001)
  )
    return false;
  const last = Math.min(wave.peaks.length, Math.ceil(to / step));
  const first = Math.floor(from / step);
  if (first >= last) return false;
  for (let bin = first; bin < last; bin++) {
    const peak = wave.peaks[bin];
    if (
      !(peak >= 0 && peak <= 1) ||
      (level === "quiet" ? peak > 0.008 : peak < 0.024)
    )
      return false;
  }
  return true;
}

/** A gap between spoken words can carry the only visible proof. Limit
 * protection to a reliably located event that the ripple would erase or
 * reduce to an unreadable flash. A long-lived label is not a veto. */
function erasesPicture(project: EditProject, op: EditOperation) {
  for (const clip of effectiveTimelineClips(project)) {
    if (clip.hidden || clip.locked || !clip.assetId || clip.transitionHandle ||
        !["video","overlay"].includes(clip.track) || clip.start >= op.end ||
        clip.start + clip.duration <= op.start) continue;
    const speed = clip.speed ?? 1;
    if (!(speed > 0)) continue;
    const picture = project.sourceReviews?.filter(r => r.assetId === clip.assetId)
      .sort((a,b) => b.reviewedAt.localeCompare(a.reviewedAt))[0]?.visualProtection;
    if (!picture) continue;
    const events = [
      ...picture.observedText.filter(t => t.text.trim()),
      ...picture.regions.filter(r => r.kind === "demonstration" || r.kind === "text"),
    ];
    for (const event of events) {
      if (!(event.confidence >= 0.7)) continue;
      const start = clip.start + Math.max(0, (event.start - clip.inPoint) / speed);
      const end = clip.start + Math.min(clip.duration, (event.end - clip.inPoint) / speed);
      const overlap = Math.min(end, op.end) - Math.max(start, op.start);
      if (overlap > 0 && overlap >= (end - start) * 0.5 &&
          end - start - overlap < 0.4) return true;
    }
  }
  return false;
}

/** Check the original clock before Build prices a plan or executes any ripple.
 * Keep operations immutable: dropping an unsafe cut must not move later cues. */
export async function reviewPauseCuts(
  project: EditProject,
  operations: EditOperation[],
  assets: Asset[],
  signal: AbortSignal,
  prompt = "",
  read: ReadWave = loadWave
) {
  const waves = new Map<string, TimelineWaveform | undefined>();
  const waveform = async (asset: Asset) => {
    if (!waves.has(asset.id)) {
      try {
        waves.set(asset.id, await read(asset, signal));
      } catch {
        waves.set(asset.id, undefined);
      }
      signal.throwIfAborted();
    }
    return waves.get(asset.id);
  };
  const held: EditOperation[] = [];
  const pictureHolds = new Set<string>();
  const retainedTake = exactRetainedTake(project, operations, prompt);
  for (const op of operations) {
    if (op.type === "trim") {
      signal.throwIfAborted();
      for (const edge of speechTrimEdges(project, op)) {
        if (deliberateTrim(prompt, edge)) continue;
        const asset = assets.find(item => item.id === edge.clip.assetId);
        if (asset?.kind === "image") continue;
        const wave = asset && (await waveform(asset));
        const from = Math.max(edge.clip.inPoint, edge.at - SPEECH_HANDLE);
        const to = Math.min(edge.clip.outPoint, edge.at + SPEECH_HANDLE);
        // Adjacent words require a verified quiet join. For an isolated word,
        // only sustained positive evidence across the cut warrants a hold.
        if (
          edge.crowded
            ? !wave || !uniformLevel(wave, from, to, "quiet")
            : wave && uniformLevel(wave, from, to, "audible")
        ) {
          held.push(op);
          break;
        }
      }
      continue;
    }
    if (op.type !== "silence" || exactRemoval(prompt, op)) continue;
    signal.throwIfAborted();
    if (retainedTake) continue;
    if (erasesPicture(project, op)) {
      held.push(op);
      pictureHolds.add(op.id);
      continue;
    }
    // A ripple removes material on every unlocked track, not just its named clip.
    for (const clip of project.clips) {
      const finish = clip.start + clip.duration;
      if (
        clip.locked ||
        clip.muted ||
        clip.volume === 0 ||
        clip.graphic ||
        clip.track === "captions" ||
        finish <= op.start ||
        clip.start >= op.end
      )
        continue;
      const asset = assets.find(item => item.id === clip.assetId);
      if (asset?.kind === "image") continue;
      if (!asset || (asset.kind !== "video" && asset.kind !== "audio")) {
        held.push(op);
        break;
      }
      const wave = await waveform(asset);
      const speed = clip.speed ?? 1;
      const from =
        clip.inPoint +
        Math.max(0, op.start - clip.start - SPEECH_HANDLE) * speed;
      const to =
        clip.inPoint +
        Math.min(clip.duration, op.end - clip.start + SPEECH_HANDLE) * speed;
      if (!wave || !uniformLevel(wave, from, to, "quiet")) {
        held.push(op);
        break;
      }
    }
  }
  return { changes: operations.filter(op => !held.includes(op)), held,
    ...(pictureHolds.size ? { pictureHolds } : {}) };
}

/** A chat operation is authored on the original timeline. Check the surviving
 * source pieces, then refuse to reuse the observation on a changed workspace. */
export async function checkChatPause(
  project: EditProject,
  action: Extract<EditorChatAction, { kind: "edit" }>,
  assets: Asset[],
  signal: AbortSignal,
  prompt = "",
  read?: ReadWave
) {
  const op = action.operation;
  if (
    (op.type !== "silence" && op.type !== "trim") ||
    (op.type === "silence" &&
      action.scope === "requested" &&
      exactRemoval(prompt, op))
  )
    return;
  const identity = (p: EditProject, items: Asset[]) =>
    JSON.stringify([
      timelineFingerprint(p),
      p.sourceSpeech,
      p.sourceReviews,
      p.trackSettings,
      projectChatRippleEdit(p, action),
      p.clips.map(c => {
        const a = items.find(item => item.id === c.assetId);
        return a && [a.id, a.url, a.size, a.duration, a.createdAt, a.kind];
      }),
    ]);
  const key = identity(project, assets);
  const review = await reviewPauseCuts(
    project,
    [projectChatRippleEdit(project, action)],
    assets,
    signal,
    op.type === "trim" && action.scope === "requested" ? prompt : "",
    read
  );
  if (review.held.length)
    throw new Error(op.type === "trim" ? SPEECH_TRIM_HELD :
      review.pictureHolds?.size ? VISUAL_PAUSE_HELD : PAUSE_HELD);
  return (current: EditProject, media: Asset[]) => {
    signal.throwIfAborted();
    if (identity(current, media) !== key)
      throw new Error(
        "Your edit changed. Please try again with the current timeline."
      );
  };
}
