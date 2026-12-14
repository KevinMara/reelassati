import type { SourceSpeech } from "@contracts/source-speech";
import { captionOwner } from "@contracts/caption-ownership";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import type {
  EditOperation,
  EditProject,
  TimelineClip,
} from "@contracts/workspace";

// Match the quiet handle on each side of an automatic pause removal.
export const SPEECH_HANDLE = 0.06;
const epsilon = 1e-6;

function measuredSourceWords(source?: SourceSpeech) {
  return (
    source?.segments.flatMap(segment =>
      (normalizeTranscriptWords(segment.text, segment.words) ?? []).filter(
        word =>
          word.start >= segment.start - epsilon &&
          word.end <= segment.end + epsilon &&
          (!source.range ||
            (word.start >= source.range.start - epsilon &&
              word.end <= source.range.end + epsilon))
      )
    ) ?? []
  );
}

function speechAt(words: { start: number; end: number }[], at: number) {
  const near = words.filter(
    word => word.start < at + SPEECH_HANDLE && word.end > at - SPEECH_HANDLE
  );
  if (!near.length) return;
  return (
    near.some(w => w.start < at - epsilon) &&
    near.some(w => w.end > at + epsilon)
  );
}

/** Clipping sets the source window before Auto-edit sees it. Warn on the
 * source clock while that window is editable. Never move a manual edge. */
export function shortSpeechWarning(source: SourceSpeech | undefined, assetId: string) {
  const words = measuredSourceWords(source?.assetId === assetId ? source : undefined);
  return (at: number) => speechAt(words, at) === true;
}

function measuredSpans(project: EditProject, clip: TimelineClip) {
  const source = project.sourceSpeech?.find(
    row => row.assetId === clip.assetId
  );
  const spans = measuredSourceWords(source);
  // Legacy projects may only have measured captions. A rewritten caption
  // cannot erase evidence of underlying speech on the original recording.
  const sourceAt = (time: number) =>
    clip.inPoint + (time - clip.start) * (clip.speed ?? 1);
  const captions = project.transcript.flatMap(segment => {
    if (
      !segment.words?.length ||
      captionOwner(project, segment)?.id !== clip.id
    )
      return [];
    return (normalizeTranscriptWords(segment.text, segment.words) ?? []).map(
      word => ({
        start: sourceAt(word.start),
        end: sourceAt(word.end),
      })
    );
  });
  return [...spans, ...captions].filter(
    word =>
      word.start < clip.outPoint - epsilon && word.end > clip.inPoint + epsilon
  );
}

/** Only actual new source edges need checking. A trim's output position may
 * have no relation to the original source or timeline clocks. */
export function speechTrimEdges(project: EditProject, op: EditOperation) {
  const edges: Array<{
    clip: TimelineClip;
    at: number;
    crowded: boolean;
    retained: { start: number; end: number };
  }> = [];
  if (op.type !== "trim") return edges;
  for (const clip of effectiveTimelineClips(project)) {
    if (
      !op.targetClipIds.includes(clip.id) ||
      !clip.assetId ||
      clip.locked ||
      clip.graphic ||
      clip.muted ||
      clip.volume === 0 ||
      !timelineTrackGain(project, clip) ||
      clip.track === "captions"
    )
      continue;
    const speed = clip.speed ?? 1;
    const from = op.parameters?.sourceIn ?? clip.inPoint;
    const to = Math.min(clip.outPoint, from + (op.end - op.start) * speed);
    if (!(speed > 0 && to > from && from >= clip.inPoint - epsilon)) continue;
    const changed = [
      ...(from > clip.inPoint + epsilon ? [from] : []),
      ...(to < clip.outPoint - epsilon ? [to] : []),
    ];
    if (!changed.length) continue;
    const words = measuredSpans(project, clip);
    for (const at of changed) {
      // An ASR boundary can sit in continuous speech even when the existing
      // mid-word audit passes. Ignore words far from the proposed edge.
      const crowded = speechAt(words, at);
      if (crowded === undefined) continue;
      edges.push({
        clip,
        at,
        crowded,
        retained: {
          start: clip.start + (from - clip.inPoint) / speed,
          end: clip.start + (to - clip.inPoint) / speed,
        },
      });
    }
  }
  return edges;
}
