import {
  catalogAudioPlacement,
  findCatalogAudio,
} from "../contracts/editor-catalog-audio";
import {
  catalogSoundPeaks,
  editorAudioCatalog,
  soundCuePeak,
  type EditorAudioCatalogEntry,
} from "../contracts/editor-audio-catalog";
import type { EditorChatRequest } from "../contracts/editor-chat";
import type { EditProject } from "../contracts/workspace";
import { effectiveTimelineClips } from "../contracts/timeline-mixer";

const folded = (value: string) =>
  value.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const mentions = (body: string, value: string) =>
  Boolean(value.trim()) &&
  new RegExp(
    `(?<![\\p{L}\\p{N}_-])${escape(folded(value))}(?![\\p{L}\\p{N}_-])`,
    "u"
  ).test(folded(body));

/** Only exact catalog IDs, canonical handles and unique display names are aliases. */
export function chatCatalogSound(value: unknown) {
  const name = typeof value === "string" ? folded(value) : "";
  const id = name.replace(/^(?:catalog|builtin-audio):/, "");
  const entries = editorAudioCatalog.filter(
    entry => folded(entry.id) === id || folded(entry.name) === name
  );
  return findCatalogAudio(entries.length === 1 ? entries[0].id : undefined);
}

// Structured directions may identify the anchor in another language. The conservative
// English/Italian recovery below is only for planners that omit the structured cue.
const peakWord =
  /(?:\b(?:peak|picco|pico|pic|spitze|pegelspitze|piek|szczyt|topp|huippu)\b|ピーク|峰值|피크)/iu;
const edgeWord =
  /\b(?:start|onset|entrance|beginning|begins?|appears?|enters?|inizio|ingresso|inizia|appare|end|ending|exit|ends?|fine|uscita|finisce)\b/i;
const endWord = /\b(?:end|ending|exit|ends?|fine|uscita|finisce)\b/i;
const graphicWord =
  /\b(?:graphic|title|overlay|cue|grafica|titolo|sovrimpressione|cartello)\b/i;
const alignWord =
  /\b(?:align|sync(?:hroni[sz]e)?|line\s+up|land|place|match|hits?|lands?|coincid[ea]|allinea(?:re)?|sincronizza(?:re)?|fai\s+coincidere|cada)\b/i;
const negated =
  /\b(?:no|not|without|senza|do\s+not|don['’]t|never|avoid|instead\s+of|rather\s+than|non|evita|anzich[ée])\b/i;
const selectedWord = /\b(?:selected|selezionat[oa])\b/i;
const declaredName =
  /(?:\b(?:named|called|denominat[oa]|chiamat[oa])\s+)[“"‘']?([^,;!?”"’]+?)(?=\s+(?:at|a|al secondo)\s+\d|[,;!?”"’]|$)/iu;
const onsetWord =
  /\b(?:onset|file start|sound start|inizio (?:del (?:file|suono)|dell['’]effetto))\b/i;
const singleTarget =
  "Choose one existing graphic and its start or end for this sound.";
type Cue = {
  graphicClipId?: unknown;
  edge?: unknown;
  align?: unknown;
  requestExcerpt?: unknown;
};

/** Compile against the current saved timeline. The supplied start or source offset is never evidence of a peak. */
export function chatCatalogGraphicCue(
  request: EditorChatRequest,
  project: EditProject,
  entry: EditorAudioCatalogEntry | undefined,
  raw: Record<string, unknown>,
  onlySound: boolean
) {
  const cue =
    raw.cue && typeof raw.cue === "object" ? (raw.cue as Cue) : undefined;
  const clauses = request.prompt
    .split(/(?<!\d)[.!?;]|[.!?;](?!\d)|\n/u)
    .map(s => s.trim())
    .filter(Boolean);
  const candidates = clauses.filter(
    s =>
      !negated.test(s) &&
      alignWord.test(s) &&
      peakWord.test(s) &&
      graphicWord.test(s) &&
      edgeWord.test(s)
  );
  if (!cue && !candidates.length) return;
  const excerpt =
    typeof cue?.requestExcerpt === "string" ? cue.requestExcerpt.trim() : "";
  if (
    cue &&
    (!excerpt ||
      !folded(request.prompt).includes(folded(excerpt)) ||
      negated.test(excerpt) ||
      clauses.some(
        clause =>
          negated.test(clause) &&
          folded(clause).includes(folded(excerpt).replace(/[.!?;]+$/u, ""))
      ))
  )
    throw new Error(
      "Provide the requested sound alignment and its exact graphic anchor."
    );
  const clause = cue
    ? excerpt
    : candidates.length === 1 && onlySound
      ? candidates[0]
      : "";
  if (!clause) throw new Error(singleTarget);
  if (
    !entry ||
    (!onlySound && !mentions(clause, entry.name) && !mentions(clause, entry.id))
  )
    throw new Error(
      "Choose the exact catalog effect for the requested alignment."
    );
  const namedSounds = editorAudioCatalog.filter(
    item =>
      mentions(onlySound ? request.prompt : clause, item.name) ||
      mentions(onlySound ? request.prompt : clause, item.id)
  );
  if (
    namedSounds.length &&
    (namedSounds.length !== 1 || namedSounds[0].id !== entry.id)
  )
    throw new Error(
      "The requested alignment needs one matching catalog sound."
    );
  const visible = effectiveTimelineClips(project).filter(
    clip => clip.graphic && !clip.hidden
  );
  const selected = selectedWord.test(clause);
  const explicitName = clause
    .match(declaredName)?.[1]
    ?.trim()
    .replace(/[.。]+$/u, "");
  const named = visible.filter(clip =>
    [clip.id, clip.label, clip.graphic?.text || ""].some(alias =>
      explicitName
        ? folded(alias) === folded(explicitName)
        : mentions(clause, alias)
    )
  );
  const matches = (
    named.length || explicitName || !selected ? named : visible
  ).filter(clip => !selected || request.selectedClipIds?.includes(clip.id));
  if (matches.length !== 1 || (cue && cue.graphicClipId !== matches[0].id))
    throw new Error(singleTarget);
  const clip = matches[0];
  const align = cue ? cue.align : "peak";
  const direction = [clip.label, clip.graphic?.text, clip.id]
    .filter((name): name is string => Boolean(name))
    .sort((a, b) => b.length - a.length)
    .reduce(
      (body, name) => body.replace(new RegExp(escape(name), "giu"), ""),
      clause
    );
  const clipEnd = endWord.test(direction);
  const edge = cue ? cue.edge : clipEnd ? "end" : "start";
  if (
    cue &&
    !alignWord.test(clause) &&
    !peakWord.test(clause) &&
    !onsetWord.test(clause)
  )
    throw new Error(
      "Quote the instruction that specifies the sound alignment."
    );
  if (
    (align !== "peak" && align !== "start") ||
    (edge !== "start" && edge !== "end") ||
    peakWord.test(direction) !== (align === "peak") ||
    (onsetWord.test(direction) && align === "peak") ||
    (clipEnd && edge !== "end") ||
    (edgeWord.test(direction) && !clipEnd && edge !== "start")
  )
    throw new Error(
      "The sound alignment conflicts with the requested graphic edge or source anchor."
    );
  const anchor =
    Math.round((clip.start + (edge === "end" ? clip.duration : 0)) * 1e6) / 1e6;
  const clock = clause.match(
    /\b(?:at|a|al secondo)\s+(\d+(?:[.,]\d+)?)\s*(?:s(?:ec(?:ond[is]?)?)?\b|seconds?\b|second[oi]\b)/i
  );
  if (clock && Math.abs(Number(clock[1].replace(",", ".")) - anchor) > 0.0051)
    throw new Error(
      "The requested time and the saved graphic edge differ. Choose the intended anchor."
    );
  if (
    align === "peak" &&
    (entry.type !== "sfx" ||
      entry.waveform.length < 2 ||
      !entry.waveform.some(n => n > 0))
  )
    throw new Error(
      "This effect needs a measured catalog waveform for peak alignment."
    );
  const peak = align === "peak"
    ? soundCuePeak(
        catalogSoundPeaks(entry),
        anchor - (request.range?.start ?? 0),
        typeof raw.duration === "number" ? raw.duration : undefined
      )
    : undefined;
  const offset = peak?.seconds ?? 0;
  const start = Math.round((anchor - offset) * 1e6) / 1e6;
  const placement = catalogAudioPlacement(
    entry,
    { ...raw, start },
    project.duration,
    request.range
  )!;
  if (offset >= placement.duration)
    throw new Error(
      "The placed sound must include the requested waveform peak."
    );
  // A factual receipt remains valid in a mixed-language project and for renamed Library files.
  const isItalian =
    /\b(?:picco|allinea|sincronizza|inizio|uscita|ingresso)\b/i.test(clause);
  const sourceAnchor = !peak
    ? isItalian ? "Inizio del suono" : "Sound onset"
    : peak.nearPeak
      ? isItalian ? "Picco anticipato (≥99%)" : "Near-peak (≥99%)"
      : isItalian ? "Picco" : "Peak";
  const reason = `${entry.name} · ${sourceAnchor}: ${start} s + ${offset} s = ${anchor} s · ${clip.label}`;
  const graphicCue: import("../contracts/graphic-sound-cues").GraphicSoundCue = { graphicClipId: clip.id, edge };
  return { placement: { ...placement, graphicCue }, reason };
}
