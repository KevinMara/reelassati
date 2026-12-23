import { createContext, useContext, type Dispatch, type SetStateAction } from "react";
import type { CaptionAppearance } from "@contracts/editor-presets";
import { numberRevealAt } from "@contracts/number-reveal";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import type { EditProject, EditRevision, TimelineClip, TranscriptSegment, WorkspaceDocument } from "@contracts/workspace";
import { editorRunKey } from "@/lib/editor-run-lock";

type CaptionSettings = Pick<EditProject, "captionStyle" | "captionAppearance">;
export type Adjustment = { scope: string; submitted?: string } & (
  | { kind: "clip"; base: TimelineClip; draft: TimelineClip }
  | { kind: "lines"; base: TranscriptSegment[]; draft: TranscriptSegment[] }
  | { kind: "captions"; base: CaptionSettings; draft: CaptionAppearance }
);

// Workspace round trips may reorder keys. Undefined fields aren't serialized.
function same(a: unknown, b: unknown) {
  if (a === b) return true;
  const key = (v: unknown) => JSON.stringify(v, (_, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]]))
      : item
  );
  return key(a) === key(b);
}

export function clipSettings(current: TimelineClip, draft: TimelineClip) {
  // Lock and mute are immediate, independent commands in the inspector.
  return { ...draft, locked: current.locked, muted: current.muted };
}

export function matchesAdjustment(row: Adjustment, project: Pick<EditProject, "clips" | "captionStyle" | "captionAppearance" | "transcript">) {
  // The server can legitimately reissue provenance after a human revision.
  // Match the exact transcript and always read provenance from the workspace.
  if (row.kind === "lines") return same(row.base, project.transcript);
  if (row.kind === "captions")
    return project.captionStyle === row.base.captionStyle &&
      same(project.captionAppearance ?? {}, row.base.captionAppearance ?? {});
  const current = project.clips.find(c => c.id === row.base.id);
  return !!current && same(current, clipSettings(current, row.base));
}

export function replaceAdjustment(rows: Adjustment[], next: Adjustment) {
  const index = rows.findIndex(row => row.scope === next.scope &&
    (row.kind === "clip" ? next.kind === "clip" && next.base.id === row.base.id
      : next.kind === row.kind));
  const clean = next.kind === "clip"
    ? same(clipSettings(next.draft, next.base), next.draft)
    : next.kind === "lines"
      ? same(next.base, next.draft)
      : same(next.base.captionAppearance ?? {}, next.draft);
  if (clean) return index === -1 ? rows : rows.filter((_, i) => i !== index);
  if (index === -1) return [...rows, next];
  return rows.map((row, i) => i === index ? next : row);
}

export function finishAdjustment(rows: Adjustment[], discarded: Adjustment) {
  return rows.filter(row => row !== discarded);
}

// Keep the exact revision until its write (or a later retry) is acknowledged.
// A newer input creates its own row without inheriting the submitted marker.
export function submitAdjustment(rows: Adjustment[], submitted: Adjustment, revision: EditRevision) {
  return rows.map((row): Adjustment => {
    if (row !== submitted) return row;
    if (row.kind === "lines")
      return { ...row, submitted: revision.id, base: revision.transcript, draft: revision.transcript };
    if (row.kind === "captions") {
      const { captionStyle, captionAppearance } = revision;
      return { ...row, submitted: revision.id, base: { captionStyle, captionAppearance }, draft: captionAppearance ?? {} };
    }
    const clip = revision.clips.find(c => c.id === row.base.id);
    return clip ? { ...row, submitted: revision.id, base: clip, draft: clip } : row;
  });
}

export function acknowledgeAdjustments(
  rows: Adjustment[], owner: string, brand: string, saved: WorkspaceDocument
) {
  if (!rows.some(row => row.submitted) || saved.profile.email.toLowerCase() !== owner) return rows;
  const remaining = rows.filter(row => {
    if (!row.submitted) return true;
    const project = saved.projects.find(p => editorRunKey(owner, brand, p.id) === row.scope);
    const revision = project?.revisions.find(r => r.id === row.submitted);
    return !revision || !matchesAdjustment(row, revision);
  });
  return remaining.length === rows.length ? rows : remaining;
}

export function editTranscriptDraft(
  rows: Adjustment[], scope: string, transcript: TranscriptSegment[],
  edit: (lines: TranscriptSegment[]) => TranscriptSegment[]
) {
  const prior = rows.find(row => row.scope === scope && row.kind === "lines");
  const base = prior?.kind === "lines" ? prior.base : transcript;
  const current = prior?.kind === "lines" ? prior.draft : transcript;
  const draft = edit(current);
  if (same(draft, current)) return rows;
  return replaceAdjustment(rows, { scope, kind: "lines", base, draft });
}

// A placement choice changes the display only. Do not label other unsaved
// wording or timings with the signed receipt for the original speech.
export function sameCaptionContent(lines: TranscriptSegment[], original: TranscriptSegment[]) {
  return lines.length === original.length && lines.every((line, i) =>
    line === original[i] || same(line, { ...original[i], captionSide: line.captionSide })
  );
}

export function prepareTranscriptRevision(lines: TranscriptSegment[], duration: number, base?: TranscriptSegment[]) {
  if (lines.some(s => !Number.isFinite(s.start) || !Number.isFinite(s.end) ||
      s.start < 0 || s.end <= s.start || Math.max(s.start + 0.1, s.end) > duration)) return;
  const saved = new Map(base?.map(s => [s.id, s]));
  const result: TranscriptSegment[] = [];
  for (const segment of lines) {
    const text = segment.text.trim();
    if (!text) continue;
    const row = { ...segment, text, end: Math.max(segment.start + 0.1, segment.end) };
    const previous = saved.get(row.id);
    // Typing an intermediate spelling clears its word map. Recover the
    // original only when the same cue has been restored in full.
    if (!row.words && previous?.words && previous.sourceClipId === row.sourceClipId &&
        previous.text === text) row.words = previous.words;
    if (row.words && !normalizeTranscriptWords(text, row.words)) delete row.words;
    if (row.numberReveal && text !== row.numberReveal.text) delete row.numberReveal;
    if (row.numberReveal && previous && numberRevealAt(previous) != null) {
      // Do not turn a timed correction into an early answer by clipping its
      // last word. Explicit timing replaces automatic padding, even when the
      // new end coincides exactly with the digit's measured end.
      if (numberRevealAt(row) == null) return;
      if (previous.end !== row.end || previous.start !== row.start) {
        row.numberReveal = { text, phase: row.numberReveal.phase };
      }
    }
    result.push(row);
  }
  return result;
}

// Only valid, unsent timing and placement drafts belong on the canvas.
// Use the same minimum duration, whitespace and blank-row handling as Save.
export function resolveTranscriptPreview(
  project: EditProject | undefined,
  lines: Extract<Adjustment, { kind: "lines" }> | undefined,
  enabled: boolean
) {
  const transcriptConflict = !!lines && !!project && !matchesAdjustment(lines, project);
  if (!project || !enabled || !lines || lines.submitted || transcriptConflict)
    return { transcriptConflict };
  const changed = lines.draft.some((line, i) => {
    const saved = lines.base[i];
    return line.start !== saved?.start || line.end !== saved?.end ||
      line.captionSide !== saved?.captionSide;
  });
  return {
    transcriptConflict,
    captionDraft: changed ? prepareTranscriptRevision(lines.draft, project.duration, lines.base) : undefined,
  };
}

export const AdjustmentAcknowledgement = createContext<(
  owner: string, brand: string, saved: WorkspaceDocument
) => void>(() => {});

export const AdjustmentContext = createContext<[
  Adjustment[], Dispatch<SetStateAction<Adjustment[]>>
] | null>(null);

export function useAdjustmentDrafts(scope: string, project?: EditProject, clip?: TimelineClip) {
  const context = useContext(AdjustmentContext);
  if (!context) throw new Error("Missing AdjustmentProvider");
  const [all, update] = context;
  const rows = all.filter(row => row.scope === scope);
  const selected = rows.find(row => row.kind === "clip" && row.base.id === clip?.id);
  const appearance = rows.find(row => row.kind === "captions");
  const lines = rows.find(row => row.kind === "lines");
  const setTranscriptDraft = (edit: (lines: TranscriptSegment[]) => TranscriptSegment[]) => {
    if (project) update(previous => editTranscriptDraft(previous, scope, project.transcript, edit));
  };
  const clipDraft = clip && selected?.kind === "clip"
    ? clipSettings(clip, selected.draft)
    : clip ?? null;
  const setClipDraft: Dispatch<SetStateAction<TimelineClip | null>> = action => {
    if (!clip) return;
    update(previous => {
      const row = previous.find(r => r.scope === scope && r.kind === "clip" && r.base.id === clip.id);
      const current = row?.kind === "clip" ? clipSettings(clip, row.draft) : clip;
      const draft = typeof action === "function" ? action(current) : action;
      if (!draft || draft.id !== clip.id) return previous;
      return replaceAdjustment(previous, {
        scope, kind: "clip", draft,
        base: row?.kind === "clip" && !same(clip, current) ? row.base : clip,
      });
    });
  };
  const setAppearance: Dispatch<SetStateAction<CaptionAppearance>> = action => {
    if (!project) return;
    const { captionStyle, captionAppearance } = project;
    update(previous => {
      const row = previous.find(r => r.scope === scope && r.kind === "captions");
      const current = row?.kind === "captions" && !row.submitted ? row.draft : captionAppearance ?? {};
      return replaceAdjustment(previous, {
        scope, kind: "captions",
        draft: typeof action === "function" ? action(current) : action,
        base: row?.kind === "captions" && !same(captionAppearance ?? {}, current)
          ? row.base : { captionStyle, captionAppearance },
      });
    });
  };
  const finish = (row: Adjustment) => {
    update(previous => finishAdjustment(previous, row));
  };
  const submit = (row: Adjustment, revision: EditRevision) => {
    update(previous => submitAdjustment(previous, row, revision));
  };
  return { rows, selected, appearance, lines, setTranscriptDraft, clipDraft, setClipDraft, setAppearance, finish, submit };
}
