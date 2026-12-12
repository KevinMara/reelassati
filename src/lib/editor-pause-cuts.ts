import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import type { EditorChatAction } from "@contracts/editor-chat";
import { PAUSE_HELD } from "@contracts/editor-errors";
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

function seconds(value: string) {
  return value
    .replace(",", ".")
    .split(":")
    .reduce((n, part) => n * 60 + Number(part), 0);
}

export function exactRemoval(prompt: string, operation: EditOperation) {
  if (prompt.startsWith("ANALYZER OPTIMIZATION BRIEF")) return false;
  return Array.from(prompt.matchAll(removal)).some(
    ([, start, end]) =>
      Math.abs(seconds(start) - operation.start) < 0.0005 &&
      Math.abs(seconds(end) - operation.end) < 0.0005
  );
}

// Keep the release and the next onset. An ASR gap alone can contain both.
// Match the conservative quiet level already used by speech-cut-boundaries.
function quiet(wave: TimelineWaveform, from: number, to: number) {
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
    if (!(peak >= 0 && peak <= 0.008)) return false;
  }
  return true;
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
  const held: EditOperation[] = [];
  for (const op of operations) {
    if (op.type !== "silence" || exactRemoval(prompt, op)) continue;
    signal.throwIfAborted();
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
      if (!waves.has(asset.id)) {
        try {
          waves.set(asset.id, await read(asset, signal));
        } catch {
          waves.set(asset.id, undefined);
        }
        signal.throwIfAborted();
      }
      const wave = waves.get(asset.id);
      const speed = clip.speed ?? 1;
      const from =
        clip.inPoint + Math.max(0, op.start - clip.start - 0.06) * speed;
      const to =
        clip.inPoint +
        Math.min(clip.duration, op.end - clip.start + 0.06) * speed;
      if (!wave || !quiet(wave, from, to)) {
        held.push(op);
        break;
      }
    }
  }
  return { changes: operations.filter(op => !held.includes(op)), held };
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
    op.type !== "silence" ||
    (action.scope === "requested" && exactRemoval(prompt, op))
  )
    return;
  const identity = (p: EditProject, items: Asset[]) =>
    JSON.stringify([
      timelineFingerprint(p),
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
    "",
    read
  );
  if (review.held.length) throw new Error(PAUSE_HELD);
  return (current: EditProject, media: Asset[]) => {
    signal.throwIfAborted();
    if (identity(current, media) !== key)
      throw new Error(
        "Your edit changed. Please try again with the current timeline."
      );
  };
}
