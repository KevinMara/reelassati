import { useUiText } from "@/lib/i18n/ui";
import { compareAnalyzerMoments, savedAnalyzerReturn } from "@contracts/analyzer-return";
import { AnalyzerMomentReview } from "@/components/studio/AnalyzerMomentReview";
import { AnalyzerWorkspace } from "@/components/studio/AnalyzerWorkspace";
import { ExperimentNote } from "@/components/analytics/ExperimentNote";
import { shortlistReport } from "@contracts/editorial-direction";
import { analysisCheckpoint } from "@contracts/analyzer-checkpoint";
import {
  registerAnalysisSource, registerAnalysisReport, savedSubmission,
  ChangedAnalysisSource, type CompletedAnalysis, type AnalysisSubmission,
} from "@/lib/register-analysis";
import { currentAnalyzerSource, linkedAnalyzerProjects } from "@/lib/analyzer-project";
import { analyzerSpeechEvidence } from "@/lib/analyzer-speech-evidence";
import { useComparisonResult } from "@/components/analytics/comparison-handoff";
import { editorialExperiment, type EditorialExperiment } from "@contracts/editorial-experiments";
import { videoReviewFailureMessage } from "@contracts/video-analysis-errors";
import {
  requiresAnalysisQuoteReview,
  attachAnalyzerSourceEvidence,
  normalizeAnalyzerSourceAudio,
  attachReportAudience,
  type AudienceResponse,
  type AnalyzerOptimization,
  type AnalyzerSourceAudio,
  type SavedAnalyzerReport,
} from "@contracts/analyzer-report";
import {
  VIDEO_ANALYSIS_SCHEMA_VERSION,
  scoreVideoInsights,
} from "@contracts/video-analysis";
import { useTranslation } from "react-i18next";
import { StudioSelect } from "@/components/ui/studio-select";
import { resolveVideoMetadata } from "@/lib/media-metadata";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  Check,
  ChevronRight,
  Film,
  Gauge,
  Link2,
  Loader2,
  Search,
  Sparkles,
  Upload,
  WandSparkles,
} from "lucide-react";
import type {
  Asset,
  EditOperation,
  Platform,
  QualitySignal,
  WorkspaceEvent,
  WorkspaceDocument,
} from "@contracts/workspace";
import {
  platformApi,
  captureUploadRequestScope,
  verifyUploadRequestScope,
  PlatformApiError,
} from "@/lib/platform-api";
import { useVideoLinkValidation } from "@/hooks/useVideoLinkValidation";
import { importDirectVideo, UnavailableSocialPost, VideoImportCancelled } from "@/lib/direct-video-import";
import { useVideoOnlyChoice } from "@/hooks/useVideoOnlyChoice";
import { SocialOriginalUpload } from "@/components/studio/SocialOriginalUpload";
import { selectedBrand } from "@/lib/workspace-scope";
import type { UploadRequestScope } from "@/lib/platform-api";
import { createAnalyzerCopies } from "@/lib/analyzer-planning-copy";
import { analyzerSourceSpeech, findAnalyzerSourceSpeech } from "@contracts/analyzer-speech";
import type { SourceSpeech } from "@contracts/source-speech";
import {
  AnalysisQueueNotice,
  mapSourceAnalysisToProject,
} from "@/lib/analysis-project-mapping";
import { useWorkspace } from "@/providers/workspace";
import { useFileDropZone } from "@/hooks/useFileDropZone";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { validateFileSelection } from "@/lib/file-validation";
import posthog from "@/lib/posthog";
import { AI_CREDIT_COSTS, timedCreditCost } from "@contracts/billing";
import { Link, useLocation, useSearchParams } from "react-router-dom";

type AnalysisResult = Awaited<ReturnType<typeof platformApi.analyzeVideo>>;
type SourceMode = "upload" | "url";

const ANALYSIS_PLATFORMS: Array<{ value: Platform; label: string }> = [
  { value: "tiktok", label: "TikTok" },
  { value: "instagram", label: "Instagram Reels" },
  { value: "youtube", label: "YouTube Shorts" },
];

function confidencePercent(confidence: number) {
  const normalized = confidence <= 1 ? confidence * 100 : confidence;
  return Math.round(Math.max(0, Math.min(100, normalized)));
}

function retentionToQualitySignals(
  retention: AnalysisResult["retention"]
): QualitySignal[] {
  return retention.map((segment, index) => ({
    id: `analysis-signal-${crypto.randomUUID()}-${index}`,
    label:
      segment.score >= 75 ? "Editorial strength" : "Editorial review point",
    detail: segment.note,
    start: segment.start,
    end: segment.end,
    level:
      segment.score >= 75 ? "good" : segment.score >= 50 ? "attention" : "risk",
  }));
}

function createEvent(
  type: WorkspaceEvent["type"],
  label: string,
  detail: string
): WorkspaceEvent {
  return {
    id: crypto.randomUUID(),
    type,
    label,
    detail,
    createdAt: new Date().toISOString(),
  };
}

export default function VideoAnalyzer() {
  const { workspace, loading, refreshProjectList } = useWorkspace();
  const owner = workspace.profile.email.toLowerCase();
  const brand = selectedBrand(owner);
  const location = useLocation();
  // The provider outlives the route. A prior tab or detached page may have
  // settled a review while this in-memory copy was elsewhere in Studio.
  useEffect(() => {
    if (loading || !owner) return;
    const read = new AbortController();
    void refreshProjectList(read.signal,"analyzer-project");
    return () => read.abort();
  }, [owner,brand,location.key,loading,refreshProjectList]);
  const [search] = useSearchParams();
  const requested = search.get("asset");
  const initial = requested ? workspace.assets.find(asset =>
    asset.id === requested && asset.kind === "video" && asset.status === "ready"
  ) : undefined;
  // A new route or workspace owns a fresh selection, including any pending
  // choice of original media. Never transfer an analysis or dialog across it.
  return <AnalyzerSession
    key={JSON.stringify([owner, brand, requested, initial?.id,search.get("shortlist")])}
    owner={owner} brand={brand} initial={initial}
    shortlist={search.get("shortlist") === "interview" || search.get("shortlist") === "general"
      ? search.get("shortlist")! : undefined}
    experiment={editorialExperiment(search.get("experiment"))}
  />;
}

function AnalyzerSession({ owner, brand, initial, experiment, shortlist }: {
  owner: string; brand: string; initial?: Asset;
  shortlist?: string;
  experiment?: EditorialExperiment;
}) {
  const ui = useUiText();
  const { i18n } = useTranslation("ui");
  const { workspace, capabilities, loading, updateWorkspace, refreshProjectList } = useWorkspace();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [sourceMode, setSourceMode] = useState<SourceMode>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [sourceAsset, setSourceAsset] = useState<Asset | null>(initial ?? null);
  const [publicUrl, setPublicUrl] = useState("");
  const [unavailable, setUnavailable] = useState<{
    post: UnavailableSocialPost;
    owner: string;
    brand: string;
  }>();
  const incoming = useComparisonResult(experiment);
  const [platform, setPlatform] = useState<Platform>(() => {
    const linked = initial && !experiment && savedAnalyzerReturn(
      initial, initial.analyzerReturn, workspace, { ownerEmail: owner, brandId: brand }
    );
    const target = incoming?.platform ?? (linked && linked.platform);
    return ANALYSIS_PLATFORMS.find(item => item.value === target)?.value ?? "tiktok";
  });
  const [focus, setFocus] = useState("");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [analyzing, setAnalyzing] = useState(false);
  const [result, setResult] = useState<AnalysisResult | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [queued, setQueued] = useState(false);
  const [creatingProject, setCreatingProject] = useState(false);
  const [error, setError] = useState<string | Error | null>(null);
  const [notice, setNotice] = useState<"saved" | { credits: number } | null>(null);
  const [analysisStage, setAnalysisStage] = useState("");
  const videoOnly = useVideoOnlyChoice();
  const [analyzedAsset, setAnalyzedAsset] = useState<Asset | null>(null);
  const controller = useRef<AbortController | null>(null);
  const canceledByUser = useRef<AbortController | null>(null);
  const [canceling, setCanceling] = useState(false);
  type PendingRead = AnalysisSubmission & {
    scope: UploadRequestScope; id: number; delivered?: CompletedAnalysis;
  };
  const [pendingRead, setPendingRead] = useState<PendingRead>();
  const generation = useRef(0);
  const analyzedScope = useRef<UploadRequestScope | null>(null);
  const [planningCopies] = useState(createAnalyzerCopies);
  useEffect(() => () => planningCopies.clear(), [planningCopies]);
  const openingProject = useRef<AbortController | null>(null);
  const recoverable = unavailable?.owner === owner && unavailable.brand === brand
    ? unavailable.post
    : undefined;
  useEffect(
    () => () => {
      generation.current++;
      openingProject.current?.abort();
      controller.current?.abort();
      analyzedScope.current = null;
    },
    [owner, brand]
  );

  const invalidateSourceAuthorization = () => {
    generation.current++;
    openingProject.current?.abort();
    controller.current?.abort();
    controller.current = null;
    canceledByUser.current = null;
    setCanceling(false);
    setPendingRead(undefined);
    setAnalyzing(false);
    setError(null);
    setNotice(null);
    setAnalyzedAsset(null);
    setUnfiled(undefined);
    setRetrying(false);
    analyzedScope.current = null;
    setResult(null);
    setQueued(false);
  };

  const selectVideoFile = (nextFile: File | null) => {
    setFile(nextFile);
    setSourceAsset(null);
    setUploadProgress(0);
    invalidateSourceAuthorization();
  };

  const acceptVideoFiles = (files: File[]) => {
    const selection = validateFileSelection(files, {
      purpose: "video",
      text: ui,
    });
    if (selection.error) {
      setError(selection.error);
      return;
    }
    setError(null);
    selectVideoFile(selection.files[0]);
  };

  const { isDragging, dropZoneProps } = useFileDropZone({
    disabled: !capabilities.uploads || sourceMode !== "upload" || analyzing,
    onFiles: acceptVideoFiles,
  });

  const videoAssets = useMemo(
    () => workspace.assets.filter(asset => asset.kind === "video"),
    [workspace.assets]
  );
  const link = useVideoLinkValidation(publicUrl);
  const sourceReady =
    sourceMode === "upload"
      ? Boolean(file || sourceAsset)
      : Boolean(sourceAsset || link.valid);
  const analysisReady =
    capabilities.analysis &&
    capabilities.analysisTransportVersion === "foreground-v1" &&
    capabilities.analysisSchemaVersion === VIDEO_ANALYSIS_SCHEMA_VERSION;

  const quotedCredits = sourceAsset?.duration && sourceAsset.duration > 0 && Number.isFinite(sourceAsset.duration)
    ? timedCreditCost(sourceAsset.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute) : undefined;

  const registration = (scope: UploadRequestScope, signal: AbortSignal, id: number) => ({
    updateWorkspace, refreshProjectList, signal,
    assertOwner(current: WorkspaceDocument) {
      if (id !== generation.current || scope.ownerEmail !== owner || scope.brandId !== brand ||
          current.profile.email.toLowerCase() !== scope.ownerEmail ||
          selectedBrand(scope.ownerEmail) !== scope.brandId)
        throw new Error(ui("The analysis workspace changed before saving its activity."));
    },
  });

  // Preserve a paid answer in the tab even if a concurrent report prevents
  // a merge. Neither recovery action sends the footage to a model.
  const [unfiled, setUnfiled] = useState<CompletedAnalysis & {superseded?:boolean}>();
  const [retrying, setRetrying] = useState(false);
  const retryRegistration = async () => {
    const scope = analyzedScope.current;
    if (!scope || !unfiled || unfiled.superseded || retrying || analyzing) return;
    const id = generation.current;
    const abort = new AbortController();
    controller.current = abort;
    setRetrying(true);
    try {
      await verifyUploadRequestScope(scope);
      await registerAnalysisReport(registration(scope,abort.signal,id), unfiled);
      if (generation.current !== id || abort.signal.aborted) return;
      setUnfiled(undefined);
      setError(null);
      setNotice("saved");
    } catch (cause) {
      if (generation.current === id && !abort.signal.aborted)
        setError(cause instanceof Error ? cause : "The workspace review could not be refreshed.");
    } finally {
      if (controller.current === abort) controller.current = null;
      if (generation.current === id) setRetrying(false);
    }
  };

  const downloadReport = () => {
    if (!unfiled || !analyzedScope.current || brand !== selectedBrand(owner)) return;
    const type = "application/json";
    const href = URL.createObjectURL(new Blob([JSON.stringify(unfiled.report, null, 2)], {type}));
    const link = document.createElement("a");
    link.href = href;
    link.download = "reelassati-analysis.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(href),60000);
  };

  const reconcileSubmission = async (attempt: PendingRead) => {
    const {scope, id, source} = attempt;
    if (generation.current !== id) return;
    const read = new AbortController();
    controller.current = read;
    setCanceling(true);
    setAnalyzing(true);
    setAnalysisStage(ui("Refresh review"));
    setError(null);
    try {
      await verifyUploadRequestScope(scope);
      const saved = await savedSubmission(registration(scope, read.signal, id), attempt);
      await verifyUploadRequestScope(scope);
      if (id !== generation.current || read.signal.aborted) return;
      setPendingRead(undefined);
      if (!saved) {
        // A confirmed cancel has no delivery. A later authorized replacement
        // may instead have overtaken a paid result already received here.
        // Keep a downloadable copy, but never offer to overwrite that report.
        setResult(null);
        setAnalyzedAsset(null);
        if (attempt.delivered) {
          analyzedScope.current = scope;
          setUnfiled({...attempt.delivered, superseded:true});
          setError(new ChangedAnalysisSource());
        } else {
          analyzedScope.current = null;
        }
        return;
      }
      analyzedScope.current = scope;
      setSourceAsset(source.asset);
      setAnalyzedAsset(source.asset);
      setResult(saved.result);
      setNotice("saved");
      setUnfiled(undefined);
    } catch (cause) {
      if (id !== generation.current || read.signal.aborted) return;
      if (cause instanceof ChangedAnalysisSource) {
        selectVideoFile(null);
        setError(cause);
        return;
      }
      // Connectivity failure cannot establish that the hold was released.
      // Offer a read-only retry before permitting a new paid request.
      setPendingRead(attempt);
      setError(cause instanceof Error ? cause : ui("The workspace review could not be refreshed."));
    } finally {
      if (id === generation.current && controller.current === read) {
        controller.current = null;
        setCanceling(false);
        setAnalyzing(false);
        setAnalysisStage("");
      }
    }
  };

  const handleAnalyze = async (estimateOnly = false, original?: File) => {
    if (!sourceReady || !analysisReady || analyzing || retrying || unfiled || pendingRead || controller.current) return;
    if (original && (!recoverable || !capabilities.uploads || sourceMode !== "url"))
      return;
    const id = ++generation.current;
    const abort = new AbortController();
    controller.current = abort;
    setAnalyzing(true);
    setError(null);
    setNotice(null);
    setAnalysisStage(ui("Preparing source…"));
    let attempt: PendingRead | undefined;
    if (!original) setUnavailable(undefined);
    setResult(null);
    setQueued(false);
    try {
      const scope = await captureUploadRequestScope();
      abort.signal.throwIfAborted();
      if (
        id !== generation.current ||
        scope.ownerEmail !== owner ||
        scope.brandId !== brand
      )
        return;
      let asset = sourceAsset;
      let changedSource = false;
      if (!asset) {
        if (sourceMode === "url")
          asset = await importDirectVideo(publicUrl, {
            signal: abort.signal,
            scope,
            original,
            onVideoOnly: async signal => {
              const choice = await videoOnly.ask(signal);
              changedSource = true;
              return choice;
            },
            onProgress: stage => {
              if (id === generation.current) setAnalysisStage(stage);
            },
          });
        else if (file)
          asset = await platformApi.uploadAsset(
            file,
            "video",
            setUploadProgress,
            undefined,
            { scope, signal: abort.signal }
          );
        if (!asset)
          throw new Error(ui("Select a video before running analysis."));
      }
      asset = await resolveVideoMetadata(asset, abort.signal);
      abort.signal.throwIfAborted();
      await verifyUploadRequestScope(scope);
      if (id !== generation.current) return;
      const session = registration(scope, abort.signal, id);
      const source = await registerAnalysisSource(session,sourceAsset,asset,platform,
        () => createEvent("upload","Video uploaded for analysis",asset.name));
      const readyAsset = source.asset;
      if (id !== generation.current || abort.signal.aborted) return;
      setSourceAsset(readyAsset);
      setFile(null);
      setUploadProgress(0);
      setUnavailable(undefined);
      if (original || changedSource) {
        setSourceMode("upload");
        setPublicUrl("");
      }
      // Supplying a file never resumes a previous request for paid analysis.
      if (estimateOnly || original || changedSource || requiresAnalysisQuoteReview(sourceAsset,readyAsset)) {
        setNotice({
          credits: timedCreditCost(
            readyAsset.duration,
            AI_CREDIT_COSTS.videoAnalysisPerMinute
          ),
        });
        return;
      }
      let creditsUsed: number | undefined;
      const checkpoint=analysisCheckpoint(readyAsset,platform,source.previous,crypto.randomUUID());
      const request: PendingRead = { scope, id, source, submission: checkpoint.submission };
      attempt = request;
      let verifiedCopy: { file: Blob; duration: number } | undefined;
      const analysis = await (
        await import("@/lib/analyze-media")
      ).analyzeMedia(
        readyAsset,
        platform,
        focus.trim() || undefined,
        stage => {
          if (id === generation.current) setAnalysisStage(stage);
        },
        abort.signal,
        scope,
        i18n.resolvedLanguage || i18n.language,
        false,
        receipt => {
          if (receipt?.status === "settled") creditsUsed = receipt.credits;
        },
        (file, duration) => { verifiedCopy = { file, duration }; },
        shortlist && initial?.id === readyAsset.id ? "shortlist" : "analyzer",
        checkpoint
      ).catch(async cause => {
        // A connection can drop after the server filed the paid result.
        // Recover only this submission, never the latest plausible review.
        if (abort.signal.aborted || id !== generation.current) throw cause;
        // The winning tab owns its result. Offer the existing read-only
        // refresh, without attributing another submission to this tab.
        if (cause instanceof PlatformApiError && cause.status === 409 && cause.pendingGeneration) {
          setPendingRead(request);
          throw new Error("A matching review is in progress. When it finishes, refresh to see saved reports.");
        }
        const saved = await savedSubmission(session, request).catch(readError => {
          if (id === generation.current && !abort.signal.aborted && !(readError instanceof ChangedAnalysisSource))
            setPendingRead(request);
          throw readError;
        });
        if (!saved) throw cause;
        creditsUsed=saved.creditsUsed;
        return {...saved.result,filedAnalysis:checkpoint.submission};
      });
      abort.signal.throwIfAborted();
      await verifyUploadRequestScope(scope);
      if (id !== generation.current) return;
      if (
        analysis.schemaVersion !== VIDEO_ANALYSIS_SCHEMA_VERSION ||
        scoreVideoInsights(analysis.insights ?? [], readyAsset.duration!)
          .status !== "complete"
      )
        throw new Error(
          ui(
            "The video review is incomplete. Please refresh before analyzing again."
          )
        );
      analyzedScope.current = scope;
      setAnalyzedAsset(readyAsset);
      setResult(analysis);
      posthog?.capture("video_analysis_completed", {
        source_type: sourceMode,
        platform,
        proposed_changes_count: analysis.changes.length,
        retention_segments_count: analysis.retention.length,
      });
      const completed: CompletedAnalysis = {
        serverFiled:analysis.filedAnalysis===checkpoint.submission,
        source,
        report: {
          submission:checkpoint.submission,
          assetId: readyAsset.id, duration: readyAsset.duration!, platform,
          createdAt: new Date().toISOString(), creditsUsed,
          result: {
            ...analysis,
            insights: analysis.insights ?? [],
            schemaVersion: VIDEO_ANALYSIS_SCHEMA_VERSION,
          },
        },
        activity: createEvent("generation", "Video analysis completed",readyAsset.name),
      };
      request.delivered = completed;
      try {
        await registerAnalysisReport(session, completed);
        if (verifiedCopy && id === generation.current && !abort.signal.aborted && analysis.sourceAnalysis)
          planningCopies.stage(readyAsset, scope, analysis.provenance.recordId,
            verifiedCopy.file, verifiedCopy.duration);
      } catch (cause) {
        if (id === generation.current && !abort.signal.aborted) setUnfiled(completed);
        throw cause;
      }
    } catch (cause) {
      if (id === generation.current && !abort.signal.aborted) {
        if (cause instanceof VideoImportCancelled) return;
        if (cause instanceof UnavailableSocialPost)
          setUnavailable({ post: cause, owner, brand });
        else
          setError(
            cause instanceof Error ? cause : "The video could not be analyzed."
          );
      }
    } finally {
      if (id === generation.current && controller.current === abort) {
        const canceled = canceledByUser.current === abort;
        canceledByUser.current = null;
        if (canceled && attempt) {
          await reconcileSubmission(attempt);
        } else {
          setCanceling(false);
          setAnalyzing(false);
          controller.current = null;
        }
      }
    }
  };

  const openingReport = useRef(0);
  const restoreReview = async (report: SavedAnalyzerReport) => {
    if (controller.current || analyzing || retrying) return;
    setError(null);
    const id = generation.current;
    const opening = ++openingReport.current;
    try {
      const scope = await captureUploadRequestScope();
      await verifyUploadRequestScope(scope);
      const asset = workspace.assets.find(
        item =>
          item.id === report.assetId &&
          item.duration &&
          Math.abs(item.duration - report.duration) <= 0.25
      );
      if (id !== generation.current || opening !== openingReport.current ||
          controller.current || !asset ||
          scope.ownerEmail !== owner || scope.brandId !== brand) return;
      generation.current++;
      setPendingRead(undefined);
      setUnfiled(undefined);
      analyzedScope.current = scope;
      setAnalyzedAsset(asset);
      setSourceAsset(asset);
      setPlatform(report.platform as Platform);
      setResult(report.result);
      setNotice("saved");
    } catch (cause) {
      if (id !== generation.current || opening !== openingReport.current || controller.current) return;
      setError(
        cause instanceof Error
          ? cause.message
          : "The saved analysis could not be opened."
      );
    }
  };

  const queueChanges = async () => {
    if (
      !result ||
      !selectedProjectId ||
      !analyzedAsset?.duration ||
      !analyzedScope.current
    )
      return;
    const scope = analyzedScope.current;
    const id = generation.current;
    setError(null);
    try {
      await verifyUploadRequestScope(scope);
      if (id !== generation.current) return;
      let queueNotice: AnalysisQueueNotice | null = null;
      await updateWorkspace(current => {
        if (
          id !== generation.current ||
          current.profile.email.toLowerCase() !== scope.ownerEmail ||
          selectedBrand(scope.ownerEmail) !== scope.brandId ||
          !current.assets.some(a => a.id === analyzedAsset.id)
        )
          throw new Error("The analyzed source is no longer in this workspace.");
        if (!current.projects.some(p => p.id === selectedProjectId))
          throw new Error("The selected project is no longer available.");
        return {
          ...current,
          projects: current.projects.map(project => {
            if (project.id !== selectedProjectId) return project;
            const mapped = mapSourceAnalysisToProject(
              project,
              { id: analyzedAsset.id, duration: analyzedAsset.duration! },
              {
                changes: result.changes.map(change => ({
                  ...change,
                  provenance: change.provenance ?? result.provenance,
                })),
                signals: retentionToQualitySignals(result.retention),
              }
            );
            const existing = new Set(
              project.proposedChanges.map(change => change.id)
            );
            const changes = mapped.changes.filter(
              change => !existing.has(change.id)
            );
            queueNotice = mapped.rejected.length
              ? new AnalysisQueueNotice(changes.length, mapped.rejected)
              : null;
            if (!changes.length && queueNotice) throw queueNotice;
            return {
              ...project,
              status: "editing",
              updatedAt: new Date().toISOString(),
              proposedChanges: [...project.proposedChanges, ...changes],
              qualitySignals: [...project.qualitySignals, ...mapped.signals],
            };
          }),
        };
      });
      if (id !== generation.current) return;
      setQueued(true);
      if (queueNotice) setError(queueNotice);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause
          : new Error("The edit plan could not be queued.")
      );
    }
  };

  const saveAudienceResponse = async (
    audience: AudienceResponse | undefined
  ) => {
    const scope = analyzedScope.current;
    if (!scope || !analyzedAsset) return;
    const id = generation.current;
    await verifyUploadRequestScope(scope);
    await updateWorkspace(current => {
      if (
        id !== generation.current ||
        current.profile.email.toLowerCase() !== scope.ownerEmail ||
        selectedBrand(scope.ownerEmail) !== scope.brandId
      )
        throw new Error(
          "The analysis workspace changed before saving its activity."
        );
      const reports = attachReportAudience(
        current.analyzerReports,
        analyzedAsset.id,
        platform,
        audience
      );
      return { ...current, analyzerReports: reports };
    });
  };

  const reportAsset =
    analyzedAsset
      ? workspace.assets.find(
          asset =>
            asset.id === analyzedAsset.id &&
            asset.status === "ready" &&
            asset.kind === "video" &&
            asset.duration &&
            Math.abs(asset.duration - (analyzedAsset.duration ?? 0)) <= 0.25
        )
      : undefined;
  const matchingReport = workspace.analyzerReports?.find(
    report => report.assetId === reportAsset?.id && report.platform === platform &&
      report.result.provenance.recordId === result?.provenance.recordId
  );
  const direction = !unfiled && result
    ? shortlistReport(workspace.analyzerReports, reportAsset, result.provenance.recordId, platform)?.result.editorialDirection
    : undefined;
  const comparisons = useMemo(() =>
    !experiment && reportAsset && result
      ? compareAnalyzerMoments(reportAsset, platform, result.provenance.recordId,
          workspace, { ownerEmail: owner, brandId: brand })
      : undefined,
    [experiment, reportAsset, result, platform, workspace, owner, brand]
  );
  const sourceSpeech = useMemo(
    () =>
      reportAsset
        ? findAnalyzerSourceSpeech(
            reportAsset,
            workspace.projects,
            matchingReport?.sourceSpeech
          )
        : undefined,
    [reportAsset, workspace.projects, matchingReport?.sourceSpeech]
  );

  const saveLocalEvidence = async (
    evidence:
      { sourceAudio: AnalyzerSourceAudio } | { sourceSpeech: SourceSpeech },
    signal: AbortSignal
  ) => {
    signal.throwIfAborted();
    const scope = analyzedScope.current;
    const source = reportAsset;
    const id = generation.current;
    if (
      !scope ||
      !source ||
      !matchingReport ||
      scope.ownerEmail !== owner ||
      scope.brandId !== brand ||
      matchingReport.result.provenance.recordId !== result?.provenance.recordId
    )
      throw new Error(
        ui("The analyzed source is no longer in this workspace.")
      );
    await verifyUploadRequestScope(scope);
    await updateWorkspace(current => {
      signal.throwIfAborted();
      if (
        id !== generation.current ||
        current.profile.email.toLowerCase() !== scope.ownerEmail ||
        selectedBrand(scope.ownerEmail) !== scope.brandId ||
        !current.assets.some(
          asset =>
            asset.id === source.id &&
            asset.status === "ready" &&
            asset.duration === source.duration
        )
      )
        throw new Error(
          ui("The analyzed source is no longer in this workspace.")
        );
      return {
        ...current,
        analyzerReports: attachAnalyzerSourceEvidence(
          current.analyzerReports,
          matchingReport,
          evidence
        ),
      };
    });
  };

  const transcribeSource = async (
    signal: AbortSignal,
    progress: (stage: string) => void
  ) => {
    const scope = analyzedScope.current;
    const source = reportAsset;
    const id = generation.current;
    if (!scope || !source?.duration)
      throw new Error(
        ui("The analyzed source is no longer in this workspace.")
      );
    await verifyUploadRequestScope(scope);
    signal.throwIfAborted();
    const { transcribeMediaLocally } =
      await import("@/lib/local-transcription");
    const result = await transcribeMediaLocally(
      source,
      undefined,
      undefined,
      progress,
      signal,
      scope,
      false,
      analyzerSpeechEvidence(
        workspace.analyzerReports, source, scope, platform,
        matchingReport?.result.provenance.recordId
      )
    );
    const speech = analyzerSourceSpeech(
      {
        assetId: source.id,
        segments: result.segments,
        provenance: result.provenance,
        localRecognition: result.localRecognition,
      },
      source.id,
      source.duration
    );
    if (!speech)
      throw new Error(
        ui("Speech timings could not be verified for this source.")
      );
    if (id !== generation.current || scope !== analyzedScope.current)
      throw new Error(ui("The analyzed source is no longer in this workspace."));
    await saveLocalEvidence({ sourceSpeech: speech }, signal);
  };
  const createAnalyzedProject = async (
    optimization?: AnalyzerOptimization, speech?: SourceSpeech,
    destination?: { open: string } | "new"
  ) => {
    if (!reportAsset?.duration || !analyzedScope.current || creatingProject || openingProject.current)
      return;
    const reading = new AbortController();
    openingProject.current = reading;
    const duration = reportAsset.duration;
    const scope = analyzedScope.current;
    const generationId = generation.current;
    const projectId = crypto.randomUUID();
    const now = new Date().toISOString();
    setCreatingProject(true);
    setError(null);
    try {
      await verifyUploadRequestScope(scope);
      // Another tab may have saved an unrelated script while this report was
      // open. Stage only on the latest acknowledged copy, never stale state.
      const fresh = await refreshProjectList(reading.signal, "analyzer-project");
      if (reading.signal.aborted || generation.current !== generationId ||
          analyzedScope.current !== scope) return;
      if (!fresh) throw new Error(ui("The workspace review could not be refreshed."));
      const source = currentAnalyzerSource(fresh, reportAsset, matchingReport,
        result?.provenance.recordId, optimization ? { platform, speech } : undefined);
      if (!source) {
        invalidateSourceAuthorization();
        setError(ui("The analysis changed. Reopen the saved report."));
        return;
      }
      if (optimization && destination !== "new") {
        await verifyUploadRequestScope(scope);
        if (reading.signal.aborted || generation.current !== generationId ||
            analyzedScope.current !== scope || fresh.profile.email.toLowerCase() !== scope.ownerEmail ||
            selectedBrand(scope.ownerEmail) !== scope.brandId) return;
        const matches = linkedAnalyzerProjects(fresh.projects, source, platform, optimization, speech);
        // A different tab may just have created or removed this choice.
        // Leave the refreshed list visible and let the user choose again.
        if (destination || matches.length) {
          if (destination && matches.some(p => p.id === destination.open)) return destination.open;
          setError(ui("The analysis changed. Reopen the saved report."));
          return;
        }
      }
      await updateWorkspace(current => {
        if (
          current !== fresh || generationId !== generation.current || reading.signal.aborted ||
          analyzedScope.current !== scope ||
          current.profile.email.toLowerCase() !== scope.ownerEmail ||
          selectedBrand(scope.ownerEmail) !== scope.brandId ||
          !current.assets.some(asset => asset.id === source.id)
        )
          throw new Error(
            ui("The analyzed source is no longer in this workspace.")
          );
        return {
          ...current,
          projects: [
            {
              id: projectId,
              ...(optimization ? { analyzerOptimization: optimization } : {}),
              ...(speech && analyzerSourceSpeech(speech, source.id, duration) ? { sourceSpeech: [speech] } : {}),
              title: source.name.replace(/\.[^.]+$/, "") + " · edit",
              template: "blank",
              status: "editing",
              platform,
              aspectRatio:
                source.width && source.height && source.width > source.height
                  ? "16:9"
                  : source.width === source.height && source.width
                    ? "1:1"
                    : "9:16",
              duration,
              playhead: 0,
              createdAt: now,
              updatedAt: now,
              clips: [
                {
                  id: crypto.randomUUID(),
                  assetId: source.id,
                  track: "video",
                  lane: 1,
                  label: source.name,
                  start: 0,
                  duration,
                  inPoint: 0,
                  outPoint: duration,
                  locked: false,
                  muted: false,
                  speed: 1,
                  volume: 1,
                  fit: "contain",
                  color: "#8b7cf4",
                },
              ],
              activeAssetId: source.id,
              transcript: [],
              proposedChanges: [],
              qualitySignals: [],
              revisions: [],
            },
            ...current.projects,
          ],
        };
      });
      if (generationId === generation.current && analyzedScope.current === scope) {
        if (optimization?.reportRecordId)
          planningCopies.handOff(source, { ...scope, projectId }, optimization.reportRecordId);
        setSelectedProjectId(projectId);
        setQueued(false);
        return projectId;
      }
    } catch (cause) {
      if (generationId === generation.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "The edit project could not be created."
        );
    } finally {
      if (openingProject.current === reading) openingProject.current = null;
      setCreatingProject(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {ui("Video Analyzer")}
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-foreground/60">
          {ui(
            "Review your video, find its strongest moments, and plan the next edit."
          )}
        </p>
        {/* Once a report is open, its Optimize section owns this control. */}
        {experiment && !(result && reportAsset) && (
          <ExperimentNote experiment={experiment} disabled={analyzing} optimizationOnly
            outcome={incoming?.platform === platform ? incoming : undefined} />
        )}
      </div>

      {!loading && !analysisReady ? (
        <div
          className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"
          role="status"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-medium">
              {ui("AI analysis is temporarily unavailable")}
            </p>
            <p className="mt-1 text-xs text-foreground/70">
              {ui(
                "A complete audiovisual review is being updated. Your credits stay available."
              )}
            </p>
          </div>
        </div>
      ) : null}

      <section className="mb-4 rounded-xl border border-border bg-surface p-5">
        <div
          data-tour="analysis-source"
          className="mb-5 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex rounded-lg border border-border bg-background p-1">
            <button
              type="button"
              onClick={() => {
                if (sourceMode !== "upload") {
                  setUnavailable(undefined);
                  setSourceMode("upload");
                  setSourceAsset(null);
                  invalidateSourceAuthorization();
                }
              }}
              aria-pressed={sourceMode === "upload"}
              disabled={analyzing || retrying}
              className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                sourceMode === "upload"
                  ? "bg-primary/10 text-primary"
                  : "text-foreground/70"
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              {ui("Upload or asset")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (sourceMode !== "url") {
                  setSourceMode("url");
                  setSourceAsset(null);
                  setFile(null);
                  invalidateSourceAuthorization();
                }
              }}
              aria-pressed={sourceMode === "url"}
              disabled={analyzing || retrying}
              className={`flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium transition-colors ${
                sourceMode === "url"
                  ? "bg-primary/10 text-primary"
                  : "text-foreground/70"
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              {ui("Public URL")}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label
              className="text-xs text-foreground/70"
              htmlFor="analysis-platform"
            >
              {ui("Optimize for")}
            </label>
            <StudioSelect
              id="analysis-platform"
              disabled={analyzing || retrying}
              value={platform}
              onChange={event => {
                invalidateSourceAuthorization();
                setPlatform(event.target.value as Platform);
              }}
              className="rounded-lg border border-border bg-background px-3 py-2 text-xs"
            >
              {ANALYSIS_PLATFORMS.map(item => (
                <option key={item.value} value={item.value}>
                  {ui(item.label)}
                </option>
              ))}
            </StudioSelect>
          </div>
        </div>

        {sourceMode === "upload" ? (
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/*"
                className="hidden"
                onChange={event => {
                  acceptVideoFiles(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                {...dropZoneProps}
                onClick={() => fileInputRef.current?.click()}
                disabled={!capabilities.uploads || analyzing}
                className={`flex min-h-24 w-full items-center justify-center gap-3 rounded-xl border border-dashed p-5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                  isDragging
                    ? "scale-[1.01] border-primary bg-primary/10 shadow-[0_0_0_4px_hsl(var(--primary)/0.12)]"
                    : "border-border bg-background hover:border-primary/50"
                }`}
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                  <Upload className="h-5 w-5 text-primary" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">
                    {file?.name ?? ui("Choose a video file")}
                  </span>
                  <span className="mt-1 block text-xs text-foreground/70">
                    {file
                      ? <>{new Intl.NumberFormat(i18n.resolvedLanguage, {
                          style: "unit", unit: "megabyte", maximumFractionDigits: 1,
                        }).format(file.size / 1_000_000)} · {ui("A free estimate uploads the video privately.")}</>
                      : capabilities.uploads
                        ? isDragging
                          ? ui("Drop it here")
                          : ui("Drop video here, or click · stored privately")
                        : ui("Upload storage is not configured")}
                  </span>
                </span>
              </button>
              {uploadProgress > 0 && uploadProgress < 100 ? (
                <div className="mt-2">
                  <div className="h-1.5 overflow-hidden rounded-full bg-background">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${uploadProgress}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-foreground/70">
                    {ui("Uploading")} {uploadProgress}%
                  </p>
                </div>
              ) : null}
            </div>

            <div>
              <label
                className="mb-2 block text-xs font-medium"
                htmlFor="existing-video"
              >
                {ui("Or select a saved video")}
              </label>
              <StudioSelect
                id="existing-video"
                disabled={analyzing || retrying}
                value={sourceAsset?.id ?? ""}
                onChange={event => {
                  const asset =
                    videoAssets.find(
                      candidate => candidate.id === event.target.value
                    ) ?? null;
                  setSourceAsset(asset);
                  setFile(null);
                  invalidateSourceAuthorization();
                }}
                className="w-full rounded-lg border border-border bg-background px-3 py-3 text-sm"
              >
                <option value="">{ui("No saved video selected")}</option>
                {videoAssets.map(asset => (
                  <option key={asset.id} value={asset.id}>
                    {asset.name}
                  </option>
                ))}
              </StudioSelect>
              <p className="mt-2 text-xs text-foreground/70">
                {ui("Choose a video from this brand’s Library.")}
              </p>
            </div>
          </div>
        ) : (
          <div>
            <label
              className="mb-2 block text-xs font-medium"
              htmlFor="public-video-url"
            >
              {ui("Public HTTPS video URL")}
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/70" />
              <input
                id="public-video-url"
                disabled={analyzing || retrying}
                type="url"
                inputMode="url"
                value={publicUrl}
                {...link.inputProps}
                onChange={event => {
                  setPublicUrl(event.target.value);
                  setUnavailable(undefined);
                  setSourceAsset(null);
                  invalidateSourceAuthorization();
                }}
                placeholder="https://cdn.example.com/video.mp4"
                className="w-full rounded-lg border border-border bg-background py-3 pl-10 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>
            <p
              id={link.id}
              role="status"
              className={`mt-2 text-xs ${
                link.message ? "text-red-500" : "text-foreground/70"
              }`}
            >
              {link.message || ui("Paste a video or social link")}
            </p>
            {link.valid && !sourceAsset && (
              <p className="mt-1 text-xs text-foreground/70">
                {ui("A free estimate uploads the video privately.")}
              </p>
            )}
            {videoOnly.dialog}
            {recoverable && (
              <SocialOriginalUpload
                provider={recoverable.provider}
                disabled={!capabilities.uploads || analyzing || !analysisReady}
                onChoose={file => void handleAnalyze(true, file)}
                saved={{
                  label: ui("Use as starting point"),
                  onUse: asset => {
                    if (analyzing || !analysisReady || !capabilities.uploads) return;
                    // This is a new selection, not consent to retry the analysis.
                    invalidateSourceAuthorization();
                    setUnavailable(undefined);
                    setPublicUrl("");
                    setSourceMode("upload");
                    setUploadProgress(0);
                    setFile(null);
                    setSourceAsset(asset);
                  },
                }}
              />
            )}
          </div>
        )}

        <label
          className="mt-5 block text-xs font-medium"
          htmlFor="analysis-direction"
        >
          {ui("Optional goal, audience or style")}
        </label>
        <textarea
          id="analysis-direction"
          value={focus}
          maxLength={2000}
          disabled={analyzing}
          onChange={event => {
            setFocus(event.target.value);
            invalidateSourceAuthorization();
          }}
          rows={2}
          placeholder={ui(
            "Leave blank to assess the form and purpose of the footage."
          )}
          className="mt-2 w-full rounded-xl border border-border bg-background p-3 text-sm"
        />
        <button
          type="button"
          data-tour="analysis-run"
          onClick={() => void handleAnalyze()}
          disabled={!sourceReady || analyzing || !analysisReady || retrying || Boolean(unfiled || pendingRead)}
          className="ai-magic mt-3 flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-45"
        >
          {analyzing ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {uploadProgress > 0 && uploadProgress < 100
                ? ui("Uploading source")
                : analysisStage || ui("Analyzing edit")}
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              {quotedCredits !== undefined
                ? ui("Analyze video · {{credits}} credits", { credits: quotedCredits })
                : ui("Estimate credits")}
            </>
          )}
        </button>
        {quotedCredits !== undefined && (
        <div className="mt-2 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => void handleAnalyze(true)}
            disabled={!sourceReady || analyzing || !analysisReady || retrying || Boolean(unfiled || pendingRead)}
            className="text-xs text-sky-500 hover:text-sky-400 disabled:opacity-40"
          >
            {ui("Estimate credits")}
          </button>
        </div>
        )}

        {analyzing ? (
          <button
            type="button"
            disabled={canceling}
            onClick={() => {
              const active = controller.current;
              if (!active || active.signal.aborted || canceling) return;
              canceledByUser.current = active;
              setCanceling(true);
              active.abort();
            }}
            className="mt-2 w-full rounded-lg border border-border py-2 text-sm"
          >
            {ui("Cancel")}
          </button>
        ) : null}

        {pendingRead && !analyzing && (
          <button type="button" className="mt-2 w-full rounded-lg border border-border py-2 text-sm"
            onClick={() => { if (!controller.current) void reconcileSubmission(pendingRead); }}>
            {ui("Refresh review")}
          </button>
        )}
        {unfiled && (
          <div className="mt-3 space-y-2 rounded-lg border p-3 text-sm">
            {unfiled.report.creditsUsed !== undefined && (
              <p>{ui("Credits used")} <span dir="ltr">{unfiled.report.creditsUsed}</span></p>
            )}
            {!unfiled.superseded && <p role="status">{ui("Download a backup or try saving again.")}</p>}
            <div className="flex flex-wrap gap-4">
              <button type="button" onClick={downloadReport} className="min-h-10 underline">{ui("Download")}</button>
              {!unfiled.superseded && <button type="button" onClick={() => void retryRegistration()} className="min-h-10 underline" disabled={retrying}>{ui("Retry")}</button>}
            </div>
          </div>
        )}
        {notice ? (
          <p
            className="mt-3 rounded-lg bg-emerald-500/5 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400"
            role="status"
          >
            {notice === "saved"
              ? ui("Saved analysis")
              : ui("Analyze video · {{credits}} credits", { credits: notice.credits })}
          </p>
        ) : null}
        {error ? (
          <p className="mt-3 text-sm text-red-500" role="alert">
            {error instanceof AnalysisQueueNotice ? (
              <span className="whitespace-pre-line">
                {error.format(ui, i18n.resolvedLanguage || i18n.language)}
              </span>
            ) : typeof error === "string" ? error : ui(error.message)}
            {error instanceof PlatformApiError &&
            videoReviewFailureMessage(error.reason) ? (
              <span className="mt-1 block">
                {ui(videoReviewFailureMessage(error.reason)!)}
              </span>
            ) : null}
            {error instanceof PlatformApiError ? (
              <span className="mt-1 block break-words text-xs">
                {`HTTP ${error.status}`}
                {error.reference ? (
                  <>
                    {" "}
                    · {ui("Reference")}: {error.reference}
                  </>
                ) : null}
              </span>
            ) : null}
          </p>
        ) : null}
      </section>

      {!analyzing && !result && workspace.analyzerReports?.length ? (
        <section className="mb-6 rounded-xl border border-border bg-surface p-5">
          <h2 className="mb-3 text-sm font-medium">{ui("Saved analysis")}</h2>
          <div className="flex flex-wrap gap-2">
            {workspace.analyzerReports.map(report => {
              const asset = workspace.assets.find(
                item => item.id === report.assetId
              );
              return asset ? (
                <button
                  type="button"
                  key={`${report.assetId}-${report.platform}`}
                  onClick={() => void restoreReview(report)}
                  className="rounded-lg border border-border px-3 py-2 text-left text-xs hover:border-primary"
                >
                  <strong className="block">{asset.name}</strong>
                  <span className="text-foreground/60">
                    {report.platform} ·{" "}
                    {new Date(report.createdAt).toLocaleDateString()}
                    {report.creditsUsed !== undefined && (
                      <>
                        {" · "}
                        {ui("Credits used")} {report.creditsUsed}
                      </>
                    )}
                  </span>
                </button>
              ) : null;
            })}
          </div>
        </section>
      ) : null}

      <AnimatePresence mode="wait">
        {result ? (
          <motion.div
            key="analysis-result"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-4"
          >
            {comparisons && <AnalyzerMomentReview comparisons={comparisons} />}
            {reportAsset && !unfiled && (
              <AnalyzerWorkspace
                key={JSON.stringify([owner, brand, reportAsset.id, platform, result.provenance.recordId])}
                asset={reportAsset}
                initialSourceAudio={normalizeAnalyzerSourceAudio(matchingReport?.sourceAudio, reportAsset.id)}
                onMeasureLargeAudio={async signal => {
                  const scope = analyzedScope.current;
                  if (!scope || scope.ownerEmail !== owner || scope.brandId !== brand || !matchingReport)
                    throw new Error(ui("The analyzed source is no longer in this workspace."));
                  const { measureLargeAnalyzerAudio } = await import("@/lib/analyzer-audio");
                  return measureLargeAnalyzerAudio(reportAsset, matchingReport.result.sourceAnalysis, scope, signal);
                }}
                onSaveSourceAudio={(sourceAudio, signal) =>
                  saveLocalEvidence({ sourceAudio }, signal)
                }
                sourceSpeech={sourceSpeech}
                onTranscribe={transcribeSource}
                result={result}
                platform={platform}
                projects={matchingReport ? workspace.projects : []}
                onCreateProject={createAnalyzedProject}
                initialAudience={matchingReport?.audience}
                onAudienceChange={saveAudienceResponse}
              />
            )}
            <section className="rounded-xl border border-border bg-surface p-5">
              <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
                <div className="max-w-3xl">
                  <p className="mono-eyebrow mb-2 text-primary">
                    {ui("AI edit review")}
                  </p>
                  <h2 className="text-xl font-semibold">
                    {ui("Your editorial review")}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-foreground/65">
                    {result.summary}
                  </p>
                  {direction && reportAsset && (
                    <div className="mt-4 border-l-2 border-primary/60 pl-3 text-sm [overflow-wrap:anywhere]">
                      <p dir="auto">{direction.takeaway}</p>
                      <p dir="auto" className="mt-2 text-muted-foreground">{direction.caution}</p>
                      <Link className="mt-2 inline-flex min-h-9 items-center text-primary underline"
                        to={"/dashboard/edit?shortlist="+encodeURIComponent(reportAsset.id)+
                          "&shortReport="+encodeURIComponent(result.provenance.recordId)+
                          "&shortPlatform="+encodeURIComponent(platform)+
                          "&preset="+(initial?.id===reportAsset.id && shortlist ? shortlist :
                            direction.highlights[0]?.format ?? "interview")}>
                        {ui("Create shorts")}
                      </Link>
                    </div>
                  )}
                  <div className="mt-3">
                    <AiProvenanceBadge provenance={result.provenance} />
                    {!unfiled && matchingReport?.creditsUsed !== undefined && (
                      <p className="mt-1 text-xs text-muted-foreground">
                        {ui("Credits used")} <span dir="ltr">{matchingReport.creditsUsed}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>

            <div className="grid gap-4">
              <section className="rounded-xl border border-border bg-surface p-5">
                <div className="flex items-center justify-between gap-3">
                  <h2 className="flex items-center gap-2 font-medium">
                    <WandSparkles className="h-4 w-4 text-primary" />
                    {ui("Actionable edit plan")}
                  </h2>
                  <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                    {(result.recommendations?.length ?? 0) +
                      result.changes.length}{" "}
                    {ui("recommendations")}
                  </span>
                </div>
                <div className="mt-5 grid gap-3 md:grid-cols-2">
                  {result.recommendations?.map(recommendation => (
                    <article
                      key={recommendation.id}
                      className="analysis-recommendation rounded-xl border border-border bg-background p-4"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-xs text-primary">
                          {recommendation.start.toFixed(1)}s–
                          {recommendation.end.toFixed(1)}s
                        </span>
                        <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                          {ui(recommendation.priority)}
                        </span>
                      </div>
                      <h3 className="mt-3 text-sm font-semibold">
                        {recommendation.label}
                      </h3>
                      <p className="mt-2 text-sm leading-relaxed text-foreground/65">
                        {recommendation.observation}
                      </p>
                      <p className="mt-3 text-sm font-medium leading-relaxed">
                        {recommendation.action}
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-foreground/60">
                        {recommendation.reason}
                      </p>
                      {direction?.assessments.filter(item => item.id===recommendation.id).map(item=>(
                        <p key={item.id} dir="auto" className="mt-3 border-l-2 border-primary/60 pl-3 text-sm [overflow-wrap:anywhere]">
                          {item.note}
                        </p>
                      ))}
                    </article>
                  ))}
                </div>
                <div className="mt-4 space-y-3">
                  {result.changes.map((change: EditOperation) => (
                    <article
                      key={change.id}
                      className="rounded-lg border border-border bg-background p-4"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-medium">{change.label}</p>
                          <p className="mt-1 font-mono text-xs text-foreground/70">
                            {change.start.toFixed(1)}s–{change.end.toFixed(1)}s
                            · {ui(change.type)}
                          </p>
                        </div>
                        <span className="rounded-full bg-foreground/[0.06] px-2 py-1 text-xs text-foreground/70">
                          {confidencePercent(change.confidence)}
                          {ui("% confidence")}
                        </span>
                      </div>
                      <p className="mt-3 text-xs leading-relaxed text-foreground/60">
                        {change.reason}
                      </p>
                      <p className="mt-2 text-xs uppercase tracking-wider text-foreground/70">
                        {ui(change.intensity)}{" "}
                        {ui("intensity · review before accepting")}
                      </p>
                    </article>
                  ))}
                  {result.changes.length === 0 ? (
                    <p className="rounded-lg border border-border bg-background p-4 text-xs text-foreground/70">
                      {result.noChangesReason ||
                        ui("The recommendations above require an editorial decision; no automatic timeline operation is proposed.")}
                    </p>
                  ) : null}
                </div>

                {result.changes.length > 0 ? (
                  <div className="mt-5 border-t border-border pt-5">
                    {workspace.projects.some(project =>
                      project.clips.some(
                        clip => clip.assetId === analyzedAsset?.id
                      )
                    ) ? (
                      <>
                        <label
                          className="mb-2 block text-xs font-medium"
                          htmlFor="analysis-project"
                        >
                          {ui("Queue in project")}
                        </label>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <StudioSelect
                            id="analysis-project"
                            value={selectedProjectId}
                            onChange={event => {
                              setSelectedProjectId(event.target.value);
                              setQueued(false);
                            }}
                            className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2.5 text-sm"
                          >
                            <option value="">
                              {ui("Choose an edit project")}
                            </option>
                            {workspace.projects
                              .filter(project =>
                                project.clips.some(
                                  clip => clip.assetId === analyzedAsset?.id
                                )
                              )
                              .map(project => (
                                <option key={project.id} value={project.id}>
                                  {project.title}
                                </option>
                              ))}
                          </StudioSelect>
                          <button
                            type="button"
                            onClick={() => void queueChanges()}
                            disabled={!selectedProjectId || queued}
                            className="flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white disabled:opacity-45"
                          >
                            {queued ? (
                              <>
                                <Check className="h-4 w-4" />
                                {ui("Queued")}
                              </>
                            ) : (
                              <>
                                {ui("Queue changes")}
                                <ChevronRight className="h-4 w-4" />
                              </>
                            )}
                          </button>
                        </div>
                        {queued && (
                          <Link
                            to={`/dashboard/edit?project=${encodeURIComponent(selectedProjectId)}`}
                            className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
                          >
                            {ui("Open in Edit")}{" "}
                            <ChevronRight className="h-4 w-4" />
                          </Link>
                        )}
                        <p className="mt-2 text-xs text-foreground/70">
                          {ui(
                            "Changes enter the editor as proposed operations. Only occurrences of this exact analyzed source are eligible. Source times follow each clip’s trim and speed; locked or ambiguous changes are held for a timeline decision."
                          )}
                        </p>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void createAnalyzedProject()}
                        disabled={creatingProject}
                        className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition hover:bg-primary-hover disabled:opacity-40"
                      >
                        {creatingProject ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Film className="h-4 w-4" />
                        )}
                        {ui("Create edit project from this video")}
                      </button>
                    )}
                  </div>
                ) : null}
              </section>
            </div>
          </motion.div>
        ) : (
          <motion.section
            key="analysis-empty"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-border bg-surface p-5 text-center"
          >
            <Gauge className="h-9 w-9 text-primary/40" />
            <h2 className="mt-3 text-sm font-medium text-foreground/75">
              {ui("Bring your short into focus")}
            </h2>
            <p className="mt-2 max-w-md text-sm text-foreground/70">
              {ui(
                "Upload or select a video to review its hook, pacing, captions, sound, and call to action."
              )}
            </p>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
