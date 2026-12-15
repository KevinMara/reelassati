import { assertNoShotTransition } from "./adjacent-transition";
import { assertLinkedEditTargets, normalizeClipGroups } from "./clip-groups";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { EditOperation, EditProject, TimelineClip } from "./workspace";

export type GradeOnlyRange = { start: number; end: number };
export const gradeCorrectionPrefix = /^(?:correzione|correction)\s*[:,–—-]\s*/iu;

const reject = (): never => {
  throw new Error("Cannot isolate this color grade. Choose one exact range of unlocked footage.");
};

// Match a standalone request, never a keyword somewhere in a longer brief.
const only = /^(?:only|just|solo|soltanto|esclusivamente|unicamente)\s+/;
const preserve = /(?:change nothing else|(?:keep|leave) (?:(?:everything|all) else|the rest) (?:as is|unchanged|the same|alone|untouched|intact)|preserve (?:(?:everything|all) else|the rest)|(?:don't|do not) (?:change|touch) anything else|no other (?:changes|edits)|nothing else|(?:lascia|mantieni) (?:invariato |intatto )?(?:tutto )?il resto(?: invariato| intatto| com'è)?|non (?:toccare|cambiare|modificare) (?:altro|nient'altro|null'altro|il resto)|nient'altro|senza (?:altre modifiche|cambiare altro|modificare altro))/;
const grade = /^(?:(?:apply |do |fai |applica |adjust )?(?:(?:the|la|il|una) )?(?:(?:colou?r[ -])?(?:grade|grading)|colou?r[ -]correct(?:ion)?|correzione (?:del )?colore|colore)|correggi (?:il colore|i colori))\b[\s:]+/;
const units = /(?:seconds?|secs?|second[oi]|s)/;
const clock = /(?:\d{1,2}:)?\d{1,5}(?:[.,]\d{1,6})?/;
const point = new RegExp("(?:" + units.source + " )?(" + clock.source + ") *(?:" + units.source + ")?");
const interval = new RegExp("^(?:(?:from|between|da|dal|dai|tra|fra) )?" + point.source +
  " *(?:[-–—]|\\b(?:to|through|until|and|a|al|ai|fino a|fino al|e)\\b) *" + point.source + "$");

function seconds(value: string) {
  const values = value.replace(",", ".").split(":").map(Number);
  if (values.length === 1) return values[0];
  if (values[1] >= 60) reject();
  return values[0] * 60 + values[1];
}

/** No match for mixed, denied or open briefs. A clearly restrictive but
 * unusable time range is an error, never permission for a complete edit. */
export function parseGradeOnlyRequest(request: unknown): GradeOnlyRange | undefined {
  if (typeof request !== "string") return;
  const normalized = request.toLowerCase().replace(/’/g, "'").trim().replace(/\s+/g, " ")
    .replace(gradeCorrectionPrefix, "")
    .replace(/^(?:please|per favore)[, ]+/, "").replace(/[.! ]+$/, "");
  const core = normalized
    .replace(new RegExp("^" + preserve.source + "[,.;: ]+(?:(?:and|e) )?"), "")
    .replace(new RegExp("[,.;: ]+(?:(?:and|e) )?" + preserve.source + "$"), "");
  const text = core.replace(only, "").replace(/^(correggi|fai|applica) (?:solo|soltanto) /, "$1 ");
  if (!grade.test(text)) return;
  const rest = text.replace(grade, "").replace(/^(?:the )?(?:video|footage|clip) /, "");
  const times = rest.replace(only, "").replace(/ (?:only|solo|soltanto)$/, "")
    .replace(/^(seconds?|secondi) (?:only|solo) /, "$1 ");
  if (text === core && core === normalized && times === rest) return;
  const match = interval.exec(times);
  if (/\b(?:and|e)\b/.test(times) && match && !/^(?:between|tra|fra) /.test(times)) reject();
  if (!match) {
    if (!times || /^[\d:.,;\s–—-]+$/.test(times.replace(/\b(?:s|secs?|seconds?|second[oi]|from|to|through|between|and|da|a|dal|al|tra|e|or|o)\b/g, ""))) reject();
    return;
  }
  const start = seconds(match[1]), end = seconds(match[2]);
  if (!(start >= 0 && start < end && end <= 86400)) reject();
  return { start, end };
}

const limits = {
  exposure: [-2, 2], temperature: [-1, 1], tint: [-1, 1], highlights: [-1, 1],
  shadows: [-1, 1], whites: [-1, 1], blacks: [-1, 1], brightness: [-0.5, 0.5],
  contrast: [0.5, 2], saturation: [0, 3],
} as const;
type Control = keyof typeof limits;

export function isNumericGrade(parameters: EditOperation["parameters"]) {
  if (!parameters || Array.isArray(parameters) || typeof parameters !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(parameters))) return false;
  const entries = Object.entries(parameters);
  return entries.length > 0 && entries.every(([key, value]) => {
    if (!Object.hasOwn(limits, key) || typeof value !== "number" || !Number.isFinite(value)) return false;
    const [min, max] = limits[key as Control];
    return value >= min && value <= max;
  });
}

function picture(clip: TimelineClip) {
  return !clip.hidden && !clip.graphic && (clip.track === "video" || clip.track === "overlay");
}

function safeSplit(clip: TimelineClip, { start, end }: GradeOnlyRange) {
  const left = start - clip.start, right = clip.start + clip.duration - end;
  if (left <= 0 && right <= 0) return;
  const visual = clip.visual;
  if ((left > 0 && (left < (clip.fadeIn ?? 0) || clip.duration - left < (clip.fadeOut ?? 0))) ||
      (right > 0 && (right < (clip.fadeOut ?? 0) || clip.duration - right < (clip.fadeIn ?? 0))) ||
      (visual && (visual.keyframes?.length || visual.entrance?.kind !== "none" || visual.exit?.kind !== "none") &&
        (clip.visualStart == null || clip.visualDuration == null))) reject();
}

/** Require a continuous unambiguous picture. A local split of a linked
 * recording must include every AV peer, solely to preserve the link. */
export function gradeOnlyTargets(project: EditProject, range: GradeOnlyRange): string[] {
  const { start, end } = range;
  if (![start, end, project.duration].every(Number.isFinite) || start < 0 ||
      start >= end || end > project.duration || normalizeClipGroups(project) !== project) reject();
  const ids = new Set(project.clips.map(c => c.id));
  if (ids.size !== project.clips.length || [...ids].some(id => !id?.trim())) reject();
  const clips = effectiveTimelineClips(project);
  const pictures = clips.filter(c => picture(c) && c.start < end && c.start + c.duration > start)
    .sort((a, b) => a.start - b.start);
  const targets = new Set<string>();
  let cursor = start;
  for (const c of pictures) {
    const finish = c.start + c.duration;
    if (c.locked || c.transitionHandle || !c.assetId || !Number.isFinite(finish) || !(c.duration > 0) ||
        c.start < 0 || !Number.isFinite(c.inPoint) || !Number.isFinite(c.outPoint) ||
        !(c.inPoint >= 0 && c.outPoint > c.inPoint && (c.speed ?? 1) >= 0.25 && (c.speed ?? 1) <= 4) ||
        Math.abs((c.outPoint - c.inPoint) / (c.speed ?? 1) - c.duration) > 0.001 ||
        Math.abs(Math.max(start, c.start) - cursor) > 1e-8) reject();
    targets.add(c.id);
    cursor = Math.min(end, finish);
    safeSplit(c, range);
    // projectSplitCaptions would fragment a cue across the new boundary.
    if ([start, end].some(t => c.start < t && t < finish &&
        project.transcript.some(row => row.start < t && t < row.end))) reject();
    if (c.linkId && (start > c.start || end < finish)) {
      for (const peer of clips.filter(p => p.linkId === c.linkId && p.id !== c.id)) {
        if (peer.track !== "audio" || peer.locked || !peer.assetId) reject();
        safeSplit(peer, range);
        targets.add(peer.id);
      }
    }
  }
  if (cursor !== end) reject();
  assertNoShotTransition(project, [...targets]);
  return [...targets];
}

export function assertGradeOnlyProject(project: EditProject, range: GradeOnlyRange): void {
  gradeOnlyTargets(project, range);
}

/** Require the complete interval once, across one or more original shots.
 * Never clip a broad proposal or silently discard part of a mixed one. */
export function assertGradeOnlyPlan(
  project: EditProject, range: GradeOnlyRange, operations: readonly EditOperation[]
): void {
  const missing = new Set(gradeOnlyTargets(project, range));
  const ids = new Set([...project.clips, ...(project.proposedChanges ?? [])].map(c => c.id));
  for (const op of operations) {
    if (!op || !Number.isFinite(op.start) || !Number.isFinite(op.end) || op.type !== "style" || op.status !== "proposed" ||
        typeof op.id !== "string" || !op.id.trim() || ids.has(op.id) ||
        !isNumericGrade(op.parameters) || !Array.isArray(op.targetClipIds) ||
        !op.targetClipIds.length || !(op.start >= range.start && op.end <= range.end && op.start < op.end)) reject();
    ids.add(op.id);
    assertLinkedEditTargets(project, op);
    let first = Infinity, last = -Infinity;
    for (const id of op.targetClipIds) {
      if (!missing.delete(id)) reject();
      const clip = project.clips.find(c => c.id === id)!;
      const start = Math.max(clip.start, range.start), end = Math.min(clip.start + clip.duration, range.end);
      first = Math.min(first, start);
      last = Math.max(last, end);
      if (op.start > start || op.end < end) reject();
      if (clip.track !== "audio" && !Object.entries(op.parameters!).some(([key, value]) =>
        value !== (clip[key as Control] ?? (key === "contrast" || key === "saturation" ? 1 : 0)))) reject();
      if ((start > clip.start && ids.has(id + "-" + op.id + "-before")) ||
          (end < clip.start + clip.duration && ids.has(id + "-" + op.id + "-after"))) reject();
    }
    if (op.start !== first || op.end !== last) reject();
  }
  if (missing.size) reject();
}
