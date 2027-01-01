import { analyzerInput } from "@contracts/analyzer-return";
import { analysisSourceKey, isAnalysisDigest, type ReviewScope, type SourceAnalysis } from "@contracts/source-analysis";
import type { Asset, EditProject } from "@contracts/workspace";
import { isAutonomousSpeechSource, reportSpeechRows, sourceSpeechEligibility, withBoundedReview, type SourceSpeech } from "@contracts/source-speech";
import { isMeasuredSourceSilence } from "@contracts/analyzer-speech";
import { isPrimaryFootage } from "@contracts/timeline-layers";
import { mayNeedItalianSpeech, refreshBorrowedSpeech, sourceSpeechCache } from "./local-speech-cache";
import {
  normalizeReview,
  normalizeSourceObservations,
  reconcileSourceCaptions,
  sourceReviewFacts,
  type SourceObservation,
  type SourceReview,
} from "@contracts/source-review";
import { mapChatTranscript } from "./editor-chat-execution";
import { captionRestarts, readableCaptionEnds } from "./caption-restart";
import type { TimelineWaveform } from "./timeline-media";
import {
  MAX_SPEECH_RESTARTS,
  measureSpeechRestarts,
  restartCandidates,
  type SpeechRestart,
} from "@contracts/planning-speech";
import { captionOwner } from "@contracts/caption-ownership";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";
import {
  normalizeSavedAnalyzerReports,
  type AutonomousReviewOrigin,
  type SavedAnalyzerReport,
} from "@contracts/analyzer-report";
import { normalizeVideoStructure } from "@contracts/video-analysis";

export { isAutonomousSpeechSource, savedSourceSpeech } from "@contracts/source-speech";

function audiblePlacements(project: EditProject, asset: Asset) {
  return effectiveTimelineClips(project).filter(
    clip =>
      clip.assetId === asset.id &&
      !clip.muted &&
      clip.volume !== 0 &&
      timelineTrackGain(project, clip) > 0 &&
      !clip.graphic &&
      !clip.transitionHandle &&
      clip.track !== "captions"
  );
}

/** Linked picture and sound can share a clock, but picture solo and sound
 * solo are independent. Only actual visible text protects a time range. */
export function autonomousTranscriptTargets(
  project: EditProject,
  asset: Asset
) {
  const review = project.sourceReviews?.find(r => r.assetId === asset.id);
  if (!isAutonomousSpeechSource(asset)) return [];
  if (review?.audio === "absent") return [];
  const protection = automaticCaptionProtection(project);
  return audiblePlacements(project, asset).filter(
    clip =>
      !protection.covers(clip.start, clip.start + clip.duration) &&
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
  > & { savedAt?: string; preparation?: AutonomousReviewOrigin; sourceAnalysis?: SourceAnalysis | false };
type Transcript = {
  transcript: string;
  segments: EditProject["transcript"];
  localRecognition?: SourceSpeech["localRecognition"];
  multilingualReview?: true;
  range?: SourceSpeech["range"];
  parentSpeechRecordId?: string;
  waveform?: TimelineWaveform;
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
  preparationLanguage?: string,
  scope?: ReviewScope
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
  const report = normalizeSavedAnalyzerReports(candidates).find(candidate => {
    const { review, directInput, preparation, sourceAnalysis, provenance, coverage } = candidate.result;
    if (!review || sourceAnalysis === false || provenance.humanReview?.status === "rejected" ||
        normalizeVideoStructure(candidate.result.structure, candidate.result.insights).length !== 5) return false;
    if (directInput !== undefined && scope &&
        (!isAnalysisDigest(directInput?.sha256) || !provenance.recordId ||
         provenance.operation !== "video-analysis" || coverage?.input !== "full-duration-original" ||
         coverage.durationSeconds !== asset.duration ||
         directInput.key !== analyzerInput(scope, asset, platform, provenance.recordId, directInput.sha256).key ||
         (sourceAnalysis && directInput.sha256 !== sourceAnalysis.reviewedSha256))) return false;
    if (sourceAnalysis && (!scope?.ownerEmail || !scope.brandId || asset.status !== "ready" ||
        sourceAnalysis.sourceKey !== analysisSourceKey(scope, asset, platform) ||
        sourceAnalysis.language !== preparationLanguage?.toLowerCase().split("-")[0])) return false;
    if (preparation && preparationLanguage)
      return matchesPreparation(preparation, asset, platform, preparationLanguage);
    // All current source reviews request time-bounded layout observations.
    // Reuse a complete authorized review with its gaps. Graphic preflight
    // must still find actual coverage at the proposed times and positions.
    return !requireSpatialEvidence || !!sourceAnalysis ||
      normalizeReview(review, asset.duration).visualProtection?.coverage === "complete";
  });
  if (!report) return;
  const review = normalizeReview(report.result.review, asset.duration);
  return {
    savedAt: report.createdAt,
    sourceAnalysis: report.result.sourceAnalysis || undefined,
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

function withMeasuredSilence(review: SourceReview): SourceReview {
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

/** The shared catalog also contains music, overlays and sound effects. Only a
 * fresh, full primary picture can opt in to a measurement without recognition. */
function soleCatalogPicture(project: EditProject, asset: Asset) {
  const clip = project.clips[0];
  return Boolean(
    asset.kind === "video" && asset.status === "ready" && asset.catalog?.kind === "video" &&
    asset.variantGroupId === "shared-catalog:" + asset.catalog.id &&
    !asset.catalog.alpha && (!asset.catalog.blendMode || asset.catalog.blendMode === "normal") &&
    !project.transcript.length && !project.proposedChanges?.length && !project.lastCommand &&
    !project.trackSettings?.length && !project.referenceStyleBrief && !project.editStyleTemplate &&
    !project.analyzerOptimization && project.clips.length === 1 &&
    clip.assetId === asset.id && clip.track === "video" && isPrimaryFootage(clip) &&
    !clip.locked && !clip.muted && !clip.hidden && !clip.linkId && !clip.graphic &&
    !clip.audioMix && !clip.shotTransition && !clip.visual && (clip.volume ?? 1) === 1 &&
    (clip.speed ?? 1) === 1 && clip.start === 0 && clip.inPoint === 0 &&
    clip.outPoint === asset.duration && clip.duration === asset.duration &&
    clip.duration === project.duration && clip.duration > 0
  );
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
  sourceMode?: "timed-frames";
  workspaceProjects?: readonly EditProject[];
  onSourceSpeech?: (speech: SourceSpeech) => Promise<void>;
  captions: boolean;
  automaticCaptionLayout?: boolean;
  speechTiming?: boolean;
  reviewLanguage?: string;
  reviewScope?: ReviewScope;
  context: string;
  /** Changes only for a new explicit user run; never schedules another attempt. */
  runId?: string;
  savedReports?: SavedAnalyzerReport[];
  cache: AutonomousPreparationCache;
  checkpoint: () => void;
  review: (asset: Asset) => Promise<Review>;
  transcribe: (asset: Asset, observed?: SourceReview) => Promise<Transcript>;
  measureCatalogSilence?: (asset: Asset) => Promise<SourceSpeech | undefined>;
  waveform?: (asset: Asset) => Promise<TimelineWaveform>;
  onMeasuredWaveform?: (assetId: string, wave: TimelineWaveform) => void;
}) {
  const working = structuredClone(input.project);
  const analysis: Array<{
    assetId: string;
    observations: SourceObservation[];
    visualProtection: ReturnType<typeof normalizeReview>["visualProtection"];
  }> = [];
  const keys = new Map<string, string>();
  const unverifiedPictures: string[] = [];
  const speechRestarts: SpeechRestart[] = [];
  for (const asset of input.sources) {
    input.checkpoint();
    const key = JSON.stringify([
      input.context,
      input.reviewScope?.ownerEmail.toLowerCase(),
      input.reviewScope?.brandId,
      input.reviewLanguage ?? "en",
      asset.createdAt,
      asset.kind,
      asset.status,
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
        input.reviewLanguage ?? "en",
        input.reviewScope
      );
      // A newer, revoked or removed checkpoint takes precedence over memory.
      // Never revive an attested result through a weaker legacy fallback.
      const currentReport = input.savedReports?.some(row =>
        row.assetId === asset.id && row.platform === input.project.platform);
      const reusableCached =
        cached && !currentReport && cached.sourceAnalysis === undefined && (cached.preparation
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
      // On an explicit frame retry, sending the video to source analysis
      // again can hit the same rate limit before planning even begins.
      // Keep genuine prior evidence and still prepare speech on its own clock.
      if (!result && input.sourceMode === "timed-frames") {
        const previous = working.sourceReviews?.find(r => r.assetId === asset.id);
        if (previous?.captions !== "absent") unverifiedPictures.push(asset.id);
        continue;
      }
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
      if (input.sourceMode === "timed-frames" && review.captions === "unknown")
        unverifiedPictures.push(asset.id);
      working.sourceReviews = [
        ...(working.sourceReviews ?? []).filter(r => r.assetId !== asset.id),
        review,
      ];
    }
  }
  // Review every picture source before deciding which speech clocks are needed.
  // Library order must not make linked sound buy duplicate burned-in captions.
  const reports = reportSpeechRows(input.savedReports);
  for (const asset of input.sources) {
    input.checkpoint();
    const key = keys.get(asset.id)!;
    const { saved: savedSpeech, refresh } = sourceSpeechCache(
      working,
      asset,
      input.workspaceProjects,
      reports
    );
    // Keep silent recordings separate from speech. They carry no caption
    // targets, but a reload should not decode and register the same file again.
    const silenceForAsset = (row: SourceSpeech) =>
      isMeasuredSourceSilence(row, asset.id, asset.duration);
    const ownSilence = working.sourceSpeech?.find(silenceForAsset);
    const savedTiming = savedSpeech ?? ownSilence ??
      input.workspaceProjects?.find(candidate =>
        candidate.clips.some(clip => clip.assetId === asset.id) &&
        candidate.sourceSpeech?.some(silenceForAsset)
      )?.sourceSpeech?.find(silenceForAsset);
    if (savedSpeech)
      working.sourceReviews = working.sourceReviews?.map(review =>
        review.assetId === asset.id
          ? reconcileSourceCaptions(
              review.audio === "present" ? review : withMeasuredSpeechStatus(review),
              savedSpeech
            )
          : review
      );
    const review = working.sourceReviews?.find(r => r.assetId === asset.id);
    if (
      input.measureCatalogSilence && input.speechTiming && !savedSpeech &&
      review?.audio !== "present" && soleCatalogPicture(working, asset)
    ) {
      const rows = working.sourceSpeech?.filter(s => s.assetId === asset.id) ?? [];
      if (rows.length && (rows.length !== 1 || !ownSilence)) continue;
      const measured = savedTiming ?? await input.measureCatalogSilence(asset);
      input.checkpoint();
      if (!measured || !silenceForAsset(measured) || measured.localRecognition ||
          measured.provenance?.marking?.status !== "verified" ||
          !sourceSpeechEligibility(working, asset.id, input.workspaceProjects, reports)(measured))
        continue;
      if (!ownSilence) {
        await input.onSourceSpeech?.(measured);
        input.checkpoint();
        working.sourceSpeech = [...(working.sourceSpeech ?? []), measured];
      }
      working.sourceReviews = working.sourceReviews?.map(row =>
        row.assetId === asset.id ? withMeasuredSilence(row) : row
      );
      continue;
    }
    if (
      isAutonomousSpeechSource(asset) &&
      (input.speechTiming || input.captions) &&
      (input.speechTiming
        ? audiblePlacements(working, asset).length > 0
        : autonomousTranscriptTargets(working, asset).length > 0) &&
      (review?.audio !== "absent" || savedTiming)
    ) {
      // The transcript cache outlives a review decision made in this tab.
      // A stale local copy must not restore rejected words on a manual retry.
      const eligible = sourceSpeechEligibility(working, asset.id, input.workspaceProjects, reports);
      const cached = input.cache.transcripts.get(key);
      if (cached && !eligible(cached)) input.cache.transcripts.delete(key);
      const readSpeech = () =>
        review?.captions === "present" && review.visualProtection?.coverage === "complete" &&
        review.visualProtection.observedText.length >= 3
          ? input.transcribe(asset, review)
          : input.transcribe(asset);
      const result: Transcript =
        input.cache.transcripts.get(key) ??
        (refresh && (input.captions || (input.speechTiming && mayNeedItalianSpeech(savedSpeech)))
          ? await refreshBorrowedSpeech(readSpeech, savedSpeech)
          : undefined) ??
        (savedTiming
          ? { ...structuredClone(savedTiming), transcript: "" }
          : await readSpeech());
      input.checkpoint();
      if (!eligible(result)) throw new Error("The new speech timing could not be verified.");
      input.cache.transcripts.set(key, result);
      const measured = withBoundedReview({
        assetId: asset.id,
        segments: result.segments,
        provenance: result.provenance,
        ...(result.localRecognition && { localRecognition: result.localRecognition }),
        ...(result.multilingualReview === true && { multilingualReview: true as const }),
        ...(result.parentSpeechRecordId && { parentSpeechRecordId: result.parentSpeechRecordId }),
        ...(result.range ? { range: result.range } : {}),
      }, input.workspaceProjects, reports);
      const silent = silenceForAsset(measured);
      if (
        !(savedSpeech && working.sourceSpeech?.includes(savedSpeech)) &&
        (measured.segments.length || (silent && !ownSilence))
      ) {
        await input.onSourceSpeech?.(measured);
        input.checkpoint();
      }
      working.sourceSpeech = [
        ...(working.sourceSpeech ?? []).filter(s => s.assetId !== asset.id),
        measured,
      ];
      if (silent) {
        working.sourceReviews = working.sourceReviews?.map(row =>
          row.assetId === asset.id ? withMeasuredSilence(row) : row
        );
        continue;
      }
      if (
        result.segments.some(
          segment => segment.text.trim() && segment.end > segment.start
        )
      )
        working.sourceReviews = working.sourceReviews?.map(review =>
          review.assetId === asset.id
            ? reconcileSourceCaptions(
                review.audio === "present" ? review : withMeasuredSpeechStatus(review),
                measured
              )
            : review
        );
      // Recheck the reconciled review and any linked picture, not the stale
      // status captured before this source's speech timing became available.
      const targets = input.captions ? autonomousTranscriptTargets(working, asset) : [];
      const candidates = input.speechTiming && speechRestarts.length < MAX_SPEECH_RESTARTS
        ? restartCandidates(measured) : [];
      if (!targets.length && !candidates.length) continue;
      let waveform = result.waveform;
      if (!waveform && result.segments.some(segment => segment.words?.length)) {
        waveform = await input.waveform?.(asset).catch(() => undefined);
        input.checkpoint();
        if (waveform) input.cache.transcripts.set(key, { ...result, waveform });
      }
      if (waveform && candidates.length)
        speechRestarts.push(...measureSpeechRestarts(candidates, waveform)
          .slice(0, MAX_SPEECH_RESTARTS - speechRestarts.length));
      if (!targets.length) continue;
      // Check after source-to-timeline mapping. An overlay may obscure
      // only part of a recording. Never split a phrase or its word clocks.
      const protection = automaticCaptionProtection(working, unverifiedPictures);
      const mapCues = (segments: SourceSpeech["segments"]) => mapChatTranscript(
        { ...working, clips: targets },
        asset.id,
        segments,
        waveform
      ).filter(cue => !protection.overlaps(cue));
      const original = mapCues(result.segments);
      const timed = captionRestarts(measured, waveform);
      let cues = original;
      if (timed !== result.segments) {
        const candidate = mapCues(timed);
        // A crop, repeated placement, or text protection can exclude part of
        // a regrouped phrase. Keep every displayed word on each placement.
        const text = (rows: SourceSpeech["segments"], id: string) =>
          rows.filter(row => row.sourceClipId === id).map(row => row.text).join(" ");
        if (targets.every(c => text(original, c.id) === text(candidate, c.id)))
          cues = candidate;
      }
      if (input.automaticCaptionLayout && input.sources.length === 1)
        cues = readableCaptionEnds(working, measured, original, cues, protection);
      if (cues.length && result.provenance)
        working.transcriptProvenance = result.provenance;
      working.transcript.push(...cues);
    }
  }
  working.sourceReviews = working.sourceReviews?.map(review =>
    keys.has(review.assetId)
      ? reconcileMeasuredSpeech(
          review,
          working.sourceSpeech?.find(
            speech => speech.assetId === review.assetId && speech.provenance?.humanReview?.status !== "rejected"
          )?.segments ?? []
        )
      : review
  );
  // Keep the detached source-clock summary consistent with the final review,
  // including speech measured after the initial picture review.
  for (const asset of input.sources) {
    if (asset.kind !== "video") continue;
    const review = working.sourceReviews?.find(
      item => item.assetId === asset.id
    );
    if (!review) continue;
    const wave = input.cache.transcripts.get(keys.get(asset.id)!)?.waveform;
    if (wave) input.onMeasuredWaveform?.(asset.id, wave);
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
  return { working, analysis, unverifiedPictures, speechRestarts };
}
