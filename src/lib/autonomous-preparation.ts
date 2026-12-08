import type { Asset, EditProject } from "@contracts/workspace";
import {
  normalizeReview,
  normalizeSourceObservations,
  sourceReviewFacts,
  type SourceObservation,
  type SourceReview,
} from "@contracts/source-review";
import { mapChatTranscript } from "./editor-chat-execution";
import { captionOwner } from "@contracts/caption-ownership";
import {
  normalizeSavedAnalyzerReports,
  type AutonomousReviewOrigin,
  type SavedAnalyzerReport,
} from "@contracts/analyzer-report";
import { normalizeVideoStructure } from "@contracts/video-analysis";

/** Sound-design assets are not dialogue, including vocal SFX such as a shout.
 * Use recorded origin, never duration or filenames, to make this decision. */
export function isAutonomousSpeechSource(asset: Asset) {
  return (
    (asset.kind === "video" || asset.kind === "audio") &&
    !asset.variantGroupId?.startsWith("builtin-audio:") &&
    !asset.variantGroupId?.startsWith("shared-catalog:") &&
    asset.provenance?.operation !== "audio-generation"
  );
}

/** Captions on another source are not evidence that this source was transcribed.
 * Linked picture/sound share a speech clock; do not buy it twice. */
export function autonomousTranscriptTargets(
  project: EditProject,
  asset: Asset
) {
  const review = project.sourceReviews?.find(r => r.assetId === asset.id);
  if (!isAutonomousSpeechSource(asset)) return [];
  if (review?.captions === "present" || review?.audio === "absent") return [];
  return project.clips.filter(
    clip =>
      clip.assetId === asset.id &&
      !clip.muted &&
      clip.volume !== 0 &&
      !clip.graphic &&
      !clip.transitionHandle &&
      !project.clips.some(
        peer =>
          peer.linkId &&
          peer.linkId === clip.linkId &&
          project.sourceReviews?.some(
            r => r.assetId === peer.assetId && r.captions === "present"
          )
      ) &&
      !project.transcript.some(segment => {
        const owner = captionOwner(project, segment);
        return (
          owner?.id === clip.id ||
          Boolean(owner?.linkId && owner.linkId === clip.linkId)
        );
      })
  );
}

type Review = Pick<
  Awaited<ReturnType<typeof import("./analyze-media").analyzeMedia>>,
  "summary" | "review" | "retention"
> &
  Partial<
    Pick<
      Awaited<ReturnType<typeof import("./analyze-media").analyzeMedia>>,
      "insights"
    >
  > & { savedAt?: string; preparation?: AutonomousReviewOrigin };
type Transcript = {
  transcript: string;
  segments: EditProject["transcript"];
  provenance?: import("@contracts/compliance").ContentProvenance;
};
export type AutonomousPreparationCache = {
  reviews: Map<string, Review>;
  transcripts: Map<string, Transcript>;
  /** One foreground attempt per source/run, including a rejected attempt. */
  reviewAttempts: Map<string, Promise<Review>>;
};
export function createAutonomousPreparationCache(): AutonomousPreparationCache {
  return {
    reviews: new Map(),
    transcripts: new Map(),
    reviewAttempts: new Map(),
  };
}

export function hasCompleteAutonomousLayout(review: Review, asset: Asset) {
  return (
    normalizeReview(review.review, asset.duration).visualProtection
      ?.coverage === "complete"
  );
}

function matchesPreparation(
  origin: AutonomousReviewOrigin,
  asset: Asset,
  platform: string,
  language: string
) {
  return (
    origin.purpose === "automatic-source-layout-v1" &&
    origin.assetId === asset.id &&
    origin.bytes === asset.size &&
    origin.contentType === asset.contentType &&
    asset.duration !== undefined &&
    Math.abs(origin.duration - asset.duration) <= 0.001 &&
    origin.platform === platform &&
    origin.language === language.toLowerCase().split("-")[0]
  );
}

/** Legacy reports need complete spatial coverage to replace targeted preparation.
 * A matching targeted review may honestly record gaps in its observations. */
export function findSavedAutonomousReview(
  asset: Asset,
  platform: EditProject["platform"],
  reports: SavedAnalyzerReport[] | undefined,
  requireSpatialEvidence = false,
  preparationLanguage?: string
): Review | undefined {
  if (asset.kind !== "video" || !asset.duration) return;
  const candidates = reports
    ?.filter(
      candidate =>
        candidate?.assetId === asset.id &&
        candidate.platform === platform &&
        Math.abs(candidate.duration - asset.duration!) <= 0.001
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const report = normalizeSavedAnalyzerReports(candidates).find(
    candidate =>
      candidate.result.review &&
      normalizeVideoStructure(
        candidate.result.structure,
        candidate.result.insights
      ).length === 5 &&
      (!requireSpatialEvidence ||
        (candidate.result.preparation && preparationLanguage
          ? matchesPreparation(candidate.result.preparation, asset, platform, preparationLanguage)
          : normalizeReview(candidate.result.review, asset.duration)
              .visualProtection?.coverage === "complete"))
  );
  if (!report) return;
  const review = normalizeReview(report.result.review, asset.duration);
  return {
    savedAt: report.createdAt,
    preparation: report.result.preparation,
    summary: report.result.summary,
    review,
    insights: structuredClone(report.result.insights),
    retention: report.result.insights.map(interval => ({
      start: interval.start,
      end: interval.end,
      score: interval.attention!,
      note: interval.rationale,
    })),
  };
}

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
function withMeasuredSpeechStatus(review: SourceReview): SourceReview {
  const retained = assessedAudioClauses(audioClauses(review.audioNote));
  return {
    ...review,
    audio: "present",
    audioNote: retained.length
      ? `Timed source speech is available. ${retained.join(" ")} Transcription does not assess music or noise.`
      : "Timed source speech is available. Music and noise were not assessed.",
  };
}

function reconcileMeasuredSpeech(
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

/** A failed later step must not repurchase completed source preparation.
 * This cache lives only in the open editor, and is scoped to its exact inputs. */
export async function prepareAutonomousSources(input: {
  project: EditProject;
  sources: Asset[];
  captions: boolean;
  speechTiming?: boolean;
  reviewLanguage?: string;
  context: string;
  /** Changes only for a new explicit user run; never schedules another attempt. */
  runId?: string;
  savedReports?: SavedAnalyzerReport[];
  cache: AutonomousPreparationCache;
  checkpoint: () => void;
  review: (asset: Asset) => Promise<Review>;
  transcribe: (asset: Asset) => Promise<Transcript>;
}) {
  const working = structuredClone(input.project);
  const analysis: Array<{
    assetId: string;
    observations: SourceObservation[];
    visualProtection: ReturnType<typeof normalizeReview>["visualProtection"];
  }> = [];
  const keys = new Map<string, string>();
  for (const asset of input.sources) {
    input.checkpoint();
    const key = JSON.stringify([
      input.context,
      asset.id,
      asset.size,
      asset.duration,
      asset.contentType,
      input.project.platform,
    ]);
    keys.set(asset.id, key);
    if (asset.kind === "video") {
      const cached = input.cache.reviews.get(key);
      const saved = findSavedAutonomousReview(
        asset,
        input.project.platform,
        input.savedReports,
        true,
        input.reviewLanguage ?? "en"
      );
      const reusableCached =
        cached && (cached.preparation
          ? matchesPreparation(cached.preparation, asset, input.project.platform, input.reviewLanguage ?? "en")
          : hasCompleteAutonomousLayout(cached, asset))
          ? cached
          : undefined;
      // Reusing a targeted review preserves its gaps. Graphic preflight still
      // requires actual spatial coverage at the proposed times and positions.
      const preferSaved =
        saved &&
        (!reusableCached ||
          (saved.savedAt &&
            (!reusableCached.savedAt ||
              saved.savedAt > reusableCached.savedAt)));
      let result = preferSaved ? saved : reusableCached;
      if (!result) {
        const attemptKey = JSON.stringify([key, input.runId ?? ""]);
        let attempt = input.cache.reviewAttempts.get(attemptKey);
        if (!attempt) {
          input.checkpoint();
          attempt = Promise.resolve().then(() => {
            input.checkpoint();
            return input.review(asset);
          });
          input.cache.reviewAttempts.set(attemptKey, attempt);
        }
        // Share one foreground attempt even if it fails. An explicit new run
        // can retry work that never completed.
        result = await attempt;
      }
      input.checkpoint();
      input.cache.reviews.set(key, {
        ...result,
        savedAt: result.savedAt ?? new Date().toISOString(),
      });
      const observed = normalizeSourceObservations(
        result.insights,
        asset.duration
      );
      const review = sourceReviewFacts({
        assetId: asset.id,
        reviewedAt: new Date().toISOString(),
        summary: "",
        ...normalizeReview(result.review, asset.duration),
        observations: observed,
        moments: [],
      });
      working.sourceReviews = [
        ...(working.sourceReviews ?? []).filter(r => r.assetId !== asset.id),
        review,
      ];
    }
  }
  // Review every picture source before deciding which speech clocks are needed.
  // Library order must not make linked sound buy duplicate burned-in captions.
  for (const asset of input.sources) {
    input.checkpoint();
    const key = keys.get(asset.id)!;
    const measuredSpeech = working.sourceSpeech
      ?.find(s => s.assetId === asset.id)
      ?.segments.some(
        segment =>
          segment.text.trim() &&
          Number.isFinite(segment.start) &&
          Number.isFinite(segment.end) &&
          segment.end > segment.start
      );
    if (measuredSpeech)
      working.sourceReviews = working.sourceReviews?.map(review =>
        review.assetId === asset.id && review.audio !== "present"
          ? withMeasuredSpeechStatus(review)
          : review
      );
    const review = working.sourceReviews?.find(r => r.assetId === asset.id);
    if (
      isAutonomousSpeechSource(asset) &&
      (input.speechTiming || input.captions) &&
      (input.speechTiming
        ? working.clips.some(
            c =>
              c.assetId === asset.id &&
              !c.muted &&
              c.volume !== 0 &&
              !c.graphic &&
              !c.transitionHandle
          )
        : autonomousTranscriptTargets(working, asset).length > 0) &&
      review?.audio !== "absent"
    ) {
      const result =
        input.cache.transcripts.get(key) ??
        (working.sourceSpeech?.find(s => s.assetId === asset.id)?.segments
          .length
          ? {
              segments: working.sourceSpeech.find(s => s.assetId === asset.id)!
                .segments,
              transcript: "",
              provenance: working.sourceSpeech.find(s => s.assetId === asset.id)
                ?.provenance,
            }
          : await input.transcribe(asset));
      input.checkpoint();
      input.cache.transcripts.set(key, result);
      working.sourceSpeech = [
        ...(working.sourceSpeech ?? []).filter(s => s.assetId !== asset.id),
        {
          assetId: asset.id,
          segments: result.segments,
          provenance: result.provenance,
        },
      ];
      if (
        result.segments.some(
          segment => segment.text.trim() && segment.end > segment.start
        )
      )
        working.sourceReviews = working.sourceReviews?.map(review =>
          review.assetId === asset.id && review.audio !== "present"
            ? withMeasuredSpeechStatus(review)
            : review
        );
      if (!input.captions || review?.captions === "present") continue;
      if (result.provenance) working.transcriptProvenance = result.provenance;
      working.transcript.push(
        ...mapChatTranscript(
          { ...working, clips: autonomousTranscriptTargets(working, asset) },
          asset.id,
          result.segments
        )
      );
    }
  }
  working.sourceReviews = working.sourceReviews?.map(review =>
    keys.has(review.assetId)
      ? reconcileMeasuredSpeech(
          review,
          working.sourceSpeech?.find(
            speech => speech.assetId === review.assetId
          )?.segments ?? []
        )
      : review
  );
  // The command and structured project context must see the same final facts,
  // including speech measured after the initial picture review.
  for (const asset of input.sources) {
    if (asset.kind !== "video") continue;
    const review = working.sourceReviews?.find(
      item => item.assetId === asset.id
    );
    if (!review) continue;
    analysis.push({
      assetId: asset.id,
      observations: normalizeSourceObservations(
        review.observations,
        asset.duration
      ),
      visualProtection: normalizeReview(review, asset.duration)
        .visualProtection,
    });
  }
  input.checkpoint();
  return { working, analysis };
}
