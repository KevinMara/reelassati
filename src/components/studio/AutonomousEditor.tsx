import { planningSourceProof } from "@contracts/planning-source-proof";
import { VIDEO_DELIVERY_MISMATCH } from "@contracts/video-controls";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import { acceptsEditingProfile, executionModel } from "@contracts/model-plan";
import { automaticPlanningEffort } from "@contracts/edit-model";
import { delegatesEditChoices } from "@contracts/automatic-direction";
import { MUTE_PREVIEW, MUTE_RANGE_ERROR, MUTE_SAVED, timedMuteIntent } from "@contracts/timed-mute";
import { localEditorChange } from "@/lib/local-mute-edit";
import { literalSummary, literalTarget } from "@/lib/local-literal-edit";
import { literalCommand } from "@contracts/literal-command";
import { PLAN_REVIEW, PLANNING_REVIEW_CHANGED } from "@contracts/planning-review";
import { excludesNewMedia, GENERATION_CHOICE, GENERATION_LABEL, needsSupportingGeneration, NO_GENERATION, STOCK_OFF } from "@contracts/auto-media-choice";
import { planningFootage } from "@contracts/planning-footage";
import { activePlanningReview, planningReviewTarget } from "@/lib/planning-review";
import { takeAnalyzerCopy } from "@/lib/analyzer-planning-copy";
import { planningReviewNote } from "@/lib/planning-review-note";
import { missingClipSelection, muteSelectionOnly, needsClipSelection } from "@contracts/editor-chat-targets";
import { editorChatClipLabels } from "@/lib/editor-chat-target";
import { beginGradeRun } from "@/lib/grade-correction";
import {
  recoverableMediaRequests, supportingShotRequests, measuredSupportingVideo,
  reconcileMediaReceipts, verifiedVideoReceipt,
} from "@/lib/autonomous-supporting-video";
import { savedGradeCorrection } from "@contracts/grade-correction";
import { measureRecordedRhythm, measureRecordedDetails } from "@contracts/source-rhythm";
import { recordedAudioHolds } from "@/lib/recorded-audio-protection";
import { measureSourceContacts } from "@contracts/source-contact";
import { cachedTimelineWaveform, TIMELINE_MEDIA_LIMITS, type TimelineWaveform } from "@/lib/timeline-media";
import { confirmedEndingNotes } from "@contracts/ending-offer";
import { appliedEvidence, readDecisionEvidence, type SourceEvidence } from "@contracts/edit-decision-evidence";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { sharedCatalogPlanningAssets } from "@contracts/shared-media-catalog";
import {
  autoEditDirectionInput,
  autoEditOptionInputs,
  autoEditRetryDirection,
  autoEditRetryOptions,
  autoEditStyleCanvasInput,
  sampledRetryOrigin,
} from "@/lib/auto-edit-direction";
import { excludesStockMedia } from "@contracts/editorial-stock";
import {
  editorRunDiagnostic,
  type EditorRunStage,
} from "@/lib/editor-run-diagnostic";
import { resolveSharedCatalogAsset } from "@/lib/shared-media-catalog";
import {
  creditReceiptSummary,
  mergeCreditReceipt,
  type CreditReceipt,
} from "@contracts/credit-receipt";
import {
  normalizeEditorChatState,
  retainEditorChatMessages,
} from "@contracts/editor-chat-state";
import { revealCorrection } from "@/lib/reveal-correction";
import { applyAutonomousCaptionTreatment } from "@contracts/editorial-captions";
import { projectWithActiveStyle } from "@contracts/edit-style-template";
import { prepareStyleCaptions } from "@/lib/style-caption-transfer";
import { fitTransferredCaptionLayout, placeFreshAutomaticCaptions } from "@contracts/automatic-caption-placement";
import { withCaptionSides } from "@contracts/caption-side";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import { measureLabelChanges } from "@/lib/measure-label-changes";
import { ReviewedDialogueFile, useReviewedDialogue } from "./ReviewedDialogueFile";
import { measureShotLight } from "@/lib/shot-light";
import { fitPillarbox, measurePillarbox, pillarboxRequestCurrent, type PillarboxFit } from "@/lib/pillarbox-fit";
import { GRADE_FRAME_VERSION, needsGradeFrames } from "@contracts/grade-frames";
import { canSampleGrade, canSampleTimeline, sampleGradeRange, planningStills } from "@/lib/planning-stills";
import { copyInputsCurrent, createPlanningCopies, originalForFilmstrip } from "@/lib/planning-copies";
import { captionChoiceCurrent, sameRecordingCaptions, withSelectedCaptions, type ReusableLines } from "@/lib/reuse-source-captions";
import { preflightEditColorLuts } from "@/lib/catalog-color-lut-preflight";
import {
  assertGradeOnlyPlan, gradeOnlyTargets, parseGradeOnlyRequest,
  type GradeOnlyRange,
} from "@contracts/grade-only";
import { clientStatementPairs } from "@/lib/client-spoken-context";
import { reviewPauseCuts } from "@/lib/editor-pause-cuts";
import { prepareVerifiedRepeat, verifiedTakeAuditBase } from "@/lib/verified-repeat";
import { createVerifiedTakeScope } from "@/lib/verified-take-scope";
import { retainPreparedSpeech } from "@contracts/source-speech";
import { measureAnswerHold } from "@/lib/answer-hold";
import { measureListeningPair } from "@contracts/speech-listening";
import { measureStationaryHold } from "@/lib/stationary-hold";
import { preflightAutonomousCatalogMedia } from "@/lib/autonomous-catalog-preflight";
import {
  resolveAutonomousSourceMetadata,
  mergeAutonomousSourceMetadata,
} from "@/lib/autonomous-source-metadata";
import {
  autonomousReceiptReview,
  autonomousResultReceipt,
  autonomousStopReceipt,
  captionReceiptCoverage,
} from "@/lib/autonomous-result-receipt";
import {
  priceSupportingShots,
  coverageAfterMediaChoice,
  supportingShotTotals,
  supportingShotSelection,
  autonomousSourceReviewCost,
} from "@/lib/autonomous-credit-estimate";
import { useSupportingMediaChoice } from "./SupportingMediaChoice";
import { activeEditorProjects, editorRunKey } from "@/lib/editor-run-lock";
import { ConciseResponse } from "./ConciseResponse";
import { useEditorRetryClock } from "./useEditorRetryClock";
import { editPlanQualityAssets } from "@contracts/edit-plan-quality";
import { buildEditPlanningContext } from "@contracts/edit-planning-context";
import {
  reviewAppliedEditorialCoverage,
  preservedSourceScenes,
  type EditorialCoverageReview,
} from "@contracts/editorial-coverage";
import { resolveChatCatalogAudio } from "@/lib/editor-chat-catalog-audio";
import { StudioSelect } from "@/components/ui/studio-select";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { editorStepCount } from "@/lib/i18n/editor-steps";
import { v4 as createUuid } from "uuid";
import { publishAutonomousSteps } from "@/lib/autonomous-live-publish";
import {
  autonomousPlanCacheKey,
  autonomousQuoteKey,
  optionalMediaQuote,
  createAutonomousPlanCache,
  type AutonomousPlanResult,
} from "@/lib/autonomous-plan-cache";
import { createPortal } from "react-dom";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  createAutonomousPreparationCache,
  findSavedAutonomousReview,
  prepareAutonomousSources,
} from "@/lib/autonomous-preparation";
import { assertReviewRevision } from "@/lib/review-revision";
import {
  EDIT_RECIPES,
  auditAutomatedEdit,
  trimObservedEnding,
  AUTOMATIC_EDIT_DIRECTION,
} from "@/lib/editor-production";
import { ReferenceStylePanel } from "./ReferenceStylePanel";
import { REFERENCE_REVIEW_LIMITS } from "@/lib/reference-evidence";
import { ReferenceGuidance } from "./ReferenceGuidance";
import { EditStyleTemplates } from "./EditStyleTemplates";
import {
  pendingStyleExampleAssets,
  saveStyleExampleReview,
} from "@/lib/style-example-preparation";
import { fileAutonomousReview } from "@/lib/autonomous-review-checkpoint";
import { renewWorkspaceMediaLinks } from "@/lib/workspace-media-links";
import { VIDEO_ANALYSIS_SCHEMA_VERSION } from "@contracts/video-analysis";
import { editorFailureMessage, editorRateLimitRetryAt, GRADE_FRAME_OFFER, EDIT_WORKSPACE_CHANGED, PLANNING_EDITOR_REFRESH, PLANNING_EDITOR_REOPEN, REFERENCE_UNAVAILABLE } from "@contracts/editor-errors";
import {
  AUTONOMOUS_SOURCE_REVIEW_FOCUS,
  eligibleAnalyzerOptimization,
  checkpointAnalyzerReport,
} from "@contracts/analyzer-report";
import {
  analyzerSelection, assertAnalyzerOperations, assertAnalyzerPreparation, assertAnalyzerResult, selectedAnalyzerDirection,
} from "@contracts/analyzer-selection";
import { AnalyzerCorrection, type SaveCorrection } from "./AnalyzerCorrection";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { workspaceSaveError } from "@/lib/workspace-save-error";
import { AlertCircle, Loader2, Sparkles, Square } from "lucide-react";
import type {
  Asset,
  EditOperation,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";
import { AI_CREDIT_COSTS, imageCreditCost, timedCreditCost, videoCreditCost } from "@contracts/billing";
import { editPlanningCredits, REVISION_LABEL } from "@contracts/revision-tariff";
import { CREDIT_QUOTE_CHANGED } from "@contracts/action-tariff";
import {
  AUTO_EDIT_DETAIL_LIMIT,
  EDITOR_ASSISTANT_NAME,
  EDITOR_INPUT_LIMIT_HINT,
  oversizedAutoEditField,
} from "@contracts/editor-chat";
import { useWorkspace } from "@/providers/workspace";
import {
  captureUploadRequestScope,
  platformApi,
  PlatformApiError,
  type UploadRequestOptions,
  verifyUploadRequestScope,
} from "@/lib/platform-api";
import { selectedBrand } from "@/lib/workspace-scope";
import { assertAutonomousRunCurrent } from "@/lib/autonomous-run";
import { contentDuration } from "@/lib/edit-timeline";
import {
  editDurationDirection,
  resolveEditDurationTarget,
} from "@/lib/edit-duration-target";
import {
  executeAutonomousPlan,
  assertAutonomousMediaBudget,
  preflightAutonomousPlan,
} from "@/lib/autonomous-execution";

const frameCoverageError =
  "The sampled frames did not cover this timeline. Retry with full video.";
const gradeRangeError = "Cannot isolate this color grade. Choose one exact range of unlocked footage.";
const gradeScopeError = "The plan changed more than the requested color range. Your original edit is intact.";

function gradeScope(project: EditProject, text: string) {
  try {
    const range = parseGradeOnlyRequest(text);
    return range ? { range, targets: gradeOnlyTargets(project, range) } : undefined;
  } catch {
    return null;
  }
}

function checkGrade(project: EditProject, range: GradeOnlyRange, ops: readonly EditOperation[]) {
  try { assertGradeOnlyPlan(project, range, ops); }
  catch { throw new Error(gradeScopeError); }
}

/** Recheck the deadline and claim the project synchronously on the actual click. */
function claimBuild(runKey: string, retryAt: number) {
  if (activeEditorProjects.has(runKey) || Date.now() < retryAt) return false;
  activeEditorProjects.add(runKey);
  return true;
}

async function waitForSupportingVideo(
  jobId: string, projectId: string, op: EditOperation, resume: boolean,
  options: UploadRequestOptions,
  checkpoint: () => void,
  ui: ReturnType<typeof useUiText>,
  recover?: (receipt: CreditReceipt) => void
) {
  const deadline = Date.now() + 20 * 60_000;
  while (Date.now() < deadline) {
    if (!resume) await new Promise(resolve => setTimeout(resolve, 5000));
    resume = false;
    checkpoint();
    const polled = await platformApi.videoJob(jobId, options);
    checkpoint();
    if (recover) {
      const confirmed = verifiedVideoReceipt(polled, jobId, projectId, op);
      if (confirmed) recover(confirmed);
    }
    if (polled.job.status === "failed")
      throw new Error(
        polled.job.error === VIDEO_DELIVERY_MISMATCH
          ? VIDEO_DELIVERY_MISMATCH
          : ui(
              "A supporting video failed. Completed assets are saved; retry from your Library."
            )
      );
    const video = await measuredSupportingVideo(polled, jobId, projectId, op, options.signal);
    if (video) return video;
  }
  throw new Error(
    ui(
      "The video is still generating. It will remain available in your Library; your timeline is unchanged."
    )
  );
}

/** Authentication can finish out of order, before the workspace save queue.
 * Only the latest selection may enter that queue. */
export async function saveReferenceDirection(
  brief: string,
  { projectId, ownerEmail, brandId }: { projectId: string; ownerEmail: string; brandId: string },
  { getWorkspaceSnapshot, updateWorkspace }: Pick<ReturnType<typeof useWorkspace>, "getWorkspaceSnapshot" | "updateWorkspace">,
  current: () => boolean
) {
  const target = (w: WorkspaceDocument) => {
    const project = w.projects.find(p => p.id === projectId);
    if (!current() || !project ||
        w.profile.email.toLowerCase() !== ownerEmail || selectedBrand(ownerEmail) !== brandId)
      throw new Error("The reference project changed before saving.");
    return project;
  };
  const selection = (p: EditProject) => JSON.stringify([p.referenceStyleBrief, p.editStyleTemplate]);
  const previous = selection(target(getWorkspaceSnapshot()));
  const scope = await captureUploadRequestScope();
  if (!current()) return;
  if (scope.ownerEmail !== ownerEmail || scope.brandId !== brandId)
    throw new Error("The reference workspace changed. Reopen the intended project.");
  await verifyUploadRequestScope(scope);
  if (!current()) return;
  await updateWorkspace(w => {
    if (selection(target(w)) !== previous)
      throw new Error("The reference project changed before saving.");
    return {
      ...w,
      projects: w.projects.map(p => p.id === projectId
        ? {
            ...p,
            referenceStyleBrief: brief || undefined,
            ...(brief.trim() || p.referenceStyleBrief?.trim() ? { editStyleTemplate: undefined } : {}),
          }
        : p),
    };
  });
}

export function AutonomousEditor({
  project: savedProject,
  onFinished,
  open,
  onOpenChange,
  onBusyChange,
  onReviewedTranscription,
  activityHost,
  saveCorrection,
  retryActivityId,
  selectedClipIds = [],
}: {
  activityHost: HTMLElement | null;
  selectedClipIds?: string[];
  saveCorrection?: SaveCorrection;
  retryActivityId?: string;
  onBusyChange: (busy: boolean) => void;
  onReviewedTranscription?: (runKey: string, assetId: string) => void;
  open: boolean;
  onOpenChange: (value: boolean) => void;
  project: EditProject;
  onFinished: (summary: string) => void;
}) {
  const ui = useUiText();
  const project = projectWithActiveStyle(savedProject);
  const { workspace, getWorkspaceSnapshot, updateWorkspace, refreshProjectList, capabilities, canSubmitForWorkspace } =
    useWorkspace();
  const referenceOwner = workspace.profile.email.toLowerCase();
  const referenceBrand = selectedBrand(referenceOwner);
  const [completedSteps, setCompletedSteps] = useState<string[]>([]);
  const runKey = editorRunKey(referenceOwner, referenceBrand, project.id);
  const model = executionModel(capabilities.specialistModels === true);
  const [style, setStyle] = useState(
    () =>
      eligibleAnalyzerOptimization(
        project.analyzerOptimization,
        workspace.assets.filter(asset =>
          project.clips.some(clip => clip.assetId === asset.id)
        )
      )?.brief ??
      new URLSearchParams(window.location.search).get("style") ??
      ""
  );
  const selectedActions = selectedAnalyzerDirection(project, style);
  const grade = gradeScope(project, style);
  const gradeOnly = grade?.range;
  const exact = literalTarget(savedProject, workspace.assets, {prompt:style, selectedClipIds});
  const literal = exact?.edit;
  const clipMute = !exact && muteSelectionOnly(style) && selectedClipIds.length > 0;
  // The full-project review range never acts as a clip selection.
  // Only an explicit local change takes the selected timeline IDs here.
  const requiresSelection = !exact && !clipMute && needsClipSelection({ prompt: style, selectedClipIds: [] });
  const mute = exact ? undefined : requiresSelection ? null : clipMute ? "selection" : timedMuteIntent(style, savedProject.duration);
  const localCommand = !!exact || mute !== undefined;
  const muteLabels = clipMute ? editorChatClipLabels(savedProject.clips, ui) : undefined;
  const muteTitle = muteLabels && selectedClipIds.map(id => muteLabels.get(id)).join(" · ");
  const retryInput = retryActivityId
    ? project.editorChat?.messages.find(
        message => message.role === "user" && message.id === `${retryActivityId}-input`
      )
    : undefined;
  const retryInputs = retryInput?.inputDetails;
  const retryBrief = (retryActivityId && project.editorChat?.messages.find(
    m => m.role === "user" && m.id === retryActivityId + "-grade"
  )?.text) || autoEditRetryDirection(retryInputs?.[0]);
  // The dialog stays mounted across closes and workspace refreshes. Use the
  // same project value for the command, eligibility checks and disclosure.
  const referenceBrief = project.referenceStyleBrief ?? "";
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [referenceWrite, setReferenceWrite] = useState<{
    key: string; brief: string; error?: string;
  }>();
  const referenceSequence = useRef(0);
  useLayoutEffect(() => {
    const sequence = referenceSequence;
    return () => { sequence.current++; };
  }, [runKey]);
  const writing = referenceWrite?.key === runKey ? referenceWrite : undefined;
  const referencePending = referenceBusy || Boolean(writing && !writing.error);
  function changeReference(brief: string) {
    const sequence = ++referenceSequence.current;
    if (!brief && !writing?.error &&
        !getWorkspaceSnapshot().projects.find(p => p.id === project.id)?.referenceStyleBrief) {
      setReferenceWrite(undefined);
      return;
    }
    const current = () => referenceSequence.current === sequence;
    setReferenceWrite({ key: runKey, brief });
    void saveReferenceDirection(brief,
      { projectId: project.id, ownerEmail: referenceOwner, brandId: referenceBrand },
      { getWorkspaceSnapshot, updateWorkspace }, current
    ).then(() => {
      if (current()) setReferenceWrite(undefined);
    }, cause => {
      if (current()) setReferenceWrite({ key: runKey, brief, error: workspaceSaveError(cause) });
    });
  }
  const [matchMode, setMatchMode] = useState<"style" | "reference" | null>(
    project.editStyleTemplate
      ? "style"
      : project.referenceStyleBrief
        ? "reference"
        : null
  );
  const [matching, setMatching] = useState(false);
  const [matchError, setMatchError] = useState("");
  const styleCanvasInput = autoEditStyleCanvasInput(project);
  const [selectedCanvas, setSelectedCanvas] = useState<string>();
  const activeCanvas = styleCanvasInput && JSON.stringify([runKey, styleCanvasInput.value]);
  // A changed project, template or canvas invalidates even a mounted retry.
  if (selectedCanvas && selectedCanvas !== activeCanvas) setSelectedCanvas(undefined);
  const useStyleCanvas = !selectedActions && !gradeOnly && Boolean(activeCanvas && selectedCanvas === activeCanvas);
  const styleCanvas = project.editStyleTemplate?.blueprint;
  const projectFrameRate = project.frameRate ?? 30;
  const canvasSettingLabel = `${ui("Aspect ratio")} · ${ui("Frame rate")}`;
  const projectCanvasOption = `${ui("Original")} · ${project.aspectRatio} · ${projectFrameRate} fps`;
  const styleCanvasOption = styleCanvas
    ? `${ui("Style")} · ${styleCanvas.aspectRatio} · ${styleCanvas.frameRate ?? 30} fps`
    : undefined;
  async function chooseMatch(mode: "style" | "reference" | null) {
    if (busy || matching || referencePending) return;
    if (mode === "style") {
      referenceSequence.current++;
      setReferenceWrite(undefined);
    }
    setMatchMode(mode);
    setMatchError("");

    const clearsStyle =
      mode === "reference" && Boolean(project.editStyleTemplate);
    const clearsReference =
      mode === "style" && Boolean(referenceBrief || project.referenceStyleBrief);
    if (!clearsStyle && !clearsReference) return;

    setMatching(true);
    try {
      await updateWorkspace(w => ({
        ...w,
        projects: w.projects.map(p =>
          p.id === project.id
            ? {
                ...p,
                ...(clearsStyle ? { editStyleTemplate: undefined } : {}),
                ...(clearsReference ? { referenceStyleBrief: undefined } : {}),
              }
            : p
        ),
      }));
      if (clearsStyle) setSelectedCanvas(undefined);
    } catch (error) {
      setMatchMode(matchMode);
      setMatchError(ui(workspaceSaveError(error)));
    } finally {
      setMatching(false);
    }
  }
  const [durationMode, setDurationMode] = useState<"none" | "range">("none");
  const [minimumDuration, setMinimumDuration] = useState(() =>
    String(
      project.duration > 0 ? Number((project.duration / 2).toPrecision(3)) : 15
    )
  );
  const [maximumDuration, setMaximumDuration] = useState(() =>
    String(project.duration > 0 ? Number(project.duration.toPrecision(3)) : 60)
  );
  const [preferAutomaticDuration, setAutomaticDuration] = useState(true);
  const automaticDuration = !selectedActions && !gradeOnly && preferAutomaticDuration;
  const durationTarget = resolveEditDurationTarget(
    gradeOnly || selectedActions ? "none" : durationMode,
    minimumDuration,
    maximumDuration
  );
  const [savedQuote, setQuote] = useState<{
    key: string;
    cacheKey: string;
    preparationPaid?: number;
    recovered?: boolean;
    sources?: SourceEvidence[];
    minimum: number;
    maximum: number;
    images: number;
    videos: number;
  }>();
  const [optionsPanel, setOptionsPanel] = useState<
    "presets" | "options" | null
  >(null);
  const [captionPreference, setCaptions] = useState(true);
  const dialogue = useReviewedDialogue(project, runKey, open);
  const reviewedDialogue = gradeOnly ? undefined : dialogue.choice?.reference;
  const [dialogueReminder, setDialogueReminder] = useState(false);
  const missingDialogue = dialogueReminder && !dialogue.choice;
  const dialogueBlocked = !gradeOnly && (missingDialogue || Boolean(dialogue.choice && !reviewedDialogue));
  const captions = !gradeOnly && captionPreference && !dialogue.choice;
  // Keep the words the user selected. A workspace refresh can replace an
  // option with different captions under the same project ID.
  const [captionChoice, setCaptionChoice] = useState<ReusableLines>();
  if (!open && captionChoice) setCaptionChoice(undefined);
  const captionSources = open && captions && !selectedActions ? sameRecordingCaptions(project, workspace.projects) : [];
  const chosenCaptions = open && captions && !selectedActions ? captionChoice : undefined;
  const [stockOverride, setStockOverride] = useState<boolean>();
  const [allowNewMedia, setAllowNewMedia] = useState(true);
  // Restore once when opening a specific failed request. Workspace refreshes
  // while the form is open must not overwrite edits made before resubmission.
  const retryKey = open && retryBrief !== undefined ? retryActivityId : undefined;
  const retryActivity = retryKey
    ? project.editorChat?.messages.find(
        m => m.id === retryKey && m.role === "assistant" && m.activity?.kind === "auto-edit"
      )
    : undefined;
  const [restoredRetry, setRestoredRetry] = useState<string>();
  if (restoredRetry !== retryKey) {
    setRestoredRetry(retryKey);
    setDialogueReminder(false);
    setSelectedCanvas(undefined);
    if (retryKey && retryBrief !== undefined) {
      const retry = autoEditRetryOptions(retryInputs, project);
      if (retryActivity?.status === "failed" && retry.useStyleCanvas)
        setSelectedCanvas(activeCanvas);
      if (retry.reviewedDialogue) setDialogueReminder(true);
      const oldName = retryInputs?.find(d => d.label === "Captions from the same recording")?.value;
      const matches = oldName ? sameRecordingCaptions(project, workspace.projects).filter(c => c.title === oldName) : [];
      setCaptionChoice(matches.length === 1 ? matches[0] : undefined);
      setStyle(retryBrief);
      if (retry.ending !== undefined) setAutomaticDuration(retry.ending);
      if (retry.captions !== undefined) setCaptions(retry.captions);
      if (retry.stock !== undefined) setStockOverride(retry.stock);
      if (retry.generateMedia === false) setAllowNewMedia(false);
      if (retry.duration) setDurationMode(retry.duration.mode);
      if (retry.duration?.mode === "range") {
        setMinimumDuration(String(retry.duration.minimumSeconds));
        setMaximumDuration(String(retry.duration.maximumSeconds));
      }
    }
  }
  const stockMedia = !gradeOnly && (stockOverride ?? !excludesStockMedia(style));
  const noMediaInBrief = excludesNewMedia(style);
  const canChooseGeneration = capabilities.generationChoiceVersion === GENERATION_CHOICE;
  const generateMedia = allowNewMedia && !noMediaInBrief;
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [finished, setFinished] = useState(false);
  const [failure, setFailure] = useState("");
  const [overlapKey, setOverlapKey] = useState<string>();
  const staleMedia = useRef<string | undefined>(undefined);
  const [serviceRefresh, setServiceRefresh] = useState<{
    projectId: string; ownerId: string; key: string; specialist: boolean;
  }>();
  const checkService = serviceRefresh?.projectId === project.id ? serviceRefresh : undefined;
  const needsReviewRefresh = overlapKey === runKey || Boolean(checkService);
  const [localRetry, setLocalRetry] = useState<{ key: string; at: number }>();
  const lastActivity = project.editorChat?.messages.slice().reverse().find(
    message => message.activity?.kind === "auto-edit"
  );
  const frameOrigin = sampledRetryOrigin(project.editorChat?.messages, retryActivity);
  const retryAt = Math.max(
    frameOrigin?.retryAt ?? 0,
    localRetry?.key === runKey ? localRetry.at : 0,
    lastActivity?.status === "failed" ? lastActivity.rateLimitRetryAt ?? 0 : 0,
    retryActivity?.status === "failed" ? retryActivity.rateLimitRetryAt ?? 0 : 0
  );
  const retryTime = useEditorRetryClock(retryAt);
  const [stage, setStage] = useState("");
  const preparationCache = useRef(createAutonomousPreparationCache());
  const [planCache] = useState(createAutonomousPlanCache);
  const mediaChoice = useSupportingMediaChoice();
  const [planningCopies] = useState(createPlanningCopies);
  const stopped = useRef(false);
  const runController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    const cache = planCache;
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopped.current = true;
      runController.current?.abort();
      cache.clear();
    };
  }, [planCache]);
  useEffect(() => {
    const cache = planCache;
    return () => {
      runController.current?.abort();
      cache.clear();
      planningCopies.clear();
    };
  }, [referenceOwner, referenceBrand, project.id, planCache, planningCopies]);
  const sources = workspace.assets.filter(
    a =>
      project.clips.some(c => c.assetId === a.id) &&
      (a.kind === "video" || a.kind === "audio")
  );
  const largeVideos = gradeOnly ? [] : sources.filter(
    source => source.kind === "video" && source.size > MAX_AI_MEDIA_BYTES
  );
  const linkedPlanningReview = Boolean(project.analyzerOptimization && largeVideos.length === 1 &&
    planningReviewTarget(project, workspace.assets, workspace.analyzerReports,
      { ownerEmail: referenceOwner, brandId: referenceBrand }, getUiLocale()));
  const analysisCost = gradeOnly ? 0 : autonomousSourceReviewCost(
    sources,
    project.platform,
    workspace.analyzerReports,
    getUiLocale(),
    { ownerEmail: referenceOwner, brandId: referenceBrand }
  );
  const transcriptCost = 0;
  const unreviewedExamples = gradeOnly ? [] :
    project.editStyleTemplate?.examples?.filter(
      example =>
        example.source === "reference" &&
        !example.profile &&
        example.feedback !== "exclude"
    ) ?? [];
  const styleExampleCost = unreviewedExamples.reduce(
    (sum, example) =>
      sum +
      timedCreditCost(
        workspace.assets.find(asset => asset.id === example.assetId)?.duration,
        AI_CREDIT_COSTS.videoAnalysisPerMinute
      ),
    0
  );
  const pricing = capabilities.specialistModels === true;
  const planningCost = gradeOnly
    ? editPlanningCredits(project, { prompt: style }, pricing)
    : AI_CREDIT_COSTS.editPlan;
  const preparationCost =
    planningCost + analysisCost + transcriptCost + styleExampleCost;
  // Saves and playhead changes must not invalidate an estimate. Editing inputs do.
  const recoveryJobs = recoverableMediaRequests(retryActivity);
  const gradeFrameRequired = Boolean(pricing && gradeOnly &&
    capabilities.gradeFrameVersion === GRADE_FRAME_VERSION &&
    needsGradeFrames(project, gradeOnly, workspace.assets));
  const effort = automaticPlanningEffort(project, {
    specialist: pricing,
    grade,
    retry: Boolean(retryActivity || frameOrigin || gradeFrameRequired),
  });
  const mediaOptions = {
    model,
    pricing,
    effort,
    stock: stockMedia,
    generateMedia,
    style,
    referenceBrief,
    durationMode,
    minimumDuration,
    maximumDuration,
    automaticDuration,
    captions,
    captionSource: chosenCaptions ? JSON.stringify(chosenCaptions) : "",
    reviewedDialogue: reviewedDialogue?.text ?? "",
    useStyleCanvas,
    media: "plan-directed",
  };
  // A retry can have no more media to buy. A new edit without those same
  // saved jobs must never inherit its free estimate or its cached proposal.
  const cacheOptions = recoveryJobs.size
    ? { ...mediaOptions, mediaRecovery: [...recoveryJobs].sort().join(",") }
    : mediaOptions;
  const quoteKey = autonomousPlanCacheKey({
    scope: {
      ownerId: referenceOwner,
      ownerEmail: referenceOwner,
      brandId: referenceBrand,
    },
    project,
    assets: workspace.assets,
    brandKit: workspace.brandKit,
    savedReports: workspace.analyzerReports,
    contentLanguage: workspace.profile.contentLanguage,
    uiLocale: getUiLocale(),
    options: cacheOptions,
  });
  const liveQuote = savedQuote && planCache.has(savedQuote.cacheKey) ? savedQuote : undefined;
  const omitAllOptional = !generateMedia && !recoveryJobs.size && optionalMediaQuote(liveQuote, quoteKey);
  const currentQuote = liveQuote?.key === quoteKey ? liveQuote :
    omitAllOptional && liveQuote ? { ...liveQuote, maximum: 0, images: 0, videos: 0 } : undefined;
  const estimatePreparationCost = currentQuote ? 0 : preparationCost;
  const buildPrice = currentQuote && (currentQuote.minimum === currentQuote.maximum
    ? String(currentQuote.maximum)
    : `${currentQuote.minimum}–${currentQuote.maximum}`);
  const ready =
    capabilities.ai &&
    (generateMedia || canChooseGeneration) &&
    capabilities.editPlanTransportVersion === "foreground-v1" &&
    (!reviewedDialogue || capabilities.reviewedDialogueVersion === "text-v1") &&
    acceptsEditingProfile(capabilities) &&
    ((!sources.some(a => a.kind === "video") && !unreviewedExamples.length) ||
      (capabilities.analysis &&
        capabilities.analysisTransportVersion === "foreground-v1" &&
        capabilities.analysisSchemaVersion ===
          VIDEO_ANALYSIS_SCHEMA_VERSION)) &&
    (!transcriptCost || capabilities.transcription);

  const oversizedField = oversizedAutoEditField(style, referenceBrief);

  // A cooldown on its own says nothing about a charge or the failed operation.
  const [frameChoice, setFrameChoice] = useState<string>();
  const frameAttempt = ready && !busy && !retryTime &&
    capabilities.timedFramePlanningVersion === "frames-v1"
    ? gradeFrameRequired
      ? JSON.stringify([runKey, "grade-frames", quoteKey,gradeOnly,
        sources.map(a=>[a.id,a.size,a.createdAt])])
      : retryActivity && frameOrigin
        ? JSON.stringify([runKey, retryActivity.id, frameOrigin, quoteKey])
        : undefined
    : undefined;
  const canReadFrames = Boolean(frameAttempt && (gradeFrameRequired && gradeOnly
    ? canSampleGrade(project, workspace.assets, gradeOnly)
    : canSampleTimeline(
      project, workspace.assets, asset => planningCopies.has(asset, {
        ownerEmail: referenceOwner, brandId: referenceBrand, projectId: project.id,
      })
    )));
  // An expiring local copy must never turn a selected frame attempt into
  // a full review. Keep it checked until the user deliberately opts out.
  const frameRetryKey = gradeFrameRequired || canReadFrames || frameChoice === frameAttempt ? frameAttempt : undefined;
  const sampled = Boolean(frameChoice && frameChoice === frameRetryKey);
  // Discard the choice on dismissal, account/brand switch or another retry.
  if (frameChoice && frameChoice !== frameRetryKey) setFrameChoice(undefined);

  async function runLocalChange() {
    if ((!mute && !literal) || busy || matching || referenceBusy || writing || runController.current ||
        !claimBuild(runKey, 0)) return;
    const controller = new AbortController();
    runController.current = controller;
    setBusy(true);
    onBusyChange(true);
    setFinished(false);
    setCompletedSteps([]);
    setFailure("");
    setStatus(ui("Saving"));
    try {
      const summary = literal ? literalSummary(literal,ui) : mute === "selection"
        ? [ui("Mute audio"), muteTitle?.slice(0, 360)].join(" · ") : ui(MUTE_SAVED, mute!);
      const edit = localEditorChange({
        original: savedProject, id: createUuid(), prompt: style, summary,
        ...(literal ? {literal} : {interval:mute!}),
        selectedClipIds: clipMute || literal ? selectedClipIds : undefined,
      });
      await updateWorkspace(current => {
        const ownerEmail = current.profile.email.toLowerCase();
        assertAutonomousRunCurrent(
          { ownerEmail: referenceOwner, brandId: referenceBrand, projectId: project.id },
          { ownerEmail, brandId: selectedBrand(ownerEmail), projectId: project.id,
            projectExists: current.projects.some(p => p.id === project.id) },
          controller.signal
        );
        return edit.update(current);
      }, edit.undoRejected);
      if (!mounted.current || controller.signal.aborted) return;
      planCache.clear();
      setQuote(undefined);
      setStatus(summary);
      setCompletedSteps([summary]);
      setFinished(true);
      onFinished(summary);
    } catch (error) {
      if (mounted.current && !controller.signal.aborted) {
        setStatus("");
        setFailure(ui(editorFailureMessage(error, ui)));
      }
    } finally {
      activeEditorProjects.delete(runKey);
      if (runController.current === controller) {
        runController.current = null;
        if (mounted.current) {
          setBusy(false);
          onBusyChange(false);
        }
      }
    }
  }

  // A concurrent review or changed original requires a clean authenticated
  // read. Refresh never submits an edit or buys another review.
  async function refreshAfterOverlap() {
    if (!needsReviewRefresh || runController.current || matching || referenceBusy || writing) return;
    const controller = new AbortController();
    runController.current = controller;
    setBusy(true);
    onBusyChange(true);
    try {
      if (checkService) {
        // Do not reload or save the document. Even a successful check
        // needs a separate user action with the original profile and quote.
        const { signal } = controller;
        try {
          const scope = await captureUploadRequestScope();
          const check = () => {
            signal.throwIfAborted();
            if (!mounted.current || !canSubmitForWorkspace(scope) ||
                checkService.key !== runKey || scope.ownerId !== checkService.ownerId ||
                scope.ownerEmail !== referenceOwner || scope.brandId !== referenceBrand ||
                !getWorkspaceSnapshot().projects.some(item => item.id === project.id))
              throw new Error(EDIT_WORKSPACE_CHANGED);
          };
          check();
          await platformApi.verifyPlanningService(scope, signal, checkService.specialist);
          check();
          if (checkService.specialist !== pricing) throw new Error(PLANNING_EDITOR_REOPEN);
          setServiceRefresh(undefined);
          setFailure("");
          setOverlapKey(undefined);
        } catch (error) {
          if (!signal.aborted && mounted.current) {
            const reason = editorFailureMessage(error, ui);
            setFailure(ui(reason === PLANNING_EDITOR_REFRESH || reason === PLANNING_EDITOR_REOPEN
              ? reason : reason === EDIT_WORKSPACE_CHANGED ||
                (error instanceof PlatformApiError && error.status === 409)
                ? EDIT_WORKSPACE_CHANGED : "The workspace review could not be refreshed."));
          }
        }
        return;
      }
      const current = await refreshProjectList(controller.signal, "analyzer-project");
      if (controller.signal.aborted || !mounted.current) return;
      if (!current || current.profile.email.toLowerCase() !== referenceOwner ||
          selectedBrand(referenceOwner) !== referenceBrand ||
          !current.projects.some(item => item.id === project.id)) {
        setFailure(ui("The workspace review could not be refreshed."));
        return;
      }
      if (staleMedia.current === runKey) {
        // A metadata-only refresh may still point at an older report. Check
        // its validators before offering a paid retry on this timeline.
        const signal = controller.signal;
        try {
          const scope = await captureUploadRequestScope();
          const check = () => {
            signal.throwIfAborted();
            if (!mounted.current || !canSubmitForWorkspace(scope) ||
                scope.ownerEmail !== referenceOwner || scope.brandId !== referenceBrand)
              throw new Error(EDIT_WORKSPACE_CHANGED);
          };
          check();
          const active = current.projects.find(p => p.id === project.id)!;
          const inUse = new Set(active.clips.map(c => c.assetId));
          for (const asset of current.assets) {
            if (!inUse.has(asset.id) || asset.kind !== "video") continue;
            const review = findSavedAutonomousReview(
              asset, active.platform, current.analyzerReports, true, getUiLocale(), scope
            );
            if (review?.sourceAnalysis)
              await assertReviewRevision(asset, review.sourceAnalysis, scope, signal, check);
          }
          check();
          staleMedia.current = undefined;
        } catch (error) {
          if (!signal.aborted && mounted.current)
            setFailure(editorFailureMessage(error, ui) === PLANNING_REVIEW_CHANGED
              ? ui("The file still differs from the reviewed video. Check the original in your Library before editing.")
              : ui("The workspace review could not be refreshed."));
          return;
        }
      }
      planCache.clear();
      setQuote(undefined);
      setFailure("");
      setOverlapKey(undefined);
    } finally {
      if (runController.current === controller) {
        runController.current = null;
        if (mounted.current) {
          setBusy(false);
          onBusyChange(false);
        }
      }
    }
  }

  async function run(quoteOnly = false) {
    if (needsReviewRefresh) return;
    if (localCommand) return;
    if (gradeFrameRequired && !sampled) return;
    if (sampled && (quoteOnly || !canReadFrames)) return;
    if (oversizedField || dialogueBlocked || grade === null) return;
    if (matching || referenceBusy || writing || runController.current) return;
    if (getWorkspaceSnapshot().projects.find(p => p.id === project.id)?.referenceStyleBrief !== project.referenceStyleBrief) {
      setFailure(ui("Your edit changed. Please try again with the current timeline."));
      return;
    }
    let selection: ReturnType<typeof analyzerSelection>;
    try {
      const current = getWorkspaceSnapshot();
      selection = analyzerSelection(project, style, current);
      if (selection)
        assertAnalyzerPreparation(project, current.projects.find(p => p.id === project.id));
    } catch {
      setFailure(ui("This change needs an explicit timeline decision."));
      return;
    }
    // Validate before scope capture, paid preparation, or any provider request.
    if (chosenCaptions && !captionChoiceCurrent(project, getWorkspaceSnapshot().projects, chosenCaptions)) {
      setCaptionChoice(undefined);
      setFailure(ui("Your edit changed. Please try again with the current timeline."));
      return;
    }
    if (!durationTarget) {
      setFailure(
        ui(
          "Enter a minimum and maximum greater than zero, with the maximum above the minimum."
        )
      );
      return;
    }
    if (!claimBuild(runKey, retryAt)) return;
    // The checkbox is consumed by one Build. Neither restoring a retry nor
    // estimating credits can opt the user into a different planning input.
    const useFrames = sampled && !quoteOnly;
    setFrameChoice(undefined);
    stopped.current = false;
    const controller = new AbortController();
    runController.current = controller;
    const signal = controller.signal;
    const destination = {
      ownerEmail: referenceOwner,
      brandId: referenceBrand,
      projectId: project.id,
    };
    setBusy(true);
    onBusyChange(true);
    setCompletedSteps([]);
    if (!quoteOnly) onOpenChange(false);
    setFinished(false);
    setFailure("");
    setStage(ui("Review"));
    setStatus(ui("Examining your footage…"));
    let quotedOwner: string | undefined;
    let takeScope: ReturnType<typeof createVerifiedTakeScope> | undefined;
    let pendingFit: PillarboxFit | undefined;
    const checkpoint = (
      current: WorkspaceDocument = getWorkspaceSnapshot()
    ) => {
      assertAutonomousRunCurrent(
        destination,
        {
          ownerEmail: current.profile.email.toLowerCase(),
          brandId: selectedBrand(current.profile.email.toLowerCase()),
          projectId: project.id,
          projectExists: current.projects.some(p => p.id === project.id),
        },
        signal
      );
      if (selection && !timelineSaveStarted) {
        const latest = current.projects.find(p => p.id === project.id);
        assertAnalyzerPreparation(project, latest);
        analyzerSelection(project, style, current);
      }
      if (pendingFit && !pillarboxRequestCurrent(pendingFit, current, messageId, style))
        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      if (takeScope && !takeScope.current(current))
        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      if (chosenCaptions && !captionChoiceCurrent(project, current.projects, chosenCaptions))
        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
    };
    const progress = (stage: string) => {
      if (!signal.aborted && mounted.current) setStatus(stage);
    };
    let working: EditProject = structuredClone(project);
    const generatedAssets: Asset[] = [];
    const resolvedMedia = new Map<string, string>();
    const issuedRequests = new Set(recoveryJobs);
    const recoveredReceipts = new Map<string, CreditReceipt>();
    let missingMediaReceipt: string | undefined;
    let timelineSaveStarted = false;
    let diagnosticStage: EditorRunStage = "activity-save";
    const messageId = createUuid();
    const gradeRun = gradeOnly && !quoteOnly
      ? beginGradeRun(runKey, messageId, gradeOnly, signal) : undefined;
    const inputMessage = {
      id: `${messageId}-input`,
      role: "user" as const,
      text: quoteOnly ? ui("Estimate credits") : ui("AI auto-edit"),
      createdAt: new Date().toISOString(),
      inputDetails: [
        autoEditDirectionInput(style),
        {
          label: ui("Style"),
          value: project.editStyleTemplate?.name || ui("No style"),
        },
        useStyleCanvas && styleCanvasInput ? styleCanvasInput : {
          label: canvasSettingLabel,
          value: projectCanvasOption,
        },
        { label: ui("Reference"), value: referenceBrief || ui("None") },
        ...(chosenCaptions ? [{ label: "Captions from the same recording", value: chosenCaptions.title }] : []),
        ...autoEditOptionInputs({
          duration: durationTarget,
          ending: automaticDuration,
          captions,
          reviewedDialogue: Boolean(reviewedDialogue),
          stock: stockMedia,
          ...(canChooseGeneration && !gradeOnly ? { generateMedia } : {}),
        }),
        ...(useFrames ? [{
          label: ui("Edit plan"),
          value: ui(gradeFrameRequired ? GRADE_FRAME_OFFER : "Sampled frames for this retry"),
        }] : []),
        {
          label: ui("Footage"),
          value: sources.map(source => source.name).join("\n"),
        },
      ],
    };
    let receipts: CreditReceipt[] = [];
    let receiptsComplete = true;
    let rateLimitRetryAt: number | undefined;
    let activeSourceRequest: "source-review" | "planning" | undefined;
    let localSpeechFailure: Error | undefined;
    const localFrameFailure = new Error(frameCoverageError);
    let sampledRetryOf: string | undefined;
    let releasedPlanTimeoutReceiptId: string | undefined;
    const savedSteps: string[] = [];
    let decisionEvidence: ReturnType<typeof readDecisionEvidence>;
    const saveActivity = async (
      text: string,
      state:
        "running" | "ready" | "completed" | "partial" | "failed" | "stopped",
      appliedTypes?: EditOperation["type"][],
      planSummary?: string,
      notices?: string[],
      editorialNotes?: import("@contracts/editorial-notes").EditorialNote[],
      editorialCoverage?: EditorialCoverageReview,
      styleExampleUse?: import("@contracts/edit-style-template").StyleExampleUse[]
    ) => {
      await updateWorkspace(current => {
        // Stop may abort the provider request, while its final visible status still needs saving.
        if (
          current.profile.email.toLowerCase() !== destination.ownerEmail ||
          selectedBrand(destination.ownerEmail) !== destination.brandId
        )
          return current;
        return {
          ...current,
          projects: current.projects.map(p => {
            if (p.id !== project.id) return p;
            const chat = normalizeEditorChatState(p.editorChat) ?? {
              mode: "ask" as const,
              maxCredits: 200,
              preferencesVersion: 2,
              messages: [],
            };
            chat.messages = reconcileMediaReceipts(chat.messages, recoveredReceipts);
            const previous = chat.messages.find(
              message => message.id === messageId
            );
            const message = {
              ...previous,
              id: messageId,
              role: "assistant" as const,
              text,
              status: state,
              ...(state === "failed" && rateLimitRetryAt !== undefined
                ? { rateLimitRetryAt, rateLimitAction: activeSourceRequest ?? "other" as const }
                : {}),
              ...(state === "failed" && sampledRetryOf && receiptsComplete &&
                receipts.length === 0 && rateLimitRetryAt === undefined
                ? { sampledRetryOf } : {}),
              ...(state === "failed" && releasedPlanTimeoutReceiptId ? { releasedPlanTimeoutReceiptId } : {}),
              createdAt: previous?.createdAt ?? new Date().toISOString(),
              activity: {
                kind: "auto-edit" as const,
                ...(decisionEvidence ? {decisionEvidence} : {}),
                ...((state === "failed" || state === "stopped" || state === "running") && issuedRequests.size
                  ? { supportingMediaRequests: [...issuedRequests],
                      ...(missingMediaReceipt && issuedRequests.has(missingMediaReceipt)
                        ? { missingMediaReceipt } : {}) }
                  : {}),
                steps: [...savedSteps],
                ...(appliedTypes
                  ? { appliedTypes: [...new Set(appliedTypes)] }
                  : {}),
                ...(planSummary ? { planSummary } : {}),
                ...(notices?.length ? { notices } : {}),
                ...(editorialNotes?.length ? { editorialNotes } : {}),
                ...(editorialCoverage ? { editorialCoverage } : {}),
                ...(styleExampleUse ? { styleExampleUse } : {}),
              },
              creditReceipts: receipts,
              creditReceiptsComplete:
                state === "running" ? false : receiptsComplete,
            };
            return {
              ...p,
              editorChat: {
                ...chat,
                // Progress belongs to its original turn. Re-appending it puts
                // the parent result below additions sent while it was working.
                messages: retainEditorChatMessages(
                  previous
                    ? chat.messages.map(item =>
                        item.id === messageId ? message : item
                      )
                    : [
                        ...chat.messages,
                        ...(chat.messages.some(
                          item => item.id === inputMessage.id
                        )
                          ? []
                          : [inputMessage]),
                        message,
                      ]
                ),
              },
            };
          }),
        };
      });
    };
    const onCreditReceipt = (receipt: CreditReceipt | undefined, shotRequest?: string) => {
      if (receipt) receipts = mergeCreditReceipt(receipts, receipt);
      else {
        // Never mark an earlier, unrelated transport gap as resolved.
        missingMediaReceipt = receiptsComplete || missingMediaReceipt === shotRequest ? shotRequest : undefined;
        receiptsComplete = false;
      }
    };
    try {
      await saveActivity(ui("Building your edit"), "running");
      checkpoint();
      diagnosticStage = "capabilities";
      if (!ready)
        throw new Error(
          ui(
            "The video review is incomplete. Please refresh before analyzing again."
          )
        );
      diagnosticStage = "session";
      const scope = await captureUploadRequestScope();
      checkpoint();
      if (
        !canSubmitForWorkspace(scope) ||
        scope.ownerEmail !== destination.ownerEmail ||
        scope.brandId !== destination.brandId
      )
        throw new Error(EDIT_WORKSPACE_CHANGED);
      quotedOwner = scope.ownerId;
      // Check before purchasing a source review. The later plan preflight
      // still protects a deployment change during a long review.
      if (!gradeOnly && !useFrames && analysisCost > 0) {
        await platformApi.verifyPlanningService(scope, signal, pricing);
        checkpoint();
      }
      const requestOptions = {
        scope, signal, onCreditReceipt,
        quotedFor: { ownerEmail: referenceOwner, brandId: referenceBrand },
      };
      const copyScope = { ...scope, projectId: project.id };
      const copy = planningCopies.reader(copyScope, useFrames);
      // Reusing a prior review is independent of reusing a complete plan.
      // Only a bounded, already fetched source may feed this Build’s filmstrip.
      const attachReview = capabilities.specialistModels && capabilities.planningReviewVersion===PLAN_REVIEW &&
        !useFrames && !gradeOnly && !reviewedDialogue &&
        (linkedPlanningReview || (!selection && !project.analyzerOptimization));
      const originalStrip = attachReview ? originalForFilmstrip() : undefined;
      let freshCopy:{id:string;file:Blob}|undefined;
      if (useFrames && (gradeFrameRequired && gradeOnly
        ? !canSampleGrade(project,getWorkspaceSnapshot().assets,gradeOnly)
        : !canSampleTimeline(project, getWorkspaceSnapshot().assets, a => Boolean(copy(a)))))
        throw localFrameFailure;
      diagnosticStage = "source-metadata";
      const measuredSources = await resolveAutonomousSourceMetadata(
        project,
        workspace.assets,
        signal
      );
      checkpoint();
      const runWorkspace = {
        ...workspace,
        assets: mergeAutonomousSourceMetadata(
          workspace.assets,
          measuredSources
        ),
      };
      if (measuredSources.length) {
        await updateWorkspace(current => {
          checkpoint(current);
          return {
            ...current,
            assets: mergeAutonomousSourceMetadata(
              current.assets,
              measuredSources
            ),
          };
        });
        checkpoint();
      }
      const needsLargeSource = runWorkspace.assets.some(a =>
        a.kind === "video" && a.size > TIMELINE_MEDIA_LIMITS.videoBytes &&
        project.clips.some(c => c.assetId === a.id)
      );
      const checkCopyInputs = () => {
        if (!needsLargeSource) return;
        const latest = getWorkspaceSnapshot();
        if (!copyInputsCurrent(project, runWorkspace.assets,
          latest.projects.find(p => p.id === project.id), latest.assets))
          throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      };
      const pendingStyleExamples = gradeOnly ? [] : pendingStyleExampleAssets(
        project.editStyleTemplate,
        runWorkspace.assets
      );
      // Unknown duration can resolve to several started minutes. Persist
      // that measurement, but never start a review above the displayed price.
      if (measuredSources.length && !gradeOnly) {
        const measuredReview = useFrames ? 0 : autonomousSourceReviewCost(
          sources.map(source => runWorkspace.assets.find(asset => asset.id === source.id)!),
          project.platform, workspace.analyzerReports, getUiLocale(), scope
        );
        const measuredExamples = pendingStyleExamples.reduce((sum, { asset }) =>
          sum + timedCreditCost(asset.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute), 0);
        if (measuredReview > (useFrames ? 0 : analysisCost) || measuredExamples > styleExampleCost) {
          setQuote(undefined);
          planCache.clear();
          throw new Error(CREDIT_QUOTE_CHANGED);
        }
      }
      const keyFor = (current: WorkspaceDocument, base: EditProject) =>
        autonomousPlanCacheKey({
          scope,
          project: projectWithActiveStyle(base),
          assets: current.assets,
          brandKit: current.brandKit,
          savedReports: current.analyzerReports,
          contentLanguage: current.profile.contentLanguage,
          uiLocale: getUiLocale(),
          options: useFrames ? { ...cacheOptions, sourceMode: "timed-frames" } :
            omitAllOptional ? { ...cacheOptions, generateMedia: true } : cacheOptions,
        });
      let expectedReports = workspace.analyzerReports;
      let expectedProject = project;
      let cacheKey = keyFor(runWorkspace, project);
      const inputsStillCurrent = () => {
        const current = getWorkspaceSnapshot();
        const base = current.projects.find(p => p.id === project.id);
        return Boolean(base && keyFor(current, base) === cacheKey);
      };
      // Before any new paid work or cached-plan use, confirm the stored
      // revision behind each zero-cost review. Never silently re-purchase it.
      const reviewedWebm: { id: string; version: string }[] = [];
      if (!gradeOnly) for (const asset of sources) {
        const saved = findSavedAutonomousReview(
          asset, project.platform, expectedReports, true, getUiLocale(), scope
        );
        if (!saved?.sourceAnalysis) continue;
        await assertReviewRevision(asset, saved.sourceAnalysis, scope, signal, checkpoint);
        if (!useFrames && !selection && asset.size > TIMELINE_MEDIA_LIMITS.videoBytes &&
            asset.contentType === "video/webm" && !copy(asset))
          reviewedWebm.push({ id: asset.id, version: saved.sourceAnalysis.sourceVersion });
        if (!inputsStillCurrent())
          throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      }
      const cached = useFrames ? undefined : planCache.read(cacheKey);
      // Reusing a completed plan must never turn into a second purchase if
      // the source, project or account changed during the preflight.
      if (!useFrames && currentQuote && (!cached || !inputsStillCurrent())) {
        planCache.clear();
        setQuote(undefined);
        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      }
      let verifiedRepeat = cached?.verifiedRepeat ?? false;
      let unverifiedPictures: string[] = [];
      let result: AutonomousPlanResult;
      let recordingHolds: string[] = [];
      const allowFit = !retryActivityId && !useFrames && !gradeOnly && !selection &&
        !reviewedDialogue && !chosenCaptions && !referenceBrief && !project.editStyleTemplate &&
        automaticDuration && durationMode === "none" && delegatesEditChoices(style);
      let pillarboxFit: PillarboxFit | undefined;
      if (cached && inputsStillCurrent()) {
        working = cached.working;
        result = cached.result;
        recordingHolds = cached.recordingHolds ?? [];
        if (allowFit) pillarboxFit = cached.pillarboxFit;
        if (verifiedRepeat === "takes")
          takeScope = createVerifiedTakeScope(expectedProject, working, runWorkspace.assets, expectedReports);
      } else {
        verifiedRepeat = false;
        planCache.clear();
        // A picture-only correction does not require new transcription, layout
        // analysis or style-example purchases. Retain the existing evidence.
        const readyWaves = new Map<string, TimelineWaveform>();
        const prepared = gradeOnly ? { working, unverifiedPictures: [], speechRestarts: [] } : await prepareAutonomousSources({
          project,
          ...(useFrames ? { sourceMode: "timed-frames" as const } : {}),
          sources: sources.map(source =>
            runWorkspace.assets.find(asset => asset.id === source.id)!
          ),
          captions: captions && !selection && !chosenCaptions,
          automaticCaptionLayout: delegatesEditChoices(style) && !reviewedDialogue &&
            !chosenCaptions && !referenceBrief && !pendingStyleExamples.length,
          speechTiming: true,
          measureCatalogSilence: delegatesEditChoices(style) && !reviewedDialogue &&
              !chosenCaptions && !referenceBrief && !pendingStyleExamples.length
            ? async asset => {
                const { measureCatalogSourceSilence } = await import("@/lib/local-transcription");
                checkpoint();
                return measureCatalogSourceSilence(asset, project.id, scope, signal, checkpoint);
              }
            : undefined,
          reviewLanguage: getUiLocale(),
          reviewScope: scope,
          context: JSON.stringify([
            destination,
            workspace.profile.contentLanguage,
            getUiLocale(),
          ]),
          cache: preparationCache.current,
          onMeasuredWaveform: (assetId, wave) => { readyWaves.set(assetId, wave); },
          runId: messageId,
          savedReports: workspace.analyzerReports,
          workspaceProjects: runWorkspace.projects,
          onSourceSpeech: async speech => {
            // Save source-clock evidence independently of the generated edit.
            // A rejected plan or a second source failing must not discard it.
            const retain = (item: EditProject | undefined, current: WorkspaceDocument) => {
              const next = item && retainPreparedSpeech(item, speech, current);
              if (!next)
                throw new Error(ui("Your edit changed. Please try again with the current timeline."));
              return next;
            };
            await updateWorkspace(current => {
              checkpoint(current);
              const live = current.projects.find(p => p.id === project.id);
              const next = retain(live, current);
              return {
                ...current,
                projects: current.projects.map(item =>
                  item.id === project.id ? next : item
                ),
              };
            });
            expectedProject = retain(expectedProject, { ...runWorkspace, analyzerReports: expectedReports });
            cacheKey = keyFor(
              { ...runWorkspace, analyzerReports: expectedReports },
              expectedProject
            );
          },
          checkpoint,
          waveform: async asset => {
            const { timelineWaveform } = await import("@/lib/timeline-media");
            return timelineWaveform(asset, signal);
          },
          review: async asset => {
            // A new layout review would replace the report that identifies
            // these choices. Leave incomplete evidence for explicit review.
            if (selection?.source.id === asset.id)
              throw new Error("This change needs an explicit timeline decision.");
            diagnosticStage = "source-review";
            setStage(ui("Review"));
            setStatus(ui("Reviewing {{name}}…", { name: asset.name }));
            const { analyzeMedia } = await import("@/lib/analyze-media");
            checkpoint();
            activeSourceRequest = "source-review";
            const language = getUiLocale();
            const { review, report } = await fileAutonomousReview({
              asset, platform: project.platform, language, specialist: pricing, scope,
              reports: expectedReports,
              session: {
                signal, updateWorkspace, refreshProjectList,
                assertOwner: current => {
                  checkpoint(current);
                  if (!canSubmitForWorkspace(scope)) throw new Error(EDIT_WORKSPACE_CHANGED);
                },
              },
              submit: target => analyzeMedia(
                asset, project.platform, AUTONOMOUS_SOURCE_REVIEW_FOCUS,
                progress, signal, scope, language, false, onCreditReceipt,
                (file, duration) => {
                  if (!signal.aborted && mounted.current) {
                    planningCopies.remember(asset, copyScope, file, duration, attachReview);
                    if (attachReview && asset.size>MAX_AI_MEDIA_BYTES && asset.duration &&
                        Math.abs(asset.duration-duration)<=.15) freshCopy={id:asset.id,file};
                  }
                },
                undefined, target, originalStrip?.capture
              ),
            }).finally(async () => {
              // Cancellation can cross a completed settlement. Synchronize
              // only the still-open original document, then honor Stop.
              if (signal.aborted && mounted.current && runController.current === controller &&
                  canSubmitForWorkspace(scope))
                await refreshProjectList(new AbortController().signal, "analyzer-project");
            });
            activeSourceRequest = undefined;
            checkpoint();
            await verifyUploadRequestScope(scope);
            checkpoint();
            // The authorized read rotates signed URLs. Adopt only renewals
            // of the same paths and our own report, never a later edit.
            runWorkspace.assets = renewWorkspaceMediaLinks(
              runWorkspace, getWorkspaceSnapshot().assets
            ).assets;
            expectedReports = checkpointAnalyzerReport(expectedReports, report);
            cacheKey = keyFor(
              { ...runWorkspace, analyzerReports: expectedReports },
              expectedProject
            );
            if (!inputsStillCurrent() || getUiLocale() !== language)
              throw new Error(ui("Your edit changed. Please try again with the current timeline."));
            return review;
          },
          transcribe: async (asset, observed) => {
            diagnosticStage = "speech";
            setStage(ui("Captions"));
            setStatus(ui("Transcribing {{name}}…", { name: asset.name }));
            const { transcribeMediaLocally } =
              await import("@/lib/local-transcription");
            checkpoint();
            if (observed?.assetId === asset.id)
              onReviewedTranscription?.(runKey, asset.id);
            return transcribeMediaLocally(
              asset,
              undefined,
              project.id,
              undefined,
              signal,
              scope,
              captions,
              observed
            ).catch((cause: unknown) => {
              // A failed refresh may reuse existing words. Only the very same
              // error reaching this Build's failure handler can carry the link.
              if (useFrames && cause instanceof Error && !(cause instanceof PlatformApiError))
                localSpeechFailure = cause;
              throw cause;
            });
          },
        });
        unverifiedPictures = prepared.unverifiedPictures ?? [];
        working = chosenCaptions
          ? withSelectedCaptions(prepared.working, chosenCaptions, createUuid)
          : prepared.working;
        for (const { example, asset } of pendingStyleExamples) {
          checkpoint();
          checkCopyInputs();
          diagnosticStage = "style-review";
          setStage(ui("Style examples"));
          setStatus(ui("Reviewing {{name}}…", { name: asset.name }));
          const { analyzeMedia } = await import("@/lib/analyze-media");
          const review = await analyzeMedia(
            asset,
            project.platform,
            "Observe only the reusable editing style: pacing, framing, color, motion, transitions, caption treatment, graphic density and sound role. Keep unknown traits unknown. Never include source dialogue, names, claims or facts in the style profile.",
            progress,
            signal,
            scope,
            getUiLocale(),
            true,
            onCreditReceipt
          );
          checkpoint();
          const expected = working.editStyleTemplate!;
          const saved = await updateWorkspace(current => {
            checkpoint(current);
            return saveStyleExampleReview(
              current,
              project.id,
              expected,
              example.id,
              review.editingStyle
            );
          });
          checkpoint();
          working.editStyleTemplate = structuredClone(
            saved.projects.find(item => item.id === project.id)!
              .editStyleTemplate
          );
          expectedProject = {
            ...expectedProject,
            editStyleTemplate: working.editStyleTemplate,
          };
          cacheKey = keyFor(
            { ...runWorkspace, analyzerReports: expectedReports },
            expectedProject
          );
        }
        const blueprint = working.editStyleTemplate?.blueprint;
        if (blueprint && useStyleCanvas) {
          working.aspectRatio = blueprint.aspectRatio;
          working.frameRate = blueprint.frameRate;
        }
        checkpoint();
        // Plan against the actual retained occurrences. All subsequent audio,
        // pictures and cue times refer to this edit. A directed range wins.
        if (automaticDuration && durationMode === "none" && !reviewedDialogue) {
          let numbered = false;
          const retained = await prepareVerifiedRepeat(project, working, runWorkspace.assets, {
            direction: style, automaticDuration,
            reference: Boolean(referenceBrief), selectedCaptions: Boolean(chosenCaptions),
            onNumberedTakes: () => { numbered = true; },
          }, signal);
          checkpoint();
          verifiedRepeat = numbered ? "takes" : retained !== working;
          working = retained;
          if (numbered) {
            takeScope = createVerifiedTakeScope(expectedProject, working, runWorkspace.assets, expectedReports);
            checkpoint();
          }
        }
        if (automaticDuration)
          working = trimObservedEnding(working, runWorkspace.assets);
        const durationDirection = editDurationDirection(
          durationTarget,
          automaticDuration
        );
        diagnosticStage = "planning";
        const target = attachReview
          ? planningReviewTarget(working, runWorkspace.assets, expectedReports, scope, getUiLocale())
          : undefined;
        const checkReview = () => {
          checkpoint();
          checkCopyInputs();
          if (!inputsStillCurrent())
            throw new Error(ui("Your edit changed. Please try again with the current timeline."));
        };
        if (target && freshCopy?.id !== target.asset.id) {
          const held = copy(target.asset) ?? (linkedPlanningReview
            ? takeAnalyzerCopy(target.asset, copyScope, target.proof.provenanceRecordId)
            : undefined);
          if (held) {
            freshCopy = { id: target.asset.id, file: held };
          } else {
            checkReview();
            const { rebuildPlanningReview } = await import("@/lib/rebuild-planning-review");
            const restored = await rebuildPlanningReview(
              target, scope, signal, checkReview, progress, originalStrip?.capture
            );
            checkReview();
            planningCopies.remember(target.asset, copyScope, restored.file, restored.duration, true);
            freshCopy = { id: target.asset.id, file: restored.file };
          }
        }
        setStatus(ui("Building the cut, pacing, captions, and visual treatment…"));
        setStage(ui("Edit plan"));
        // A broad direction still needs picture evidence. Keep the original
        // text for planner instructions, budget rules, activity and retries.
        const automaticChoices = !gradeOnly && delegatesEditChoices(style);
        let checkPillarbox = false;
        let titleSurfaces: import("@contracts/title-surface").TitleSurfaces | undefined;
        const reviewStrip = reviewedWebm.length === 1 && !target
          ? await import("@/lib/review-strip").then(
              module => module.createReviewStrip(reviewedWebm[0], scope, checkpoint),
              () => undefined
            )
          : undefined;
        const originalFrames = originalStrip?.take(target);
        // Keep the intended stills even when the Analyzer handoff was
        // consumed directly and never entered the editor's retry cache.
        const reviewCopy = (asset: Asset) => freshCopy?.id === asset.id ? freshCopy.file : copy(asset);
        const [measuredLabelChanges, shotLight, sourceStills, answerHold] = await Promise.all([
          automaticChoices ? measureLabelChanges(working, runWorkspace.assets, signal,
            automaticDuration && durationMode === "none" &&
            !reviewedDialogue && !chosenCaptions &&
            referenceBrief === (working.referenceStyleBrief ?? ""),
            (id, wave) => { readyWaves.set(id, wave); }, originalFrames) : [],
          automaticChoices && !referenceBrief
            ? measureShotLight(working, runWorkspace.assets, signal, undefined,
                value => { titleSurfaces = value; },
                allowFit ? () => { checkPillarbox = true; } : undefined, originalFrames)
            : "",
          useFrames
            ? gradeFrameRequired && gradeOnly
              ? sampleGradeRange(working,runWorkspace.assets,signal,gradeOnly,
                (asset,abort) => platformApi.downloadAssetBlob(asset.id,abort,{scope,expectedBytes:asset.size}))
              : planningStills(working, runWorkspace.assets, signal, undefined, "timed-frames", gradeOnly, copy)
            : planningStills(working, runWorkspace.assets, signal, originalFrames, undefined, undefined,
                linkedPlanningReview ? reviewCopy : copy, automaticChoices && !selection, reviewStrip?.read),
          automaticChoices && automaticDuration && durationMode === "none" && !reviewedDialogue &&
              !referenceBrief && !chosenCaptions && !project.transcript.length && project.clips.length === 1
            ? measureAnswerHold(working, runWorkspace.assets, signal, a =>
                readyWaves.get(a.id) ?? cachedTimelineWaveform(a))
            : [],
        ]);
        checkpoint();
        reviewStrip?.assertCurrent();
        if (useFrames && !sourceStills.length) throw localFrameFailure;
        const stationaryHold = useFrames && automaticChoices && automaticDuration &&
          durationMode === "none" && !reviewedDialogue && !referenceBrief &&
          !chosenCaptions && !project.transcript.length && working.clips.length >= 3
          ? await measureStationaryHold(working, runWorkspace.assets, sourceStills, signal)
          : undefined;
        checkpoint();
        const recordedRhythm = automaticChoices && !referenceBrief && !reviewedDialogue && !useFrames
          ? measureRecordedRhythm(working, runWorkspace.assets, style, a =>
              readyWaves.get(a.id) ?? cachedTimelineWaveform(a))
          : undefined;
        const recordedDetails = !recordedRhythm && automaticChoices && !referenceBrief && !reviewedDialogue && !useFrames
          ? measureRecordedDetails(working, runWorkspace.assets, style, a =>
              readyWaves.get(a.id) ?? cachedTimelineWaveform(a))
          : undefined;
        const listeningPair = automaticChoices && !style.trim() && !useFrames && !referenceBrief &&
          automaticDuration && durationMode === "none" && !reviewedDialogue
          ? await measureListeningPair(working, runWorkspace.assets, async a => {
              const prior = readyWaves.get(a.id) ?? cachedTimelineWaveform(a);
              if (prior) return prior;
              if (a.status !== "ready" || !a.size || a.size > TIMELINE_MEDIA_LIMITS.audioBytes ||
                !a.duration || a.duration > TIMELINE_MEDIA_LIMITS.audioSeconds) return;
              try {
                const { timelineWaveform } = await import("@/lib/timeline-media");
                const wave = await timelineWaveform(a, signal);
                readyWaves.set(a.id, wave);
                return wave;
              } catch {
                signal.throwIfAborted();
                return undefined;
              }
            })
          : undefined;
        checkpoint();
        const contactPeaks = automaticChoices && !referenceBrief && !reviewedDialogue
          ? measureSourceContacts(working, runWorkspace.assets, style, a =>
              readyWaves.get(a.id) ?? cachedTimelineWaveform(a))
          : [];
        checkCopyInputs();
        if (selection) assertAnalyzerPreparation(project, working);
        activeSourceRequest = "planning";
        // Keep the prepared track in the quote cache. The planner sees the
        // resolved look, then Build checks all admitted words against it.
        const preparedLook = captions && !selection && !gradeOnly
          ? prepareStyleCaptions(working, style, unverifiedPictures)
          : undefined;
        const planningProject = preparedLook && preparedLook.project !== working && !preparedLook.adjustment && !chosenCaptions
          ? fitTransferredCaptionLayout(working, preparedLook.project, runWorkspace.assets, style, checkpoint)
          : preparedLook?.project ?? working;
        const planningReview=attachReview?await activePlanningReview(
          planningProject,runWorkspace.assets,expectedReports,scope,getUiLocale(),
          reviewCopy, signal
        ):undefined;
        if (target) {
          checkReview();
          if (!planningReview || planningReview.recordId !== target.proof.provenanceRecordId)
            throw new Error(PLANNING_REVIEW_CHANGED);
        }
        checkpoint();
        checkCopyInputs();
        result = await platformApi.generateEditPlan(
          {
            acceptedCredits: planningCost,
            project: planningProject,
            ...(pricing && "reviewInputs" in prepared && prepared.reviewInputs.length
              ? { sourceReviewInputs: planningSourceProof(project, runWorkspace.brandKit,
                  prepared.reviewInputs, planningReview?.recordId) } : {}),
            ...(useFrames ? { sourceMode: gradeFrameRequired ? "grade-frames" as const : "timed-frames" as const } : {}),
            ...(measuredLabelChanges.length ? { measuredLabelChanges } : {}),
            ...(contactPeaks.length ? { contactPeaks } : {}),
            ...(recordedRhythm ? { recordedRhythm } : {}),
            ...(recordedDetails ? { recordedDetails } : {}),
            ...(answerHold.length ? { answerHold } : {}),
            ...(listeningPair ? { listeningPair } : {}),
            ...(stationaryHold ? { stationaryHold } : {}),
            ...(!reviewedDialogue && prepared.speechRestarts?.length
              ? { speechRestarts: prepared.speechRestarts } : {}),
            ...(titleSurfaces ? { titleSurfaces } : {}),
            ...(sourceStills.length ? { sourceStills } : {}),
            ...(reviewedDialogue ? { reviewedDialogue } : {}),
            command: gradeOnly && grade
              ? `Selective color correction only. The user's entire direction is: ${style.trim()}. Use a numeric style operation on ${gradeOnly.start}–${gradeOnly.end} timeline seconds. Cover that interval exactly once, with targetClipIds covering ${JSON.stringify(grade.targets)}. Aligned linked audio IDs serve only to preserve sync across splits. Use only exposure, temperature, tint, highlights, shadows, whites, blacks, brightness, contrast or saturation. Keep the existing visual style where possible. Do not change duration, composition, motion, audio, transcript, captions or other time ranges. No LUTs, media or additional changes.`
              : selection
                ? [
                    style.trim(),
                    "Only the selected recommendations authorize edits. Each operation must fit entirely inside one listed timeline window and target only its clip. Other pictures, audio and transcript are context only. No timing changes, transitions, generated media, or global treatments. Leave unsupported changes for manual review.",
                    JSON.stringify(selection.windows),
                    captions ? "Caption only when selected and verified against speech." : "Do not add captions.",
                    referenceBrief ? "Reference style evidence: " + referenceBrief + ". " + REFERENCE_REVIEW_LIMITS : "",
                  ].filter(Boolean).join("\n")
              : `AUTONOMOUS COMPLETE EDIT. Style: ${style.trim() || AUTOMATIC_EDIT_DIRECTION}. Reference style evidence: ${referenceBrief || "No reference supplied"}. ${durationDirection} ${referenceBrief ? REFERENCE_REVIEW_LIMITS + " " : ""}Brand: ${workspace.brandKit.name}; voice: ${workspace.brandKit.voice}; audience: ${workspace.brandKit.audience}. Review observations in project.sourceReviews use SOURCE timestamps; map them through each clip inPoint/start/speed before editing. Use project.sourceReviews for the recorded footage evidence and project.libraryMedia for eligible Library sources. Build the story form that fits this footage and brief; deliver its opening promise and meaningful ending without forcing an advertising structure. Remove only verified dead space or a demonstrably redundant take. Preserve complete speech, intentional repetition, meaningful pauses and every locked clip. Never call speech silence. Evaluate each retained occurrence on the supplied current timeline and do not cut an already removed passage again. ${captions ? "Use existing/transcribed words for captions; never fabricate spoken dialogue." : "Do not add captions."} Use editable graphic operations for motivated text, callouts, counters, arrows and highlights. Keep them clear of faces and existing source captions. Do not duplicate burned-in captions. ${stockMedia ? "" : STOCK_OFF + " "}${generateMedia ? "Reuse appropriate library media. Choose supporting images and video shots from the story and actual coverage gaps, subject to every explicit user restriction. Use broll operations with parameters.prompt and parameters.mediaKind. Each generated image is 1K and each generated video is 5 seconds; fit the requested insert to its usable length. Prefer existing eligible footage when it achieves the intended picture. The user brief controls generation permission. If it excludes paid or generated media, use existing media and editable graphics only. Never treat these general editing instructions as overriding that restriction. Mark a generated shot parameters.optional=true only if the core story remains complete without it; required coverage is optional=false. This distinction informs the estimate, never a media quota. Do not add decorative filler just to spend credits." : NO_GENERATION} No new voiceover or unpriced generation. For audio, duck existing music under speech. Include executable parameters for every operation.${shotLight}`,
            model,
            stock: stockMedia,
            catalogMedia: stockMedia,
            ...(!generateMedia ? { generateMedia: false } : {}),
            captionStyling: captions && !selection,
            contentReview: true,
            transitionPlanning: !gradeOnly && !selection,
            graphicRequest: style.trim(),
            effort,
            selectedClipIds: [],
            range: gradeOnly ?? { start: 0, end: working.duration },
          },
          requestOptions,planningReview
        );
        activeSourceRequest = undefined;
        checkpoint();
        if (captions && automaticChoices && automaticDuration && durationMode === "none" &&
            !useFrames && !reviewedDialogue && !chosenCaptions && !project.transcript.length &&
            !unverifiedPictures.length && !result.changes.some(op => op.type === "caption") &&
            measuredLabelChanges.length && working.clips.length === 1) {
          const asset = runWorkspace.assets.find(a => a.id === working.clips[0].assetId);
          if (asset) working = revealCorrection(working, measuredLabelChanges, style.trim(),
            readyWaves.get(asset.id) ?? cachedTimelineWaveform(asset));
        }
        // Freeze local omissions with the untouched response. A matching Build
        // can reuse its quote even after waveform eviction, without replanning.
        if (recordedRhythm && automaticDuration && durationMode === "none" &&
            !selection && !chosenCaptions && !verifiedRepeat && !result.stockMedia?.length)
          recordingHolds = recordedAudioHolds(working, runWorkspace.assets, style, result.changes,
            a => readyWaves.get(a.id) ?? cachedTimelineWaveform(a));
        if (checkPillarbox && allowFit && !verifiedRepeat && !result.stockMedia?.length &&
            !result.captionTreatment && !result.qualityReview?.withdrawn?.length && inputsStillCurrent()) {
          pillarboxFit = await measurePillarbox(working, runWorkspace.assets, style, result.changes, messageId, signal);
          checkpoint();
        }
        if (useFrames) savedSteps.push(ui("Reel planned from sampled frames."));
        else if (inputsStillCurrent()) planCache.write(cacheKey, working, result, verifiedRepeat, recordingHolds, pillarboxFit);
      }
      checkpoint();
      if (selection) {
        try {
          assertAnalyzerPreparation(project, working);
          assertAnalyzerOperations(selection, result.changes, result.captionTreatment);
        } catch (error) {
          planCache.clear();
          throw error;
        }
      }
      const auditBase = verifiedRepeat === "takes"
        ? verifiedTakeAuditBase(project, working) : project;
      if (gradeOnly) {
        if (result.stockMedia?.length || result.captionTreatment) throw new Error(gradeScopeError);
        checkGrade(project, gradeOnly, result.changes);
      }
      const protectedCaptions = automaticCaptionProtection(working, unverifiedPictures);
      // One admission decision for execution, styling and the saved suggestions
      // list. A deferred caption must not come back after save and reopen.
      const rejectedCaptions: EditOperation[] = [];
      const admittedChanges = result.changes.filter(op => {
        if (recordingHolds.includes(op.id)) return false;
        if (op.type !== "caption" || (captions && !protectedCaptions.overlaps(op))) return true;
        rejectedCaptions.push(op);
        return false;
      });
      const savedCaptions = captions && !selection && !gradeOnly
        ? prepareStyleCaptions(working, style, unverifiedPictures, admittedChanges)
        : undefined;
      const transferredFrom = savedCaptions && savedCaptions.project !== working && !savedCaptions.adjustment
        ? working : undefined;
      if (savedCaptions) working = savedCaptions.project;
      const adjustment = savedCaptions?.adjustment;
      if (!selection && captions && (!useFrames || !unverifiedPictures.length ||
        (working.transcript.length > 0 && !working.transcript.some(protectedCaptions.overlaps))))
        working = applyAutonomousCaptionTreatment(
          working,
          result.captionTreatment,
          admittedChanges
        );
      const preparationCategories: Array<{ type: "trim" | "caption" }> = [];
      if (JSON.stringify(working.clips) !== JSON.stringify(project.clips))
        preparationCategories.push({ type: "trim" });
      if (
        JSON.stringify([
          working.transcript,
          working.captionStyle,
          working.captionAppearance,
        ]) !==
        JSON.stringify([
          project.transcript,
          project.captionStyle,
          project.captionAppearance,
        ])
      )
        preparationCategories.push({ type: "caption" });
      assertAutonomousMediaBudget(result.changes);
      decisionEvidence = readDecisionEvidence(result.decisionEvidence);
      let changesToApply = admittedChanges;
      // Check cached proposals and fresh plans alike, before any supporting
      // media is acquired. An ASR gap can still contain the end of a word.
      const pauses = await reviewPauseCuts(
        working,
        changesToApply,
        runWorkspace.assets,
        signal,
        style.trim()
      );
      checkpoint();
      changesToApply = pauses.changes;
      const currentPlanningContext = buildEditPlanningContext(working, runWorkspace.assets);
      // Silence alone is not a skipped caption. Scope holds to speech or
      // actual proposals intersecting an unchecked picture, before cuts.
      const unchecked = useFrames && captions && !chosenCaptions && unverifiedPictures.length
        ? automaticCaptionProtection({ ...working, sourceReviews: [] }, unverifiedPictures)
        : undefined;
      const blockedText = unchecked
        ? [...currentPlanningContext.speechEvidence, ...rejectedCaptions].filter(unchecked.overlaps)
        : [];
      if (blockedText.length)
        savedSteps.push(ui("Automatic captions are skipped where existing text cannot be checked."));
      const graphicReview = preflightAutonomousPlan(
        working,
        changesToApply,
        editPlanQualityAssets(
          [
            ...runWorkspace.assets,
            ...sharedCatalogPlanningAssets(result.sharedCatalog ?? []),
          ],
          result.stockMedia ?? []
        ),
        checkpoint,
        // Preserve the same direction as the server. Graphic authority is
        // checked separately against the project in graphicRequestScope.
        { request: style.trim() },
        preservedSourceScenes(result.editorialCoverage, currentPlanningContext, changesToApply),
        delegatesEditChoices(style),
        clientStatementPairs(working, changesToApply, currentPlanningContext, style,
          !selection && !gradeOnly && !reviewedDialogue && !referenceBrief)
      );
      changesToApply = graphicReview.changes;
      if (selection) assertAnalyzerOperations(selection, changesToApply);
      if (gradeOnly) checkGrade(project, gradeOnly, changesToApply);
      if (recordingHolds.length) graphicReview.omittedRecordingChanges = recordingHolds;
      if (decisionEvidence?.heldStoryCuts?.length) graphicReview.heldStoryCut = true;
      if (pauses.held.length) {
        graphicReview.omittedPauses = pauses.held.filter(op => op.type === "silence" && !pauses.pictureHolds?.has(op.id)).map(op => op.id);
        if (pauses.pictureHolds?.size) graphicReview.omittedPictureCuts = [...pauses.pictureHolds];
        graphicReview.omittedSpeechTrims = pauses.held.filter(op => op.type === "trim").map(op => op.id);
      }
      await preflightEditColorLuts(changesToApply, signal);
      checkpoint();
      // The color-only contract deliberately requests no story decisions.
      // Its validator above checks every requested range and target instead.
      let editorialCoverage = gradeOnly ? undefined : reviewAppliedEditorialCoverage(
        result.editorialCoverage,
        working,
        currentPlanningContext,
        changesToApply,
        [
          ...runWorkspace.assets,
          ...sharedCatalogPlanningAssets(result.sharedCatalog ?? []),
        ],
        decisionEvidence?.sources
      );
      // A local omission is valid only for the same recording and timeline,
      // including while a network proposal or a local check was pending.
      if (recordingHolds.length && !inputsStillCurrent())
        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      let receiptReview = autonomousReceiptReview(
        graphicReview,
        result.qualityReview?.withdrawn,
        result.qualityReview?.omittedSounds
      );
      const endingNotes = confirmedEndingNotes(working, style, result.editorialNotes);
      // A fresh user-initiated run must not reuse a proposal that still failed
      // actual execution checks (including an older server response).
      if (pauses.held.length || graphicReview.omitted.length || graphicReview.omittedSounds?.length)
        planCache.clear();
      // Price the validated execution plan. An invalid draft must never be
      // presented as ready, and omitted operations must not buy unused media.
      // Preparation has already run. Quote only work still ahead of Build.
      diagnosticStage = "supporting-media";
      const videoRequests = supportingShotRequests(
        changesToApply, scope, project, mediaOptions, issuedRequests
      );
      const imageRequests = supportingShotRequests(
        changesToApply, scope, project, mediaOptions, issuedRequests, "image"
      );
      const prospective = changesToApply.filter(op =>
        !videoRequests.reused.has(op.id) && !imageRequests.reused.has(op.id)
      );
      const offered = priceSupportingShots(prospective, pricing);
      const estimate = supportingShotTotals(offered);
      const excludeOptional = omitAllOptional && !useFrames && Boolean(cached);
      if (!generateMedia && offered.length && (!excludeOptional || estimate.minimum !== 0))
        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
      // Use the returned ledger receipts, never a forecast, for past spend.
      const paid = creditReceiptSummary(receipts);
      const preparationPaid = cached ? currentQuote?.preparationPaid :
        receiptsComplete && receipts.length && !paid.reserved ? paid.credits : undefined;
      if (!useFrames && !excludeOptional) setQuote({
        cacheKey,
        key: autonomousQuoteKey(cacheKey),
        preparationPaid,
        recovered: videoRequests.reused.size > 0 || imageRequests.reused.size > 0,
        sources: decisionEvidence?.sources,
        ...estimate,
      });
      if (quoteOnly) {
        const previewReceipt = autonomousResultReceipt(
          "",
          [],
          receiptReview,
          ui,
          editorialCoverage,
          result.stockReview,
          adjustment
        );
        const previewStatus =
          previewReceipt.status === "partial" || adjustment
            ? previewReceipt.details.join(" ")
            : ui("Your edit plan is ready.");
        await saveActivity(
          previewStatus,
          "ready",
          undefined,
          adjustment || recordingHolds.length || pauses.held.length ||
            receiptReview.omittedSounds?.some(c => c.missingGraphic) ? undefined : result.summary,
          previewReceipt.details,
          adjustment || recordingHolds.length || pauses.held.length ? endingNotes : result.editorialNotes,
          editorialCoverage,
          result.styleExampleUse
        );
        setStatus(previewStatus);
        return;
      }
      // Pricing a plan does not authorize an additional media purchase. Keep
      // the prepared plan until the decision, including for a direct Build.
      let skipped = new Set<string>();
      let chosenCoverage = result.editorialCoverage;
      if (offered.length) {
        checkpoint();
        if (!inputsStillCurrent())
          throw new Error(ui("Your edit changed. Please try again with the current timeline."));
        const choice = excludeOptional
          ? { selected: new Set<string>(), acceptedCredits: 0 }
          : await mediaChoice.choose(offered, preparationPaid, signal);
        checkpoint();
        if (!choice) {
          const cancelled = ui("No new media requested. The timeline is unchanged.");
          await saveActivity(cancelled, "stopped");
          checkpoint();
          setStatus(cancelled);
          onOpenChange(true);
          return;
        }
        await verifyUploadRequestScope(scope);
        checkpoint();
        if (!inputsStillCurrent())
          throw new Error(ui("Your edit changed. Please try again with the current timeline."));
        skipped = supportingShotSelection(
          prospective, offered, choice.selected, choice.acceptedCredits, pricing
        );
        if (skipped.size) {
          chosenCoverage = coverageAfterMediaChoice(
            result.editorialCoverage, changesToApply, skipped, ui("Optional shots skipped")
          );
          changesToApply = changesToApply.filter(op => !skipped.has(op.id));
          if (selection) assertAnalyzerOperations(selection, changesToApply);
          editorialCoverage = reviewAppliedEditorialCoverage(
            chosenCoverage, working, currentPlanningContext, changesToApply,
            [...runWorkspace.assets, ...sharedCatalogPlanningAssets(result.sharedCatalog ?? [])],
            decisionEvidence?.sources
          );
        }
      }
      const { images, videos } = supportingShotTotals(offered.filter(shot => !skipped.has(shot.id)));
      const skippedLabel = skipped.size
        ? ui("Optional shots skipped") + " · " + skipped.size : undefined;
      // Recovery covers local validation only, not already-started media jobs
      // or partially published timelines that need their own execution ledger.
      planCache.clear();
      const withheld = new Set([
        ...skipped,
        ...(receiptReview.omittedSounds ?? []).filter(c => c.missingGraphic).map(c => c.operationId),
        ...(receiptReview.omittedPauses ?? []),
        ...(receiptReview.omittedPictureCuts ?? []),
        ...(receiptReview.omittedSpeechTrims ?? []),
        ...recordingHolds,
      ]);
      if ((withheld.size || (adjustment && working.aspectRatio === project.aspectRatio &&
        working.frameRate === project.frameRate)) && !changesToApply.length && !preparationCategories.length) {
        editorialCoverage = captionReceiptCoverage(editorialCoverage, blockedText, rejectedCaptions);
        const receipt = autonomousResultReceipt("", [], receiptReview, ui, editorialCoverage, result.stockReview, adjustment);
        if (skippedLabel) {
          receipt.details.unshift(skippedLabel);
          receipt.summary = ui("No changes made");
        }
        decisionEvidence = appliedEvidence(decisionEvidence, effectiveTimelineClips(working), [], []);
        await saveActivity(receipt.summary, receipt.status, [], undefined, receipt.details, endingNotes, editorialCoverage);
        setFinished(true);
        setStatus(receipt.summary);
        onFinished(receipt.summary);
        return;
      }
      working.proposedChanges = [
        ...working.proposedChanges.filter(c => c.status !== "proposed"),
        ...admittedChanges.filter(c => !withheld.has(c.id)),
      ];
      for (const item of result.stockMedia ?? []) {
        checkpoint();
        setStage(ui("Supporting shots"));
        setStatus(ui("Importing licensed stock · {{name}}", { name: item.title }));
        let asset = await platformApi.importStock(item, signal, scope);
        if (asset.kind === "video") {
          const { resolveVideoMetadata } = await import("@/lib/media-metadata");
          asset = await resolveVideoMetadata(
            {
              ...asset,
              duration: undefined,
              width: undefined,
              height: undefined,
            },
            signal
          );
        }
        checkpoint();
        generatedAssets.push(asset);
        for (const op of changesToApply)
          if (op.parameters?.assetId === `stock:${item.provider}:${item.id}`)
            resolvedMedia.set(op.id, asset.id);
        await updateWorkspace(w => {
          checkpoint(w);
          return {
            ...w,
            assets: [asset, ...w.assets.filter(a => a.id !== asset.id)],
          };
        });
      }
      for (const op of changesToApply) {
        const id = op.parameters?.assetId;
        if (!id?.startsWith("shared:")) continue;
        const item = result.sharedCatalog?.find(
          item => `shared:${item.id}` === id
        );
        if (!item)
          throw new Error(
            "This shared catalog selection is not available in the verified plan."
          );
        checkpoint();
        setStatus(ui("Adding catalog media · {{name}}", { name: item.name }));
        const asset = await resolveSharedCatalogAsset(
          item.id,
          [...runWorkspace.assets, ...generatedAssets],
          signal
        );
        checkpoint();
        generatedAssets.push(asset);
        resolvedMedia.set(op.id, asset.id);
        await updateWorkspace(w => {
          checkpoint(w);
          return {
            ...w,
            assets: [asset, ...w.assets.filter(a => a.id !== asset.id)],
          };
        });
      }
      for (const op of changesToApply.filter(op => op.type === "sound")) {
        const id = op.parameters?.assetId;
        if (!id?.startsWith("catalog:")) continue;
        setStage(ui("Sound"));
        setStatus(ui("Adding free sound · {{name}}", { name: op.label }));
        const asset = await resolveChatCatalogAudio(
          id.slice(8),
          [...runWorkspace.assets, ...generatedAssets],
          file =>
            platformApi.uploadAsset(
              file,
              "audio",
              undefined,
              undefined,
              requestOptions
            ),
          (url, init) =>
            fetch(url, {
              ...init,
              signal: init?.signal
                ? AbortSignal.any([signal, init.signal])
                : signal,
            })
        );
        checkpoint();
        generatedAssets.push(asset);
        resolvedMedia.set(op.id, asset.id);
        await updateWorkspace(w => {
          checkpoint(w);
          return {
            ...w,
            assets: [asset, ...w.assets.filter(a => a.id !== asset.id)],
          };
        });
      }
      let imagesUsed = 0;
      let videosUsed = 0;
      // The page can disappear between a successful provider call and its
      // receipt. Persist the opaque request key before permitting the debit.
      // A reopened running activity becomes stopped. Only an explicit Retry
      // can read its result, and it cannot create a job for this key.
      const rememberPurchase = async (id: string) => {
        const currentKey = () => {
          const current = getWorkspaceSnapshot();
          const base = current.projects.find(p => p.id === project.id);
          if (!base) throw new Error(ui("Your edit changed. Please try again with the current timeline."));
          return keyFor(current, base);
        };
        const before = currentKey();
        const priorGap = missingMediaReceipt;
        if (receiptsComplete) missingMediaReceipt = id;
        try {
          await saveActivity(ui("Building your edit"), "running");
          checkpoint();
          await verifyUploadRequestScope(scope);
          checkpoint();
          const saved = getWorkspaceSnapshot().projects.find(p => p.id === project.id)
            ?.editorChat?.messages.find(m => m.id === messageId);
          if (!canSubmitForWorkspace(scope) || currentKey() !== before || saved?.status !== "running" ||
              !saved.activity?.supportingMediaRequests?.includes(id))
            throw new Error(ui("Your edit changed. Please try again with the current timeline."));
        } catch (error) {
          // This caller has not submitted a provider request.
          issuedRequests.delete(id);
          throw error;
        } finally {
          missingMediaReceipt = priorGap;
        }
      };
      for (const op of changesToApply) {
        checkpoint();
        if (
          !generateMedia ||
          !needsSupportingGeneration(op) ||
          !op.parameters?.prompt
        )
          continue;
        let asset: Asset | undefined;
        const reuse = videoRequests.reused.get(op.id);
        if (op.parameters.mediaKind === "video" && (reuse || videosUsed < videos)) {
          const requestId = reuse ?? videoRequests.fresh(op.id);
          // Keep the handle even if a submitted response is lost. A recovered
          // charge belongs to its original activity, never the retry total.
          issuedRequests.add(requestId);
          const videoOptions = {
            ...requestOptions,
            onCreditReceipt(receipt: CreditReceipt | undefined) {
              if (receipt?.status === "released") issuedRequests.delete(requestId);
              if (!reuse) onCreditReceipt(receipt, requestId);
            },
          };
          if (!reuse) {
            await rememberPurchase(requestId);
            videosUsed++;
            setStatus(ui("Generating supporting video {{current}}/{{total}}…", { current: videosUsed, total: videos }));
            const created = await platformApi.createVideo(
              {
                requestId,
                acceptedCredits: videoCreditCost({
                  duration: 5, resolution: "720p", generateAudio: false, continuation: false,
                }, pricing),
                assetName: op.label,
                prompt: op.parameters.prompt,
                duration: 5,
                aspectRatio: working.aspectRatio,
                resolution: "720p",
                generateAudio: false,
                projectId: project.id,
                rightsConfirmed: true,
                referenceContainsRealPerson: false,
                realPersonConsentConfirmed: false,
              },
              videoOptions
            ).catch(error => {
              // No accepted job exists after an explicit rejection. A lost
              // response, in contrast, must keep its recovery handle.
              if (error instanceof PlatformApiError && error.generationRejected)
                issuedRequests.delete(requestId);
              throw error;
            });
            checkpoint();
            if (created.job.id !== requestId) throw new Error("Supporting job changed.");
          }
          asset = await waitForSupportingVideo(
            requestId, project.id, op, !!reuse, videoOptions, checkpoint, ui,
            reuse ? receipt => recoveredReceipts.set(requestId, receipt) : undefined
          );
        } else if (op.parameters.mediaKind === "image" &&
                   (imageRequests.reused.has(op.id) || imagesUsed < images)) {
          const recover = imageRequests.reused.get(op.id);
          const requestId = recover ?? imageRequests.fresh(op.id);
          issuedRequests.add(requestId);
          if (!recover) {
            await rememberPurchase(requestId);
            imagesUsed++;
            setStatus(ui("Generating supporting image {{current}}/{{total}}…", { current: imagesUsed, total: images }));
          } else setStatus(ui("Supporting shots"));
          let recovered: CreditReceipt | undefined;
          asset = await platformApi.generateImage(
            {
              requestId,
              ...(recover ? { recoverOnly: true as const } : {}),
              acceptedCredits: imageCreditCost("1K", pricing),
              prompt: op.parameters.prompt,
              assetName: op.label,
              aspectRatio: working.aspectRatio,
              resolution: "1K",
              rightsConfirmed: true,
              referenceContainsRealPerson: false,
              realPersonConsentConfirmed: false,
            },
            {
              ...requestOptions,
              onCreditReceipt(receipt) {
                if (receipt?.status === "released") issuedRequests.delete(requestId);
                if (!recover) onCreditReceipt(receipt,requestId);
                else recovered = receipt;
              }
            }
          ).catch(error => {
            if (error instanceof PlatformApiError && error.generationRejected)
              issuedRequests.delete(requestId);
            throw error;
          });
          checkpoint();
          if (recover) {
            if (recovered?.status !== "settled" || recovered.credits !== imageCreditCost("1K", pricing) ||
                asset.kind !== "image" || asset.status !== "ready" ||
                asset.provenance?.origin !== "ai-generated" || !asset.id)
              throw new Error(CREDIT_QUOTE_CHANGED);
            recoveredReceipts.set(requestId,recovered);
            // A charge receipt may outlive the file. Do not silently restore a
            // stale Library row or place a missing picture into the timeline.
            const file = await platformApi.downloadAssetBlob(asset.id, signal, {
              scope, maxBytes: asset.size, onVersion: () => undefined,
            }).catch(async cause => {
              checkpoint();
              await verifyUploadRequestScope(scope);
              if (cause?.status === 401 || cause?.status === 403) throw cause;
              throw new Error(REFERENCE_UNAVAILABLE);
            });
            checkpoint();
            const {imageDescription} = await import("@contracts/image-container");
            const actual = imageDescription(new Uint8Array(await file.arrayBuffer()));
            checkpoint();
            if (!actual || actual.type !== asset.contentType || file.size !== asset.size ||
                actual.width !== asset.width || actual.height !== asset.height)
              throw new Error(REFERENCE_UNAVAILABLE);
            // Keep any Library rename or move, but retain the dimensions
            // verified above even if the original response never arrived.
            const saved = getWorkspaceSnapshot().assets.find(a => a.id === asset!.id);
            asset = { ...(saved ?? asset), width: actual.width, height: actual.height };
          }
        }
        if (asset) {
          generatedAssets.push(asset);
          // Keep the signed AI recommendation immutable; resolve assets only at execution.
          await verifyUploadRequestScope(scope);
          checkpoint();
          await updateWorkspace(w => {
            checkpoint(w);
            return {
              ...w,
              assets: [...w.assets.filter(a => a.id !== asset!.id), asset!],
            };
          });
          checkpoint();
          resolvedMedia.set(op.id, asset.id);
        }
      }
      checkpoint();
      diagnosticStage = "apply";
      setStatus(ui("Applying the edit to your timeline…"));
      setStage(ui("Timeline"));
      // After a reload the unmeasured Library row can precede this freshly
      // measured version of the same paid asset. Keep the latest metadata.
      const allAssets = [...new Map([...runWorkspace.assets, ...generatedAssets]
        .map(asset => [asset.id, asset])).values()];
      let executable = changesToApply.map(op =>
        resolvedMedia.has(op.id)
          ? {
              ...op,
              parameters: {
                ...op.parameters,
                assetId: resolvedMedia.get(op.id),
              },
            }
          : op
      );
      const catalogReview = await preflightAutonomousCatalogMedia({
        project: working,
        changes: executable,
        assets: allAssets,
        signal,
        checkpoint,
        onProgress: setStatus,
      });
      checkpoint();
      executable = catalogReview.changes;
      if (selection) assertAnalyzerOperations(selection, executable);
      if (gradeOnly) checkGrade(project, gradeOnly, executable);
      if (catalogReview.omitted.length) {
        receiptReview = autonomousReceiptReview(
          receiptReview,
          catalogReview.omitted
        );
        editorialCoverage = gradeOnly ? undefined : reviewAppliedEditorialCoverage(
          chosenCoverage,
          working,
          buildEditPlanningContext(working, allAssets),
          executable,
          allAssets,
          decisionEvidence?.sources
        );
      }
      const steps: Array<{ label: string; project: EditProject }> = [];
      // Take the final correction after asynchronous preparation and before
      // the first timeline mutation. A missing signature never falls back to
      // the broader grade or to a second planning request.
      if (gradeRun) await verifyUploadRequestScope(scope);
      checkpoint();
      const correction = gradeRun?.lock();
      if (correction) {
        if (!(await correction.saved)) throw new Error(gradeScopeError);
        checkpoint();
        const signed = await platformApi.narrowGrade({
          projectId: project.id, buildId: messageId, changes: result.changes,
        }, { scope, signal });
        await verifyUploadRequestScope(scope);
        checkpoint();
        const current = getWorkspaceSnapshot().projects.find(p => p.id === project.id);
        if (!current || savedGradeCorrection(current.editorChat?.messages ?? [], messageId)?.text !== correction.text ||
            signed.changes.some(op => op.provenance?.marking.status !== "verified" ||
              op.provenance.recordId === result.provenance.recordId)) throw new Error(gradeScopeError);
        checkGrade(project, correction.range, signed.changes);
        executable = signed.changes;
        working.proposedChanges = [...project.proposedChanges, ...executable];
      }
      const appliedOperations: Array<Pick<EditOperation, "type">> = [];
      const beforeExecution = decisionEvidence?.comparison ? effectiveTimelineClips(working) : working.clips;
      const events: Array<{clips: EditProject["clips"]; operation: string}> = [];
      working = executeAutonomousPlan(
        working,
        executable,
        allAssets,
        checkpoint,
        (snapshot, operation) => {
          if (selection) assertAnalyzerResult(selection, snapshot);
          steps.push({ label: operation.label, project: snapshot });
          events.push({clips:decisionEvidence?.comparison ? effectiveTimelineClips(snapshot) : snapshot.clips, operation:operation.id});
          appliedOperations.push({ type: operation.type });
        }
      );
      // This is a local presentation change. Do not edit the signed proposal
      // or attach a provider approval to the border measurement.
      if (pillarboxFit && inputsStillCurrent() &&
          pillarboxRequestCurrent(pillarboxFit, getWorkspaceSnapshot(), messageId, style)) {
        const fitted = fitPillarbox(working, allAssets, pillarboxFit, executable);
        if (fitted !== working) {
          working = fitted;
          pendingFit = pillarboxFit;
          appliedOperations.push({ type: "style" });
        }
      }
      let adaptedStylePlacement = false;
      if (!selection && captions && !chosenCaptions) {
        // The estimate cannot authorize an edge on a changed composition.
        // Recheck the final source clocks, view and complete caption track.
        const placed = transferredFrom
          ? fitTransferredCaptionLayout(transferredFrom, working, allAssets, style, checkpoint)
          : placeFreshAutomaticCaptions(project, working, allAssets, style, checkpoint);
        if (placed !== working) {
          adaptedStylePlacement = !!transferredFrom;
          working = placed;
          // Publication can be interrupted between steps. Keep the final
          // automatic placement on every saved snapshot of this track.
          const sided = placed.transcript.some(row => row.captionSide);
          for (const step of steps)
            step.project = {
              ...step.project,
              captionAppearance: working.captionAppearance,
              ...(sided && {
                transcript: withCaptionSides(step.project.transcript, placed.transcript),
              }),
            };
        }
      }
      const problems = auditAutomatedEdit(auditBase, working, allAssets, undefined, graphicReview.preservedRoleBadges, delegatesEditChoices(style));
      if (problems.length)
        throw new Error(
          `The AI edit needs correction: ${problems.slice(0, 3).join("; ")}. Your original timeline is intact.`
        );
      if (selection) assertAnalyzerResult(selection, working);
      working.duration = gradeOnly || selection ? project.duration : contentDuration(working.clips);
      working.playhead = Math.min(working.playhead ?? 0, working.duration);
      checkpoint();
      if (!gradeRun) await verifyUploadRequestScope(scope);
      checkpoint();
      timelineSaveStarted = true;
      working.lastCommand = correction?.text || style.trim() || AUTOMATIC_EDIT_DIRECTION;
      editorialCoverage = captionReceiptCoverage(editorialCoverage, blockedText, rejectedCaptions);
      const omittedCaption = rejectedCaptions.length > 0 || editorialCoverage?.scenes.some(s => s.captionHold);
      // When the saved scene evidence is incomplete a generated description
      // may attribute a sampled decision to an unavailable video review.
      // Keep the factual steps, applied categories and coverage warning.
      const withholdDraft = skipped.size || pendingFit || adjustment || adaptedStylePlacement || recordingHolds.length || omittedCaption ||
        (useFrames && editorialCoverage?.status === "partial");
      const receipt = autonomousResultReceipt(
        correction || withholdDraft ? "" : result.summary,
        [...appliedOperations, ...preparationCategories],
        receiptReview,
        ui,
        editorialCoverage,
        result.stockReview,
        adjustment
      );
      if (skippedLabel) receipt.details.unshift(skippedLabel);
      if (pendingFit) receipt.details.push(ui("Enlarged the picture by trimming only the black side borders."));
      steps.push({
        label:
          receipt.status === "partial"
            ? ui("Partial edit saved.")
            : ui("Saved the finished edit"),
        project: working,
      });
      await publishAutonomousSteps({
        original: project,
        gradeOnly: Boolean(gradeOnly),
        // A corrected grade and its Undo snapshot are a single save.
        steps: correction ? [{ label: executable.map(op => op.label).join(" · "), project: working }] : steps,
        update: updateWorkspace,
        checkpoint,
        onStep: (label, index) => {
          if (index === steps.length - 1) pendingFit = undefined;
          takeScope?.advance(steps[index].project);
          savedSteps.push(label);
          setCompletedSteps([...savedSteps]);
          setStatus(label);
        },
      });
      checkpoint();
      planCache.clear();
      if (verifiedRepeat === "takes")
        savedSteps.push(ui("Kept the final take after confirming that the earlier takes used the same recording."));
      else if (verifiedRepeat) savedSteps.push(ui("Removed one duplicate recording of the same sentence."));
      setCompletedSteps([...savedSteps]);
      decisionEvidence = appliedEvidence(decisionEvidence, beforeExecution, events, allAssets);
      planningCopies.clear();
      const savedSummary = correction
        ? receipt.summary + " " + executable.map(op => op.label).join(" · ") : receipt.summary;
      await saveActivity(
        savedSummary,
        receipt.status,
        [...appliedOperations, ...preparationCategories].map(
          operation => operation.type
        ),
        receipt.planSummary,
        receipt.details,
        correction ? undefined : pauses.held.length || withholdDraft ? endingNotes : result.editorialNotes,
        editorialCoverage,
        result.styleExampleUse
      );
      setFinished(true);
      setStatus(savedSummary);
      onFinished(savedSummary);
    } catch (e) {
      if (!signal.aborted)
        console.warn(
          "[Reel edit diagnostic]",
          JSON.stringify(editorRunDiagnostic(diagnosticStage, e))
        );
      const lostStatement = e instanceof Error && "reason" in e && e.reason === "audit_spoken_context_lost";
      if (lostStatement || signal.aborted || (e instanceof Error && "reason" in e && e.reason === "missing_control"))
        planCache.clear();
      if (!mounted.current || runController.current !== controller) return;
      if (lostStatement) setQuote(undefined);
      const stopReceipt = signal.aborted
        ? autonomousStopReceipt(timelineSaveStarted, ui)
        : undefined;
      const coverageFailure = useFrames && e && typeof e === "object" &&
        "reason" in e && e.reason === "edit_frame_coverage";
      // One local coverage retry may point back to the verified release.
      // A server rejection, an earlier carried retry, a charge or an unknown
      // receipt cannot reopen this choice. The next Build still needs opt-in.
      const retryFrames = !signal.aborted && e === localFrameFailure &&
        receiptsComplete && !receipts.length && frameOrigin &&
        retryActivity?.id === frameOrigin.id;
      const reason = editorFailureMessage(e, ui);
      if (!signal.aborted && quotedOwner && (reason === PLANNING_EDITOR_REFRESH || reason === PLANNING_EDITOR_REOPEN)) {
        setServiceRefresh({ key: runKey, projectId: project.id, ownerId: quotedOwner, specialist: pricing });
      } else if (!signal.aborted && reason === PLANNING_REVIEW_CHANGED) {
        staleMedia.current = runKey;
        planCache.clear();
        planningCopies.clear();
        preparationCache.current = createAutonomousPreparationCache();
        setQuote(undefined);
        setOverlapKey(runKey);
      } else if (!signal.aborted && activeSourceRequest === "source-review" &&
                 e instanceof PlatformApiError && e.status === 409 &&
                 reason === "Reel is temporarily busy. Wait before sending your request again.")
        setOverlapKey(runKey);
      const missingShotResult = diagnosticStage === "supporting-media" && missingMediaReceipt &&
        issuedRequests.has(missingMediaReceipt) && reason === "Reel is unavailable right now. Please try again.";
      const failureText = stopReceipt?.text ??
        (retryFrames || (gradeFrameRequired && (coverageFailure || e === localFrameFailure)) ? "Could not read all the frames on this device. You can try sampled frames again." :
          lostStatement ? "This cut leaves out part of the comparison between then and now." :
          coverageFailure ? frameCoverageError :
          missingShotResult ? "The edit result didn't arrive. Check your connection and reopen the project before trying again." :
          e instanceof Error && e.message === gradeScopeError ? gradeScopeError : reason);
      rateLimitRetryAt = signal.aborted ? undefined : editorRateLimitRetryAt(e);
      if (retryFrames || (!signal.aborted && localSpeechFailure && e === localSpeechFailure))
        sampledRetryOf = frameOrigin?.id;
      if (!signal.aborted && diagnosticStage === "planning" &&
          e instanceof PlatformApiError && e.status === 504)
        releasedPlanTimeoutReceiptId = e.releasedPlanTimeoutReceiptId;
      if (rateLimitRetryAt !== undefined) setLocalRetry({ key: runKey, at: rateLimitRetryAt });
      setFailure(stopReceipt?.summary ?? ui(failureText));
      await saveActivity(
        failureText,
        signal.aborted ? "stopped" : "failed"
      ).catch(() => undefined);
      setStatus("");
    } finally {
      gradeRun?.finish();
      if (signal.aborted) planningCopies.clear();
      activeEditorProjects.delete(runKey);
      if (runController.current === controller) {
        runController.current = null;
        if (mounted.current) {
          setBusy(false);
          onBusyChange(false);
        }
      }
    }
  }
  const activity = !localCommand && busy && !finished && !failure && (
    <section
      aria-label={ui("Auto-edit activity")}
      className="reel-activity space-y-3 py-3"
    >
      <p className="flex items-center gap-2 text-sm font-medium">
        {busy && <Loader2 size={14} className="animate-spin" />}
        {ui(
          busy ? "Building your edit" : finished ? "Edit ready" : "Edit paused"
        )}
      </p>
      <div role="status" aria-live="polite">
        <ConciseResponse text={status} verbatim />
      </div>
      {!!completedSteps.length && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {editorStepCount(ui, completedSteps.length)}
          </summary>
          <ol className="mt-2 space-y-2 border-l border-border pl-3">
            {completedSteps.map((label, index) => (
              <li key={index}>✓ {label}</li>
            ))}
          </ol>
        </details>
      )}
      {busy ? (
        <button
          type="button"
          onClick={() => {
            stopped.current = true;
            runController.current?.abort();
          }}
          className="flex items-center gap-2 text-xs"
        >
          <Square size={12} />
          {ui("Stop remaining steps")}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => (finished ? setFinished(false) : onOpenChange(true))}
          className="text-xs text-primary"
        >
          {ui(finished ? "Close" : "Review options")}
        </button>
      )}
    </section>
  );
  return (
    <>
      {activityHost && activity && createPortal(activity, activityHost)}
      {mediaChoice.dialog}
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="auto-edit-dialog max-h-[88dvh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>{ui("Auto-edit")}</DialogTitle>
          <DialogDescription className="-mt-3 text-xs">
            {ui(
              "Edit with a style, reference or brief."
            )}
          </DialogDescription>
          <section className="space-y-4">
            <div className="grid gap-5">
              <div>
                {open && saveCorrection && project.analyzerOptimization?.selection && (
                  <AnalyzerCorrection key={runKey} runKey={runKey}
                    project={project} workspace={workspace} save={saveCorrection}
                    onFinished={onFinished} disabled={busy || matching || referencePending} />
                )}
                <details
                  open={matchMode === "style"}
                  className="auto-edit-template mb-3 rounded-xl border border-sky-400/25 bg-sky-400/5 p-3"
                >
                  <summary
                    onClick={event => {
                      event.preventDefault();
                      void chooseMatch(
                        matchMode === "style" ? null : "style"
                      );
                    }}
                    className="cursor-pointer text-xs font-semibold"
                  >
                    {ui("Match a style")}
                  </summary>
                  <div className="mt-3">
                    <EditStyleTemplates
                      project={project}
                      disabled={busy || matching || referencePending}
                      onSelect={() => {
                        setSelectedCanvas(undefined);
                      }}
                      compact
                    />
                    {styleCanvasInput && !gradeOnly && !selectedActions && (
                      <label className="mt-3 block text-xs">
                        {canvasSettingLabel}
                        <StudioSelect
                          aria-label={canvasSettingLabel}
                          value={useStyleCanvas ? "style" : "project"}
                          disabled={busy || matching}
                          onChange={event =>
                            setSelectedCanvas(event.target.value === "style" ? activeCanvas : undefined)
                          }
                          className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-2"
                        >
                          <option value="project">
                            {projectCanvasOption}
                          </option>
                          <option value="style">
                            {styleCanvasOption}
                          </option>
                        </StudioSelect>
                      </label>
                    )}
                  </div>
                </details>
                <div className="auto-edit-reference mb-4 rounded-xl border border-primary/40 bg-primary/10 px-3 py-1">
                  <div>
                    {" "}
                    <ReferenceStylePanel
                      key={`${project.id}-${Boolean(project.editStyleTemplate)}-${matchMode === "style"}`}
                      projectId={project.id}
                      open={matchMode === "reference"}
                      onOpenChange={next =>
                        void chooseMatch(next ? "reference" : null)
                      }
                      onChange={changeReference}
                      onBusyChange={setReferenceBusy}
                      disabled={
                        busy || matching || Boolean(project.editStyleTemplate)
                      }
                    />
                  </div>
                </div>
                {matchError && (
                  <p role="alert" className="mb-3 text-xs text-destructive">
                    {matchError}
                  </p>
                )}
                {writing?.error && (
                  <p role="alert" className="mb-3 text-xs text-destructive">
                    {ui(writing.error)}{" "}
                    <button type="button" className="underline" disabled={busy || matching || referenceBusy}
                      onClick={() => changeReference(writing.brief)}>
                      {ui("Retry save")}
                    </button>
                  </p>
                )}
                {referenceBrief && !writing && (
                  <details className="mb-2 text-xs">
                    <summary>{ui("Saved reference direction")}</summary>
                    <ReferenceGuidance brief={referenceBrief} />
                  </details>
                )}
                <div className="auto-edit-direction border-t border-border pt-4">
                  <div className="rounded-xl border border-border bg-background/30 p-3">
                    <label className="block text-xs font-medium">
                      {ui("Describe the style and outcome")}
                      <textarea
                        disabled={busy}
                        aria-label={ui("Autonomous editing style")}
                        rows={3}
                        value={style}
                        onChange={e => {
                          setStyle(e.target.value);
                          if (localCommand || literalCommand(e.target.value) || timedMuteIntent(e.target.value, savedProject.duration) !== undefined) {
                            setFailure("");
                            setStatus("");
                            setFinished(false);
                          }
                        }}
                        placeholder={ui(
                          "Premium skincare demo. Clean editorial captions, a fast before/after opening, subtle fades, warm colour, and a quiet product close-up at the end."
                        )}
                        className="mt-2 w-full rounded-lg border border-border bg-background p-2.5 text-xs leading-relaxed"
                      />
                    </label>
                    {!localCommand && <>
                    <div className="mt-2 flex gap-2">
                      {(["presets", "options"] as const).map(panel => (
                        <button
                          key={panel}
                          type="button"
                          aria-expanded={optionsPanel === panel}
                          onClick={() =>
                            setOptionsPanel(
                              optionsPanel === panel ? null : panel
                            )
                          }
                          className={`rounded-md border px-2.5 py-1.5 text-xs ${optionsPanel === panel ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
                        >
                          {ui(panel === "presets" ? "Presets" : "Specs")}
                        </button>
                      ))}
                    </div>
                    {optionsPanel === "presets" && (
                      <div className="mt-3 rounded-lg border border-border bg-surface p-3">
                        <div className="mt-2 flex flex-wrap gap-2">
                          {(
                            Object.keys(EDIT_RECIPES) as Array<
                              keyof typeof EDIT_RECIPES
                            >
                          ).map(s => (
                            <button
                              disabled={busy}
                              key={s}
                              type="button"
                              onClick={() =>
                                setStyle(`${s}. ${EDIT_RECIPES[s]}`)
                              }
                              className="rounded-lg border border-border px-3 py-1.5 text-xs"
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {optionsPanel === "options" && (
                      <div className="auto-edit-options mt-3 rounded-lg border border-border bg-surface p-3">
                        <label className="mt-4 flex items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            disabled={busy || Boolean(gradeOnly) || selectedActions}
                            checked={automaticDuration}
                            onChange={e =>
                              setAutomaticDuration(e.target.checked)
                            }
                          />
                          {ui("Detect ending from content automatically")}
                        </label>
                        <fieldset
                          disabled={busy || Boolean(gradeOnly) || selectedActions}
                          className="mt-4 space-y-3 text-sm"
                        >
                          <legend className="font-medium">
                            {ui("Edit duration")}
                          </legend>
                          <StudioSelect
                            aria-label={ui("Edit duration")}
                            value={selectedActions ? "none" : durationMode}
                            onChange={event =>
                              setDurationMode(
                                event.target.value as "none" | "range"
                              )
                            }
                            className="h-8 min-h-8 w-full rounded-lg border border-border bg-background px-2 text-xs"
                          >
                            <option value="none">
                              {ui("No target duration")}
                            </option>
                            <option value="range">
                              {ui("Preferred duration range")}
                            </option>
                          </StudioSelect>
                          {!selectedActions && durationMode === "range" ? (
                            <>
                              <div className="grid gap-3 sm:grid-cols-2">
                                <label>
                                  {ui("Minimum duration (seconds)")}
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    inputMode="decimal"
                                    value={minimumDuration}
                                    onChange={event =>
                                      setMinimumDuration(event.target.value)
                                    }
                                    aria-invalid={!durationTarget}
                                    aria-describedby={
                                      durationTarget
                                        ? undefined
                                        : "edit-duration-error"
                                    }
                                    className="mt-1 w-full rounded-lg border border-border bg-background p-2"
                                  />
                                </label>
                                <label>
                                  {ui("Maximum duration (seconds)")}
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    inputMode="decimal"
                                    value={maximumDuration}
                                    onChange={event =>
                                      setMaximumDuration(event.target.value)
                                    }
                                    aria-invalid={!durationTarget}
                                    aria-describedby={
                                      durationTarget
                                        ? undefined
                                        : "edit-duration-error"
                                    }
                                    className="mt-1 w-full rounded-lg border border-border bg-background p-2"
                                  />
                                </label>
                              </div>
                              <p className="text-xs text-foreground/60">
                                {ui(
                                  "A preference, not a cutoff. Preserve complete speech and meaning; never pad or repeat footage to fill the range."
                                )}
                              </p>
                              {!durationTarget && (
                                <p
                                  id="edit-duration-error"
                                  role="alert"
                                  className="text-xs text-destructive"
                                >
                                  {ui(
                                    "Enter a minimum and maximum greater than zero, with the maximum above the minimum."
                                  )}
                                </p>
                              )}
                            </>
                          ) : (
                            <p className="text-xs text-foreground/60">
                              {ui(
                                "The edit follows the footage and story without a requested duration limit."
                              )}
                            </p>
                          )}
                        </fieldset>
                        <label className="mt-4 flex items-center gap-2 text-sm">
                          <input
                            disabled={busy || Boolean(gradeOnly) || Boolean(dialogue.choice)}
                            type="checkbox"
                            checked={captions}
                            onChange={e => setCaptions(e.target.checked)}
                          />
                          {ui("Transcribe and caption footage")}
                        </label>
                        {(capabilities.reviewedDialogueVersion === "text-v1" || dialogue.choice) && (
                          <ReviewedDialogueFile dialogue={dialogue} disabled={busy || Boolean(gradeOnly)} />
                        )}
                        {captionSources.length > 0 && (
                          <label className="mt-2 block text-xs text-foreground/80">
                            {ui("Captions from the same recording")}
                            <StudioSelect
                              aria-label={ui("Captions from the same recording")}
                              className="mt-1 w-full min-w-0 rounded-lg border border-border bg-background px-2 text-sm text-foreground"
                              disabled={busy}
                              value={chosenCaptions?.id ?? ""}
                              onChange={event => setCaptionChoice(captionSources.find(c => c.id === event.target.value))}
                            >
                              <option value="">{ui("Automatic")}</option>
                              {captionSources.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                            </StudioSelect>
                            {chosenCaptions && <span className="mt-1 block break-words" dir="auto">
                              {chosenCaptions.lines[0].text}
                            </span>}
                          </label>
                        )}
                        <label className="mt-3 flex items-center gap-2 text-sm">
                          <input
                            disabled={busy || Boolean(gradeOnly)}
                            type="checkbox"
                            checked={stockMedia}
                            onChange={event => setStockOverride(event.target.checked)}
                          />
                          {ui("Stock media")}
                        </label>
                        {canChooseGeneration && !gradeOnly && (
                          <label className="mt-3 flex items-start gap-2 text-sm">
                            <input
                              className="mt-1 shrink-0"
                              disabled={busy || noMediaInBrief}
                              type="checkbox"
                              checked={generateMedia}
                              onChange={event => setAllowNewMedia(event.target.checked)}
                            />
                            <span>
                              {ui(GENERATION_LABEL)}
                              {generateMedia && (
                                <span className="mt-0.5 block text-xs text-muted-foreground">
                                  {ui("Image")} 1K · {imageCreditCost("1K", pricing)} {ui("credits")}
                                  {" · "}{ui("Video")} 720p · 5 s · {videoCreditCost({
                                    duration: 5, resolution: "720p", generateAudio: false, continuation: false,
                                  }, pricing)} {ui("credits")}
                                </span>
                              )}
                            </span>
                          </label>
                        )}
                      </div>
                    )}
                    </>}
                  </div>
                </div>
              </div>
              <div className="space-y-2">
                {exact?.problem ? (
                  <p role="alert" className="text-sm text-destructive">{ui(exact.problem)}</p>
                ) : mute === null ? (
                  <p role="alert" className="text-sm text-destructive">
                    {requiresSelection
                      ? ui("{{name}} editing chat", { name: EDITOR_ASSISTANT_NAME }) + " · " + ui(missingClipSelection)
                      : ui(MUTE_RANGE_ERROR)}
                  </p>
                ) : mute || literal ? (
                  <button type="button" disabled={busy || matching || referenceBusy || Boolean(writing)}
                    onClick={() => void runLocalChange()}
                    className="ai-magic flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium disabled:opacity-40">
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                    {literal || mute === "selection" ? <>
                      <span className="min-w-0 truncate" title={muteTitle}>
                        {literal ? literalSummary(literal,ui) : ui("Mute audio")+" · "+muteTitle}
                      </span>
                      <span className="shrink-0">0 {ui("credits")}</span>
                    </> : ui(MUTE_PREVIEW, mute!)}
                  </button>
                ) : <>
                {missingDialogue && (
                  <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
                    <span>{ui("This edit used a dialogue file.")}</span>
                    <button type="button" className="underline" disabled={busy}
                      onClick={() => setDialogueReminder(false)}>
                      {ui("Continue without the file")}
                    </button>
                  </div>
                )}
                {(dialogue.choice || (missingDialogue && capabilities.reviewedDialogueVersion === "text-v1")) && optionsPanel !== "options" && (
                  <ReviewedDialogueFile dialogue={dialogue} disabled={busy || Boolean(gradeOnly)} />
                )}
                {grade === null && <p role="alert" className="text-sm text-destructive">{ui(gradeRangeError)}</p>}
                {gradeOnly && <p role="status" className="text-sm text-muted-foreground">
                  {ui("Only color will change from {{start}} to {{end}} s. Timing, sound and captions will stay as they are.", gradeOnly)}
                </p>}
                {oversizedField && (
                  <p role="alert" className="text-sm text-destructive">
                    {ui(EDITOR_INPUT_LIMIT_HINT, {
                      field: ui(oversizedField),
                      limit: AUTO_EDIT_DETAIL_LIMIT,
                    })}
                  </p>
                )}
                {largeVideos.length > 0 && !sampled && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {capabilities.specialistModels && capabilities.planningReviewVersion === PLAN_REVIEW &&
                      !reviewedDialogue && (!project.analyzerOptimization || linkedPlanningReview) && largeVideos.length === 1 &&
                      planningFootage(project).ordered.length === 1
                      ? ui("Planning can reuse the full-length review copy, including any audio. Stills alone have no sound.")
                      : ui("Large videos are reviewed with any audio. Planning uses the review and any available stills. Stills have no sound.")}
                    {!busy && !failure && currentQuote && largeVideos.map(asset => {
                      const source = currentQuote.sources?.find(item => item.assetId === asset.id);
                      const input = source?.input;
                      if (input !== "stills" && input !== "indirect") return null;
                      const details = [
                        ...(source?.reviewCopy ? [planningReviewNote(source.reviewCopy, ui)] : []),
                        ...(input === "stills" ? [ui("Sampled frames supplied")] : []),
                      ];
                      return <span key={asset.id} className="block break-words">
                        {asset.name} · {details.length ? details.join(" · ") : ui("No pictures supplied for planning")}
                      </span>;
                    })}
                  </p>
                )}
                {frameRetryKey && (
                  <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
                    <input
                      type="checkbox"
                      className="mt-1 shrink-0"
                      checked={sampled}
                      disabled={matching || (gradeFrameRequired && !canReadFrames)}
                      onChange={event => setFrameChoice(event.target.checked ? frameRetryKey : undefined)}
                    />
                    <span>
                      {ui(gradeFrameRequired ? GRADE_FRAME_OFFER : "Sampled frames for this retry")}
                      <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                        {gradeFrameRequired ? (canReadFrames ? null : <span role="alert">{ui("Could not read all the frames on this device. You can try sampled frames again.")}</span>) : largeVideos.length > 0
                          ? ui("This retry uses stills and any saved notes. It skips a new audio review. Planning costs the same.")
                          : ui("For this build, Reel uses frames and any available transcript or review. It cannot hear the original audio from frames. Planning costs the same. Leave off for full video.")}
                        {!gradeFrameRequired && sampled && !canReadFrames && <span role="alert" className="block">{ui(frameCoverageError)}</span>}
                        {captions && !chosenCaptions && ` ${ui("Automatic captions are skipped where existing text cannot be checked.")}`}
                      </span>
                    </span>
                  </label>
                )}
                {needsReviewRefresh ? (
                  <button
                    type="button"
                    disabled={busy || matching || referenceBusy || Boolean(writing) || !ready}
                    onClick={() => void refreshAfterOverlap()}
                    className="ai-magic flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium disabled:opacity-40"
                  >
                    {busy ? ui("Refreshing") : ui("Refresh")}
                    <span>· 0 {ui("credits")}</span>
                  </button>
                ) : <>
                <button
                  type="button"
                  disabled={
                    busy || matching || referenceBusy || Boolean(writing) || grade === null || !ready || !project.clips.length || !durationTarget || Boolean(oversizedField) || dialogueBlocked || Boolean(retryTime) || (sampled && !canReadFrames) || (gradeFrameRequired && !sampled)
                  }
                  onClick={() => void run(false)}
                  className="ai-magic flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium disabled:opacity-40"
                >
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  {retryTime ? ui("Retry") + " · " + retryTime : failure ? ui("Continue edit") : ui("Build my edit")}
                  {!busy && !sampled && !retryTime && buildPrice !== undefined && (
                    <span className="shrink-0">· {buildPrice} {ui("credits")}</span>
                  )}
                </button>
                {!busy && !sampled && !gradeFrameRequired && !currentQuote && (
                  <p className="text-xs text-muted-foreground">
                    {ui("Review and planning cost up to {{credits}} credits.", { credits: preparationCost })}
                    {generateMedia && !gradeOnly && " " + ui("You confirm the cost before media is generated.")}
                  </p>
                )}
                <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
                  {currentQuote && !sampled && (
                    <span
                      className="text-xs text-muted-foreground"
                      role="status"
                    >
                      {currentQuote.preparationPaid === undefined
                        ? ui("Credit total unavailable")
                        : `${ui("Credits used")} · ${currentQuote.preparationPaid}`}
                    </span>
                  )}
                  {sampled || gradeFrameRequired ? (
                    <span role="status" className="text-xs text-muted-foreground">
                      {ui(planningCost < AI_CREDIT_COSTS.editPlan ? REVISION_LABEL : "Edit plan")} · {planningCost} {ui("credits")}
                      {styleExampleCost > 0 && ` · ${ui("Style example review: {{credits}} credits.", { credits: styleExampleCost })}`}
                    </span>
                  ) : <button
                    type="button"
                    disabled={
                      busy || matching || referenceBusy || Boolean(writing) || grade === null || !ready || !project.clips.length || !durationTarget || Boolean(oversizedField) || dialogueBlocked || Boolean(retryTime)
                    }
                    onClick={() => void run(true)}
                    title={`${ui("Estimating runs paid review and planning: up to {{credits}} credits. Completed preparation is reused.", { credits: estimatePreparationCost })}${unreviewedExamples.length ? ` ${ui("Style example review: {{credits}} credits.", { credits: styleExampleCost })}` : ""}`}
                    className="min-h-7 text-xs font-medium text-sky-800 hover:underline dark:text-sky-300 disabled:opacity-50"
                  >
                    {ui("Estimate credits")} · {estimatePreparationCost}{" "}
                    {ui("credits")}
                  </button>}
                </div>
                </>}
                {busy && (
                  <button
                    type="button"
                    onClick={() => {
                      stopped.current = true;
                      runController.current?.abort();
                    }}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Square className="h-3 w-3" />
                    {ui("Stop remaining steps")}
                  </button>
                )}
                </>}
              </div>
            </div>
            {failure && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-destructive/25 bg-destructive/5 p-4 text-sm"
              >
                <p className="mb-1 flex items-center gap-2 font-medium">
                  <AlertCircle size={16} />
                  {ui("Edit paused")} · {stage}
                </p>
                <p className="break-words text-foreground/80">{failure}</p>
                {!checkService && <p className="mt-2 text-xs text-foreground/60">
                  {ui("Completed preparation is reused.")}
                </p>}
              </div>
            )}
            {status && (busy || finished || !savedQuote || currentQuote || failure) && (
              <p
                role="status"
                className={`mt-4 text-sm leading-6 ${busy ? "ai-status-text" : ""}`}
              >
                {status}
              </p>
            )}
            {finished && (
              <button
                type="button"
                onClick={() => onFinished(status)}
                className="mt-3 rounded-xl bg-primary px-4 py-2 text-sm text-primary-foreground"
              >
                {ui("Review and export my edit")}
              </button>
            )}
          </section>
        </DialogContent>
      </Dialog>
    </>
  );
}
