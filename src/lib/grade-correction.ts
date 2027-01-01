import type { EditorChatMessage } from "@contracts/editor-chat";
import { narrowerGrade } from "@contracts/grade-correction";
import { gradeCorrectionPrefix, gradeOnlyTargets, parseGradeOnlyRequest, type GradeOnlyRange } from "@contracts/grade-only";
import type { EditProject } from "@contracts/workspace";

type Submission = {
  text: string;
  range: GradeOnlyRange;
  saved: Promise<boolean>;
};
type GradeRun = {
  id: string;
  range: GradeOnlyRange;
  signal: AbortSignal;
  pending?: Submission;
  invalid?: boolean;
  closed?: boolean;
};
const active = new Map<string, GradeRun>();

/** One mounted Build owns this reservation. A saved chat row cannot start work. */
export function beginGradeRun(key: string, id: string, range: GradeOnlyRange, signal: AbortSignal) {
  const run: GradeRun = { id, range, signal };
  active.set(key, run);
  return {
    lock() {
      if (run.invalid || run.closed || signal.aborted || active.get(key) !== run) throw new Error("Edit paused");
      run.closed = true;
      return run.pending;
    },
    finish() { if (active.get(key) === run) active.delete(key); },
  };
}

/** A narrowing submitted to the active build shares its existing hold.
 * If the build stops after display, the caller must not buy a new plan. */
export function gradeCorrectionInBuild(key: string, text: string) {
  if (!active.has(key)) return false;
  try {
    return gradeCorrectionPrefix.test(text.trim()) || Boolean(parseGradeOnlyRequest(text));
  } catch {
    return false;
  }
}

/** undefined leaves an unrelated message on the normal chat path. false keeps
 * the draft visible. Reserve before the save can yield to the planner. */
export function submitGradeCorrection(
  key: string, project: EditProject, text: string, plain: boolean, selection: string[],
  save: (row: EditorChatMessage) => Promise<void>
): Promise<boolean> | undefined {
  const run = active.get(key);
  const prefixed = gradeCorrectionPrefix.test(text);
  if (!run) {
    // A duplicated or delayed correction must not become a fresh paid request.
    const messages = project.editorChat?.messages ?? [];
    const last = messages.at(-1);
    if (last?.id.endsWith("-grade") && last.text === text) return Promise.resolve(false);
    if (prefixed && /\b(?:colore|colori|colou?r|grade|grading)\b/iu.test(text)) {
      if (last?.id.endsWith("-grade")) return Promise.resolve(false);
      if (last?.activity?.kind === "auto-edit") {
        const detail = messages.at(-2)?.inputDetails?.[0];
        if (detail?.label === "Auto-edit direction" && parseGradeOnlyRequest(detail.value))
          return Promise.resolve(false);
      }
    }
    return;
  }
  let range: GradeOnlyRange | undefined;
  try {
    if (!prefixed && !parseGradeOnlyRequest(text)) return;
    range = narrowerGrade(run.range, text);
    if (!plain || !range) throw new Error();
    const targets = gradeOnlyTargets(project, range);
    if (selection.length && (!selection.every(id => targets.includes(id)) ||
        project.clips.some(c => targets.includes(c.id) && c.track !== "audio" && !selection.includes(c.id))))
      throw new Error();
  } catch {
    run.invalid = true;
    return Promise.resolve(false);
  }
  if (run.signal.aborted || run.invalid) return Promise.resolve(false);
  if (run.pending?.text === text) return run.pending.saved;
  if (run.closed || run.pending) {
    if (!run.closed) run.invalid = true;
    return Promise.resolve(false);
  }
  const row: EditorChatMessage = {
    id: run.id+"-grade", role: "user", text, createdAt: new Date().toISOString(),
  };
  // Do not set pendingAddition or store a resumable EditorChatRequest.
  const saved = Promise.resolve().then(() => save(row)).then(
    () => !run.signal.aborted && active.get(key) === run,
    () => false
  );
  run.pending = { text, range, saved };
  return saved;
}
