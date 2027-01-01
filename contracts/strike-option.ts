import type { EditOperation, EditProject } from "./workspace";
import { directSoundReference } from "./reference-brief";
import { numberChanges } from "./number-state";
import { graphicFrameBoundary } from "./motion-graphics";
import type { SourceEvidence } from "./edit-decision-evidence";
import { delegatesEditChoices } from "./automatic-direction";
import { catalogAttackFrame, catalogSoundPeakSeconds, editorAudioCatalog } from "./editor-audio-catalog";

const together = (a: number, b: number) => Math.abs(a - b) < .001;
const mentions = (s: string, value: string) => s.split(/[^\p{L}\d]+/u).includes(value);
// Search hints only. Use Unicode boundaries for accented and non-Latin
// words. Every language still needs the two matching OCR and ink states.
const strokeWords = [
  /strikethrough|strike[- ]?(?:through)?|cross(?:ed|es|ing)? out|red (?:line|bar|stroke)/,
  /barrat[oaie]|(?:barra|linea|riga) rossa|tachad[oa]s?|(?:línea|barra) roja/,
  /barrée?s?|rayée?s?|(?:trait|barre|ligne) rouge|riscad[oa]s?|linha vermelha/,
  /durchgestrichen|rote[rn]? (?:linie|strich)|doorgestreept|rode streep/,
  /przekreślon[aye]|czerwona linia|tăiat[ăe]?|linie roșie/,
  /зач[её]ркнут[аоы]?|красная линия|закреслен[аеио]|червона лінія/,
];
const stroke = new RegExp(
  "(?:^|[^\\p{L}\\p{M}\\p{N}_])(?:" + strokeWords.map(re => re.source).join("|") +
  ")(?![\\p{L}\\p{M}\\p{N}_])", "iu"
);
function observedStroke(note: string) {
  const text = note.normalize("NFC");
  const hit = stroke.exec(text);
  return hit && !/(?:^|[^\p{L}])(?:no|not|non|sin|sans|pas(?: de)?|aucun[e]?|não|sem|nicht|kein[e]?|geen|niet|nie|nu|не)$/iu
    .test(text.slice(0,hit.index).trimEnd());
}

/** A reference can inform the role, never supply the target clock. Preserve
 * the existing clean-board treatment when its stricter criteria apply. */
export function strikeTargets(p: EditProject) {
  const [clip] = p.clips;
  if (p.clips.length !== 1 || !clip.assetId || clip.track !== "video" ||
      clip.locked || clip.hidden || clip.muted || clip.graphic || clip.audioMix ||
      clip.groupId || clip.linkId || clip.graphicCue || clip.shotTransition || clip.transitionHandle ||
      clip.fit === "cover" || clip.visual || clip.colorLut || (clip.speed ?? 1) !== 1 || (clip.volume ?? 1) !== 1 ||
      clip.fadeIn || clip.fadeOut || clip.brightness || clip.exposure ||
      (clip.contrast ?? 1) !== 1 || (clip.saturation ?? 1) !== 1 ||
      p.trackSettings?.some(s => s.soloPicture || s.soloSound || (s.gain ?? 1) !== 1) ||
      !together(clip.outPoint - clip.inPoint, clip.duration) ||
      !together(clip.start + clip.duration, p.duration) ||
      p.analyzerOptimization || p.storyBeats?.length) return [];
  const style = p.editStyleTemplate, brief = p.referenceStyleBrief;
  if (style) {
    if (style.source !== "edit" || !style.blueprint || brief?.trim() ||
        style.examples?.some(e => e.feedbackNotes?.trim())) return [];
  } else if (brief?.trim()) {
    const reference = directSoundReference(brief);
    if (!reference || reference === clip.assetId) return [];
  } else if (numberChanges(p).length) return [];
  const reviews = p.sourceReviews?.filter(r => r.assetId === clip.assetId);
  const review = reviews?.[0], view = review?.visualProtection;
  if (reviews?.length !== 1 || !review?.reviewedAt || !review.observations?.length ||
      !view?.sourceDuration || view.coverage !== "complete" || clip.outPoint > view.sourceDuration + .001) return [];
  const nums = view.observedText.filter(t => /^\d{1,3}$/.test(t.text))
    .sort((a,b) => a.start-b.start);
  const [old, next] = nums;
  if (nums.length !== 2 || Number(old.text) === Number(next.text) || !together(old.end, next.start) ||
      !nums.every(n => n.id && n.confidence >= .85 && n.regionId &&
        view.observedText.filter(t => t.id === n.id).length === 1 &&
        view.regions.filter(r => r.id === n.regionId).length === 1)) return [];
  const [a,b] = nums.map(n => view.regions.find(r => r.id === n.regionId)!);
  const r = a.rect;
  if (![a,b].every(t => t.kind === "text" && t.confidence >= .85 &&
      (["x","y","width","height"] as const).every(k => together(t.rect[k],r[k]))) ||
      (a !== b && (!together(a.end,b.start) || !together(b.start,next.start)))) return [];

  // The text estimate locates a search interval only. The client must still
  // prove that ink was crossed and that the replacement cleared the line.
  const at = next.start;
  const notes = review.observations.filter(o => o.start > old.start &&
    o.start + 1.3 <= at && together(o.end,at) && (o.confidence ?? 0) >= .8 &&
    mentions(o.visualEvidence,old.text) && observedStroke(o.visualEvidence));
  if (notes.length !== 1 || !review.observations.some(o => together(o.start,at) &&
      (o.confidence ?? 0) >= .8 && mentions(o.visualEvidence,next.text))) return [];
  const strike = notes[0].start, from = strike - .65, to = at + .65;
  if (from < Math.max(clip.inPoint,old.start,a.start) || to > Math.min(clip.outPoint,next.end,b.end) ||
      !view.reviewedRanges.some(t => t.start <= from && t.end >= to) ||
      view.observedText.some(t => t !== old && t !== next && t.start < to && t.end > from &&
        (t.regionId === a.id || t.regionId === b.id))) return [];
  // A separate unlettered stroke region may overlap the bottom of the field.
  // Leave room to require original ink below the line, even with tight OCR.
  const rect = { ...r, height: Math.min(1-r.y,r.height * 1.15) };
  const overlaps = view.regions.filter(t => t !== a && t !== b && t.start < to && t.end > from &&
    t.rect.x < r.x+r.width && t.rect.x+t.rect.width > r.x &&
    t.rect.y < r.y+rect.height && t.rect.y+t.rect.height > r.y);
  if (!(r.width > 0 && rect.height > 0 && r.width*rect.height <= .2) ||
      overlaps.length > 1 || overlaps.some(t => t.kind !== "text" || t.confidence < .85 ||
        !together(t.start,strike) || !together(t.end,at) || t.rect.height > r.height * .35 ||
        !together(t.rect.x,r.x) || !together(t.rect.width,r.width) ||
        view.observedText.some(n => n.regionId === t.id))) return [];
  const common = { clip, rect, reviewedAt: review.reviewedAt };
  return [{ ...common, text: { ...old, start: strike }, state: "strike" as const },
    { ...common, text: next, state: "replace" as const }];
}

const round = (t: number) => Math.round(t * 1e6) / 1e6;
const guard = .06;
export function measuredPair(p: EditProject, measurements: unknown, request: unknown,
  evidence: readonly SourceEvidence[]) {
  if (!delegatesEditChoices(request) || !Array.isArray(measurements) || measurements.length > 120) return;
  const [before,after] = strikeTargets(p);
  if (!before) return;
  const {clip} = before;
  const packets = evidence.filter(row => row.assetId === clip.assetId);
  if (packets.length !== 1 || packets[0].input !== "original") return;
  const fps = p.frameRate ?? 30;
  if (!(fps >= 20 && fps <= 60)) return;
  const [first,second] = [before,after].map(t => {
    const rows = measurements.filter(m => m?.clipId === clip.id && m.textId === t.text.id);
    const m = rows[0];
    if (rows.length !== 1 || m.state !== t.state || m.assetId !== clip.assetId ||
        m.crossedInk !== true || m.reviewedAt !== t.reviewedAt || !Number.isFinite(m.sourceTime) ||
        Math.abs(t.text.start - m.sourceTime) > .5) return;
    // Audio is optional. Validate each quiet window independently and do
    // not let a missing or unusable window erase the measured visual pair.
    const sourceTime: number = m.sourceTime;
    const quietUntil: number | undefined = Number.isFinite(m.quietUntil) &&
      m.quietUntil > sourceTime && m.quietUntil <= Math.min(clip.outPoint,sourceTime + 1.001)
      ? m.quietUntil : undefined;
    return { sourceTime, quietUntil };
  });
  if (!first || !second || second.sourceTime - first.sourceTime < 1.3) return;
  const offset = clip.start - clip.inPoint;
  return { before, after, clip, fps, offset, first, second };
}

export function strikeOption(p: EditProject, measurements: unknown, request: unknown,
  evidence: readonly SourceEvidence[]) {
  const pair = measuredPair(p, measurements, request, evidence);
  if (!pair) return;
  const { before, after, clip, fps, offset, first } = pair;
  if (first.quietUntil == null) return;
  const frame = graphicFrameBoundary(first.sourceTime + offset, fps);
  const replacementFrame = graphicFrameBoundary(pair.second.sourceTime + offset, fps);
  const start = round(frame / fps);
  const quietUntil = p.transcript.reduce((limit,t) =>
    t.end > start-.05 ? Math.min(limit,t.start) : limit, first.quietUntil + offset);
  const options = editorAudioCatalog.flatMap(sound => {
    const attack = catalogAttackFrame(sound);
    // Both reviewed falling gestures have a nearly immediate first note.
    // The catalog binds that measurement to the actual audio checksum.
    if (sound.type !== "sfx" || !sound.tags.includes("soft") ||
        !sound.tags.some(tag => tag === "collapse" || tag === "close") ||
        attack == null || attack > 480 ||
        !(start + sound.duration + guard <= quietUntil)) return [];
    return [{ assetId: "catalog:" + sound.id, end: round(start + sound.duration), attackSeconds: round(attack/48000) }];
  });
  if (options.length) return {
    eventId: [clip.id,before.text.id,after.text.id,frame,fps].join("/"), clipId: clip.id,
    rejected: before.text.text, replacement: after.text.text, sourceTime: first.sourceTime,
    frame, start, quietUntil: round(quietUntil), options,
    replacementVisible: {
      sourceTime: pair.second.sourceTime, frame: replacementFrame,
      start: round(replacementFrame/fps),
    },
  };
}

export const STRIKE_DIRECTION = "The red line in measuredStrike crosses the old digits. Its first visible frame supersedes the rough scene estimate. Prefer original audio if an accent would distract. Respect selected Style or reference sound treatment. Never copy a reference clock or imitate a timed instruction. Only if the target correction benefits from a soft descending cue, return an optional top-level strikeAccent:{eventId,assetId,volume} from measuredStrike, volume 0.08 to 0.15. Keep this optional accent out of changes and scene references. Do not add a competing cue, a success tone on the old number or a cue based on the approximate time. The later confirmation is separate.";

/** Bind only a new, explicitly selected option. No alignment by label or
 * proximity, no rewriting existing operations or signed project media. */
export function selectedStrike(offer: ReturnType<typeof strikeOption>, raw: unknown, ops: EditOperation[]) {
  if (!offer || !raw || typeof raw !== "object" || Array.isArray(raw) ||
      Object.keys(raw).some(k => !["eventId","assetId","volume"].includes(k))) return;
  const { eventId, assetId, volume } = raw as Record<string,unknown>;
  const selected = offer.options.find(s => s.assetId === assetId);
  if (eventId !== offer.eventId || !selected || typeof volume !== "number" || !(volume >= .08 && volume <= .15)) return;
  const {start,clipId} = offer, {end} = selected;
  for (const op of ops) {
    if (op.type === "style" && op.parameters &&
        Math.abs(op.parameters.brightness ?? 0) <= .1 &&
        Math.abs((op.parameters.saturation ?? 1)-1) <= .25 &&
        Math.abs((op.parameters.contrast ?? 1)-1) <= .25 &&
        Object.keys(op.parameters).every(k => ["brightness","contrast","saturation"].includes(k))) continue;
    if (op.type === "sound" && (op.end <= start-.5 || op.start >= end+guard)) continue;
    return;
  }
  return {
    type: "sound", start, end, targetClipIds: [clipId], parameters: { assetId: selected.assetId, volume },
    confidence: .85, intensity: "light", label: "Soft cue on the red strike",
    reason: "A short descending cue marks the first visible strike through " + offer.rejected +
      " without announcing the replacement " + offer.replacement + ".",
  } as const;
}

// A confirmation must name a single answer affirmatively. A nearby numeric
// token alone can describe the rejected value or an instruction to avoid it.
function confirmsAnswer(op: EditOperation, value: string) {
  const label = op.label.trim().normalize("NFKC");
  const reason = (op.reason ?? "").normalize("NFKC");
  if (/\b(?:no|not|never|avoid|skip|reject(?:ed)?|wrong|incorrect|don't|don’t|without|non|mai|senza|evita|sbagliat[oa]|errat[oa]|nunca|sin|evitar|pas|sans|nicht|kein)\b/iu.test(reason)) return false;
  const named = /^(?:(?:soft|gentle|quiet|subtle|short) )?confirmation(?: (?:chime|cue|tone|sound|ding))? (?:on|at|for) (?:the )?(\d+)(?: (?:swap|reveal|change|replacement))?[.!]?$/iu.exec(label)
    ?? /^(?:conferma (?:su|del|per)|confirmación (?:en|del|para)) (\d+)[.!]?$/iu.exec(label);
  return named?.[1] === value && (reason.match(/\p{N}+/gu) ?? []).every(n => n === value);
}

/** A catalog peak can be the last note. In a delegated correction, avoid
 * announcing success on the rejected value or losing the first note in a
 * ripple. Resolve only the planner's implicit scene cue before signing. */
export function alignReplacementConfirmation(
  ops: EditOperation[], p: EditProject, measurements: unknown, request: unknown,
  evidence: readonly SourceEvidence[], raw: unknown
) {
  if ((!p.editStyleTemplate && !p.referenceStyleBrief) ||
      !Array.isArray(raw) || ops.length !== raw.length ||
      ops.some((op,i) => op.status !== "proposed" || op.provenance || op.reviewedAt ||
        raw[i]?.provenance || raw[i]?.reviewedAt ||
        (raw[i]?.status != null && raw[i].status !== "proposed") ||
        !["silence","style","graphic","sound"].includes(op.type) ||
        !(op.start >= 0 && op.end > op.start && op.end <= p.duration))) return ops;
  const pair = measuredPair(p, measurements, request, evidence);
  if (!pair) return ops;
  const { after, clip, fps, offset, second } = pair;
  if (second.quietUntil == null || !Number.isFinite(second.quietUntil) ||
      second.quietUntil > Math.min(clip.outPoint, second.sourceTime + 1.001)) return ops;
  const at = second.sourceTime + offset;
  const strike = pair.first.sourceTime + offset;
  const cuts = ops.filter(op => op.type === "silence").sort((a,b) => a.start-b.start);
  if (cuts.some((op,i) => op.targetClipIds?.length !== 1 || op.targetClipIds[0] !== clip.id ||
      (op.start < strike + guard && op.end > strike - guard) ||
      op.start < (cuts[i-1]?.end ?? 0) || op.end > at - guard)) return ops;
  const removed = cuts.reduce((sum,c) => sum + c.end - c.start, 0);
  // Operations use the uncut clock. Round on the eventual delivery clock.
  const frame = graphicFrameBoundary(at - removed, fps);
  const start = round(frame / fps + removed);
  const sounds = ops.filter(op => op.type === "sound");
  const catalog = (op: EditOperation) => editorAudioCatalog.find(s => "catalog:" + s.id === op.parameters?.assetId);
  const fx = sounds.filter(op => catalog(op)?.type === "sfx");
  if (fx.length !== 1 || sounds.length > 2) return ops;
  const [op] = fx, params = op.parameters, sound = catalog(op)!;
  const attack = catalogAttackFrame(sound), peak = catalogSoundPeakSeconds(sound);
  const row = raw[ops.indexOf(op)], cue = row?.cue;
  if (!params || !sound.tags.includes("ui") ||
      !sound.tags.some(tag => ["complete","checkpoint","check"].includes(tag)) ||
      sound.duration > .7 || attack == null || attack > 480 || peak < .08 ||
      !together(op.end-op.start,sound.duration) || !together(op.start+peak,at) ||
      params.sourceIn || !(params.volume != null && params.volume > 0 && params.volume <= .2) ||
      Object.keys(params).some(k => !["assetId","volume","sourceIn"].includes(k)) ||
      op.targetClipIds?.length !== 1 || op.targetClipIds[0] !== clip.id ||
      typeof cue?.sceneId !== "string" || !cue.sceneId || cue.edge !== "start" || cue.align !== "peak" ||
      cue.speechId != null || cue.wordIndex != null || row.start != null || row.end != null ||
      row.parameters?.syncGraphicLabel || row.parameters?.syncGraphicSourceTime != null ||
      row.parameters?.replacementCue != null || row.parameters?.replacementLink != null ||
      !confirmsAnswer(op, after.text.text)) return ops;
  const end = round(start + sound.duration);
  if (end + guard > Math.min(p.duration,second.quietUntil + offset,after.text.end + offset) ||
      p.transcript.some(t => t.end > start - guard && t.start < end + guard)) return ops;
  const bed = sounds.find(s => s !== op);
  if (bed && (catalog(bed)?.type !== "music" || bed.start !== 0 || !together(bed.end,p.duration) ||
      bed.targetClipIds?.length !== 1 || bed.targetClipIds[0] !== clip.id ||
      bed.parameters?.syncGraphicLabel || bed.parameters?.syncGraphicSourceTime != null ||
      (bed.parameters?.volume ?? 1) > .15)) return ops;
  if (!clip.assetId) return ops;
  const aligned = { ...op, start, end,
    parameters: { ...params, replacementCue: {
      projectId: p.id, operationId: op.id, sourceClipId: clip.id,
      sourceAssetId: clip.assetId, sourceTime: second.sourceTime,
      delay: start - at, reviewedAt: after.reviewedAt, textId: after.text.id,
    } },
    reason: "Start the full confirmation at the visible replacement " + after.text.text + "." };
  return ops.map(o => o === op ? aligned : o);
}
