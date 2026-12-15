import type { EditOperation, EditProject } from "./workspace";
import { directSoundReference } from "./reference-brief";
import { numberChanges } from "./number-state";
import type { SourceEvidence } from "./edit-decision-evidence";
import { delegatesEditChoices } from "./automatic-direction";
import { catalogAttackFrame, editorAudioCatalog } from "./editor-audio-catalog";

const together = (a: number, b: number) => Math.abs(a - b) < .001;
const mentions = (s: string, value: string) => s.split(/[^\p{L}\d]+/u).includes(value);
const stroke = /\b(?:strikethrough|strike[- ]?(?:through)?|cross(?:ed|es|ing)? out|barrat[oaie]|tachad[oa]s?|durchgestrichen|red (?:line|bar|stroke)|(?:barra|linea) rossa|(?:línea|barra) roja)\b/iu;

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
    mentions(o.visualEvidence,old.text) && stroke.test(o.visualEvidence));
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
export function strikeOption(p: EditProject, measurements: unknown, request: unknown,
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
    return m as { sourceTime: number; quietUntil?: number };
  });
  if (!first || !second || second.sourceTime - first.sourceTime < 1.3 ||
      first.quietUntil == null || !Number.isFinite(first.quietUntil) ||
      first.quietUntil > Math.min(clip.outPoint,first.sourceTime + 1.001)) return;
  const offset = clip.start - clip.inPoint;
  const frame = Math.ceil((first.sourceTime + offset) * fps - 1e-6);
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
