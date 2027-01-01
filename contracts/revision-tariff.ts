import { AI_CREDIT_COSTS, SMALL_REVISION_CREDITS } from "./billing";
import { audioBaseVolume } from "./audio-mix";
import type { EditorChatAction, EditorChatRequest } from "./editor-chat";
import {
  explicitlySelectedOnly,
  muteSelectionOnly,
} from "./editor-chat-targets";
import {
  gradeOnlyTargets,
  isNumericGrade,
  parseGradeOnlyRequest,
} from "./grade-only";
import type { EditProject } from "./workspace";

type Brief = Pick<
  EditorChatRequest,
  | "prompt"
  | "selectedClipIds"
  | "range"
  | "ranges"
  | "references"
  | "taskPreset"
  | "task"
>;

type Revision =
  | { kind: "grade"; start: number; end: number }
  | { kind: "volume"; id: string; direction: 1 | -1 }
  | { kind: "color"; id: string; direction: 1 | -1 | 0 }
  | { kind: "label"; id: string; text: string }
  | { kind: "caption"; start: number; end: number; text: string };

export const REVISION_LABEL = "Small AI revision";
export const REVISION_CONFLICT =
  "The proposal did not match the requested small revision. No credits were used.";

/** The tariff covers a single local target, never a request-length heuristic.
 * Reuse the editor's exact selection and color parsers, including the checks
 * for hidden, locked, overlapping and linked footage. The worker passes its
 * own saved project. A client quote cannot turn a broad request into a small one. */
export function smallRevision(
  project: EditProject | undefined,
  brief: Brief
): Revision | undefined {
  if (
    !project ||
    brief.task ||
    brief.taskPreset ||
    brief.references?.length ||
    brief.ranges?.length ||
    (brief.selectedClipIds?.length ?? 0) > 1 ||
    !Number.isFinite(project.duration)
  )
    return;
  const prompt = brief.prompt.trim();
  if (!prompt || prompt.length > 200 || /[\n\r]/.test(prompt)) return;
  const selected = brief.selectedClipIds?.[0];
  const { range } = brief;
  try {
    const grade = parseGradeOnlyRequest(prompt);
    if (grade) {
      if (
        grade.end - grade.start > 15 ||
        (range && (grade.start !== range.start || grade.end !== range.end))
      )
        return;
      const targets = gradeOnlyTargets(project, grade, brief.selectedClipIds);
      const pictures = project.clips.filter(
        c => targets.includes(c.id) && c.track !== "audio"
      );
      if (pictures.length === 1) return { kind: "grade", ...grade };
      return;
    }
  } catch {
    // Invalid grades still fail the original authorization checks.
    return;
  }
  if (range && !selected) {
    const copy =
      /^(?:add only (?:the )?caption|aggiungi solo (?:il )?sottotitolo)\s+["“]([^"“”]{1,100})["”][.!]?$/iu.exec(
        prompt
      )?.[1];
    if (
      copy &&
      copy === copy.trim() &&
      range.start >= 0 &&
      range.end > range.start &&
      range.end <= project.duration &&
      range.end - range.start <= 8 &&
      !project.transcript.some(
        row => row.start < range.end && row.end > range.start
      )
    ) {
      return {
        kind: "caption",
        text: copy,
        start: range.start,
        end: range.end,
      };
    }
    return;
  }
  if (!selected || range) return;
  const clips = project.clips.filter(c => c.id === selected);
  const clip = clips[0];
  if (
    clips.length !== 1 ||
    clip.locked ||
    clip.hidden ||
    clip.linkId ||
    clip.groupId ||
    clip.shotTransition ||
    clip.transitionHandle ||
    !(clip.duration > 0 && clip.duration <= 15) ||
    !(clip.start >= 0 && clip.start + clip.duration <= project.duration + 1e-6)
  )
    return;
  if (clip.graphic) {
    const label =
      /^(?:change only (?:the )?selected (?:label|title) to|cambia solo (?:il titolo selezionato|l['’]etichetta selezionata) in)\s+["“]([^"“”]{1,100})["”][.!]?$/iu.exec(
        prompt
      )?.[1];
    if (
      label &&
      label === label.trim() &&
      clip.graphic.text &&
      label !== clip.graphic.text
    )
      return { kind: "label", id: selected, text: label };
    return;
  }
  // Corrections superseding an earlier instruction and deterministic local
  // mutes stay in their established paths. No prompt fragment qualifies.
  if (
    !clip.assetId ||
    clip.track === "captions" ||
    /[.:!?]\s*\S/.test(prompt) ||
    !explicitlySelectedOnly(prompt) ||
    muteSelectionOnly(prompt)
  )
    return;
  // The intent parser establishes exclusive scope. Price only commands
  // whose output we can verify in the requested direction.
  const words = prompt
    .toLowerCase()
    .normalize("NFC")
    .split(/[^\p{L}]+/u);
  const has = (pattern: RegExp) => words.some(word => pattern.test(word));
  const brighter = has(/^(?:brighten|schiarisci|aclara|éclaircis|heller)$/u);
  const darker = has(/^(?:darken|scurisci|oscurece|assombris|dunkler)$/u);
  const up = has(
    /^(?:raise|increase|alza|aumenta|sube|augmente|lauter|aumente)$/u
  );
  const down = has(
    /^(?:lower|reduce|abbassa|riduci|baja|baisse|leiser|diminua)$/u
  );
  const light = has(/^(?:brightness|luminosità)$/u);
  if (brighter || darker || has(/^grade$/) || (light && (up || down))) {
    if (clip.track !== "video" && clip.track !== "overlay") return;
    if (has(/^(?:volume|audio|sound|gain|suono)$/)) return;
    return {
      kind: "color",
      id: selected,
      direction: brighter || up ? 1 : darker || down ? -1 : 0,
    };
  }
  if (
    !(up || down) ||
    has(/^color$/) ||
    clip.muted ||
    (!has(
      /^(?:volume|audio|sound|sounds|gain|suono|suoni|volumen|sonido|son|lauter|leiser|áudio|som)$/u
    ) &&
      clip.track !== "audio")
  )
    return;
  return { kind: "volume", id: selected, direction: up ? 1 : -1 };
}

export function editPlanningCredits(
  project: EditProject | undefined,
  brief: Brief,
  specialist = false
): number {
  return specialist === true && smallRevision(project, brief)
    ? SMALL_REVISION_CREDITS
    : AI_CREDIT_COSTS.editPlan;
}

/** The independent grade and selection validators still run. A mismatch
 * cannot be silently upgraded, partially accepted or followed by a paid step. */
export function matchesSmallRevision(
  revision: Revision,
  actions: EditorChatAction[],
  project: EditProject
) {
  const action = actions[0];
  if (
    actions.length !== 1 ||
    action?.kind !== "edit" ||
    action.credits !== 0 ||
    action.scope !== "requested" ||
    action.dependsOn.length
  )
    return false;
  const op = action.operation;
  if (revision.kind === "grade")
    return (
      op.type === "style" &&
      op.start === revision.start &&
      op.end === revision.end
    );
  if (revision.kind === "caption")
    return (
      op.type === "caption" &&
      op.parameters?.text === revision.text &&
      op.start === revision.start &&
      op.end === revision.end
    );
  if (op.targetClipIds?.length !== 1 || op.targetClipIds[0] !== revision.id)
    return false;
  const clip = project.clips.find(c => c.id === revision.id);
  if (
    !clip ||
    op.start < clip.start ||
    op.end > clip.start + clip.duration + 1e-6
  )
    return false;
  if (revision.kind === "label") {
    const graphic = op.parameters?.graphic;
    if (
      op.type !== "graphic" ||
      op.parameters?.graphicMode !== "update" ||
      !clip.graphic ||
      graphic?.text !== revision.text ||
      op.start !== clip.start ||
      Math.abs(op.end - clip.start - clip.duration) > 1e-6
    )
      return false;
    const withoutText = (value: object) =>
      JSON.stringify(
        Object.entries(value)
          .filter(([k]) => k !== "text")
          .sort(([a], [b]) => a.localeCompare(b))
      );
    return withoutText(clip.graphic) === withoutText(graphic);
  }
  if (
    op.start !== clip.start ||
    Math.abs(op.end - clip.start - clip.duration) > 1e-6
  )
    return false;
  const parameters = op.parameters;
  if (revision.kind === "volume") {
    const volume = parameters?.volume;
    return (
      op.type === "audio" &&
      typeof volume === "number" &&
      volume > 0 &&
      volume <= 2 &&
      Object.keys(parameters!).length === 1 &&
      (volume - audioBaseVolume(clip)) * revision.direction > 0
    );
  }
  if (op.type !== "style" || !parameters || !isNumericGrade(parameters))
    return false;
  const changed = Object.entries(parameters);
  if (!revision.direction)
    return changed.some(
      ([name, value]) =>
        value !==
        (clip[name as "contrast" | "saturation"] ??
          (name === "contrast" || name === "saturation" ? 1 : 0))
    );
  return changed.every(
    ([name, value]) =>
      (name === "exposure" || name === "brightness") &&
      typeof value === "number" &&
      (value - (clip[name] ?? 0)) * revision.direction > 0
  );
}
