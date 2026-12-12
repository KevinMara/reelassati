import {
  normalizeSourceVisualEvidence,
  type SourceVisualEvidence,
} from "./source-visual-evidence";
import { normalizeTranscriptWords, spokenText } from "./transcript-timing";
import type { SourceSpeech } from "./source-speech";

export interface SourceObservation {
  start: number;
  end: number;
  visualEvidence: string;
  audioEvidence: string;
  confidence: number | null;
}
export interface SourceReview {
  assetId: string;
  reviewedAt: string;
  summary: string;
  captions: "present" | "absent" | "unknown";
  captionNote: string;
  audio: "present" | "absent" | "unknown";
  audioNote: string;
  ending?: ObservedEnding | null;
  visualProtection?: SourceVisualEvidence;
  /** Observed source facts only; proposals remain in the analyzer report. */
  observations?: SourceObservation[];
  moments: Array<{ start: number; end: number; note: string }>;
}
export interface ObservedEnding {
  time: number;
  confidence: number;
  completed: boolean;
  trailingContent: "empty" | "meaningful" | "unknown";
  note: string;
}

// Older reviews sometimes used "present" for all visible text while explicitly
// identifying it as interface instructions only. Accept an unqualified conclusion,
// never a keyword, a local denial, or an inference from the language of the text.
function interfaceOnly(note: string) {
  const sentences = note.normalize("NFKC").toLowerCase().trim().split(/(?<=[.!?])\s+/);
  const conclusion = sentences.pop()?.replace(/[.!]$/, "") ?? "";
  if (sentences.some(s =>
    /\b(?:captions?|subtitles|spoken|speech|dialogue?|lyrics|karaoke|translated|parlato|dialoghi?|sottotitoli|tradotti|incerto|uncertain)\b/u.test(s)
  )) return false;
  return /^(?:(?:these|they) are |only )?(?:ui|interface|on-screen) (?:labels|instructions|prompts)(?: only)?,? (?:not|no) (?:speech|spoken|dialogue) (?:captions|subtitles)$/u.test(conclusion) ||
    /^(?:(?:these|they) are not|no) (?:speech|spoken|dialogue) (?:captions|subtitles)[,;]? (?:but |only |just )?(?:ui|interface|on-screen) (?:labels|instructions|prompts)(?: only)?$/u.test(conclusion) ||
    /^non sono (?:captions?|sottotitoli) (?:di|del) parlato,? ma (?:solo )?(?:istruzioni|etichette) (?:dell['’]interfaccia|a schermo)(?: (?:del )?tutorial)?$/u.test(conclusion);
}

/** Reconcile only the prepared copy. Keep the original note and every visual
 * protection region. A translated subtitle need not match speech verbatim, so
 * a text mismatch alone can never override an existing subtitle finding. */
export function reconcileSourceCaptions(
  review: SourceReview,
  speech: SourceSpeech
): SourceReview {
  const evidence = review.visualProtection;
  if (
    review.captions !== "present" ||
    review.assetId !== speech.assetId ||
    speech.range ||
    !speech.segments.length ||
    !interfaceOnly(review.captionNote) ||
    evidence?.coverage !== "complete" ||
    !evidence.sourceDuration ||
    !evidence.observedText.length
  ) return review;
  const regions = evidence.regions.filter(r => r.kind === "text");
  if (!regions.length || evidence.observedText.some(t =>
    t.confidence <= 0 || !regions.some(r =>
      r.id === t.regionId && r.start <= t.start && r.end >= t.end
    )
  )) return review;
  for (const region of regions) {
    let through = region.start;
    for (const entry of evidence.observedText
      .filter(t => t.regionId === region.id)
      .sort((a, b) => a.start - b.start)) {
      if (entry.start > through) return review;
      through = Math.max(through, entry.end);
    }
    if (region.confidence <= 0 || through < region.end) return review;
  }
  const lines = evidence.observedText.map(t => spokenText(t.text));
  const phrases: string[] = [];
  for (const segment of speech.segments) {
    const words = normalizeTranscriptWords(segment.text, segment.words);
    const phrase = spokenText(segment.text);
    if (!phrase || !words || !(segment.start >= 0 && segment.end <= evidence.sourceDuration) ||
        words.some(w => w.start < segment.start || w.end > segment.end) ||
        lines.some(line => line.includes(phrase))) return review;
    phrases.push(phrase);
  }
  // A complete visible line matching speech anywhere on this source is a
  // counterexample, including captions spanning two transcription segments.
  const words = phrases.join("");
  if (lines.some(line => !line || words.includes(line))) return review;
  return { ...review, captions: "absent" };
}

export function normalizeReview(
  value: unknown,
  duration?: number
): Pick<
  SourceReview,
  | "captions"
  | "captionNote"
  | "audio"
  | "audioNote"
  | "ending"
  | "visualProtection"
> {
  const row =
    value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : {};
  const state = (v: unknown): SourceReview["captions"] =>
    v === "present" || v === "absent" ? v : "unknown";
  const end =
    row.ending && typeof row.ending === "object"
      ? (row.ending as Record<string, unknown>)
      : null;
  const ending: ObservedEnding | null =
    end &&
    typeof end.time === "number" &&
    Number.isFinite(end.time) &&
    end.time > 0 &&
    (!duration || end.time <= duration) &&
    typeof end.confidence === "number" &&
    Number.isFinite(end.confidence) &&
    end.confidence >= 0 &&
    end.confidence <= 1 &&
    typeof end.note === "string" &&
    end.note.trim()
      ? {
          time: end.time,
          confidence: end.confidence,
          completed: end.completed === true,
          trailingContent:
            end.trailingContent === "empty" ||
            end.trailingContent === "meaningful"
              ? end.trailingContent
              : "unknown",
          note: end.note.slice(0, 1500),
        }
      : null;
  return {
    visualProtection: normalizeSourceVisualEvidence(
      row.visualProtection,
      duration
    ),
    ending,
    captions: state(row.captions),
    captionNote:
      typeof row.captionNote === "string"
        ? row.captionNote.slice(0, 1500)
        : "Caption visibility was not established.",
    audio: state(row.audio),
    audioNote:
      typeof row.audioNote === "string"
        ? row.audioNote.slice(0, 1500)
        : "Audio was not assessed.",
  };
}

export function normalizeSourceObservations(
  value: unknown,
  duration?: number
): SourceObservation[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 180).flatMap(candidate => {
    if (!candidate || typeof candidate !== "object") return [];
    const row = candidate as Record<string, unknown>;
    if (
      typeof row.start !== "number" ||
      !Number.isFinite(row.start) ||
      row.start < 0 ||
      typeof row.end !== "number" ||
      !Number.isFinite(row.end) ||
      row.end <= row.start ||
      (duration !== undefined && row.end > duration + 0.000001)
    )
      return [];
    const visualEvidence =
      typeof row.visualEvidence === "string"
        ? row.visualEvidence.trim().slice(0, 3000)
        : "";
    const audioEvidence =
      typeof row.audioEvidence === "string"
        ? row.audioEvidence.trim().slice(0, 3000)
        : "";
    if (!visualEvidence && !audioEvidence) return [];
    return [
      {
        start: row.start,
        end: row.end,
        visualEvidence,
        audioEvidence,
        confidence:
          typeof row.confidence === "number" &&
          Number.isFinite(row.confidence) &&
          row.confidence >= 0 &&
          row.confidence <= 1
            ? row.confidence
            : null,
      },
    ];
  });
}

/** Deliberately excludes legacy mixed notes, summaries, improvements and
 * rationale. A saved recommendation is not a human request or a source fact. */
export function sourceReviewFacts(review: SourceReview): SourceReview {
  const observations = normalizeSourceObservations(review.observations);
  return {
    assetId: review.assetId,
    reviewedAt: review.reviewedAt,
    summary: "",
    ...normalizeReview(review),
    observations,
    moments: observations.map(row => ({
      start: row.start,
      end: row.end,
      note: [
        row.visualEvidence && `Observed picture: ${row.visualEvidence}`,
        row.audioEvidence && `Observed audio: ${row.audioEvidence}`,
      ]
        .filter(Boolean)
        .join("\n"),
    })),
  };
}
