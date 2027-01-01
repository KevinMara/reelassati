import type { EditOperation, EditProject, WorkspaceDocument } from "./workspace";
import { analyzerActionLines, analyzerExperiment, eligibleAnalyzerOptimization } from "./analyzer-report";
import { normalizeVideoInsights, scoreVideoInsights } from "./video-analysis";
import { EditPlanValidationError } from "./edit-plan-validation";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";

type Sources = Pick<WorkspaceDocument, "assets" | "analyzerReports">;
const manual = "This change needs an explicit timeline decision.";
function conflict(index?: number, type?: EditOperation["type"]): never {
  throw new EditPlanValidationError("selection_conflict", manual, index, type);
}

// Recognize even a partially saved row so a damaged Retry fails closed.
// These markers never provide times, instructions or selection authority.
const selectedKey = /"analyzerSelection"\s*:/;
const testHeading = /^EDITORIAL TEST\b/i;
const priority = /^(?:HIGH|MEDIUM|LOW)\s+\d/i;
const timedRow = /(?:^|\s)\d[\d.]*[–-]\d[\d.]*s\s*\{\s*"(?:action|observation)"\s*:/i;
const broadHeading = /^\s*PRIORITIZED EDITORIAL ACTIONS:/im;
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function actionRows(text: string) {
  return text.split(/\r\n?|\n/).map(line => line.trim())
    .filter(line => testHeading.test(line) || priority.test(line) || timedRow.test(line) || selectedKey.test(line));
}

export function selectedAnalyzerDirection(project: EditProject, direction: string) {
  const text = direction.trim();
  if (!text) return false;
  const handoff = project.analyzerOptimization;
  const brief = typeof handoff?.brief === "string" ? handoff.brief : "";
  if (selectedKey.test(text) || /^\s*SELECTED\s+EDITORIAL\s+ACTIONS\b/im.test(text)) return true;
  // Keep old unsigned test handoffs out of broad Auto-edit, even on Retry.
  const testing = /^\s*EDITORIAL TEST\b/im.test(brief);
  if (/^\s*EDITORIAL TEST\b[^\r\n]*\(source time\)/im.test(text) ||
      ((testing || handoff?.experiment) && /^\s*EDITORIAL TEST\b/im.test(text))) return true;
  if ((handoff?.selection || handoff?.experiment || testing) && (text === brief.trim() ||
      /^\s*(?:analyzer\s+optimization\s+brief\b|(?:Exact source ID|SOURCE CONTEXT ONLY):)/im.test(text))) return true;
  if (/Goal:\s*apply ONLY the specified editorial test or selected actions/i.test(text) &&
      !/^\s*EDITORIAL TEST\b/im.test(text)) return true;
  // Legacy selected and broad Optimize rows shared one format. Preserve broad
  // reviews, including a renamed heading on a known unselected handoff.
  const rows = actionRows(text);
  if (!handoff?.selection && (broadHeading.test(text) ||
      (broadHeading.test(brief) && same(rows, actionRows(brief))))) return false;
  return rows.some(row => timedRow.test(row) || /^(?:HIGH|MEDIUM|LOW)\s+\d+[.–-]/i.test(row) ||
    Boolean(handoff?.selection && brief.includes(row)));
}

export function assertAnalyzerPreparation(original: EditProject, working?: EditProject) {
  const inputs = (p: EditProject) => [p.id, p.platform, p.analyzerOptimization, p.clips, p.trackSettings,
    p.duration, p.aspectRatio, p.frameRate, p.transcript, p.captionStyle, p.captionAppearance];
  if (!working || !same(inputs(original), inputs(working))) conflict();
}

// Resolve the saved action identities, then map only their complete occurrences.
// The whole project remains available as evidence, including gaps and other tracks.
export function analyzerSelection(project: EditProject, direction: string, sources: Sources, command?: string) {
  const selected = selectedAnalyzerDirection(project, direction);
  // A partial request can lose its editable direction while the compiled
  // command still asks for selected edits. Neither copy may widen the other.
  if (command && selectedAnalyzerDirection(project, command) &&
      (!selected || !same(actionRows(command), actionRows(direction)))) conflict();
  if (!selected) return;
  const handoff = eligibleAnalyzerOptimization(project.analyzerOptimization, sources.assets);
  const selection = handoff?.selection;
  const experiment = handoff?.experiment;
  const binding = selection ?? experiment;
  if (!handoff || (selection && experiment) || !binding?.recordId || binding.platform !== project.platform ||
      !Number.isFinite(project.duration) || project.duration <= 0) conflict();
  const source = sources.assets.find(a => a.id === handoff.assetId);
  const reports = sources.analyzerReports?.filter(r =>
    r.assetId === handoff.assetId && r.platform === binding.platform);
  const report = reports?.length === 1 ? reports[0] : undefined;
  if (!source || source.kind !== "video" || source.status !== "ready" ||
      source.duration !== handoff.sourceDuration || !Number.isFinite(source.duration) ||
      !report || report.duration !== handoff.sourceDuration ||
      report.result.provenance?.operation !== "video-analysis" ||
      report.result.provenance.recordId !== binding.recordId) conflict();
  const saved = actionRows(handoff.brief);
  if (!same(saved, actionRows(direction))) conflict();
  const origin = {
    assetId: handoff.assetId, duration: handoff.sourceDuration,
    platform: binding.platform, reportRecordId: binding.recordId,
  };
  if (experiment) {
    const rows = normalizeVideoInsights(report.result.insights, report.duration);
    const test = analyzerExperiment(origin, experiment.kind, rows);
    if (!test || scoreVideoInsights(rows, report.duration).status !== "complete" ||
        !same(saved, [test.line])) conflict();
    return mapWindows(project, source, handoff.sourceDuration, [
      { id: `test:${experiment.kind}`, start: test.row.start, end: test.row.end },
    ]);
  }
  if (!selection || !Array.isArray(selection.actions) || !selection.actions.length ||
      selection.actions.some(a => !a?.id) ||
      new Set(selection.actions.map(a => a.id)).size !== selection.actions.length) conflict();
  const actions = selection.actions.map(row => {
    const matches = report.result.recommendations?.filter(r => r.id === row.id);
    const action = matches?.length === 1 ? matches[0] : undefined;
    if (!action || action.label !== row.label || action.action !== row.action ||
        action.start !== row.start || action.end !== row.end ||
        !(0 <= row.start && row.start < row.end && row.end <= handoff.sourceDuration)) conflict();
    return action;
  });
  // Compare every row in both directions. A translated heading is harmless,
  // but no prefix, duplicate, reordered, rewritten or stale subset can pass.
  // Only a previously saved unkeyed handoff can use the legacy wire format.
  const keyed = selectedKey.test(handoff.brief);
  if (![false, true].some(compact =>
    same(saved, analyzerActionLines(actions, true, compact, keyed ? origin : undefined).slice(1))
  )) conflict();
  return mapWindows(project, source, handoff.sourceDuration, actions);
}

function mapWindows(
  project: EditProject, source: Sources["assets"][number], duration: number,
  actions: { id: string; start: number; end: number }[]
) {
  const clips = effectiveTimelineClips(project).filter(c =>
    c.assetId === source.id && c.track === "video" && isPrimaryFootage(c));
  const windows = actions.map(row => {
    const occurrences = clips.filter(c => c.inPoint < row.end && row.start < c.outPoint);
    if (occurrences.length !== 1) conflict();
    const clip = occurrences[0], speed = clip.speed ?? 1;
    if (clip.locked || clip.hidden || clip.shotTransition || !clip.id ||
        ![clip.start, clip.duration, clip.inPoint, clip.outPoint, speed].every(Number.isFinite) ||
        speed < 0.25 || speed > 4 || clip.inPoint < 0 || clip.start < 0 || clip.duration <= 0 ||
        clip.outPoint > duration || clip.start + clip.duration > project.duration + 1e-6 ||
        Math.abs(clip.inPoint + clip.duration * speed - clip.outPoint) > 1e-6 ||
        row.start < clip.inPoint || row.end > clip.outPoint) conflict();
    const at = (time: number) => clip.start + (time - clip.inPoint) / speed;
    return { actionId: row.id, clipId: clip.id, start: at(row.start), end: at(row.end) };
  });
  return { project, source, windows };
}

export type AnalyzerSelection = NonNullable<ReturnType<typeof analyzerSelection>>;

// Recognize only standalone wording assignments in the verified action field.
// A label, observation, quoted example or unrelated context grants no authority.
// Leave mixed requests and unknown languages to the ordinary interval checks.
function buttonWordingOnly(action: string) {
  const text = action.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim()
    .replace(/ \((?:es\.|e\.g\.|for example) ["'“‘«][^()]{1,90}["'”’»]\)/u, "")
    .replace(/[.!]$/u, "");
  const it = /^(?:riformula(?:re)?|riscrivi|riscrivere) (?:solo )?(?:(?:il testo|la dicitura|l['’]etichetta) del |il )(?:pulsante|bottone)(?: cta| finale)?/u;
  const en = /^(?:rewrite|reword|rephrase) (?:only )?(?:the )?(?:(?:text|wording|label) (?:of|on) the )?(?:cta |final )?button(?: label| text| wording| copy)?/u;
  if (it.test(text))
    return /^(?: o (?:riprendere|usare) (?:la dicitura|le parole) del video)?(?: per (?:chiarezza|coerenza(?: semantica)?))?$/u.test(text.replace(it, ""));
  return en.test(text) &&
    /^(?: or (?:reuse|use) the (?:original |video )?wording)?(?: for (?:clarity|consistency))?$/u.test(text.replace(en, ""));
}

export function buttonWordingActions(project: EditProject) {
  const actions = project.analyzerOptimization?.selection?.actions;
  return Array.isArray(actions) ? actions.filter(a =>
    a?.id && typeof a.action === "string" && buttonWordingOnly(a.action)) : [];
}

export function assertAnalyzerOperations(scope: AnalyzerSelection, changes: readonly EditOperation[], treatment?: unknown) {
  if (treatment) conflict();
  const wording = new Set(buttonWordingActions(scope.project).map(a => a.id));
  changes.forEach((op, index) => {
    if (!Number.isFinite(op.start) || !Number.isFinite(op.end) || !Array.isArray(op.targetClipIds))
      conflict(index, op.type);
    const edit = op.type === "style" || op.type === "audio";
    const p = op.parameters;
    // A numeric adjustment or a blank shape cannot rewrite a button. Copy,
    // support, visibility and overlap still need their own independent checks.
    const graphic = p?.graphic;
    const label = op.type === "graphic" && graphic && !graphic.native &&
      (graphic.kind === "text" || graphic.kind === "callout") && graphic.text?.trim() && !graphic.secondaryText?.trim();
    // Each change must fit one exact action. An overlap is no authority to
    // bridge across two actions. A ripple, transition or existing-layer edit
    // can affect unselected content even if the operation's times fit.
    const window = scope.windows.find(w => w.start <= op.start && op.start < op.end && op.end <= w.end &&
      (!wording.has(w.actionId) || label) && op.targetClipIds.every(id => id === w.clipId) && (!p?.sourceClipId || p.sourceClipId === w.clipId));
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
