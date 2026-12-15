import type { EditorChatMessage } from "./editor-chat";
import type { EditOperation, EditProject } from "./workspace";
import { assertGradeOnlyPlan, gradeOnlyTargets, parseGradeOnlyRequest, type GradeOnlyRange } from "./grade-only";

export function narrowerGrade(source: GradeOnlyRange, prompt: string) {
  const range = parseGradeOnlyRequest(prompt);
  if (!range || range.start < source.start || range.end > source.end ||
      (range.start === source.start && range.end === source.end)) return;
  return range;
}

export function savedGradeCorrection(messages: EditorChatMessage[], build: string) {
  const index = messages.findIndex(m => m.id === build);
  const original = messages[index-1], activity = messages[index], correction = messages[index+1];
  if (!original || original.role !== "user" || original.id !== build+"-input" ||
      original.inputDetails?.[0]?.label !== "Auto-edit direction" ||
      activity?.role !== "assistant" || activity.status !== "running" || activity.activity?.kind !== "auto-edit" ||
      correction?.id !== build+"-grade" || correction.role !== "user" || correction.request ||
      messages.at(-1) !== correction || correction.references?.length ||
      new Set(messages.map(m => m.id)).size !== messages.length) return;
  const source = parseGradeOnlyRequest(original.inputDetails[0].value);
  if (!source) return;
  const range = narrowerGrade(source, correction.text);
  if (range) return { source, range, text: correction.text };
}

/** The server must authenticate every original operation and its project first.
 * Only the interval and resulting target subset can change the treatment. */
export function narrowGradePlan(
  project: EditProject, original: EditOperation[],
  correction: NonNullable<ReturnType<typeof savedGradeCorrection>>, identity: string
) {
  const { source, range, text } = correction;
  assertGradeOnlyPlan(project, source, original);
  const exact = narrowerGrade(source, text);
  if (!exact || exact.start !== range.start || exact.end !== range.end) throw new Error("Invalid grade correction");
  const targets = new Set(gradeOnlyTargets(project, range));
  const label = /\b(?:correzione|colore|colori|applica|secondi|solo)\b/iu.test(text) ? "Colore" : "Color";
  const result = original.flatMap((op, i) => {
    const start = Math.max(op.start, range.start), end = Math.min(op.end, range.end);
    if (start >= end) return [];
    return [{
      id: identity + "-" + i, status: "proposed" as const, type: "style" as const, start, end,
      label: label + " · " + start + "–" + end + " s", reason: text,
      confidence: op.confidence, intensity: op.intensity, parameters: op.parameters,
      targetClipIds: op.targetClipIds.filter(id => targets.has(id)),
    }];
  });
  assertGradeOnlyPlan(project, range, result);
  return result;
}
