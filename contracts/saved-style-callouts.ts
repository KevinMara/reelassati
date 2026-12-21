import { STYLE_CALLOUT_NOTE } from "./editorial-repair-notes";
import { delegatesEditChoices } from "./automatic-direction";
import type { Asset, EditOperation, EditProject } from "./workspace";
import type { SourceEvidence } from "./edit-decision-evidence";
import { measuredPair } from "./strike-option";
import { normalizeTranscriptWords } from "./transcript-timing";
import { normalizeEditStyleTemplate } from "./edit-style-template";
import { savedDesignLayers } from "./edit-template-blueprint";
import { savedGraphicSources, verifiedGraphicSource } from "./saved-graphic-sources";
import { nativeGraphicTemplate } from "./native-graphics";
import { editorFont, missingEditorFontCharacters } from "./editor-fonts";
import { solidColorContrast } from "./graphic-readability";
import { graphicCardLayout } from "./graphic-layout";
import { graphicFrameBoundary, normalizeGraphic } from "./motion-graphics";
import { protectedSourceBounds } from "./automatic-graphic-protection";
import { assertExecutableEditPlan } from "./edit-planning-context";
import { assertPlannedAutonomousComposition } from "./autonomous-operation-order";
import { preflightAutonomousPlan } from "./autonomous-execution";
import { EditPlanValidationError } from "./edit-plan-validation";

export { STYLE_CALLOUT_NOTE };

const key = (s: string) => s.normalize("NFC").toLowerCase().trim();
const negator = /^(?:no|not|non|never|neither|without|sin|senza|nicht|kein|pas|sans|nunca|mai)$/iu;
const affirmative = /^(?:is|leaves|departs|arrives|starts|uses|è|parte|arriva|inizia|usa|es|sale|llega|empieza|est|part|ist)$/iu;

// Keep the full spoken question when its qualifier could change the choice.
// In particular, "which gate should we avoid?" is not "which gate?".
const exclusion = /^(?:avoid(?:ing|ed)?|except|skip|wrong|incorrect|closed|cancelled|canceled|exclude[ds]?|dangerous|unsafe|forbidden|instead|evit\p{L}*|sbagliat[oa]|errat[oa]|chius[oa]|esclus[oa]|tranne|invece|cerrad[oa]|excepto|equivocad[oa]|évite\p{L}*|fermée?|sauf|interdit[e]?|faux|fausse|vermeide\p{L}*|falsch\p{L}*|gesperrt|statt)$/iu;
function qualifiedQuestion(phrase: string) {
  const text = key(phrase).replaceAll("’", "'");
  return /n['’]t\b|\bn['’]|\b(?:cannot|ne|ni|nur|keine[rsnm]?)\b/iu.test(text) ||
    (text.match(/\p{L}+/gu) ?? []).some(word => negator.test(word) || exclusion.test(word));
}

// Field names used on multilingual signs and schedules. This lookup can
// veto a mismatched field, never supply or translate any displayed copy.
// Both words must already be in the target speech and the first on screen.
const fields = [
  ["platform","binario","andén","quai","gleis","bahnsteig"],
  ["gate","puerta","porte","flugsteig"],
  ["exit","uscita","salida","sortie","ausgang"],
  ["entrance","ingresso","entrada","entrée","eingang"],
  ["floor","piano","planta","étage","stockwerk"],
  ["room","stanza","habitación","chambre","zimmer"],
  ["seat","posto","asiento","siège","sitzplatz"],
  ["row","fila","rangée","reihe"],
  ["table","tavolo","mesa","tisch"],
  ["zone","zona","bereich"],
  ["line","linea","línea","ligne","linie"],
];
function sameField(heading: string, answer: string) {
  const a = key(heading), b = key(answer);
  return a !== b && fields.some(names => names.includes(a) && names.includes(b));
}

/** Two quiet gaps around a measured correction. The copy must come from the
 * actual question and a repeated noun paired with the confirmed number.
 * Do not turn a rejected value or an unrelated number into a new claim. */
export function correctionPhrases(p: EditProject, pair: NonNullable<ReturnType<typeof measuredPair>>) {
  const { clip, before, after, offset } = pair;
  const rows = [...p.transcript].sort((a,b) => a.start-b.start);
  const speech = p.sourceSpeech?.filter(s => s.assetId === clip.assetId);
  const review = p.sourceReviews?.find(r => r.assetId === clip.assetId);
  const timed = (row: EditProject["transcript"][number]) =>
    row.end > row.start && typeof row.text === "string" && normalizeTranscriptWords(row.text,row.words)?.length &&
    row.words!.every(w => typeof w.text === "string" && w.start >= row.start-.001 && w.end <= row.end+.001);
  if (!review || review.captions !== "absent" || speech?.length !== 1 ||
      speech[0].provenance?.humanReview?.status === "rejected" ||
      !speech[0].segments?.every(timed) ||
      rows.length < 3 || rows.length > 6 ||
      rows.some((r,i) => r.sourceClipId !== clip.id || !r.id?.startsWith("chat-caption-") ||
        !timed(r) ||
        i > 0 && rows[i-1].end > r.start + .001)) return;
  const spoken = speech[0].segments.flatMap(r => r.words!);
  const words = rows.flatMap(r => r.words!);
  if (spoken.length !== words.length || words.some((w,i) => w.text !== spoken[i].text ||
      w.end <= w.start || w.start < clip.start || w.end > p.duration + .001 ||
      spoken[i].start < clip.inPoint || spoken[i].end > clip.outPoint + .001 ||
      spoken[i].start + offset >= w.end || spoken[i].end + offset <= w.start)) return;
  const question = rows.slice(0,-2), denial = rows.at(-2)!, reply = rows.at(-1)!;
  const head = question.flatMap(r => r.words!);
  const old = denial.words!, next = reply.words!;
  const label = head[1]?.text;
  if (!label || !/^(?:which|what|quale|quali|quel|quelle|qué|welche[rs]?)$/iu.test(head[0].text) ||
      !head.at(-1)!.text.endsWith("?") || !/^\p{L}{2,16}$/u.test(label) ||
      qualifiedQuestion(head.map(w => w.text).join(" ")) ||
      head.some(w => /\p{N}/u.test(w.text)) ||
      question.some((r,i) => i && r.start - question[i-1].end > .25) ||
      old.length < 3 || old.length > 5 || old.length !== next.length ||
      !negator.test(old[0].text) || !affirmative.test(next[0].text) ||
      next.some(w => negator.test(w.text) || exclusion.test(w.text)) ||
      !sameField(label,next.at(-2)!.text) ||
      old.slice(1,-1).some((w,i) => key(w.text) !== key(next[i+1].text)) ||
      ![old,next].every((line,i) => line.slice(0,-1).every(w => /^\p{L}+$/u.test(w.text)) &&
        /^\d{1,3}$/.test(line.at(-1)!.text) &&
        Number(line.at(-1)!.text) === Number((i ? after : before).text.text)) ||
      denial.end > pair.first.sourceTime + offset || reply.end > pair.second.sourceTime + offset ||
      reply.start < denial.end - .001) return;
  const { observedText: seen, regions } = review.visualProtection!;
  const field = seen.filter(t => t.confidence >= .9 && key(t.text) === key(label) &&
    t.start + offset <= question[0].start && t.end + offset >= reply.end);
  if (field.length !== 1 || seen.some(t => key(t.text) === key(next.at(-2)!.text))) return;
  const heading = regions.filter(r => r.id === field[0].regionId && r.kind === "text" && r.confidence >= .85);
  if (heading.length !== 1) return;
  const box = heading[0].rect;
  if (Math.abs(box.x - after.rect.x) > .1 || Math.abs(box.y + box.height - after.rect.y) > .08) return;
  return {
    reply,
    question: head[0].text + " " + label + "?",
    answer: next.slice(-2).map(w => w.text).join(" "),
    opening: head[0].start, clear: question.at(-1)!.end, until: denial.start,
    answerStart: next.at(-2)!.start, answerEnd: next.at(-1)!.end,
  };
}

/** Optional adaptation before signing. Only two new matching pointers to a
 * verified changing field are candidates. Never generate an extra layer,
 * substitute a native template or lift donor words into target copy. */
export function savedStyleCallouts(
  p: EditProject, ops: EditOperation[], assets: Asset[], request: unknown,
  measurements: unknown, evidence: readonly SourceEvidence[], checkpoint: () => void = () => undefined
) {
  if (typeof request !== "string" || !delegatesEditChoices(request) ||
      p.referenceStyleBrief?.trim() || !p.editStyleTemplate ||
      p.clips.length !== 1 || p.clips[0].start !== 0 || p.editStyleTemplate.examples?.length ||
      new Set(ops.map(op => op.id)).size !== ops.length ||
      ops.some(op => op.status !== "proposed" || op.provenance || op.reviewedAt ||
        op.targetClipIds.length !== 1 || op.targetClipIds[0] !== p.clips[0].id ||
        !(op.start >= 0 && op.end > op.start && op.end <= p.duration) ||
        op.parameters?.styleSource || op.parameters?.syncGraphicLabel ||
        op.parameters?.syncGraphicSourceTime != null ||
        !(op.type === "graphic" || op.type === "sound" || (op.type === "style" &&
          Object.keys(op.parameters ?? {}).every(k => ["brightness","contrast","saturation"].includes(k)))))) return;
  const pointers = ops.filter(op => op.type === "graphic").sort((a,b) => a.start-b.start);
  const [first,second] = pointers;
  if (pointers.length !== 2 || first.end >= second.start ||
      pointers.some(op => {
        const g = op.parameters?.graphic;
        return op.parameters?.graphicMode !== "create" || g?.kind !== "arrow" ||
          g.text || g.secondaryText || g.native || g.motion?.length || g.composition;
      })) return;
  const arrow = first.parameters!.graphic!, other = second.parameters!.graphic!;
  if (arrow.x !== other.x || arrow.y !== other.y || arrow.rotation !== other.rotation ||
      arrow.color !== other.color || Math.abs(arrow.rotation ?? 0) !== 180) return;
  const pair = measuredPair(p, measurements, request, evidence);
  if (!pair) return;
  const { clip, offset, fps, after } = pair;
  const reveal = graphicFrameBoundary(pair.second.sourceTime + offset, fps) / fps;
  const copy = correctionPhrases(p,pair);
  if (!copy || first.start > copy.opening || first.end < copy.clear - .05 ||
      first.end > copy.until || second.start > copy.answerStart || second.start < copy.until ||
      second.end > after.text.end + offset + .001 || second.end - reveal < 1.2 ||
      reveal - copy.answerEnd < .1 || copy.until - copy.clear < 1.4) return;
  const matches = assets.filter(a => a.id === clip.assetId);
  const asset = matches[0];
  if (matches.length !== 1 || !asset.width || !asset.height || asset.status !== "ready") return;
  const source = { width: asset.width, height: asset.height };
  const canvas = { width: 100, height: p.aspectRatio === "1:1" ? 100 : p.aspectRatio === "9:16" ? 1600/9 : 56.25 };
  const rect = protectedSourceBounds(clip,reveal,after.rect,source,canvas);
  const screen = protectedSourceBounds(clip,reveal,{x:0,y:0,width:1,height:1},source,canvas);
  if (!rect || !screen) return;
  const left = rect.x + rect.width;
  const y = arrow.y * canvas.height / 100;
  const tip = arrow.x - 12.5;
  if (tip < left || tip-left > 4 || y < rect.y || y > rect.y+rect.height) return;
  // Keep the text inside the source image including its own edge inset.
  const right = Math.min(95,screen.x+screen.width*.92);
  const x = (left+1.25+right)/2;
  const centerY = (rect.y + rect.height*2/3) * 100 / canvas.height;
  const style = normalizeEditStyleTemplate(p.editStyleTemplate);
  if (style?.source !== "edit" || !style.blueprint || style.examples?.length) return;
  const layers = savedDesignLayers(style.blueprint);
  const sources = savedGraphicSources(style).sort((a,b) => a.sourceStart! - b.sourceStart!);
  if (sources.length !== 2 || sources[0].sourceStart! + sources[0].sourceDuration! > sources[1].sourceStart!) return;
  const cards = pointers.map((op,i): EditOperation | undefined => {
    const binding = sources[i];
    const g = normalizeGraphic(layers[Number(binding.layerId.slice(6))]?.graphic);
    const template = nativeGraphicTemplate(binding.nativeId);
    if (!g?.native || !g.accent || template?.presentation !== "lower-third" ||
        !g.text.trim() || g.secondaryText?.trim() || g.motion?.length || g.rotation ||
        !template.controls.some(c => c.type === "color" && c.colorSlot === 1) ||
        solidColorContrast(g.color,g.accent) < 4.5) return;
    const font = editorFont(template.controls.find(c => c.type === "text" && !c.textSlot)?.font);
    const text = i ? copy.answer : copy.question;
    if (!font || missingEditorFontCharacters(font.id,text).length ||
        layers.some(layer => layer?.graphic?.text && key(text) === key(layer.graphic.text))) return;
    const padding = 1.15;
    const [main,secondary] = i ? [text,""] : text.split(" ");
    const size = (i ? [6,5.5,5] : [9.5,9,8.5,8]).find(n => {
      const card = graphicCardLayout(main,n,padding,secondary,font.id);
      return card.lines.length === 1 && card.secondaryLines.length <= 1 &&
        card.width <= right-left-1.25 && card.height <= rect.height;
    });
    if (!size) return;
    const layout = graphicCardLayout(main,size,padding,secondary,font.id);
    const baseline = centerY - layout.centerY * 100 / canvas.height;
    const end = i ? op.end : copy.until - .1;
    const show = i ? reveal : copy.clear + .05;
    const duration = end - op.start;
    const span = duration - 1/30;
    // The operation retains the spoken source window. Hold the editable
    // graphic transparent until captions clear and the new state is visible.
    // graphicAssEvents samples elapsed time on the export grid. graphicFrame
    // also quantizes the pose at 30 Hz. Hold both the last pre-event frame
    // and the last pre-event pose at zero, including fractional clip starts.
    const previous = (graphicFrameBoundary(show,fps) - 1 - op.start * fps) / fps;
    const pose = (graphicFrameBoundary(show - op.start,30) - 1) / 30;
    const at = Math.max(previous,pose) + Number.EPSILON * 8 * Math.max(1,show);
    if (at <= 0 || span-at < 1.25) return;
    const motion = [[0,0],[at,0],[at+.1,1],[span-.12,1],[span,0]].map(([time,opacity]) =>
      ({ at:time/span, opacity, x, y:baseline, rotation:0, scale:1 }));
    const graphic = normalizeGraphic({kind:"callout",text:main,secondaryText:secondary,fontId:font.id,background:g.accent,
      color:g.color,x,y:baseline,size,padding,cornerRadius:.85,animation:"none",motion});
    if (graphic?.fontId !== font.id) return;
    const styleSource = verifiedGraphicSource({styleInspiration:{
      exampleId:binding.exampleId,layerId:binding.layerId,palette:[g.color,g.accent],
    }},graphic,sources);
    if (!styleSource?.palette) return;
    return {...op,label:text,reason:STYLE_CALLOUT_NOTE,end,parameters:{graphicMode:"create",graphic,styleSource,
      ...(i && clip.assetId && clip.inPoint === 0 ? { answerCue: {
        projectId:p.id, operationId:op.id, sourceClipId:clip.id, sourceAssetId:clip.assetId,
        sourceTime:pair.second.sourceTime, delay:reveal - pair.second.sourceTime - offset,
        reviewedAt:after.reviewedAt, textId:after.text.id,
      }} : {}),
    }};
  });
  const [opening,answer] = cards;
  if (!opening || !answer) return;
  const candidate = ops.map(op => op === first ? opening : op === second ? answer : op);
  try {
    assertExecutableEditPlan(candidate);
    assertPlannedAutonomousComposition(p, candidate);
    const review = preflightAutonomousPlan(p, candidate, assets, checkpoint, {request}, [], true);
    if (!review.omitted.length && !review.omittedSounds?.length && !review.warnings.length &&
        review.changes.length === candidate.length &&
        review.changes.every((op,i) => op.id === candidate[i].id)) return candidate;
  } catch (error) {
    checkpoint();
    if (!(error instanceof EditPlanValidationError)) throw error;
    // Both proposals stand or fall together. The original plan stays intact.
  }
}
