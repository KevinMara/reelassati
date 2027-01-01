import { normalizeTranscriptWords, spokenText } from "./transcript-timing";
import { shortReplyInside } from "./short-reply";
import { closingSpeakerAction, reviewedResponse } from "./source-response";
import type { TranscriptSegment } from "./workspace";

export type ShortClipPreset = "interview" | "general";
export interface ShortClipObservation {
  start: number;
  end: number;
  text: string;
  /** Optional corroboration for a review hint. Never a quote or a clock. */
  audioEvidence?: string;
  /** Present only when the observation is tied to this recording's clock. */
  confidence?: number | null;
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
  audioAbsent?: boolean;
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

type Utterance = ShortClipObservation & {
  speaker?: string;
  uncertainSpeaker?: boolean;
  enclosingQuestion?: { text: string; respondent?: string };
};
type Scored = ShortClipCandidate & { score: number; conversation?: "voice" | "reaction" };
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
// A host's final wish can refer back to the guest. Keep it editable when
// it reprises the preceding topic and only a farewell exchange follows.
const guestWish = /^(?:(?:चलिए[,\s]+)?(?:आशा|उम्मीद) है .*(?:आपके जैसे|आपकी तरह)|(?:(?:well|so)[,\s]+)?(?:i hope|we hope|hopefully)\b.*\blike you\b|(?:spero|speriamo)\b.*\bcome (?:te|lei)\b)/iu;
const farewellSeconds = 6;
function farewell(text: string) {
  const phrase = text.trim().replace(/[.!?…。！？؟।]+$/u, "").trim();
  if (/^(?:बहुत ){0,2}धन्यवाद(?: (?:मैम|सर))?$/u.test(phrase)) return "धन्यवाद";
  return thanksOnly.exec(phrase)?.[1].toLowerCase()
    .replace(/^thank.+$/u, "thank").replace(/^ευχαριστώ πολύ$/u, "ευχαριστώ");
}
// Strong causal links can cross a reflective pause. A closing tag on a
// statement is weaker evidence for Q&A than a separate interview question.
const consequence = /^(?:(?:entonces[,\s]+)?por eso|(?:and\s+)?that['’]s why|as a result|(?:ed è )?per questo|c['’]est pourquoi|deshalb)(?![\p{L}\d])/iu;
const tagQuestion = /,\s*(?:¿?no(?:\s+\p{L}+)?|¿?verdad|right|vero|oder|non|n['’]est-ce pas)\s*\?$/iu;
// Distinguish an interrupted take from a mid-sentence restart or a
// handoff. No new cut inside a timed caption is inferred here.
function stopped(a: Utterance, b?: Utterance) {
  if (!/\p{L}—[”’»"'）)\]]*$/u.test(a.text)) return false;
  if (!b || b.start - a.end > settings.interview.gap) return true;
  if (b.start - a.end < .9 || a.speaker !== b.speaker || a.uncertainSpeaker || b.uncertainSpeaker ||
      continuation.test(b.text) || !/^\p{Lu}/u.test(b.text)) return false;
  const words = a.text.toLowerCase().match(/\p{L}+/gu);
  const next = b.text.toLowerCase().match(/^\p{L}+/u)?.[0];
  return !!words && !!next && words[0] !== next && !next.startsWith(words[words.length - 1]);
}

// A caption may split a clause across a reflective pause. Also keep a
// tightly connected consequence in the same turn with its premise.
function attached(a: Utterance, b: Utterance, gap: number) {
  const pause = b.start - a.end;
  return pause <= gap && !a.uncertainSpeaker && !b.uncertainSpeaker &&
    a.speaker === b.speaker && !question.test(a.text) && !question.test(b.text) &&
    (/[,，]$/u.test(a.text) && /^\p{Ll}/u.test(b.text) ||
      pause <= .25 && /^(?:and so|e così|y así|et donc|und so)\s+\p{L}/iu.test(b.text) &&
      !/^(?:and so\s+(?:on|far|many|much|forth)|e così via|y así sucesivamente|und so weiter)\b/iu.test(b.text));
}

// A direct promise of an explanation often stands on its own caption.
const forwardLead = /^(?:(?:now[ ,]+)?(?:let (?:me|us)|let['’]s|i(?:['’]ll| will))\s+(?:(?:just|briefly|quickly|first)\s+)?(?:go over|walk you through|show you|explain|demonstrate|outline)\s+(?:the|these|this|our)|(?:ora|adesso)\s+(?:vi|ti)\s+(?:spiego|mostro|illustro)\s+(?:il|lo|i|la|le|gli))\s+[^,.!?:;]+[.!:…]$/iu;

// Two short exchanges of thanks after an answer are evidence of closure
// when the recording breaks off during the last one. A new remark, even
// one starting with thanks, does not count.
function brokenFarewell(units: Utterance[], j: number) {
  if (j + 3 !== units.length) return false;
  const host = units[j + 1], reply = units[j + 2];
  return reply.end - units[j].end <= farewellSeconds && reply.start - host.end <= .25 &&
    !!farewell(host.text) && stopped(reply) &&
    reply.text.replace(/(?:\s+(?:very|much|mille|beaucoup))?—$/iu, "")
      .split(/[.!?…。！？؟।]+/u).every(farewell);
}

function contextNeeded(units: Utterance[], start: number, end: number, gap: number) {
  const i = units.findIndex(u => u.start === start);
  if (i < 0) return false;
  const j = units.findIndex(u => u.end === end);
  if (j >= i) {
    const last = units[j], after = units[j + 1];
    // Keep an unfinished take or a promise to explain the next topic
    // editable at its original clocks. Do not silently select a substitute.
    if (stopped(last, after) || interrupted(last, after, gap) ||
        after && (attached(last, after, gap) ||
          after.start - end <= settings.interview.gap && after.speaker === last.speaker &&
          forwardLead.test(last.text))) return true;
  }
  const first = units[i], prior = units[i - 1];
  if (prior && attached(prior, first, gap)) return true;
  // A subtitle gap can separate the end of an addressed recap from
  // the exchange of thanks. Keep a possible missing clause reviewable,
  // without guessing an end time or joining a distant scene.
  const next = units[i + 1];
  const detached = j === i && next && !terminal.test(first.text) &&
    next.start - end > gap && next.start - end <= farewellSeconds &&
    units[units.length - 1].end - next.start <= farewellSeconds &&
    !first.uncertainSpeaker && !next.uncertainSpeaker && first.speaker === next.speaker;
  if (prior && (j === units.length - 1 || detached) && i + 2 < units.length && start - prior.end <= gap &&
      !question.test(prior.text) && guestWish.test(first.text) && sharedTopic(first.text, prior.text) &&
      units.slice(i + 1).every(u => farewell(u.text))) return true;
  if (j === i + 1 && question.test(first.text) && dependentWhy.test(first.text) &&
      priorStatement(units[j].text) && units[j].start - first.end <= gap) return true;
  if (!prior || question.test(first.text)) return false;
  // A bilingual sign-off is still a sign-off across host and guest turns.
  // Keep a direct reply to a question available without this warning.
  if (end === units.at(-1)?.end && end - start <= farewellSeconds && !question.test(prior.text)) {
    const parts = units.slice(i).flatMap(u => u.text.normalize("NFC")
      .split(/[,.!?…;。！？।\n]+/u).map(s => s.trim()).filter(Boolean));
    const phrases = parts.map(farewell);
    if (phrases.every(Boolean) && new Set(phrases).size >= 2) return true;
  }
  if (prior.speaker !== first.speaker) return false;
  if (start - prior.end <= settings.interview.gap && consequence.test(first.text) &&
      (!question.test(prior.text) || tagQuestion.test(prior.text))) return true;
  if (question.test(prior.text)) return false;
  if (start - prior.end <= gap &&
      (interrupted(prior, first, gap) || continuation.test(first.text)))
    return true;
  return false;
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
    ) {
      if (last.speaker !== span.speaker) last.uncertainSpeaker = true;
      continue;
    }
    if (
      last &&
      (span.start < last.end ||
        (!terminal.test(last.text) &&
          span.start - last.end < 0.9 &&
          (!last.speaker || !span.speaker || last.speaker === span.speaker)))
    ) {
      // The excerpt keeps both cues. Keep a separate pointer to the one
      // question an affirmation interrupted, only for matching an echo.
      last.enclosingQuestion = !last.uncertainSpeaker && !last.enclosingQuestion &&
        shortReplyInside(last, span) ? { text: last.text, respondent: span.speaker } : undefined;
      if (last.speaker !== span.speaker) last.uncertainSpeaker = true;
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
  preset: ShortClipPreset,
  cutoffs: Set<number>
): Scored[] {
  const { target, maximum, gap } = settings[preset];
  const result: Scored[] = [];
  const joins = units.map((u, j) => j > 0 && attached(units[j - 1], u, gap));
  for (let i = 0; i < units.length; i++) {
    const first = units[i];
    if (i && first.start-units[i-1].end<=gap &&
        first.end-units[i-1].start<=maximum &&
        !question.test(first.text) &&
        (joins[i] || question.test(units[i-1].text) || setup.test(units[i-1].text) || continuation.test(first.text))) continue;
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
      const next = units[j+1];
      const nearby = next && next.start-current.end<=gap;
      const cutoff = cutoffs.has(current.end);
      // Use the previous complete beat only if there is room for its
      // release. Otherwise keep the interrupted take for explicit review.
      if (cutoff && bestEnd >= i && current.start - units[bestEnd].end >= .25) {
        // A brief thanks can interrupt a respondent's correction. Require
        // a real sign-off before treating that earlier answer as complete.
        if (bestEnd !== j - 2 || !farewell(units[j - 1].text) || brokenFarewell(units, bestEnd)) break;
      }
      if (joins[j + 1] && next.end - first.start <= maximum) continue;
      // Keep a brief introductory word with the interview it introduces.
      // Let the question itself compete, without a second, isolated clip.
      if (preset === "interview" && j === i && length < .6 && /^\p{L}+\.$/u.test(first.text) &&
          (!i || first.start - units[i - 1].end > gap) && next && next.start - first.end <= .25 &&
          first.speaker === next.speaker && question.test(next.text)) {
        const reply = units[j + 2];
        if (reply && reply.start - next.end <= gap && reply.end - first.start <= maximum &&
            !question.test(reply.text)) continue;
      }
      // A question without its answer is a poor standalone interview cut.
      if (question.test(current.text) && (preset==="interview" || nearby)) continue;
      // Avoid ending on the enticing lead-in when the very next sentence
      // contains the explanation. If it won't fit, try another complete beat.
      if (!cutoff && nearby && (setup.test(current.text) || continuation.test(next.text) ||
          (interrupted(current, next, gap) && next.end - first.start <= maximum))) continue;
      const answer = question.test(first.text) && j > i;
      const speakerChange =
        answer &&
        first.speaker &&
        current.speaker &&
        first.speaker !== current.speaker;
      const cleanOpening = i === 0 || first.start - units[i - 1].end >= 0.9;
      const cleanEnding =
        j === units.length - 1 || next.start - current.end >= 0.9 ||
        (answer && terminal.test(current.text) && brokenFarewell(units, j));
      const score =
        1 -
        Math.abs(length - target) / target +
        (terminal.test(current.text) ? 0.65 : 0) +
        (cleanOpening ? 0.4 : 0) +
        (cleanEnding ? 0.6 : 0) +
        (answer ? (preset === "interview" ? 1.8 : .45) : 0) +
        (speakerChange ? 0.5 : 0);
      if (cutoff || score > bestScore) {
        bestEnd = j;
        bestScore = score;
      }
      if (cutoff) break;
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
function containing<T extends Utterance>(units: T[], time: number) {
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
  // Hindi has no ASCII word boundary after a Devanagari verb. Require a
  // first-person report in the past and the same voice in the present.
  const past = /(?:^|\s)मैं\s+(?:(?:भी|यही|ये|पहले)\s+){0,3}(?:कह|बोल)(त[ीा])\s+थ[ीा](?![\p{L}\p{M}])/u.exec(text);
  if (past) return next => {
    const now = /^(?:लेकिन|पर|मगर|किन्तु)\s+अब[,\s]+मैं\s+(?:ये\s+)?(?:कह|बोल)(त[ीा])\s+हूँ?(?![\p{L}\p{M}])/u.exec(next);
    return !!now && past[1] === now[1];
  };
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

// One speaker may explain where the old belief came from before revising
// it, then explicitly qualify the new advice. A different speaker, a new
// question or a gap ends this search. Never infer a new word boundary.
const learnedFrom = /^(?:यही सीखा|यह सीखा|that['’]s what (?:i|we) (?:learned|learnt|was taught)|è (?:quello|ciò) che (?:ho imparato|mi hanno insegnato))/iu;
const qualification = /^(?:(?:तो )?अब मैं (?:ये |यह )?नहीं (?:कह|बोल)त[ीा]|(?:now,? )?i(?:['’]m| am) not saying\b|(?:ora )?non (?:dico|sto dicendo) che\b)/iu;
const clarified = /^(?:मैं (?:ये |यह )?(?:कह|बोल)त[ीा] हूँ?|(?:what )?i(?:['’]m| am) saying\b|(?:quello che )?(?:dico|sto dicendo) (?:è |che ))/iu;
const additional = /^(?:साथ में ये भी कि |i(?:['’]d| would) also (?:say|add)\b|aggiungerei anche che\b)/iu;
const dependentReturn = /^(?:और (?:वहाँ|वहां|यहाँ|यहां) से|and from (?:there|here)|e da (?:lì|qui))[,\s]+/iu;
const echo = /^(?:आप भी (?:कह|बोल)त[ीे]|you (?:also )?used to say\b|anche tu dicevi\b)/iu;
const dependentWhy = /(?:ऐसा क्यों|why (?:do|did) you say that\b|perché (?:lo dici|dici (?:così|questo))\b)/iu;
const changeOfSubject = /^(?:now[,:]?\s+(?:about|on to|let['’]s talk about)\b|(?:changing|on another) (?:the )?subject\b|(?:ora|adesso)[,:]\s+|cambiando argomento\b|अब (?:बात करते हैं|दूसरी बात))/iu;

// Find a topic repeated in a short challenge and its follow-up question.
// This avoids dragging an introduction or a different topic into the cut.
function sharedTopic(a: string, b: string) {
  const words = (s: string) => s.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}]{5,}/gu) ?? [];
  const topic = new Set(words(a).filter(w => !/^(?:बोलती|बोलते|कहती|कहते|जाइए|would|should|anche|dicevi)$/u.test(w)));
  return words(b).some(w => topic.has(w));
}

// A speaker can revise a quotation that spans multiple sentences.
function revisedStatements(units: Utterance[], gap: number, reviewEdges?: Set<number>) {
  const spans: (Utterance & { statementStart: number; pivot: number; contextStart?: number;
    former: { at: number; until: number }[];
    answerEnd?: number; beforeGap?: { start: number; end: number; qualifier: Utterance };
    incomplete: boolean; firstIndex: number; lastIndex: number })[] = [];
  const adjacent = (i: number, maxGap = gap) => i < units.length &&
    !units[i - 1].uncertainSpeaker && !units[i].uncertainSpeaker &&
    units[i].start - units[i - 1].end <= maxGap &&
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
    const formerEnd = throughQuote(i);
    let pivot = formerEnd + 1;
    if (!pivot || !adjacent(pivot)) continue;
    let pivotText = units[pivot].text.normalize("NFC");
    if (learnedFrom.test(pivotText)) {
      // When both sentences share one clock, listen from that cue. Never
      // interpolate a pivot inside it from the relative lengths of the text.
      const restatement = pivotText.split(/[.!।]\s+/u).slice(1).find(revisedBy);
      if (restatement) pivotText = restatement;
      else if (adjacent(pivot + 1)) pivotText = units[++pivot].text.normalize("NFC");
    }
    if (!revisedBy(pivotText)) continue;
    let last = throughQuote(pivot);
    if (last < pivot) continue;
    let answerEnd: number | undefined;
    let qualifierIndex: number | undefined;
    let incomplete = false;
    for (let j = last + 1; j <= pivot + 8 && adjacent(j); j++) {
      if (changeOfSubject.test(units[j].text) && !qualification.test(units[j].text)) break;
      if (!qualification.test(units[j].text)) continue;
      const together = units[j].text.split(/[.!।]\s+/u).slice(1).some(t => clarified.test(t));
      // A detached “and from there …” before an explicit addendum can
      // point back to missing speech. Only flag those two cut edges for
      // review. Keep the earlier pair, original clocks and ranking intact.
      if (reviewEdges && !together && adjacent(j + 1, settings.interview.gap) &&
          adjacent(j + 2, .9) && additional.test(units[j + 2].text)) {
        const tail = units[j + 1];
        const lead = dependentReturn.exec(tail.text);
        if (lead && tail.start - units[j].end >= .9 && !changeOfSubject.test(tail.text.slice(lead[0].length))) {
          reviewEdges.add(units[j].end);
          reviewEdges.add(tail.start);
          // A complete explanation may precede the doubtful qualification.
          // Never shorten the detected change of view itself.
          if (j > last + 1 && terminal.test(units[j - 1].text))
            qualifierIndex = j;
        }
      }
      // A partial subtitle file may stop at “I'm not saying …” or in the
      // middle of the restatement. Offer a manual preview without implying
      // that the unfinished statement is safe to select on its own.
      const fragment = !together && adjacent(j + 1) && clarified.test(units[j + 1].text) &&
        !terminal.test(units[j + 1].text) && !adjacent(j + 2);
      if ((j === units.length - 1 && (!together || !terminal.test(units[j].text))) || fragment) {
        last = fragment ? j + 1 : j;
        incomplete = true;
        break;
      }
      if (!together && (!adjacent(j + 1) || !clarified.test(units[j + 1].text))) continue;
      const answer = together ? j : j + 1;
      if (!terminal.test(units[answer].text)) continue;
      last = answer;
      answerEnd = units[last].end;
      if (adjacent(last + 1) && additional.test(units[last + 1].text) &&
          terminal.test(units[last + 1].text)) last++;
      break;
    }
    // Include the same nearby question that discovery pairs with the answer.
    // A word decoder may leave an apparent gap inside that question.
    const previous = units[i - 1];
    const outer = previous?.enclosingQuestion;
    const prior = outer && echo.test(outer.text) &&
      (!outer.respondent || outer.respondent === first.speaker)
      ? { ...previous, text: outer.text, uncertainSpeaker: false } : previous;
    let start = prior && question.test(prior.text) && first.start - prior.end <= gap
      ? prior.start : first.start;
    let statementStart = first.start;
    let contextStart: number | undefined;
    const why = units[i - 3], earlier = units[i - 2];
    let admission: number | undefined;
    if ((answerEnd || incomplete || qualifierIndex !== undefined) &&
        i >= 2 && start === prior.start && echo.test(prior.text) &&
        priorStatement(earlier.text)?.(pivotText) && earlier.speaker === first.speaker &&
        !earlier.uncertainSpeaker && !prior.uncertainSpeaker &&
        prior.start - earlier.end < .9 && first.start - prior.end < .9) {
      // The speaker already admitted the old view, then the interviewer
      // repeated it. Prefer the admission when a full question won't fit.
      admission = earlier.start;
      if (answerEnd || incomplete) start = statementStart = admission;
    }
    if (admission !== undefined && why && question.test(why.text) && dependentWhy.test(why.text) &&
        !why.uncertainSpeaker && why.speaker === prior.speaker && earlier.start - why.end < .9) {
      let head = i - 3;
      while (head > 0 && head > i - 5) {
        const prev = units[head - 1];
        if (prev.speaker !== why.speaker || prev.uncertainSpeaker || question.test(prev.text) ||
            units[head].start - prev.end >= .9 || !sharedTopic(prev.text, prior.text)) break;
        head--;
      }
      if (head < i - 3 || sharedTopic(why.text, prior.text)) contextStart = units[head].start;
    }
    // Require the question and its echoed subject before proposing a shorter
    // answer. Preserve the measured comparison interval for manual review.
    const beforeGap = !answerEnd && !incomplete && admission !== undefined &&
      contextStart !== undefined && qualifierIndex !== undefined
      ? { start: admission, end: units[qualifierIndex - 1].end, qualifier: units[qualifierIndex] }
      : undefined;
    // Keep an admission, its echo and the repeated view independently removable.
    // A multi-sentence quote and the words introducing it are a single claim.
    const former = [{ at: first.start, until: units[formerEnd].end }];
    if (statementStart < first.start)
      former.unshift({ at: earlier.start, until: earlier.end }, { at: prior.start, until: prior.end });
    spans.push({ start, statementStart, pivot: units[pivot].start, end: units[last].end, beforeGap, former,
      contextStart, answerEnd, incomplete, firstIndex: Math.max(0, i - 5),
      lastIndex: beforeGap && qualifierIndex !== undefined ? qualifierIndex - 1 : last, text: "" });
    i = last;
  }
  return spans;
}

/** Reuse the pairs recognized during clipping without suggesting a trim.
 * The pivot names a timed utterance to check, never a verified word boundary. */
export function statementIntervals(segments: TranscriptSegment[], duration: number) {
  return statementComparisons(segments, duration).map(({ at, pivot, until }) => ({ at, pivot, until }));
}

export function statementComparisons(segments: TranscriptSegment[], duration: number) {
  return revisedStatements(speechUnits(segments, duration), settings.general.gap)
    .filter(span => !span.incomplete)
    .map(({ statementStart, pivot, answerEnd, end, former }) =>
      ({ at: statementStart, pivot, until: answerEnd ?? end, former }));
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

// With no word clocks, a shot of someone speaking is a poor automatic
// boundary. A reaction alone, a voice over an action or a face isn't enough.
function conversationBeat(text: string, audio = "") {
  if (/\b(?:silent(?:ly)?|mute[ds]?|music only|no (?:spoken|speech|voice|dialogue|audio)|not (?:speaking|talking)|without speaking|in silenzio|senza (?:parlare|voce)|en silencio|sin hablar)\b/iu.test(text + " " + audio)) return;
  // Protect demonstrated actions. "Open" alone can also be an adjective.
  if (/\b(?:cursore?|clicks?|taps?|presses|selects|drags|opens|saves|button|menu|toolbar|pulsante|botón|clicca|preme|seleziona|trascina|apre|salva|pulsa|hace clic)\b/iu.test(text)) return;
  if (/\b(?:speaks?|speaking|talks?|talking|parla|parlando|habla|hablando) (?:to |a |in |on |into |con |en )?(?:the )?(?:camera|cámara|telecamera|microphone|microfono)\b/iu.test(text)) return "voice";
  if (!/\b(?:interviewe[er]|guest|host|speaker|listener|intervistat[oa]|intervistatrice|intervistatore|ospite|entrevistad[oa]|entrevistador[ao]?|invitad[oa])\b/iu.test(text)) return;
  if (/\b(?:speaks|speaking|talks|talking|replies|explains|parla|risponde|habla|responde)\b/iu.test(text)) return "voice";
  if (!/\b(?:nods?|smiles?|gestures?|turns? (?:to|towards?)|annuisce|sorride|asiente|sonríe)\b/iu.test(text)) return;
  return /\b(?:spoken (?:reply|answer)|speaks|talks|replies|parla|risponde|habla|responde)\b/iu.test(audio)
    ? "voice" : "reaction";
}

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

// A short final response by the speaker can belong to the preceding words.
// Require both picture and nonverbal sound evidence. A listener, another
// speaking turn or an isolated face is not enough to extend a speech clock.
function closingResponse(input: ShortClipDiscoveryInput, last?: Utterance) {
  if (!last || last.uncertainSpeaker || last.enclosingQuestion || input.audioAbsent ||
      question.test(last.text) || farewell(last.text) ||
      input.segments?.some(s => s.end > last.end || (s.speaker && s.speaker !== last.speaker) ||
        s.words?.some(w => w.end > last.end))) return;
  const tail = input.observations?.filter(o => o.end > last.end);
  if (tail?.length !== 1) return;
  const beat = tail[0];
  if (reviewedResponse(beat, beat.text, last.end, input.duration)) return beat;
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
  const reviewEdges = new Set<number>();
  const revisions = revisedStatements(units, settings[preset].gap, reviewEdges);
  // Discovery can include the question. Removing just that question
  // still keeps both statements and doesn't split the change of view.
  const statements = revisions.filter(span => !span.incomplete)
    .map(span => ({ start: span.statementStart, end: span.answerEnd ?? span.end }));
  const cutoffs = new Set(units.filter((u, j) => stopped(u, units[j + 1])).map(u => u.end));
  const scored = speechCandidates(units, preset, cutoffs);
  for (const clip of scored) if (cutoffs.has(clip.end)) clip.needsContext = true;
  // Scoring for a short duration can hide the only complete answer. Offer
  // its measured range as a separate candidate if it fits the chosen preset.
  for (const span of revisions) {
    const answerEnd = span.answerEnd ?? span.beforeGap?.end;
    if (!answerEnd) continue;
    const start = preset === "interview" && span.contextStart !== undefined &&
      answerEnd - span.contextStart <= maximum ? span.contextStart : span.beforeGap?.start ?? span.start;
    const end = span.answerEnd && span.end - start <= maximum ? span.end : answerEnd;
    if (end - start > maximum) continue;
    if (span.beforeGap) {
      const q = span.beforeGap.qualifier;
      if (q.end - q.start <= maximum)
        scored.push({ ...candidate("speech", q.start, q.end, q.text, 6), needsContext: true });
    }
    const excerpt = units.slice(span.firstIndex, span.lastIndex + 1)
      .filter(u => u.start >= start && u.end <= end).map(u => u.text).join(" ");
    scored.push(candidate("speech", start, end, excerpt, 6));
  }
  const passages = connectedPassages(units, scored);
  const last = units.at(-1);
  const response = closingResponse(input, last);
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
    if (end - start <= maximum) {
      const clip = candidate(
        "observation",
        start,
        end,
        text,
        (preset === "general" ? 4 : 0.5) -
          Math.abs(end - start - target) / target
      );
      // A low-confidence observation or mismatched review clock cannot
      // extend the sentence or justify a detached response on its own.
      if (last && !input.audioAbsent && closingSpeakerAction(scene, text, last.end, duration))
        clip.needsContext = true;
      if (!units.length && !input.audioAbsent && (start > 0 || end < duration))
        clip.conversation = conversationBeat(text, scene.audioEvidence);
      scored.push(clip);
    }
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
  // cuts editable but unchecked. Never lengthen a range past the preset.
  if (revisions.length) {
    const questions = revisions.flatMap(s => s.contextStart === undefined ? [] :
      [{ start: s.contextStart, end: s.start, text: "" }]);
    const unfinished = revisions.filter(s => s.incomplete);
    for (const clip of scored) {
      const ending = containing(revisions, clip.end);
      if (containing(revisions, clip.start) || (ending && ending.answerEnd !== clip.end) ||
          unfinished.some(span => clip.start < span.end && clip.end > span.start) ||
          containing(questions, clip.end)) clip.needsContext = true;
    }
  }
  const ranked = scored.sort(
    (a, b) => Number(!!a.needsContext) - Number(!!b.needsContext) ||
      b.score - a.score || a.start - b.start || a.end - b.end
  );
  // Apply after ranking so the original clocks, order and limits stand.
  // Only follow contiguous reactions close to explicit speech.
  if (!units.length && ranked.some(c => c.conversation === "voice")) {
    const beats = [...ranked].sort((a, b) => a.start - b.start || a.end - b.end);
    for (const [i, beat] of beats.entries()) {
      if (beat.conversation !== "voice") continue;
      beat.needsContext = true;
      for (const step of [-1, 1]) {
        let last = beat;
        for (let j = i + step; beats[j]?.conversation === "reaction"; j += step) {
          const next = beats[j];
          const gap = step > 0 ? next.start - last.end : last.start - next.end;
          const distance = step > 0 ? next.start - beat.end : beat.start - next.end;
          if (gap < 0 || gap >= .9 || distance > settings.interview.gap) break;
          next.needsContext = true;
          last = next;
        }
      }
    }
  }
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
        // A stopped take can fill an otherwise empty slot after complete
        // choices. It must not claim a region just because the take ended.
        (spread && (regions.has(region) || (item.evidence === "speech" && cutoffs.has(item.end)))) ||
        chosen.some(c => c.start < item.end && item.start < c.end)
      )
        continue;
      const { id, start, end, evidence, excerpt } = item;
      const needsContext = item.needsContext || (evidence === "speech" &&
        (reviewEdges.has(start) || reviewEdges.has(end) ||
          contextNeeded(units, start, end, settings[preset].gap)));
      // Rank and check the original word clocks first. The response has
      // no words of its own and must never displace a selected passage.
      if (response && evidence === "speech" && !needsContext && end === last?.end &&
          response.end - start <= maximum && !chosen.some(c => c.start >= end && c.start < response.end)) {
        chosen.push({ id: `speech-${start}-${response.end}`, start, end: response.end, evidence, excerpt });
      } else {
        chosen.push({ id, start, end, evidence, excerpt, ...(needsContext ? { needsContext: true as const } : {}) });
      }
      regions.add(region);
      if (chosen.length === limit) break;
    }
    if (chosen.length === limit) break;
  }
  return { suggestions: chosen.sort((a, b) => a.start - b.start), statements };
}
