import type { EditOperation, EditProject, WorkspaceDocument } from "./workspace";
import { analyzerActionLines, eligibleAnalyzerOptimization } from "./analyzer-report";
import { EditPlanValidationError } from "./edit-plan-validation";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";

type Sources = Pick<WorkspaceDocument, "assets" | "analyzerReports">;
const manual = "This change needs an explicit timeline decision.";
function conflict(index?: number, type?: EditOperation["type"]): never {
  throw new EditPlanValidationError("selection_conflict", manual, index, type);
}

// A saved Build/Retry may outlive its handoff. Never turn its selected request
// into an unrestricted optimization. Replacing the brief with a new direction
// (including a blank one) starts a normal Auto-edit.
export function selectedAnalyzerDirection(project: EditProject, direction: string) {
  return (/analyzer optimization brief/i.test(direction) && /^SELECTED EDITORIAL ACTIONS:/im.test(direction)) ||
    Boolean(project.analyzerOptimization?.selection &&
      (/analyzer optimization brief/i.test(direction) || direction.trim() === project.analyzerOptimization.brief.trim()));
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

export function assertAnalyzerPreparation(original: EditProject, working?: EditProject) {
  const inputs = (p: EditProject) => [p.id, p.platform, p.analyzerOptimization, p.clips, p.trackSettings,
    p.duration, p.aspectRatio, p.frameRate, p.transcript, p.captionStyle, p.captionAppearance];
  if (!working || !same(inputs(original), inputs(working))) conflict();
}

// Resolve the saved action identities, then map only their complete occurrences.
// The whole project remains available as evidence, including gaps and other tracks.
export function analyzerSelection(project: EditProject, direction: string, sources: Sources) {
  if (!selectedAnalyzerDirection(project, direction)) return;
  const handoff = eligibleAnalyzerOptimization(project.analyzerOptimization, sources.assets);
  const selection = handoff?.selection;
  if (!handoff || !selection?.recordId || selection.platform !== project.platform ||
      !Array.isArray(selection.actions) || !selection.actions.length ||
      new Set(selection.actions.map(a => a.id)).size !== selection.actions.length ||
      !Number.isFinite(project.duration) || project.duration <= 0) conflict();
  const source = sources.assets.find(a => a.id === handoff.assetId);
  const reports = sources.analyzerReports?.filter(r =>
    r.assetId === handoff.assetId && r.platform === selection.platform);
  const report = reports?.length === 1 ? reports[0] : undefined;
  if (!source || source.kind !== "video" || source.status !== "ready" ||
      source.duration !== handoff.sourceDuration || !Number.isFinite(source.duration) ||
      !report || report.duration !== handoff.sourceDuration ||
      report.result.provenance?.operation !== "video-analysis" ||
      report.result.provenance.recordId !== selection.recordId) conflict();
  const actions = selection.actions.map(row => {
    const matches = report.result.recommendations?.filter(r => r.id === row.id);
    const action = matches?.length === 1 ? matches[0] : undefined;
    if (!action || action.label !== row.label || action.action !== row.action ||
        action.start !== row.start || action.end !== row.end ||
        !(0 <= row.start && row.start < row.end && row.end <= handoff.sourceDuration)) conflict();
    return action;
  });
  // The saved Retry may outlive a different selection on the same footage.
  // Compare exact lines from the original writer, including condensed briefs.
  // No timing or proposal text is inferred from an editable request.
  if (![false, true].some(compact => {
    const block = analyzerActionLines(actions, true, compact).join("\n\n");
    const has = (text: string) => {
      const start = text.indexOf(block);
      if (start < 0) return false;
      const tail = text.slice(start + block.length);
      return !/^\s*(HIGH|MEDIUM|LOW) \d/i.test(tail);
    };
    return has(handoff.brief) && has(direction);
  })) conflict();
  const clips = effectiveTimelineClips(project).filter(c =>
    c.assetId === source.id && c.track === "video" && isPrimaryFootage(c));
  const windows = actions.map(row => {
    const occurrences = clips.filter(c => c.inPoint < row.end && row.start < c.outPoint);
    if (occurrences.length !== 1) conflict();
    const clip = occurrences[0], speed = clip.speed ?? 1;
    if (clip.locked || clip.hidden || clip.shotTransition || !clip.id ||
        ![clip.start, clip.duration, clip.inPoint, clip.outPoint, speed].every(Number.isFinite) ||
        speed < 0.25 || speed > 4 || clip.inPoint < 0 || clip.start < 0 || clip.duration <= 0 ||
        clip.outPoint > handoff.sourceDuration || clip.start + clip.duration > project.duration + 1e-6 ||
        Math.abs(clip.inPoint + clip.duration * speed - clip.outPoint) > 1e-6 ||
        row.start < clip.inPoint || row.end > clip.outPoint) conflict();
    const at = (time: number) => clip.start + (time - clip.inPoint) / speed;
    return { actionId: row.id, clipId: clip.id, start: at(row.start), end: at(row.end) };
  });
  return { project, source, windows };
}

export type AnalyzerSelection = NonNullable<ReturnType<typeof analyzerSelection>>;

export function assertAnalyzerOperations(scope: AnalyzerSelection, changes: readonly EditOperation[], treatment?: unknown) {
  if (treatment) conflict();
  changes.forEach((op, index) => {
    if (!Number.isFinite(op.start) || !Number.isFinite(op.end) || !Array.isArray(op.targetClipIds))
      conflict(index, op.type);
    const edit = op.type === "style" || op.type === "audio";
    const p = op.parameters;
    // Each change must fit one exact action. An overlap is no authority to
    // bridge across two actions. A ripple, transition or existing-layer edit
    // can affect unselected content even if the operation's times fit.
    const window = scope.windows.find(w => w.start <= op.start && op.start < op.end && op.end <= w.end &&
      op.targetClipIds.every(id => id === w.clipId) && (!p?.sourceClipId || p.sourceClipId === w.clipId));
    if (!window || (edit && op.targetClipIds.length !== 1) ||
        (!edit && !["caption", "graphic", "sound", "broll"].includes(op.type)) ||
        p?.graphicMode === "update" || p?.replacementCue || p?.answerCue ||
        (op.type === "broll" && !p?.assetId)) conflict(index, op.type);
    if (!edit) return;
    const c = scope.project.clips.find(clip => clip.id === window.clipId)!;
    if (c.linkId || c.groupId || c.visual || c.audioMix || c.fadeIn || c.fadeOut ||
        scope.project.transcript.some(row => [op.start, op.end].some(t => row.start < t && t < row.end)))
      conflict(index, op.type);
  });
}

// A local split may change clip IDs underneath a cue. Its words and clocks
// outside the requested intervals must survive every saved intermediate step.
export function assertAnalyzerResult(scope: AnalyzerSelection, next: EditProject) {
  const base = scope.project;
  const globals = (p: EditProject) => [p.duration, p.aspectRatio, p.frameRate, p.trackSettings,
    p.captionStyle, p.captionAppearance, p.transcript.filter(t =>
      !scope.windows.some(w => w.start <= t.start && t.end <= w.end))
      .map(cue => ({ ...cue, sourceClipId: undefined }))];
  const independent = base.clips.filter(c => !scope.windows.some(w => w.clipId === c.id));
  if (!same(globals(base), globals(next)) ||
      independent.some(c => !same(c, next.clips.find(n => n.id === c.id)))) conflict();
  // Verify original media, playback clock and appearance in every unselected
  // span of the edited source. Ignore only split identities and neutral fades.
  const state = ({ fadeIn = 0, fadeOut = 0, ...c }: EditProject["clips"][number]) => ({
    ...c, id: undefined, start: undefined, duration: undefined, inPoint: undefined,
    outPoint: undefined, fadeIn, fadeOut,
  });
  const sourceAt = (c: EditProject["clips"][number], t: number) => c.inPoint + (t - c.start) * (c.speed ?? 1);
  for (const clip of base.clips) {
    const ranges = scope.windows.filter(w => w.clipId === clip.id).sort((a, b) => a.start - b.start);
    if (!ranges.length) continue;
    const pieces = next.clips.filter(c => c.assetId === clip.assetId && isPrimaryFootage(c));
    let left = clip.start;
    for (const window of [...ranges, { start: clip.start + clip.duration, end: Infinity }]) {
      if (left < window.start) {
        const kept = pieces.find(c => c.start <= left && c.start + c.duration >= window.start - 1e-8);
        if (!kept || !same(state(clip), state(kept)) ||
            Math.abs(sourceAt(clip, left) - sourceAt(kept, left)) > 1e-8) conflict();
      }
      left = Math.max(left, window.end);
    }
  }
}
