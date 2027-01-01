import { VOICE_UNAVAILABLE } from "@contracts/editor-voice-review";
import {
  mergeStoryRanges,
  storySectionShortName,
  type StoryBeat,
} from "@contracts/story-beats";
import type { EditorChatReference } from "@contracts/editor-chat";
import { clipSelectionConflict } from "@contracts/editor-chat-targets";
import type { TimelineClip } from "@contracts/workspace";
import { clipLaneKind, clipLaneNumber } from "@contracts/timeline-layers";

/** Only the known server suffix is interface copy. Preserve the label,
 * punctuation and any quoted words exactly, even when they resemble a key. */
export function editorChatBlockedReason(reason: string, ui: (key: string) => string) {
  for (const key of [clipSelectionConflict, VOICE_UNAVAILABLE])
    if (reason === key || reason.endsWith(`: ${key}`)) return reason.slice(0, -key.length) + ui(key);
  return reason;
}

export function editorChatTime(value: number) {
  // Retain frame and word boundaries without binary rounding noise.
  const seconds = Number(value.toFixed(6));
  return Number.isInteger(seconds) ? seconds.toFixed(1) : String(seconds);
}

export function editorChatInterval(range: { start: number; end: number }) {
  return `${editorChatTime(range.start)}–${editorChatTime(range.end)}s`;
}

/** Use the timeline's lane labels for otherwise identical targets. Include
 * the whole project so removing one chip never renames the other. */
export function editorChatClipLabels(
  clips: readonly TimelineClip[],
  ui: (key: string) => string = key => key
) {
  const names = {
    video: ui("Video"), audio: ui("Audio"), text: ui("Text"),
    graphics: ui("Graphics"), captions: ui("Captions"),
  };
  const counts = new Map<string, number>();
  const keys = new Map<string, { key: string; label: string }>();
  for (const clip of clips) {
    const label = (clip.graphic?.text?.trim() || clip.label?.trim() || names[clipLaneKind(clip)]).slice(0, 400);
    const key = editorChatInterval({ start: clip.start, end: clip.start + clip.duration }) + " " + label;
    keys.set(clip.id, { key, label });
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const labels = new Map<string, string>();
  for (const clip of clips) {
    const { key, label } = keys.get(clip.id)!;
    const lane = names[clipLaneKind(clip)] + " " + clipLaneNumber(clip);
    labels.set(clip.id, counts.get(key)! > 1 ? lane + " · " + label : label);
  }
  return labels;
}

/** An excluded clip stays out while highlighted, even if the primary changes
 * or a time range temporarily replaces the selection. Deselect to reset. */
export function editorChatClipSelection(
  clips: readonly TimelineClip[],
  selected: readonly string[],
  excluded: readonly string[]
) {
  const ids = new Set(selected);
  const hidden = new Set(excluded);
  const active = clips.filter(clip => ids.has(clip.id));
  return {
    clips: active.filter(clip => !hidden.has(clip.id)),
    excluded: active.filter(clip => hidden.has(clip.id)).map(clip => clip.id),
  };
}

/** A display-only record on the user message, separate from planner input. */
export function editorChatClipDetails(
  clips: readonly TimelineClip[],
  selected: readonly string[],
  ui?: (key: string) => string
) {
  if (!selected.length) return;
  const names = editorChatClipLabels(clips, ui);
  const byId = new Map(clips.map(clip => [clip.id, clip]));
  const labels = [];
  for (const id of selected) {
    const clip = byId.get(id);
    if (!clip) return;
    const span = editorChatInterval({ start: clip.start, end: clip.start + clip.duration });
    labels.push(`${names.get(id)} · ${span}`);
  }
  return [{ label: "Selected clip", value: labels.join(", ") }];
}

export type EditorChatTimeTarget = {
  range: { start: number; end: number };
  ranges?: { start: number; end: number }[];
  sections?: Pick<StoryBeat, "id" | "label" | "kind" | "start" | "end">[];
  section?: { id: string; label: string };
};

/** A chosen interval owns the request scope. Its section reference is derived
 * from that same interval, so replacing/removing it cannot leave a stale target. */
export function editorChatTargetContext(
  target: EditorChatTimeTarget | undefined,
  selection?: string | readonly string[]
) {
  const ids = typeof selection === "string" ? [selection] : selection;
  const ranges = target?.ranges ? mergeStoryRanges(target.ranges) : undefined;
  const sectionReference: EditorChatReference | undefined = target?.sections
    ?.length
    ? {
        name: target.sections.map(storySectionShortName).join(" + "),
        text: JSON.stringify({
          timelineSections: target.sections,
          selectedRanges: ranges,
        }),
      }
    : target?.section
      ? {
          name: target.section.label,
          text: JSON.stringify({
            timelineSection: { ...target.section, ...target.range },
          }),
        }
      : undefined;
  return {
    range: target?.range,
    ranges,
    selectedClipIds: !target && ids?.length ? [...new Set(ids)] : undefined,
    sectionReference,
  };
}
