import type { EditOperation, EditProject } from "./workspace";
import { delegatesEditChoices } from "./automatic-direction";
import { catalogAttackFrame, catalogSoundPeakSeconds, editorAudioCatalog } from "./editor-audio-catalog";
import { fullSoundSpan } from "./picture-beats";
import type { SharedMediaCatalogItem } from "./shared-media-catalog";

const number = /^\d{1,3}$/;
const strike = /\b(?:strikethrough|strike[- ]?through|cross(?:ed|es|ing)? out|barrat[oaie]|tachad[oa]s?|durchgestrichen)\b/iu;
const confirm = /\b(?:confirm(?:s|ation|ed|ing)?|reveal(?:s|ed)?|correct(?:ed|ion)?|conferm[ao]|conferma|confirmaci[oó]n)\b/iu;
const mentions = (s: string, value: string) => s.split(/[^\p{L}\d]+/u).includes(value);

/** Only a crossed-out number and its replacement, described independently
 * in the source review. No extra labels, coordinates or instructions accepted. */
export function numberChanges(p: EditProject) {
  const id = p.clips[0]?.assetId;
  if (!id || p.clips.length > 8 || p.transcript.length || p.editStyleTemplate ||
      p.analyzerOptimization || p.referenceStyleBrief?.trim() || p.storyBeats?.length ||
      p.clips.some(c => c.assetId !== id || c.track !== "video" || c.locked || c.hidden ||
        c.graphic || c.audioMix || c.transitionHandle || c.shotTransition || c.muted ||
        c.linkId || c.groupId || c.visual || (c.speed ?? 1) !== 1)) return [];
  const review = p.sourceReviews?.find(r => r.assetId === id);
  const view = review?.visualProtection;
  if (!view || view.coverage !== "complete" || !view.sourceDuration || !review?.observations?.length) return [];
  const matches = view.regions.flatMap(region => {
    if (region.kind !== "text" || region.confidence < .85 ||
        region.rect.width * region.rect.height > .20) return [];
    const labels = view.observedText.filter(t => t.regionId === region.id);
    const rows = labels.filter(t => number.test(t.text)).sort((a,b) => a.start-b.start);
    const [old, next] = rows;
    if (rows.length !== 2 || old.text === next.text || old.confidence < .85 ||
        next.confidence < .85 || Math.abs(old.end-next.start) > .001) return [];
    const notes = review.observations!.filter(o => o.start > old.start &&
      o.start + 1.3 <= next.start && mentions(o.visualEvidence, old.text) && strike.test(o.visualEvidence));
    if (notes.length !== 1 || !old.id || !next.id || old.id === next.id) return [];
    const at = notes[0].start;
    const clips = p.clips.filter(c => c.inPoint <= at-.65 && next.start+.65 <= c.outPoint);
    if (clips.length !== 1 || labels.some(t => t !== old && t !== next &&
          t.start < next.start+.65 && t.end > at-.65 &&
          !(t.start <= at-.65 && t.end >= next.start+.65)) ||
        at-.65 < Math.max(old.start,region.start) ||
        next.start+.65 > Math.min(next.end,region.end) ||
        !view.reviewedRanges.some(r => r.start <= at-.65 && r.end >= next.start+.65)) return [];
    const common = { clip: clips[0], rect:region.rect };
    return [{ ...common, text:{ ...old, start:at }, state:"strike" as const },
      { ...common, text:next, state:"replace" as const }];
  });
  return matches.length === 2 ? matches : [];
}

function measuredCorrection(project: EditProject, measurements: unknown, request: unknown) {
  if (!delegatesEditChoices(request) || !Array.isArray(measurements) || measurements.length > 120)
    return [];
  const fps = project.frameRate ?? 30;
  if (!(fps >= 20 && fps <= 60)) return [];
  const events = numberChanges(project).flatMap(({clip,text,state}) => {
    const rows = measurements.filter(m => m?.clipId === clip.id && m.textId === text.id && m.state === state);
    const m = rows[0];
    if (rows.length !== 1 || !Number.isFinite(m.sourceTime) || !Number.isFinite(m.quietUntil) ||
        Math.abs(text.start - m.sourceTime) > .5 || m.quietUntil > clip.outPoint ||
        m.quietUntil < m.sourceTime || m.quietUntil - m.sourceTime > 1.001) return [];
    const at = clip.start + m.sourceTime - clip.inPoint;
    const onset = Math.ceil(at * fps - 1e-6) / fps;
    return [{clip,text,state,at,onset,quietUntil:clip.start + m.quietUntil - clip.inPoint}];
  });
  return events.length === 2 && events[1].at - events[0].at >= 1.3 ? events : [];
}

/** Give this choice to the planner before it declares any required steps.
 * Removing planned sounds later would break the saved operation references. */
export function correctionSoundDirection(project: EditProject, measurements: unknown, request: unknown) {
  const [, replacement] = measuredCorrection(project, measurements, request);
  if (!replacement) return "";
  return "The board crosses out a number before giving its replacement. Let the original audio or ambience carry the strike. Even for an interface, keep check, checkpoint, completion and award chimes off the rejected value. Use a neutral tick only for separately observed physical contact. If a cue helps the confirmation, name the confirmed number " +
    replacement.text.text + " and the confirmation in its reason. Preserve explicit sound instructions.";
}

/** Full delegated Build only, before signing. Keep explicit starts, speech and
 * linked cues, direct instructions and every other sound untouched. */
export function alignNumberSounds(
  ops: EditOperation[], project: EditProject, measurements: unknown, raw: unknown,
  request: unknown, catalog: readonly SharedMediaCatalogItem[]
) {
  if (!Array.isArray(raw) || raw.length !== ops.length ||
      ops.some(o => o.type !== "sound" || !Number.isFinite(o.start) ||
        !Number.isFinite(o.end) || o.end <= o.start)) return ops;
  const events = measuredCorrection(project, measurements, request);
  if (!events.length) return ops;
  const proposed = ops.map((op,i) => {
    const cue = raw[i]?.cue, pars = op.parameters;
    if (!pars || pars.sourceIn || pars.syncGraphicLabel || pars.syncGraphicSourceTime != null ||
        (cue != null && (!cue.sceneId || cue.align !== "peak" || cue.speechId != null ||
          cue.wordIndex != null || cue.edge !== "start"))) return;
    const s = editorAudioCatalog.find(v => "catalog:" + v.id === pars.assetId);
    if (!s || s.type !== "sfx" || s.duration > .70 || !fullSoundSpan(op.end-op.start,s.duration)) return;
    const attack = catalogAttackFrame(s), peak = catalogSoundPeakSeconds(s);
    if (attack == null || attack > 480 || peak < .08 || peak > .4) return;
    const words = op.label + " " + op.reason;
    const match = events.filter(e => op.targetClipIds?.length === 1 && op.targetClipIds[0] === e.clip.id &&
      mentions(words,e.text.text) && (e.state === "strike" ? strike : confirm).test(words) &&
      Math.abs(e.at-(op.start+peak)) <= .5);
    if (match.length !== 1) return;
    const e = match[0], start = Math.round(e.onset*1e6)/1e6;
    const end = Math.round((start+s.duration)*1e6)/1e6;
    if (start - op.start < .035 || start - op.start > .5 ||
        end + .01 > e.quietUntil || end > project.duration) return;
    const conflict = ops.some(o => {
      if (o === op || o.end <= op.start || o.start >= end) return false;
      const p = o.parameters;
      const bed = catalog.find(a => "shared:" + a.id === p?.assetId && a.kind === "audio");
      return !(bed && bed.duration >= o.end-o.start && o.start <= op.start-.5 && o.end >= end+.5 &&
        o.end-o.start >= 3 && (p?.volume ?? 1) <= .15 &&
        /\b(?:ambient|ambience|ambiance|atmosphere|room tone)\b/i.test(o.label+" "+o.reason));
    });
    if (!conflict) return { ...op, start, end };
  });
  return ops.map((o,i) => {
    const next = proposed[i];
    return next && !proposed.some((other,j) => i !== j && other && other.start < next.end && next.start < other.end)
      ? next : o;
  });
}
