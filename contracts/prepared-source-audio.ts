import { sourceReviewFacts, type SourceReview } from "./source-review";
import type { EditProject } from "./workspace";

/** Replace only explicit lack-of-access statements, never an acoustic observation. */
const unassessedAudioClause = (text: string) =>
  /^(?:(?:audio|sound)(?: (?:was|is))? (?:not (?:supplied|provided|available|verified|assessed)|unavailable|unverified|unknown|(?:could not|cannot) be (?:verified|assessed|heard))|speech inferred (?:only )?from (?:the )?captions|no (?:music|noise) confirmed|(?:music|noise|music and noise)(?: (?:were|was|are|is))? not (?:assessed|verified))$/i.test(
    text
  );

const audioClauses = (text: string) =>
  text
    .split(/;|(?<=[.!?])\s+/)
    .map(clause => clause.trim())
    .filter(Boolean);
const assessedAudioClauses = (clauses: string[]) =>
  clauses.filter(text => !unassessedAudioClause(text.replace(/[.!?]+$/, "")));
export function withMeasuredSpeechStatus(review: SourceReview): SourceReview {
  const retained = assessedAudioClauses(audioClauses(review.audioNote));
  return {
    ...review,
    audio: "present",
    audioNote: retained.length
      ? `Timed source speech is available. ${retained.join(" ")} Transcription does not assess music or noise.`
      : "Timed source speech is available. Music and noise were not assessed.",
  };
}

export function withMeasuredSilence(review: SourceReview): SourceReview {
  const audioNote = "Digital silence measured across all decoded channels of this source.";
  return sourceReviewFacts({
    ...review,
    audio: "absent",
    audioNote,
    observations: review.observations?.map(row => ({
      ...row,
      audioEvidence: audioNote,
    })),
  });
}

export function reconcileMeasuredSpeech(
  review: SourceReview,
  segments: EditProject["transcript"]
): SourceReview {
  const measured = segments.filter(
    segment =>
      segment.text.trim() &&
      Number.isFinite(segment.start) &&
      Number.isFinite(segment.end) &&
      segment.start >= 0 &&
      segment.end > segment.start
  );
  if (!measured.length) return review;
  const observations = (review.observations ?? []).map(observation => {
    const overlapping = measured.filter(
      segment =>
        segment.start < observation.end && segment.end > observation.start
    );
    if (!overlapping.length) return observation;
    const clauses = audioClauses(observation.audioEvidence);
    const retained = assessedAudioClauses(clauses);
    if (clauses.length && retained.length === clauses.length)
      return observation;
    const speech = overlapping.flatMap(segment => {
      const words = segment.words?.filter(
        word =>
          word.text.trim() &&
          Number.isFinite(word.start) &&
          Number.isFinite(word.end) &&
          word.end > word.start &&
          word.start >= segment.start &&
          word.end <= segment.end &&
          word.start < observation.end &&
          word.end > observation.start
      );
      if (words?.length)
        return [
          {
            start: Math.min(...words.map(word => word.start)),
            end: Math.max(...words.map(word => word.end)),
            text: words.map(word => word.text).join(" "),
          },
        ];
      // A segment's enclosing range is not proof of speech in a gap between
      // its timed words. Never fill such a gap with neighboring dialogue.
      if (segment.words?.length) return [];
      const complete =
        segment.start >= observation.start && segment.end <= observation.end;
      return [
        {
          start: Math.max(segment.start, observation.start),
          end: Math.min(segment.end, observation.end),
          // A partial segment does not locate its individual words in this interval.
          text: complete && !segment.words?.length ? segment.text : "",
        },
      ];
    });
    if (!speech.length) return observation;
    const time = (seconds: number) =>
      String(Math.round(seconds * 1_000_000) / 1_000_000);
    const facts = speech.map(item =>
      item.text
        ? `Measured source speech (${time(item.start)}–${time(item.end)}s): ${JSON.stringify(item.text)}.`
        : `A measured transcript segment overlaps ${time(item.start)}–${time(item.end)}s; exact speech timing and words within this interval are not established.`
    );
    return {
      ...observation,
      audioEvidence: [
        ...retained.map(text => (/[.!?]$/.test(text) ? text : `${text}.`)),
        ...facts,
        "Transcription does not assess music or noise.",
      ].join(" "),
    };
  });
  return sourceReviewFacts({ ...review, observations });
}
