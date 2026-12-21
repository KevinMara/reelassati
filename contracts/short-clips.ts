import { normalizeTranscriptWords, spokenText } from "./transcript-timing";
import type { TranscriptSegment } from "./workspace";

export type ShortClipPreset = "interview" | "general";
export interface ShortClipObservation {
  start: number;
  end: number;
  text: string;
}
export interface ShortClipCandidate {
  id: string;
  /** Editable, original source-clock boundaries in seconds. */
  start: number;
  end: number;
  evidence: "speech" | "observation" | "time-range";
  /** Editable suggestion that may depend on the preceding or following passage. */
  needsContext?: true;
  /** A source quotation or supplied observation. Time-only ranges have no excerpt. */
  excerpt: string;
}
export interface ShortClipDiscoveryInput {
  preset: ShortClipPreset;
  duration: number;
  segments?: readonly TranscriptSegment[];
  observations?: readonly ShortClipObservation[];
  limit?: number;
}

export function validShortClipRange(
  start: number,
  end: number,
  duration: number
): boolean {
  return (
    Number.isFinite(duration) &&
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    start >= 0 &&
    end > start &&
    end <= duration
  );
}

type Utterance = ShortClipObservation & { speaker?: string };
type Scored = ShortClipCandidate & { score: number };
const sentenceBreak = new Intl.Segmenter(undefined, {
  granularity: "sentence",
});
const terminal = /[.!?…。！？؟।][”’»"'）)\]]*$/u;
const question = /[?？؟][”’»"'）)\]]*$/u;
// In connected source speech these starts usually depend on the preceding
// thought. Only join an adjacent, timed statement in the same context.
const continuation = /^(?:and that|which is why|that's why|as a result|because|so that|per questo|ed è per questo|e quindi|perché|por eso|porque|c'est pourquoi|parce que|deshalb|weil)(?![\p{L}\d])/iu;
const setup = /(?:here(?:'s| is) (?:the )?(?:result|answer|reason|difference|trick)|watch (?:this|what happens)|ecco (?:il (?:risultato|motivo|trucco)|la (?:risposta|differenza))|guarda (?:qui|cosa succede)|mira (?:esto|lo que pasa)|voici le résultat)[:.!…]*$/iu;
const settings = {
  interview: { target: 42, maximum: 75, gap: 2.8 },
  general: { target: 26, maximum: 60, gap: 2.0 },
};

// An ellipsis can close a thought. Treat it as open only across a nearby
// continuation by the same speaker, never into another interview question.
function interrupted(a: Utterance, b: Utterance | undefined, gap: number) {
  return !!b && b.start - a.end <= gap && a.speaker === b.speaker &&
    /(?:…|\.{3})[”’»"'）)\]]*$/u.test(a.text) && !question.test(b.text);
}

// Keep doubtful ranges editable. A repeated farewell in several languages
// can be a fine ending to a short without making a complete short by itself.
const thanksOnly = /^(?:(?:and|y|et|e|και)\s+)?(thank(?: you(?: very much)?|s)|gracias|merci|grazie|ευχαριστώ(?: πολύ)?)$/iu;
// Strong causal links can cross a reflective pause. A closing tag on a
// statement is weaker evidence for Q&A than a separate interview question.
const consequence = /^(?:(?:entonces[,\s]+)?por eso|(?:and\s+)?that['’]s why|as a result|(?:ed è )?per questo|c['’]est pourquoi|deshalb)(?![\p{L}\d])/iu;
const tagQuestion = /,\s*(?:¿?no(?:\s+\p{L}+)?|¿?verdad|right|vero|oder|non|n['’]est-ce pas)\s*\?$/iu;
function contextNeeded(units: Utterance[], start: number, end: number, gap: number) {
  const i = units.findIndex(u => u.start === start);
  if (i < 0) return false;
  const j = units.findIndex(u => u.end === end);
  if (j >= i && interrupted(units[j], units[j + 1], gap)) return true;
  const first = units[i], prior = units[i - 1];
  if (!prior || prior.speaker !== first.speaker || question.test(first.text)) return false;
  if (start - prior.end <= settings.interview.gap && consequence.test(first.text) &&
      (!question.test(prior.text) || tagQuestion.test(prior.text))) return true;
  if (question.test(prior.text)) return false;
  if (start - prior.end <= gap &&
      (interrupted(prior, first, gap) || continuation.test(first.text)))
    return true;
  if (end !== units.at(-1)?.end || end - start > 6) return false;
  const parts = units.slice(i).flatMap(u => u.text.normalize("NFC")
    .split(/[,.!?…;。！？\n]+/u).map(s => s.trim()).filter(Boolean));
  const phrases = parts.map(s => thanksOnly.exec(s)?.[1].toLowerCase()
    .replace(/^thank.+$/u, "thank").replace(/^ευχαριστώ πολύ$/u, "ευχαριστώ"));
  return phrases.every(Boolean) && new Set(phrases).size >= 2;
}

/** Split a multi-sentence segment only when the actual words establish the cuts. */
function timedSentences(
  segment: TranscriptSegment,
  duration: number
): Utterance[] {
  const text = segment.text?.trim();
  if (!text || !validShortClipRange(segment.start, segment.end, duration))
    return [];
  const whole = {
    start: segment.start,
    end: segment.end,
    text,
    speaker: segment.speaker,
  };
  const words = normalizeTranscriptWords(text, segment.words);
  if (
    !words ||
    words.some(
      w =>
        !validShortClipRange(w.start, w.end, duration) ||
        w.start < segment.start - 0.25 ||
        w.end > segment.end + 0.25
    )
  )
    return [whole];
  const result: Utterance[] = [];
  let index = 0;
  for (const sentence of sentenceBreak.segment(text)) {
    const quotation = sentence.segment.trim();
    const length = spokenText(quotation).length;
    if (!length) continue;
    const first = index;
    let measured = 0;
    while (index < words.length && measured < length)
      measured += spokenText(words[index++].text).length;
    if (measured !== length || first === index) return [whole];
    result.push({
      start: words[first].start,
      end: words[index - 1].end,
      text: quotation,
      speaker: segment.speaker,
    });
  }
  return index === words.length && result.length ? result : [whole];
}

/** Caption lines can split one spoken sentence. Reassemble adjacent fragments before ranking. */
function speechUnits(
  segments: readonly TranscriptSegment[],
  duration: number
): Utterance[] {
  const spans = segments
    .flatMap(seg => timedSentences(seg, duration))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Utterance[] = [];
  for (const span of spans) {
    const last = out.at(-1);
    if (
      last &&
      last.text === span.text &&
      last.start === span.start &&
      last.end === span.end
    )
      continue;
    if (
      last &&
      (span.start < last.end ||
        (!terminal.test(last.text) &&
          span.start - last.end < 0.9 &&
          (!last.speaker || !span.speaker || last.speaker === span.speaker)))
    ) {
      last.text += " " + span.text;
      last.end = Math.max(last.end, span.end);
    } else out.push({ ...span });
  }
  return out;
}

function candidate(
  evidence: ShortClipCandidate["evidence"],
  start: number,
  end: number,
  excerpt: string,
  score: number
): Scored {
  return {
    id: `${evidence}-${start}-${end}`,
    start,
    end,
    evidence,
    excerpt:
      excerpt.length > 200 ? excerpt.slice(0, 197).trimEnd() + "…" : excerpt,
    score,
  };
}

function speechCandidates(
  units: Utterance[],
  preset: ShortClipPreset
): Scored[] {
  const { target, maximum, gap } = settings[preset];
  const result: Scored[] = [];
  for (let i = 0; i < units.length; i++) {
    const first = units[i];
    if (i && first.start-units[i-1].end<=gap &&
        first.end-units[i-1].start<=maximum &&
        !question.test(first.text) &&
        (question.test(units[i-1].text) || setup.test(units[i-1].text) || continuation.test(first.text))) continue;
    let bestEnd = -1,
      bestScore = -Infinity;
    for (let j = i; j < units.length && j < i + 90; j++) {
      const current = units[j],
        length = current.end - first.start;
      if (length > maximum || (j > i && current.start - units[j - 1].end > gap))
        break;
      // End one Q&A before the next question. A run of opening questions can share an answer.
      if (
        preset === "interview" &&
        j > i &&
        bestEnd >= i &&
        question.test(current.text)
      )
        break;
      // A question without its answer is a poor standalone interview cut.
      const next = units[j+1];
      const nearby = next && next.start-current.end<=gap;
      if (question.test(current.text) && (preset==="interview" || nearby)) continue;
      // Avoid ending on the enticing lead-in when the very next sentence
      // contains the explanation. If it won't fit, try another complete beat.
      if (nearby && (setup.test(current.text) || continuation.test(next.text) ||
          (interrupted(current, next, gap) && next.end - first.start <= maximum))) continue;
      const answer = question.test(first.text) && j > i;
      const speakerChange =
        answer &&
        first.speaker &&
        current.speaker &&
        first.speaker !== current.speaker;
      const cleanOpening = i === 0 || first.start - units[i - 1].end >= 0.9;
      const cleanEnding =
        j === units.length - 1 || units[j + 1].start - current.end >= 0.9;
      const score =
        1 -
        Math.abs(length - target) / target +
        (terminal.test(current.text) ? 0.65 : 0) +
        (cleanOpening ? 0.4 : 0) +
        (cleanEnding ? 0.6 : 0) +
        (answer ? (preset === "interview" ? 1.8 : .45) : 0) +
        (speakerChange ? 0.5 : 0);
      if (score > bestScore) {
        bestEnd = j;
        bestScore = score;
      }
    }
    if (bestEnd >= i)
      result.push(
        candidate(
          "speech",
          first.start,
          units[bestEnd].end,
          units
            .slice(i, bestEnd + 1)
            .map(s => s.text)
            .join(" "),
          bestScore
        )
      );
  }
  return result;
}

/** Find the speech interval containing an observation boundary, without scanning the full transcript per scene. */
function containing(units: Utterance[], time: number) {
  let lo = 0,
    hi = units.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (units[mid].start < time) lo = mid + 1;
    else hi = mid;
  }
  const span = units[lo - 1];
  return span && span.end > time ? span : undefined;
}

// Only pair a past opinion with the same first-person verb after an
// explicit pivot. A simple "but" alone would join unrelated statements.
const revisionPairs: ReadonlyArray<readonly [RegExp, Readonly<Record<string, string>>, RegExp]> = [
  [/^prima,?\s+(?:io\s+)?(\p{L}+)\b/iu,
    { dicevo: "dico", pensavo: "penso", consigliavo: "consiglio", credevo: "credo" },
    /^ma (?:ora|adesso),?\s+(?:io\s+)?(\p{L}+)\b/iu],
  [/^antes,?\s+(?:yo\s+)?(\p{L}+)\b/iu,
    { decía: "digo", pensaba: "pienso", recomendaba: "recomiendo", creía: "creo" },
    /^pero ahora,?\s+(?:yo\s+)?(\p{L}+)\b/iu],
  [/^avant,?\s+je\s+(\p{L}+)\b/iu,
    { disais: "dis", pensais: "pense", conseillais: "conseille", croyais: "crois" },
    /^mais maintenant,?\s+je\s+(\p{L}+)\b/iu],
  [/^früher\s+(\p{L}+)\s+ich\b/iu,
    { sagte: "sage", dachte: "denke", glaubte: "glaube", empfahl: "empfehle" },
    /^aber jetzt\s+(\p{L}+)\s+ich\b/iu],
  [/^antes,?\s+eu\s+(\p{L}+)\b/iu,
    { dizia: "digo", pensava: "penso", recomendava: "recomendo", acreditava: "acredito" },
    /^mas agora,?\s+eu\s+(\p{L}+)\b/iu],
];

function priorStatement(text: string): ((next: string) => boolean) | undefined {
  const prior = /\b(i|we)\s+used to (say|advise|recommend|teach|think|believe)\b/iu.exec(text);
  if (prior) return next => {
    const now = /^but now,?\s+(i|we)\s+(?:would\s+)?(\w+)\b/iu.exec(next);
    return !!now && prior[1].toLowerCase() === now[1].toLowerCase()
      && prior[2].toLowerCase() === now[2].toLowerCase();
  };
  for (const [before, verbs, after] of revisionPairs) {
    const was = before.exec(text)?.[1].toLowerCase();
    if (was && Object.hasOwn(verbs, was))
      return next => verbs[was] === after.exec(next)?.[1].toLowerCase();
  }
}

// A speaker can revise a quotation that spans multiple sentences.
function revisedStatements(units: Utterance[], gap: number) {
  const spans: (Utterance & { statementStart: number })[] = [];
  const adjacent = (i: number) => i < units.length &&
    units[i].start - units[i - 1].end <= gap &&
    units[i].speaker === units[i - 1].speaker && !question.test(units[i].text);
  function throughQuote(i: number) {
    const text = units[i].text;
    const mark = /[“«"]/.exec(text);
    if (!mark) return i;
    const close = mark[0] === "“" ? "”" : mark[0] === "«" ? "»" : '"';
    if (text.includes(close, mark.index + 1)) return i;
    for (let j = i + 1; j < i + 90 && adjacent(j); j++)
      if (units[j].text.includes(close)) return j;
    return -1;
  }
  for (let i = 0; i < units.length; i++) {
    const first = units[i];
    if (question.test(first.text)) continue;
    const revisedBy = priorStatement(first.text.normalize("NFC"));
    if (!revisedBy) continue;
    const pivot = throughQuote(i) + 1;
    if (!pivot || !adjacent(pivot)) continue;
    if (!revisedBy(units[pivot].text.normalize("NFC"))) continue;
    const last = throughQuote(pivot);
    if (last < pivot) continue;
    // Include the same nearby question that discovery pairs with the answer.
    // A word decoder may leave an apparent gap inside that question.
    const prior = units[i - 1];
    const start = prior && question.test(prior.text) && first.start - prior.end <= gap
      ? prior.start : first.start;
    spans.push({ start, statementStart: first.start, end: units[last].end, text: "" });
    i = last;
  }
  return spans;
}

/** An observation of a reaction, answer, or setup can be very short.
 * Expand it through the timed dependency, without inventing word clocks. */
function completeObservation(units: Utterance[],start:number,end:number,preset:ShortClipPreset){
  const {gap}=settings[preset];
  let lo=0, hi=units.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(units[mid].end<=start)lo=mid+1; else hi=mid;
  }
  if(lo>=units.length || units[lo].start>=end)return {start,end};
  let last=lo;
  while(last+1<units.length&&units[last+1].start<end)last++;
  while(lo>0 && units[lo].start-units[lo-1].end<=gap &&
   (question.test(units[lo-1].text)||setup.test(units[lo-1].text)||continuation.test(units[lo].text)||
     interrupted(units[lo-1], units[lo], gap))) lo--;
  while(last+1<units.length && units[last+1].start-units[last].end<=gap &&
   (question.test(units[last].text)||setup.test(units[last].text)||continuation.test(units[last+1].text)||
     interrupted(units[last], units[last+1], gap))) last++;
  if(preset==="interview"&&question.test(units[last].text)) return;
  return {start:Math.min(start,units[lo].start),end:Math.max(end,units[last].end)};
}

const tutorialAction = /\b(?:cursor|cursore|clicks?|taps?|press(?:es)?|selects?|drags?|opens?|saves?|clicca|preme|seleziona|trascina|apri|apre|salva|pulsa|hace clic)\b/iu;
const listSetup = /\b(?:examples|ranges|outcomes|esempi|fasce|intervalli|ejemplos|rangos|exemples)\b/u;

// An existing, complete spoken passage can explain several separate pictures.
// Require a setup and related examples in one uninterrupted speaking turn.
// Identical timing, a short video or a series of numbered edits alone is not enough.
function connectedPassages(units: Utterance[], speech: Scored[]) {
  const candidates = new Map(speech.map(c => [c.start, c.end]));
  const passages: Utterance[] = [];
  let from = 0;
  for (let i = 0; i < units.length; i++) {
    const current = units[i], next = units[i + 1];
    if (next && next.start - current.end < .9 &&
        next.speaker === current.speaker && !question.test(next.text)) continue;
    const start = units[from].start, end = current.end;
    if (i - from >= 2 && candidates.get(start) === end) {
      const lines = units.slice(from, i + 1).map(u => u.text.normalize("NFC")
        .toLowerCase().replace(/^(?:and|or|e|o|y|et|ou|und|oder)\s+/u, ""));
      const stem = lines.map(s => s.match(/^[\p{L}]+(?:\s+[\p{L}]+){2}(?!\p{L})/u)?.[0]);
      const related = !lines.some(line => tutorialAction.test(line)) && lines.some((line, k) => {
        if (k < 2 || line === lines[k - 1]) return false;
        // An announced list with ordered items, two explicit examples or
        // three different outcomes introduced by the same conditional.
        if (listSetup.test(lines[k - 2]) &&
            /^(?:first|primo|prima|primero|premier|1)\b/u.test(lines[k - 1]) &&
            /^(?:second|secondo|seconda|segundo|deuxième|2)\b/u.test(line)) return true;
        if (/^(?:for example|one example|ad esempio|per esempio|por ejemplo|par exemple)\b/u.test(lines[k - 1]) &&
            /^(?:another example|for instance|un altro esempio|altro esempio|otro ejemplo|un autre exemple)\b/u.test(line))
          return true;
        return k >= 3 && /^(?:if|when|se|si|wenn)\b/u.test(line) &&
          stem[k] && stem[k] === stem[k - 1] && stem[k] === stem[k - 2] &&
          new Set(lines.slice(k - 2, k + 1)).size === 3;
      });
      if (related) passages.push({ start, end, text: "" });
    }
    from = i + 1;
  }
  return passages;
}

// A brief closing graphic after the last spoken word is poor standalone
// evidence. Leave demonstrated actions, distant scenes and silent sources alone.
function closingCard(text: string) {
  if (tutorialAction.test(text)) return false;
  return /\b(?:end[ -]?(?:card|screen|slate)|closing (?:card|slate)|(?:cartello|schermata|pantalla) finale?)\b/iu.test(text) ||
    ((/\b(?:hold|static|statico|statica|fisso|fissa)\b/iu.test(text) ||
      (/\b(?:background|sfondo|schermo|fondo|pantalla)\b/iu.test(text) &&
       /\b(?:text|title|testo|titolo|texto|headline|cta)\b/iu.test(text))) &&
     /\b(?:button|cta|call to action|pulsante|bottone|botón)\b/iu.test(text));
}

function adjacentCard(
  scene: Pick<ShortClipObservation, "start" | "end">, text: string,
  wordEnd: number, duration: number, preset: ShortClipPreset
) {
  return scene.start >= wordEnd && scene.start - wordEnd <= settings[preset].gap &&
    duration - scene.end <= .1 && scene.end - scene.start <= 6 && closingCard(text);
}

/** A separate opt-in after local speech measurement. Never change discovery or ranking. */
export function optionalClosingCard(
  clip: ShortClipCandidate, measuredEnd: number, duration: number, preset: ShortClipPreset,
  observations: readonly { start: number; end: number; visualEvidence?: string }[]
) {
  if (clip.evidence !== "speech" || !validShortClipRange(clip.start, clip.end, duration) ||
      !validShortClipRange(clip.end, measuredEnd, duration)) return;
  const tail = observations.filter(o => o.start >= clip.end);
  const card = tail[0];
  if (tail.length !== 1 || card.start < measuredEnd ||
      !validShortClipRange(card.start, card.end, duration) ||
      card.end - clip.start > settings[preset].maximum ||
      observations.some(o => o !== card && (o.end > card.start ||
        (o.end > measuredEnd && tutorialAction.test(o.visualEvidence ?? "")))) ||
      !adjacentCard(card, card.visualEvidence?.trim() ?? "", clip.end, duration, preset)) return;
  return { speechEnd: measuredEnd, cardEnd: card.end };
}

export function discoverShortClips(
  input: ShortClipDiscoveryInput
): ShortClipCandidate[] {
  return reviewShortClips(input).suggestions;
}

/** Reuse the same sentence boundaries for discovery and manual trim review. */
export function reviewShortClips(input: ShortClipDiscoveryInput): {
  suggestions: ShortClipCandidate[];
  statements: { start: number; end: number }[];
} {
  const { duration, preset } = input;
  const limit = Number.isFinite(input.limit)
    ? Math.min(12, Math.max(0, Math.floor(input.limit!)))
    : 5;
  if (!limit || !validShortClipRange(0, duration, duration))
    return { suggestions: [], statements: [] };
  const { target, maximum } = settings[preset];
  const units = speechUnits(input.segments ?? [], duration);
  const revisions = revisedStatements(units, settings[preset].gap);
  // Discovery can include the question. Removing just that question
  // still keeps both statements and doesn't split the change of view.
  const statements = revisions.map(({ statementStart, end }) => ({ start: statementStart, end }));
  const scored = speechCandidates(units, preset);
  const passages = connectedPassages(units, scored);
  const last = units.at(-1);
  const hasSpeech = scored.length > 0;
  for (const scene of input.observations ?? []) {
    const text = scene.text?.trim();
    if (!text || !validShortClipRange(scene.start, scene.end, duration))
      continue;
    if (hasSpeech && last && adjacentCard(scene, text, last.end, duration, preset)) continue;
    const extent=completeObservation(units,containing(units, scene.start)?.start ?? scene.start,
      containing(units, scene.end)?.end ?? scene.end,preset);
    if(!extent)continue;
    const {start,end}=extent;
    // Let the existing spoken candidates compete on their own word clocks.
    // Allow scene clocks to run slightly past speech, like caption joins.
    const passage = containing(passages, (start + end) / 2);
    if (passage && start >= passage.start - .9 && end <= passage.end + .9 &&
        !tutorialAction.test(text)) continue;
    if (end - start <= maximum)
      scored.push(
        candidate(
          "observation",
          start,
          end,
          text,
          (preset === "general" ? 4 : 0.5) -
            Math.abs(end - start - target) / target
        )
      );
  }
  if (!scored.length) {
    // These are preview ranges, never a claim that the footage contains an observed highlight.
    const count = Math.max(
      1,
      Math.min(limit, 3, Math.floor(duration / target))
    );
    const width = Math.min(duration, target);
    const suggestions = Array.from({ length: count }, (_, i): ShortClipCandidate => {
      const start = count === 1 ? 0 : ((duration - width) * i) / (count - 1);
      const end = Math.min(duration, start + width);
      return {
        id: `time-range-${start}-${end}`,
        start,
        end,
        evidence: "time-range",
        excerpt: "",
      };
    });
    return { suggestions, statements };
  }
  // Prefer existing complete cuts. If none fits the preset, leave partial
  // cuts editable but unchecked. Never lengthen a range to fit a contrast.
  if (revisions.length) for (const clip of scored)
    if (containing(revisions, clip.start) || containing(revisions, clip.end))
      clip.needsContext = true;
  const ranked = scored.sort(
    (a, b) => Number(!!a.needsContext) - Number(!!b.needsContext) ||
      b.score - a.score || a.start - b.start || a.end - b.end
  );
  const chosen: ShortClipCandidate[] = [];
  const regions = new Set<number>();
  // Give distant moments a chance before filling from the same portion of a long recording.
  for (const spread of [true, false]) {
    for (const item of ranked) {
      const region = Math.min(
        limit - 1,
        Math.floor((((item.start + item.end) * 0.5) / duration) * limit)
      );
      if (
        (spread && regions.has(region)) ||
        chosen.some(c => c.start < item.end && item.start < c.end)
      )
        continue;
      const { id, start, end, evidence, excerpt } = item;
      chosen.push({ id, start, end, evidence, excerpt,
        ...(item.needsContext || (evidence === "speech" && contextNeeded(units, start, end, settings[preset].gap))
          ? { needsContext: true as const } : {}),
      });
      regions.add(region);
      if (chosen.length === limit) break;
    }
    if (chosen.length === limit) break;
  }
  return { suggestions: chosen.sort((a, b) => a.start - b.start), statements };
}
