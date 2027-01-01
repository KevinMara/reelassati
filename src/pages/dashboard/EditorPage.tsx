import { setShortCanvas, shortCanvas } from "@/lib/short-canvas";
import { PLATFORM_LABELS } from "@/lib/platform-labels";
import { transformPreviewClip } from "@/lib/preview-transform";
import { styleSaveKey, styleSaveLabel, useStyleSaveProgress } from "@/lib/style-save-progress";
import { PageGuideButton } from "@/components/help/PageGuide";
import { CreditBalanceChip } from "@/components/studio/CreditBalanceChip";
import { normalizeVisual, patchVisual } from "@contracts/clip-visual";
import { ResizableWorkspace } from "@/components/studio/ResizableWorkspace";
import { ProjectBrowser } from "@/components/studio/ProjectBrowser";
import { ProjectTitleInput } from "@/components/studio/ProjectTitleInput";
import type { TwoViewRequest } from "@/lib/two-view-copy";
import { numberHoldSuggestion } from "@contracts/speech-cut-boundaries";
import { duplicateSavedProject, ProjectCopyError } from "@/lib/duplicate-project";
import { TimelineSections } from "@/components/studio/TimelineSections";
import { ColorPanel } from "@/components/studio/ColorPanel";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { isPrimaryFootage } from "@contracts/timeline-layers";
import { insertMotionKit } from "@/lib/motion-kits";
import { findSavedAutonomousReview } from "@/lib/autonomous-preparation";
import { assertReviewRevision } from "@/lib/review-revision";
import { refreshBorrowedSpeech, sourceSpeechCache } from "@/lib/local-speech-cache";
import {
  normalizeReview,
  normalizeSourceObservations,
  sourceReviewFacts,
} from "@contracts/source-review";
import {
  EditStyleTemplates,
  SaveEditStyleTemplate,
} from "@/components/studio/EditStyleTemplates";
import {
  captureEditStyle,
  canCaptureEditStyle,
} from "@contracts/edit-style-template";
import { mapChatTranscript } from "@/lib/editor-chat-execution";
import { isEditableShort, prepareShortAutoEdit } from "@/lib/clipping-auto-edit";
import { normalizeTranscriptWords } from "@contracts/transcript-timing";
import {
  appendEditorRevisions,
  currentRevisionIndex,
  restoreEditorRevision,
} from "@/lib/editor-history";
import { CompactSelect } from "@/components/ui/compact-select";
import { getCaptionPreset } from "@contracts/editor-presets";
import { CaptionPosition } from "@/components/studio/CaptionPosition";
import { AdjustmentReview } from "@/components/studio/AdjustmentDrafts";
import { matchesAdjustment, prepareTranscriptRevision, resolveTranscriptPreview, sameCaptionContent, useAdjustmentDrafts } from "@/lib/adjustment-drafts";
import { CaptionAppearanceEditor } from "@/components/studio/CaptionAppearanceEditor";
import {
  captionIssues,
  splitCaption,
  mergeCaptions,
} from "@/lib/caption-editing";
import { SpeechCaptionActions } from "@/components/studio/SpeechCaptionActions";
import { fitCaptionArea } from "@/lib/speech-caption-area";
import {
  applySpeechCaptions,
  previewSpeechCaptions,
  captionListeningContext,
  captionsNeedListening,
  speechCaptionDraft,
  speechCaptionStatus,
  type SpeechCaptionDraft,
} from "@/lib/speech-caption-draft";
import { CaptionDownload, CaptionFileTools } from "@/components/studio/CaptionFileTools";
import { ClipInspector } from "@/components/studio/ClipInspector";
import { saveInspectorGraphic } from "@/lib/save-inspector-graphic";
import { ObjectTrackingPanel } from "@/components/studio/ObjectTrackingPanel";
import { ShotTransitionPanel } from "@/components/studio/ShotTransitionPanel";
import { applyShotTransition } from "@contracts/shot-transition";
import { TimelineMixer } from "@/components/studio/TimelineMixer";
import { RhythmTools } from "@/components/studio/RhythmTools";
import { ClipTimingTools } from "@/components/studio/ClipTimingTools";
import { TranscriptCutPanel } from "@/components/studio/TranscriptCutPanel";
import { SavedEditorStyles } from "@/components/studio/SavedEditorStyles";
import { ProjectFootageSearch } from "@/components/studio/ProjectFootageSearch";
import {
  addEditorSavedStyle,
  removeEditorSavedStyle,
  type EditorSavedStyle,
} from "@contracts/editor-style-library";
import { cutTranscriptWords } from "@/lib/transcript-cuts";
import {
  slipTimelineSource,
  rollTimelineCut,
  rateStretchTimelineClip,
} from "@/lib/editor-trimming";
import {
  expandLinkedSelection,
  groupClips,
  ungroupClips,
  linkClips,
  unlinkClips,
} from "@contracts/clip-groups";
import {
  loadEditorKeybindings,
  saveEditorKeybindings,
  matchEditorKeybinding,
  EDITOR_KEYBOARD_ACTIONS,
  type EditorActionId,
} from "@/lib/editor-keybindings";
import {
  updateTimelineTrack,
  reorderTimelineTrack,
} from "@contracts/timeline-mixer";
import {
  removeAdjacentTransition,
  transitionFreeClip,
} from "@contracts/adjacent-transition";
import { EditorInfo } from "@/components/studio/EditorInfo";
import { EditorShortcuts } from "@/components/studio/EditorShortcuts";
import {
  replaceTimelineClip,
  splitClipGroup,
  toggleTimelineLane,
  detachClipAudio,
  moveClipGroup,
  deleteClipGroup,
  pasteClipGroup,
} from "@/lib/editor-manual";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { resolveMediaDuration } from "@/lib/media-metadata";
import {
  measureNewProjectMedia,
  type ImportMeasurements,
} from "@/lib/new-project-media";
import { placeLibraryAsset, speechForAddedMedia } from "@/lib/library-insertion";
import { selectedBrand } from "@/lib/workspace-scope";
import { activeEditorProjects, editorRunKey } from "@/lib/editor-run-lock";
import { assertAutonomousRunCurrent } from "@/lib/autonomous-run";

import { EditorPresetLibrary } from "@/components/studio/EditorPresetLibrary";
import {
  buildStoryBeatEvidence,
  storyBeatsAreCurrent,
} from "@contracts/story-beats";

import { TimelineTracks } from "@/components/studio/TimelineTracks";
import {
  clipLaneKind,
  clipLaneNumber,
  trimTimelineClip,
  normalizeClipTiming,
  type TimelineLane,
} from "@/lib/timeline-lanes";
import { TimelinePreview } from "@/components/studio/TimelinePreview";
import { createTimelinePlaybackClock } from "@/lib/timeline-playback-clock";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import {
  AlertCircle,
  AudioLines,
  Check,
  ChevronLeft,
  Copy,
  Film,
  BookmarkPlus,
  Image as ImageIcon,
  Layers3,
  Library,
  Loader2,
  Maximize2,
  Minimize2,
  FileOutput,
  PanelLeftClose,
  PanelLeftOpen,
  Magnet,
  Mic2,
  Music2,
  Pause,
  Headphones,
  Play,
  Plus,
  Redo2,
  Scissors,
  Trash2,
  Undo2,
  Upload,
  WandSparkles,
  Keyboard,
  ZoomIn,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  applyEditOperation,
  contentDuration,
  resizeTimeline,
  rippleDeleteSelection,
} from "@/lib/edit-timeline";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { EditorChat } from "@/components/studio/EditorChat";
import {
  EditorCreationDock,
  type DockKind,
} from "@/components/studio/EditorCreationDock";

import { AutonomousEditor } from "@/components/studio/AutonomousEditor";
import { RenderExportPanel } from "@/components/studio/RenderExportPanel";
import { useSearchParams } from "react-router-dom";
import type {
  Asset,
  EditProject,
  EditRevision,
  TimelineClip,
  TranscriptSegment,
  WorkspaceDocument,
} from "@contracts/workspace";
import {
  exportFrameRates,
  type ExportFrameRate,
} from "@contracts/export-settings";
import {
  bundledSequences,
  instantiateBundledSequence,
} from "@contracts/bundled-sequences";
import { resolveSharedCatalogAsset } from "@/lib/shared-media-catalog";
import {
  captureUploadRequestScope,
  verifyUploadRequestScope,
  platformApi,
  PlatformApiError,
} from "@/lib/platform-api";
import { stageLibraryProject } from "@/lib/library-project-append";
import { currentEditBrief, editBriefHold } from "@/lib/current-edit-brief";
import { useWorkspace } from "@/providers/workspace";
import { useFileDropZone } from "@/hooks/useFileDropZone";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { validateFileSelection } from "@/lib/file-validation";

const PROJECT_TEMPLATES = [
  {
    name: "Blank vertical edit",
    description:
      "A clean 9:16 timeline with every decision under your control.",
    template: "blank",
    icon: Layers3,
  },
  {
    name: "Talking-head cut",
    description:
      "Dialogue-first pacing with room for captions and supporting shots.",
    template: "talking-head",
    icon: Mic2,
  },
  {
    name: "Hook and proof",
    description:
      "Structure product footage around an opening claim and visual proof.",
    template: "hook-and-proof",
    icon: WandSparkles,
  },
] as const;

function createId(prefix: string) {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

function formatTime(seconds: number) {
  const safeSeconds = Math.round(Math.max(0, seconds) * 10) / 10;
  const minutes = Math.floor(safeSeconds / 60);
  const remainder = safeSeconds - minutes * 60;
  return `${minutes}:${remainder.toFixed(1).padStart(4, "0")}`;
}

function snapshotProject(project: EditProject, label: string): EditRevision {
  return {
    id: createId("revision"),
    label,
    createdAt: new Date().toISOString(),
    duration: project.duration,
    captionStyle: project.captionStyle,
    captionAppearance: project.captionAppearance,
    aspectRatio: project.aspectRatio,
    frameRate: project.frameRate,
    trackSettings: structuredClone(project.trackSettings),
    storyBeats: project.storyBeats,
    clips: project.clips.map(clip => ({ ...clip })),
    transcript: project.transcript.map(segment => ({ ...segment })),
    ...(project.transcriptProvenance
      ? { transcriptProvenance: project.transcriptProvenance }
      : {}),
  };
}

const getProjectDuration = contentDuration;

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function getAssetKind(file: File): Asset["kind"] {
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("image/")) return "image";
  return "video";
}

async function readMediaDuration(file: File): Promise<number | undefined> {
  if (!file.type.startsWith("video/") && !file.type.startsWith("audio/"))
    return undefined;
  const url = URL.createObjectURL(file);
  try {
    return await resolveMediaDuration({
      name: file.name,
      kind: file.type.startsWith("audio/") ? "audio" : "video",
      url,
    } as Asset);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function EditorPage() {
  const ui = useUiText();

  const {
    workspace,
    loading,
    saving,
    error: workspaceError,
    retrySave,
    canRetrySave,
    updateWorkspace,
    getWorkspaceSnapshot,
    refreshProjectList,
    capabilities,
  } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedProject = workspace.projects.find(
    item => item.id === searchParams.get("project")
  );
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    requestedProject?.id ?? null
  );
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [extraSelection, setExtraSelection] = useState<string[]>([]);
  const [durationDraft, setDurationDraft] = useState<string | null>(null);
  const [leftTool, setLeftTool] = useState<DockKind>("library");
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorScope, setInspectorScope] = useState<"clip" | "project">(
    "clip"
  );
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [snapping, setSnapping] = useState(true);
  const localSpeechController = useRef<AbortController | null>(null);
  // Only an automatic insertion read may yield to the same source's reviewed
  // foreground pass. Manual transcription uses its own controller.
  const insertionSpeech = useRef<{
    runKey: string; assetId: string; controller: AbortController;
  } | null>(null);
  const deferInsertionSpeech = (key: string, assetId: string) => {
    const pending = insertionSpeech.current;
    if (pending?.runKey === key && pending.assetId === assetId)
      pending.controller.abort();
  };
  const shortPreparation = useRef<AbortController | null>(null);
  const projectCopy = useRef<AbortController | null>(null);
  const mediaAdditionView = useRef<AbortController | null>(null);
  const stopLocalSpeech = useCallback(() => {
    mediaAdditionView.current?.abort();
    mediaAdditionView.current = null;
    localSpeechController.current?.abort();
  }, []);
  useEffect(() => stopLocalSpeech, [stopLocalSpeech]);
  const [colorPreview, setColorPreview] = useState<{
    id: string;
    patch: Partial<TimelineClip>;
  }>();
  const [mediaHidden, setMediaHidden] = useState(false);
  const [nativePreviewFullscreen, setNativePreviewFullscreen] = useState(false);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const previewFullscreen = nativePreviewFullscreen || previewExpanded;
  useEffect(() => {
    const changed = () =>
      setNativePreviewFullscreen(
        document.fullscreenElement?.id === "editor-preview-panel"
      );
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    if (!previewExpanded) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Tab") return;
      const panel = document.getElementById("editor-preview-panel");
      const controls = Array.from(panel?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]'
      ) ?? []).filter(control => control.getClientRects().length > 0);
      const first = controls[0];
      const last = controls.at(-1);
      if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [previewExpanded]);
  const [selectedSections, setSelectedSections] = useState<string[]>([]);
  const [previewZoom, setPreviewZoom] = useState(100);
  const [previewPan, setPreviewPan] = useState({ x: 0, y: 0 });
  const [canvasFit, setCanvasFit] = useState<{ width: number; height: number; stageHeight: number }>();
  const previewCornerPosition = canvasFit ? {
    position: "absolute" as const,
    top: `clamp(28px, calc(100% + ${(canvasFit.stageHeight - canvasFit.height * previewZoom / 100) / 2 + previewPan.y - 4}px), calc(100% + ${canvasFit.stageHeight - 8}px))`,
    transform: "translateY(-100%)",
    zIndex: 21,
  } : undefined;
  const previewDrag = useRef<{
    x: number;
    y: number;
    ox: number;
    oy: number;
  } | null>(null);
  const [autoEditOpen, setAutoEditOpen] = useState(false);
  const [autoEditRetryActivity, setAutoEditRetryActivity] = useState<string>();
  const [autoEditSummary, setAutoEditSummary] = useState("");
  const [styleDialog, setStyleDialog] = useState<{ scope: string }>();
  const [autoEditing, setAutoEditing] = useState(false);
  const [autoEditActivityHost, setAutoEditActivityHost] =
    useState<HTMLDivElement | null>(null);
  const [autoEditProjectId, setAutoEditProjectId] = useState<string | null>(
    requestedProject?.id ?? null
  );
  const [reelBusy, setReelBusy] = useState(false);
  const [stylesOpen, setStylesOpen] = useState(
    searchParams.get("panel") === "styles"
  );
  const styleDestination = searchParams.get("savedStyle") ?? undefined;
  const [openedRoute, setOpenedRoute] = useState<{
    id?: string;
    styles?: string;
    optimize?: string;
    switched?: boolean;
  }>({ id: requestedProject?.id });
  const libraryInsertLock = useRef(false);
  const [chatSeed, setChatSeed] = useState<{
    text: string;
    id: number;
    range?: { start: number; end: number };
    section?: { id: string; label: string };
    ranges?: { start: number; end: number }[];
    sections?: import("@contracts/story-beats").StoryBeat[];
  }>();
  const [reviewScope, setReviewScope] = useState<string>();
  const [speechDraft, setSpeechDraft] = useState<SpeechCaptionDraft>();
  const [captionDecision, setCaptionDecision] = useState<"export" | "style">();
  const captionReview = useRef<HTMLDivElement>(null);
  const captionCursors = useRef<Record<string, number>>({});
  const [pendingTitle, setPendingTitle] = useState<{ projectId: string; value: string } | null>(null);
  const titleDraft = pendingTitle && pendingTitle.projectId === selectedProjectId ? pendingTitle.value : null;
  const [rawPlayhead, setPlayhead] = useState(requestedProject?.playhead ?? 0);
  const [playing, setPlaying] = useState(false);
  const [previewSeekVersion, setPreviewSeekVersion] = useState(0);
  const [timelineZoom, setTimelineZoom] = useState(100);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [findingSections, setFindingSections] = useState(false);
  const sectionsLock = useRef(false);
  const sectionsController = useRef<AbortController | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const returnPlayhead = useRef<HTMLInputElement>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [rhythmOpen, setRhythmOpen] = useState(false);
  const [selectGroups, setSelectGroups] = useState(true);
  const [keybindings, setKeybindings] = useState(loadEditorKeybindings);
  const [recentlyAddedAssetId, setRecentlyAddedAssetId] = useState<
    string | null
  >(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const clipboardRef = useRef<TimelineClip[]>([]);
  const clipboardTranscript = useRef<TranscriptSegment[]>([]);
  const keyboardActionPending = useRef(false);
  const consumedSpace = useRef(false);

  const project = useMemo(
    () => workspace.projects.find(item => item.id === selectedProjectId),
    [selectedProjectId, workspace.projects]
  );
  const sectionsOwner = workspace.profile.email.toLowerCase();
  const sectionsBrand = selectedBrand(sectionsOwner);
  const sectionsRunKey = project
    ? editorRunKey(sectionsOwner, sectionsBrand, project.id)
    : "";
  const saveTemplateOpen = styleDialog?.scope === sectionsRunKey;
  function closeStyleDialog() {
    // A slow archive save must never dismiss a newly opened form.
    setStyleDialog(current => current === styleDialog ? undefined : current);
  }
  const selectedClip = useMemo(
    () => project?.clips.find(clip => clip.id === selectedClipId),
    [project?.clips, selectedClipId]
  );
  const adjustments = useAdjustmentDrafts(sectionsRunKey, project, selectedClip);
  const { lines, setTranscriptDraft } = adjustments;
  const transcriptDraft = useMemo(
    () => lines?.draft ?? project?.transcript ?? [],
    [lines, project?.transcript]
  );
  const { transcriptConflict, captionDraft } = useMemo(
    () => resolveTranscriptPreview(project, lines, leftTool === "captions" && !speechDraft),
    [project, lines, leftTool, speechDraft]
  );
  const transcriptionProvenance = project?.transcriptProvenance &&
    (!lines || (!lines.submitted && !transcriptConflict && sameCaptionContent(lines.draft, lines.base)))
    ? project.transcriptProvenance
    : undefined;
  const availableSpeech = useMemo(
    () => project && leftTool === "captions" && !transcriptDraft.length && !lines
      ? speechCaptionDraft(project, workspace)
      : undefined,
    [project, leftTool, transcriptDraft.length, lines, workspace]
  );
  const speechPreview = useMemo(() => {
    if (!project || !availableSpeech || !speechDraft) return;
    const over = previewSpeechCaptions(project, availableSpeech, {
      ...speechDraft, belowPicture: false,
    });
    if (!over) return;
    const below = fitCaptionArea(over);
    return { below, rendered: speechDraft.belowPicture ? below : over };
  }, [project, availableSpeech, speechDraft]);
  const fittingPicture = Boolean(speechDraft?.belowPicture && speechPreview?.below);
  const [playbackClock] = useState(() =>
    createTimelinePlaybackClock(rawPlayhead, project?.duration ?? 0, {
      now: () => performance.now(),
      requestFrame: callback => requestAnimationFrame(callback),
      cancelFrame: id => cancelAnimationFrame(id),
      onTime: setPlayhead,
      onEnd: () => setPlaying(false),
    })
  );
  const checkLanguages = useMemo(
    () => !!project && leftTool === "captions" && !speechDraft &&
      captionsNeedListening(project, transcriptDraft, workspace),
    [project, leftTool, speechDraft, transcriptDraft, workspace]
  );
  const listeningContext = useMemo(() => {
    if (!project || leftTool !== "captions" || transcriptConflict) return;
    if (speechDraft) {
      if (!speechDraft.multilingualReview || availableSpeech?.scope !== speechDraft.scope) return;
      return captionListeningContext(project, speechDraft.lines, workspace);
    }
    if (checkLanguages) return captionListeningContext(project, transcriptDraft, workspace);
  }, [project, leftTool, transcriptConflict, speechDraft, availableSpeech, checkLanguages, transcriptDraft, workspace]);
  const [playbackProjectId, setPlaybackProjectId] = useState(project?.id);
  if (playbackProjectId !== project?.id) {
    setPlaybackProjectId(project?.id);
    setPlaying(false);
    setPlayhead(project?.playhead ?? 0);
  }
  const clockProjectId = useRef(project?.id);
  useLayoutEffect(() => {
    playbackClock.setDuration(project?.duration ?? 0);
    if (clockProjectId.current !== project?.id) {
      playbackClock.stop();
      playbackClock.seek(project?.playhead ?? 0);
      clockProjectId.current = project?.id;
    }
  }, [playbackClock, project?.id, project?.duration, project?.playhead]);
  const styleSave = useStyleSaveProgress(
    styleSaveKey(sectionsOwner, sectionsBrand, project?.id)
  );
  const styleSaveBusy =
    styleSave?.phase === "saving" || styleSave?.phase === "preview";
  const styleLabel = styleSaveLabel(styleSave, ui);
  const [editorStateScope, setEditorStateScope] = useState(sectionsRunKey);
  useEffect(
    () => () => {
      shortPreparation.current?.abort();
      projectCopy.current?.abort();
    },
    [sectionsRunKey, sectionsOwner, sectionsBrand]
  );
  if (editorStateScope !== sectionsRunKey) {
    setEditorStateScope(sectionsRunKey);
    setStyleDialog(undefined);
    setSelectedClipId(null);
    setExtraSelection([]);
    setChatSeed(undefined);
    setSpeechDraft(undefined);
    setCaptionDecision(undefined);
    setFindingSections(false);
    setReelBusy(false);
    setAutoEditSummary("");
  }
  useEffect(() => {
    return () => {
      sectionsController.current?.abort();
      sectionsController.current = null;
      sectionsLock.current = false;
    };
  }, [sectionsRunKey]);
  const revisionCursor = currentRevisionIndex(project);
  const playhead = Math.min(rawPlayhead, project?.duration ?? rawPlayhead);
  const selectedIds =
    project && selectedClipId
      ? expandLinkedSelection(project, [selectedClipId, ...extraSelection], {
          groups: selectGroups,
          links: true,
        })
      : [];
  const selectedClips = (project?.clips ?? []).filter(c =>
    selectedIds.includes(c.id)
  );
  const selectionLocked = selectedClips.some(c => c.locked);
  const { clipDraft, setClipDraft } = adjustments;
  const hasAdjustments = adjustments.rows.length > 0;
  const reviewDrafts = () => setReviewScope(sectionsRunKey);
  const reviewCaptions = () => {
    setMediaHidden(false);
    setLeftTool("captions");
    requestAnimationFrame(() => {
      captionReview.current?.focus({ preventScroll: true });
      captionReview.current?.scrollIntoView({ block: "nearest" });
    });
  };
  const openOutput = (target: "export" | "style", savedOnly = false) => {
    setCaptionDecision(undefined);
    if (hasAdjustments) return reviewDrafts();
    if (speechDraft && !savedOnly) return setCaptionDecision(target);
    if (target === "export") setExportOpen(true);
    else setStyleDialog({ scope: sectionsRunKey });
  };
  const previewAsset = useMemo(() => {
    const assetId = selectedClip?.assetId ?? project?.activeAssetId;
    return workspace.assets.find(asset => asset.id === assetId);
  }, [project?.activeAssetId, selectedClip?.assetId, workspace.assets]);
  const pendingAsset = useMemo(() => {
    const assetId = searchParams.get("asset");
    return assetId
      ? (workspace.assets.find(asset => asset.id === assetId) ?? null)
      : null;
  }, [searchParams, workspace.assets]);
  const [durationSource, setDurationSource] = useState<number | undefined>(
    undefined
  );
  if (durationSource !== project?.duration) {
    setDurationSource(project?.duration);
    setDurationDraft(null);
  }
  const seekTimeline = useCallback(
    (nextTime: number, until?: number) => {
      const duration = project?.duration ?? 0;
      const boundedTime = clamp(nextTime, 0, duration);
      playbackClock.seek(boundedTime, until);
      setPreviewSeekVersion(version => version + 1);
      setPlayhead(boundedTime);
    },
    [playbackClock, project?.duration]
  );

  const selectProject = (item: EditProject) => {
    setPlaying(false);
    setSelectedProjectId(item.id);
    if (!autoEditing) setAutoEditProjectId(item.id);
    setDurationDraft(null);
    setPendingTitle(null);
    setPlayhead(item.playhead);
    setSelectedClipId(null);
    setExtraSelection([]);
  };

  const openProject = (item: EditProject) => {
    playbackClock.stop();
    playbackClock.setDuration(item.duration);
    playbackClock.seek(item.playhead);
    stopLocalSpeech();
    selectProject(item);
  };

  // Returning from the progress strip must reopen this same project after
  // a refresh. Don't carry an earlier project's panel or action parameters.
  const openSavedProject = (item: EditProject) => {
    openProject(item);
    setSearchParams({ project: item.id }, { replace: true });
  };

  // Resolve a link when its project arrives. A workspace save or a different
  // panel on the same project must not reinitialize an editable draft.
  const routeId = requestedProject?.id;
  const styles = routeId && searchParams.get("panel") === "styles"
    ? JSON.stringify([routeId, styleDestination]) : undefined;
  const optimize = requestedProject?.analyzerOptimization && searchParams.get("optimize") === "1"
    ? routeId : undefined;
  if (openedRoute.id !== routeId || openedRoute.styles !== styles ||
      openedRoute.optimize !== optimize) {
    const showStyles = !!styles && openedRoute.styles !== styles;
    const showOptimize = !!optimize && openedRoute.optimize !== optimize;
    const switched = !!requestedProject && selectedProjectId !== routeId &&
      (openedRoute.id !== routeId || showStyles || showOptimize);
    setOpenedRoute({ id: routeId, styles, optimize, switched });
    if (switched && requestedProject) selectProject(requestedProject);
    if (showStyles) {
      setMediaHidden(false);
      setStylesOpen(true);
    }
    if (showOptimize) setAutoEditOpen(true);
  }
  // The playback layout effect already moves the clock on a project change.
  // Explicit opens stop the old work immediately and can start the next
  // import before React commits. Only cancel here for a route-driven switch.
  useLayoutEffect(() => {
    if (openedRoute.switched) stopLocalSpeech();
  }, [openedRoute, stopLocalSpeech]);

  async function openShortForEditing(short: EditProject, autoEdit: boolean) {
    if (busyAction || shortPreparation.current) return;
    if (!autoEdit) {
      openProject(short);
      setSearchParams({ project: short.id });
      return;
    }
    const job = new AbortController();
    shortPreparation.current = job;
    setBusyAction("prepare-short");
    setLocalError(null);
    try {
      const result = await prepareShortAutoEdit({
        short,
        getWorkspaceSnapshot,
        updateWorkspace,
        signal: job.signal,
      });
      job.signal.throwIfAborted();
      openProject(result);
      setSearchParams({ project: result.id });
      setAutoEditProjectId(result.id);
      setAutoEditRetryActivity(undefined);
      setAutoEditOpen(true);
    } catch (error) {
      if (!job.signal.aborted) {
        setLocalError(ui(error instanceof Error ? error.message : "Could not load the video."));
      }
    } finally {
      if (shortPreparation.current === job) {
        shortPreparation.current = null;
        setBusyAction(current => current === "prepare-short" ? null : current);
      }
    }
  }
  const preparingShort = busyAction === "prepare-short" && (
    <div role="status" className="mb-3 flex items-center gap-2 rounded-lg border border-border p-3 text-sm">
      <Loader2 className="h-4 w-4 animate-spin" />
      {ui("Preparing the selected short…")}
      <button type="button" className="ml-auto text-primary" onClick={() => shortPreparation.current?.abort()}>
        {ui("Stop")}
      </button>
    </div>
  );

  useEffect(() => {
    if (styles && !loading)
      document.getElementById("saved-editor-styles")?.scrollIntoView({ block: "nearest" });
  }, [styles, loading]);

  useEffect(() => {
    if (!recentlyAddedAssetId) return;
    const timer = window.setTimeout(() => setRecentlyAddedAssetId(null), 1_800);
    return () => window.clearTimeout(timer);
  }, [recentlyAddedAssetId]);

  useEffect(() => {
    if (!playing || !playbackProjectId) return;
    playbackClock.start();
    return () => playbackClock.stop();
  }, [playing, playbackProjectId, playbackClock]);

  const toggleTimelinePlayback = async () => {
    if (playing) {
      playbackClock.pause();
      setPlaying(false);
      return;
    }
    if (playhead >= (project?.duration ?? 0)) seekTimeline(0);
    setPlaying(true);
  };

  const duplicateProject = async (sourceId: string, layout?: TwoViewRequest) => {
    if (busyAction || saving || canRetrySave || projectCopy.current) return;
    const view = new AbortController();
    projectCopy.current = view;
    setBusyAction("duplicate-project");
    setLocalError(null);
    try {
      const copy = await duplicateSavedProject({
        sourceId,
        owner: sectionsOwner,
        brand: sectionsBrand,
        layout,
        copyTitle: name => layout
          ? ui("Two-view copy") + " · " + name
          : ui("Copy of {{name}}", { name }),
        getWorkspaceSnapshot,
        updateWorkspace,
      });
      if (view.signal.aborted) return;
      openProject(copy);
      setSearchParams({ project: copy.id });
    } catch (error) {
      if (!view.signal.aborted) {
        setLocalError(
          error instanceof ProjectCopyError
            ? ui(error.message)
            : ui("Copy not confirmed. Check Projects before trying again.")
        );
      }
    } finally {
      if (projectCopy.current === view) {
        projectCopy.current = null;
        setBusyAction(null);
      }
    }
  };

  const createProject = async (
    template: string,
    media: readonly (Asset | File)[] = []
  ) => {
    const now = new Date().toISOString();
    const title =
      template === "blank"
        ? "Untitled short"
        : (PROJECT_TEMPLATES.find(item => item.template === template)?.name ??
          "Untitled short");
    const base: EditProject = {
      id: createId("project"),
      title,
      template,
      status: "editing",
      platform: "tiktok",
      aspectRatio: "9:16",
      duration: 15,
      playhead: 0,
      createdAt: now,
      updatedAt: now,
      clips: [],
      transcript: [],
      proposedChanges: [],
      qualitySignals: [],
      revisions: [],
    };
    setBusyAction("create");
    setLocalError(null);
    const view = media.length
      ? (mediaAdditionView.current ??= new AbortController())
      : undefined;
    try {
      const sequence = bundledSequences.find(item => item.id === template);
      const imported = new Map<string, Asset>();
      const owner = workspace.profile.email.toLowerCase();
      const brand = selectedBrand(owner);
      const measurements = view && !sequence
        ? await measureNewProjectMedia(media, template, searchParams, view.signal)
        : undefined;
      if (view?.signal.aborted) return null;
      if (measurements?.aspectRatio) base.aspectRatio = measurements.aspectRatio;
      if (sequence) {
        const scope = await captureUploadRequestScope();
        for (const id of new Set(sequence.clips.map(clip => clip.catalogId))) {
          await verifyUploadRequestScope(scope);
          imported.set(
            id,
            await resolveSharedCatalogAsset(id, workspace.assets)
          );
        }
        await verifyUploadRequestScope(scope);
      }
      const initial = sequence
        ? instantiateBundledSequence(base, sequence, imported)
        : base;
      const nextProject = {
        ...initial,
        revisions: [snapshotProject(initial, "Project created")],
        revisionIndex: 0,
      };
      const [first] = media;
      if (view && !sequence && template === "blank" && media.length === 1 && "kind" in first) {
        const measured = measurements?.metadata.get(first);
        const duration = await resolveMediaDuration({ ...first, ...measured });
        if (view.signal.aborted) return null;
        const fresh = await refreshProjectList(view.signal, "library-import");
        if (view.signal.aborted) return null;
        const changed = () => new Error(ui("The destination workspace changed. Start the import again."));
        if (!fresh || fresh.profile.email.toLowerCase() !== owner || selectedBrand(owner) !== brand)
          throw changed();
        const staged = stageLibraryProject(
          fresh, nextProject, first, { ...measured, duration }, createId, snapshotProject
        );
        if (!staged) throw changed();
        const saved = await updateWorkspace(current => {
          if (current !== fresh || selectedBrand(owner) !== brand || view.signal.aborted)
            throw changed();
          return staged.next;
        }, (current, cause) =>
          cause instanceof PlatformApiError && cause.status === 409
            ? staged.undoConflict(current) : current
        );
        if (view.signal.aborted) return null;
        const accepted = saved.projects.find(p => p.id === nextProject.id);
        if (!accepted?.clips.some(c => c.assetId === first.id) ||
            getWorkspaceSnapshot().profile.email.toLowerCase() !== owner ||
            selectedBrand(owner) !== brand)
          throw changed();
        openProject(accepted);
        setRecentlyAddedAssetId(first.id);
        clearPendingAsset();
        setBusyAction("library-handoff");
        await saveSpeechForInsertedAsset(saved, staged.asset, accepted.id, owner, brand);
        return { id: accepted.id, metadata: measurements?.metadata };
      }
      const importedAssets = [...imported.values()];
      await updateWorkspace(current => {
        if (
          current.profile.email.toLowerCase() !== owner ||
          selectedBrand(owner) !== brand
        )
          throw new Error(
            ui("Your account or brand changed. Reopen the intended workspace.")
          );
        return {
          ...current,
          assets: importedAssets.length
            ? [
                ...current.assets,
                ...importedAssets.filter(
                  asset =>
                    !current.assets.some(existing => existing.id === asset.id)
                ),
              ]
            : current.assets,
          projects: [nextProject, ...current.projects],
          activity: [
            {
              id: createId("event"),
              type: "project",
              label: "Project created",
              detail: nextProject.title,
              createdAt: now,
            },
            ...current.activity,
          ],
        };
      });
      openProject(nextProject);
      return { id: nextProject.id, metadata: measurements?.metadata };
    } catch (cause) {
      if (view?.signal.aborted) return null;
      setLocalError(
        cause instanceof PlatformApiError && cause.status === 409
          ? ui("A newer workspace copy exists.")
          : cause instanceof Error ? cause.message : ui("The project could not be created.")
      );
      return null;
    } finally {
      setBusyAction(null);
    }
  };

  const patchProject = async (
    patch: Partial<EditProject> | ((currentProject: EditProject) => EditProject)
  ) => {
    if (!project) return;
    const owner = workspace.profile.email.toLowerCase();
    const brand = selectedBrand(owner);
    return updateWorkspace(current => {
      if (
        current.profile.email.toLowerCase() !== owner ||
        selectedBrand(owner) !== brand
      )
        throw new Error(
          ui("Your account or brand changed. Reopen the intended workspace.")
        );
      return {
        ...current,
        projects: current.projects.map(item => {
          if (item.id !== project.id) return item;
          const next =
            typeof patch === "function" ? patch(item) : { ...item, ...patch };
          return { ...next, updatedAt: new Date().toISOString() };
        }),
      };
    });
  };

  const commitProject = async (
    label: string,
    transform: (currentProject: EditProject, currentWorkspace: WorkspaceDocument) => EditProject,
    onSubmitted?: (revision: EditRevision) => void
  ) => {
    if (!project) return;
    const owner = workspace.profile.email.toLowerCase();
    const brand = sectionsBrand;
    return updateWorkspace(current => {
      if (
        current.profile.email.toLowerCase() !== owner ||
        selectedBrand(owner) !== brand
      )
        throw new Error(
          ui("Your account or brand changed. Reopen the intended workspace.")
        );
      return {
        ...current,
        projects: current.projects.map(item => {
          if (item.id !== project.id) return item;
          const transformed = transform({
            ...item,
            clips: item.clips.map(clip => ({ ...clip })),
            transcript: item.transcript.map(segment => ({ ...segment })),
          }, current);
          const next = {
            ...transformed,
            duration:
              transformed.duration !== item.duration
                ? transformed.duration
                : transformed.clips.filter(c => !c.transitionHandle).length !==
                      item.clips.filter(c => !c.transitionHandle).length ||
                    transformed.clips
                      .filter(c => !c.transitionHandle)
                      .some(
                        (clip, index) =>
                          clip.id !==
                            item.clips.filter(c => !c.transitionHandle)[index]
                              ?.id ||
                          clip.start !==
                            item.clips.filter(c => !c.transitionHandle)[index]
                              ?.start ||
                          clip.duration !==
                            item.clips.filter(c => !c.transitionHandle)[index]
                              ?.duration
                      )
                  ? transformed.clips.length > item.clips.length &&
                    item.clips.length > 0
                    ? Math.max(
                        item.duration,
                        getProjectDuration(transformed.clips)
                      )
                    : getProjectDuration(transformed.clips)
                  : item.duration,
            updatedAt: new Date().toISOString(),
          };
          const unchanged =
            JSON.stringify({
              clips: item.clips,
              transcript: item.transcript,
              duration: item.duration,
              captionStyle: item.captionStyle,
              captionAppearance: item.captionAppearance,
              aspectRatio: item.aspectRatio,
              frameRate: item.frameRate,
              trackSettings: item.trackSettings,
              storyBeats: item.storyBeats,
              sourceSpeech: item.sourceSpeech,
              transcriptProvenance: item.transcriptProvenance,
            }) ===
            JSON.stringify({
              clips: next.clips,
              transcript: next.transcript,
              duration: next.duration,
              captionStyle: next.captionStyle,
              captionAppearance: next.captionAppearance,
              aspectRatio: next.aspectRatio,
              frameRate: next.frameRate,
              trackSettings: next.trackSettings,
              storyBeats: next.storyBeats,
              sourceSpeech: next.sourceSpeech,
              transcriptProvenance: next.transcriptProvenance,
            });
          if (unchanged) return item;
          const revision = snapshotProject(next, label);
          onSubmitted?.(revision);
          return {
            ...next,
            ...appendEditorRevisions(
              item,
              [revision],
              snapshotProject(item, "Project opened")
            ),
          };
        }),
      };
    });
  };

  const findStorySections = async () => {
    if (
      !project ||
      sectionsLock.current ||
      autoEditing ||
      reelBusy ||
      activeEditorProjects.has(sectionsRunKey)
    )
      return;
    const projectId = project.id;
    const controller = new AbortController();
    const signal = controller.signal;
    const destination = {
      ownerEmail: sectionsOwner,
      brandId: sectionsBrand,
      projectId,
    };
    const checkpoint = (current = getWorkspaceSnapshot()) => {
      assertAutonomousRunCurrent(
        destination,
        {
          ownerEmail: current.profile.email.toLowerCase(),
          brandId: selectedBrand(current.profile.email.toLowerCase()),
          projectId,
          projectExists: current.projects.some(p => p.id === projectId),
        },
        signal
      );
    };
    const latest = () => {
      const current = getWorkspaceSnapshot();
      checkpoint(current);
      return current.projects.find(p => p.id === projectId)!;
    };
    sectionsController.current = controller;
    sectionsLock.current = true;
    activeEditorProjects.add(sectionsRunKey);
    setFindingSections(true);
    setLocalError(null);
    try {
      const scope = await captureUploadRequestScope();
      checkpoint();
      assertAutonomousRunCurrent(
        destination,
        { ...scope, projectId, projectExists: true },
        signal
      );
      if (!buildStoryBeatEvidence(latest()).length) {
        const mainClips = latest().clips.filter(isPrimaryFootage);
        const ids = [...new Set(mainClips.map(c => c.assetId).filter(Boolean))];
        const assets = getWorkspaceSnapshot().assets.filter(
          a => ids.includes(a.id) && a.kind === "video"
        );
        if (!assets.length)
          throw new Error(
            ui("Add source video or a transcript to find story sections.")
          );
        if (assets.length > 19)
          throw new Error(
            ui(
              "This timeline needs more source analysis than one request allows. Analyze the main footage first, then find sections."
            )
          );
        const { analyzeMedia } = await import("@/lib/analyze-media");
        for (const asset of assets) {
          checkpoint();
          const saved = findSavedAutonomousReview(
            asset,
            project.platform,
            getWorkspaceSnapshot().analyzerReports,
            false,
            getUiLocale(),
            scope
          );
          if (saved?.sourceAnalysis)
            await assertReviewRevision(asset, saved.sourceAnalysis, scope, signal, checkpoint);
          if (
            (!saved ||
              !normalizeSourceObservations(saved.insights, asset.duration)
                .length) &&
            (saved ||
              latest().sourceReviews?.some(
                review => review.assetId === asset.id
              ))
          )
            throw new Error(
              ui(
                "Analyze the source video again to refresh its observations before finding sections."
              )
            );
          const result =
            saved ??
            (await analyzeMedia(
              asset,
              project.platform,
              "Identify the actual hook, main explanation, proof and payoff with measured source timestamps. Describe speech and visual content accurately; these observations will locate reference markers, not change the edit.",
              undefined,
              signal,
              scope
            ));
          checkpoint();
          await updateWorkspace(w => {
            checkpoint(w);
            return {
              ...w,
              projects: w.projects.map(p =>
                p.id !== projectId
                  ? p
                  : {
                      ...p,
                      sourceReviews: [
                        ...(p.sourceReviews ?? []).filter(
                          r => r.assetId !== asset.id
                        ),
                        sourceReviewFacts({
                          assetId: asset.id,
                          reviewedAt:
                            saved?.savedAt ?? new Date().toISOString(),
                          summary: result.summary,
                          ...normalizeReview(result.review, asset.duration),
                          observations: normalizeSourceObservations(
                            result.insights,
                            asset.duration
                          ),
                          moments: [],
                        }),
                      ],
                    }
              ),
            };
          });
        }
      }
      checkpoint();
      const response = await platformApi.findStorySections(
        projectId,
        crypto.randomUUID(),
        { scope, signal }
      );
      checkpoint();
      const markerAction = response.actions.find(a => a.kind === "story-beats");
      if (!markerAction || markerAction.kind !== "story-beats")
        throw new Error(
          ui("No reliable story sections were found in this footage.")
        );
      await commitProject("Story sections found", p => {
        checkpoint();
        if (
          !storyBeatsAreCurrent(markerAction.beats, buildStoryBeatEvidence(p))
        )
          throw new Error(
            ui(
              "The footage changed while sections were being found. Refresh sections for the current edit."
            )
          );
        return { ...p, storyBeats: markerAction.beats };
      });
    } catch (cause) {
      if (!signal.aborted && sectionsController.current === controller)
        setLocalError(
          cause instanceof Error
            ? cause.message
            : "Could not find sections. Try again."
        );
    } finally {
      activeEditorProjects.delete(sectionsRunKey);
      if (sectionsController.current === controller) {
        sectionsController.current = null;
        sectionsLock.current = false;
        setFindingSections(false);
      }
    }
  };

  const saveProjectChange = async <Result,>(
    action: () => Promise<Result>,
    fallback: string
  ): Promise<Result | undefined> => {
    setLocalError(null);
    try {
      return await action();
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : fallback);
      return undefined;
    }
  };

  const addAssetToTimeline = async (
    asset: Asset,
    targetProjectId: string,
    activityLabel: string,
    insertAt?: number,
    destination?: TimelineLane,
    view = mediaAdditionView.current ??= new AbortController()
  ) => {
    const owner = workspace.profile.email.toLowerCase();
    const brand = selectedBrand(owner);
    asset = { ...asset, duration: await resolveMediaDuration(asset) };
    const added = await updateWorkspace(current => {
      if (
        current.profile.email.toLowerCase() !== owner ||
        selectedBrand(owner) !== brand
      )
        throw new Error(
          ui("Your account or brand changed. Reopen the intended workspace.")
        );
      const target = current.projects.find(item => item.id === targetProjectId);
      if (!target) throw new Error(ui("The project is no longer available."));
      const timelineEnd = target.clips.reduce(
        (latest, clip) => Math.max(latest, clip.start + clip.duration),
        0
      );
      const start = Math.max(0, insertAt ?? timelineEnd);
      const clip = placeLibraryAsset(
        target,
        asset,
        createId("clip"),
        start,
        destination
      );
      const clips = [...target.clips, clip];
      const updatedProject = {
        ...target,
        clips,
        activeAssetId: asset.id,
        duration: target.clips.length
          ? Math.max(target.duration, getProjectDuration(clips))
          : getProjectDuration(clips),
        updatedAt: new Date().toISOString(),
      };
      const history = appendEditorRevisions(
        target,
        [snapshotProject(updatedProject, `Added ${asset.name}`)],
        snapshotProject(target, "Project opened")
      );
      setSelectedClipId(null);
      setExtraSelection([]);

      return {
        ...current,
        assets: current.assets.some(item => item.id === asset.id)
          ? current.assets.map(item => (item.id === asset.id ? asset : item))
          : [asset, ...current.assets],
        projects: current.projects.map(item =>
          item.id === targetProjectId ? { ...updatedProject, ...history } : item
        ),
        activity: [
          {
            id: createId("event"),
            type: "project" as const,
            label: activityLabel,
            detail: asset.name,
            createdAt: new Date().toISOString(),
          },
          ...current.activity,
        ],
      };
    });
    await saveSpeechForInsertedAsset(added, asset, targetProjectId, owner, brand, view);
  };

  const saveSpeechForInsertedAsset = async (
    added: WorkspaceDocument,
    asset: Asset,
    targetProjectId: string,
    owner: string,
    brand: string,
    view = mediaAdditionView.current ??= new AbortController()
  ) => {
    const target = added.projects.find(item => item.id === targetProjectId);
    if (!target || view.signal.aborted) return;
    const controller = new AbortController();
    insertionSpeech.current = {
      runKey: editorRunKey(owner, brand, targetProjectId), assetId: asset.id, controller,
    };
    const signal = AbortSignal.any([controller.signal, view.signal]);
    try {
      const speech = await speechForAddedMedia(asset, target, added.projects, async () => {
        signal.throwIfAborted();
        const scope = await captureUploadRequestScope();
        if (scope.ownerEmail !== owner || scope.brandId !== brand)
          throw new Error(ui("The destination workspace changed. Start the import again."));
        signal.throwIfAborted();
        localSpeechController.current = controller;
        setBusyAction("local-speech");
        const { transcribeMediaLocally } = await import("@/lib/local-transcription");
        const result = await transcribeMediaLocally(asset, undefined, targetProjectId, undefined, signal, scope);
        await verifyUploadRequestScope(scope);
        return result;
      });
      if (!speech) return;
      signal.throwIfAborted();
      await updateWorkspace(current => {
        signal.throwIfAborted();
        if (current.profile.email.toLowerCase() !== owner || selectedBrand(owner) !== brand)
          throw new Error(ui("The destination workspace changed. Start the import again."));
        const project = current.projects.find(item => item.id === targetProjectId);
        if (!project?.clips.some(clip => clip.assetId === asset.id) ||
            project.sourceSpeech?.some(record => record.assetId === asset.id))
          return current;
        return { ...current, projects: current.projects.map(item => item.id === project.id ? {
          ...item, sourceSpeech: [...(item.sourceSpeech ?? []), speech],
        } : item) };
      });
    } catch (error) {
      if (!signal.aborted)
        setLocalError(error instanceof PlatformApiError && error.status === 409
          ? ui("A newer workspace copy exists.")
          : error instanceof Error ? error.message : "Local transcription failed. Your media is saved.");
    } finally {
      if (insertionSpeech.current?.controller === controller) insertionSpeech.current = null;
      if (localSpeechController.current === controller) localSpeechController.current = null;
    }
  };

  const dropLibraryAsset = async (
    asset: Asset,
    time: number,
    lane: TimelineLane
  ) => {
    if (!project || busyAction) return;
    const requiredLane = asset.kind === "audio" ? "audio" : "video";
    if (lane.kind !== requiredLane) {
      setLocalError(
        `Drop ${asset.kind === "audio" ? "audio" : "video or images"} on a ${requiredLane === "audio" ? "Audio" : "Video"} lane.`
      );
      return;
    }
    setBusyAction(`library-${asset.id}`);
    try {
      await addAssetToTimeline(
        asset,
        project.id,
        "Library media added",
        time,
        lane
      );
      seekTimeline(time);
    } catch (cause) {
      setLocalError(
        cause instanceof Error ? cause.message : "The file could not be added."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const moveTimelineClip = async (
    clip: TimelineClip,
    time: number,
    destination: TimelineLane
  ) => {
    if (clip.locked) return;
    const kind = clipLaneKind(clip);
    if (destination.kind !== kind) {
      setLocalError(
        `Move this clip to a ${kind === "video" ? "Video" : kind} lane.`
      );
      return;
    }
    await saveProjectChange(
      () =>
        commitProject("Clip moved", current => {
          const movingIds = expandLinkedSelection(
            current,
            selectedIds.includes(clip.id) ? selectedIds : [clip.id],
            { groups: selectGroups, links: true }
          );
          return moveClipGroup(
            current,
            movingIds,
            clip.id,
            time,
            destination.number
          );
        }),
      "The clip could not be moved."
    );
    setSelectedClipId(clip.id);
    setExtraSelection(
      selectedIds.includes(clip.id)
        ? selectedIds.filter(id => id !== clip.id)
        : []
    );
    seekTimeline(time);
  };

  const clearPendingAsset = () => {
    if (busyAction === "create") stopLocalSpeech();
    const next = new URLSearchParams(searchParams);
    next.delete("asset");
    setSearchParams(next, { replace: true });
  };

  const addPendingAssetToProject = async (target: EditProject) => {
    if (!pendingAsset) return;
    openProject(target);
    setBusyAction("library-handoff");
    setLocalError(null);
    try {
      await addAssetToTimeline(
        pendingAsset,
        target.id,
        "Library media added",
        target.playhead
      );
      setRecentlyAddedAssetId(pendingAsset.id);
      clearPendingAsset();
    } catch (cause) {
      setLocalError(
        cause instanceof Error
          ? cause.message
          : "The library asset could not be added."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const createProjectWithPendingAsset = async () => {
    if (!pendingAsset || busyAction || saving || canRetrySave || libraryInsertLock.current) return;
    libraryInsertLock.current = true;
    try {
      await createProject("blank", [pendingAsset]);
    } finally {
      libraryInsertLock.current = false;
    }
  };

  const addLibraryAssetAtPlayhead = async (
    asset: Asset,
    position: "playhead" | "end" = "playhead"
  ) => {
    if (!project || libraryInsertLock.current)
      throw new Error(ui("An insertion is already in progress."));
    libraryInsertLock.current = true;
    setBusyAction(`library-${asset.id}`);
    setLocalError(null);
    try {
      await addAssetToTimeline(
        asset,
        project.id,
        "Library media added",
        position === "end" ? undefined : playhead
      );
      setRecentlyAddedAssetId(asset.id);
    } catch (cause) {
      setLocalError(
        cause instanceof Error
          ? cause.message
          : "The library asset could not be added."
      );
      throw cause;
    } finally {
      libraryInsertLock.current = false;
      setBusyAction(null);
    }
  };

  const addUploadedFiles = async (
    files: File[],
    targetProjectId?: string | null,
    insertAt?: number,
    destination?: TimelineLane
  ) => {
    let projectId = targetProjectId ?? selectedProjectId;
    let metadata: ImportMeasurements["metadata"] | undefined;
    if (!projectId) {
      const created = await createProject("blank", files);
      projectId = created?.id ?? null;
      metadata = created?.metadata;
    }
    if (!projectId) return;

    const view = mediaAdditionView.current ??= new AbortController();
    setLocalError(null);
    try {
      for (const file of files) {
        setBusyAction("upload");
        const measured = metadata?.get(file);
        const detectedDuration = measured?.duration ?? await readMediaDuration(file);
        const kind = getAssetKind(file);
        const uploaded = await platformApi.uploadAsset(
          file,
          kind,
          setUploadProgress
        );
        const asset = {
          ...uploaded,
          ...measured,
          duration: uploaded.duration ?? detectedDuration,
        };

        await addAssetToTimeline(
          asset,
          projectId,
          "Media uploaded and added",
          insertAt,
          destination,
          view
        );
      }
    } catch (cause) {
      setLocalError(
        cause instanceof Error
          ? cause.message
          : "The media could not be uploaded."
      );
    } finally {
      setUploadProgress(null);
      setBusyAction(null);
    }
  };

  const handleFileInput = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    acceptMediaFiles(files);
  };

  const acceptMediaFiles = (files: File[]) => {
    const selection = validateFileSelection(files, {
      text: ui,
      multiple: true,
      purpose: "media",
    });
    if (selection.error) {
      setLocalError(selection.error);
      return;
    }
    setLocalError(null);
    void addUploadedFiles(selection.files);
  };

  const newEditDrop = useFileDropZone({
    disabled: Boolean(busyAction),
    onFiles: acceptMediaFiles,
  });
  const previewDrop = useFileDropZone({
    disabled: Boolean(busyAction),
    onFiles: acceptMediaFiles,
  });
  const timelineDrop = useFileDropZone({
    disabled: Boolean(busyAction),
    onFiles: acceptMediaFiles,
  });

  const applyClipDraft = async () => {
    const row = adjustments.selected;
    if (!row || !clipDraft || !selectedClip || selectedClip.locked) return;
    await saveProjectChange(
      () =>
        commitProject("Clip adjusted", current => {
          const live = current.clips.find(clip => clip.id === clipDraft.id);
          if (!live || live.locked || !matchesAdjustment(row, current))
            throw new Error(ui("Your edit changed. Please try again with the current timeline."));
          return replaceTimelineClip(
            current,
            clipDraft.id,
            normalizeClipTiming(
              {
                ...clipDraft,
                muted: live.muted,
                ...(selectedClip.graphic
                  ? {
                      graphicDuration:
                        selectedClip.graphicDuration ?? selectedClip.outPoint,
                    }
                  : {}),
              },
              previewAsset,
              current.duration
            ),
            workspace.assets
          );
        }, revision => adjustments.submit(row, revision)),
      "Clip timing could not be saved."
    );
  };

  const splitSelectedClip = async () => {
    if (!selectedClips.length || selectionLocked) return;
    let ids: string[] = [];
    const saved = await saveProjectChange(
      () =>
        commitProject("Selection split", current => {
          const result = splitClipGroup(current, selectedIds, playhead, () =>
            createId("clip")
          );
          ids = result.ids;
          return result.project;
        }),
      "The clip could not be split."
    );
    if (!saved) return;
    setSelectedClipId(ids[0]);
    setExtraSelection(ids.slice(1));
    setLocalError(null);
  };

  const duplicateSelectedClip = async () => {
    if (!selectedClips.length) return;
    let ids: string[] = [];
    const saved = await saveProjectChange(
      () =>
        commitProject("Clips duplicated", current => {
          const result = pasteClipGroup(
            current,
            selectedClips,
            Math.max(...selectedClips.map(c => c.start + c.duration)),
            () => createId("clip")
          );
          ids = result.ids;
          return result.project;
        }),
      "The selection could not be duplicated."
    );
    if (saved) {
      setSelectedClipId(ids[0]);
      setExtraSelection(ids.slice(1));
    }
  };

  const deleteSelectedClip = async () => {
    if (!selectedClips.length || selectionLocked) return;
    const saved = await saveProjectChange(
      () =>
        commitProject("Selection deleted", current => ({
          ...deleteClipGroup(current, selectedIds),
          activeAssetId:
            current.activeAssetId === selectedClip?.assetId
              ? current.clips.find(
                  clip => !selectedIds.includes(clip.id) && clip.assetId
                )?.assetId
              : current.activeAssetId,
        })),
      "The clip could not be deleted."
    );
    if (!saved) return;
    setSelectedClipId(null);
    setExtraSelection([]);
  };

  const rippleDeleteSelected = async () => {
    if (!selectedClips.length || selectionLocked) return;
    const saved = await saveProjectChange(
      () =>
        commitProject("Ripple deleted selected time across all tracks", p =>
          rippleDeleteSelection(p, selectedIds)
        ),
      "The selected time could not be removed."
    );
    if (saved) {
      setSelectedClipId(null);
      setExtraSelection([]);
    }
  };
  const nudgeSelection = async (delta: number) => {
    if (!selectedClip || selectionLocked) return;
    await saveProjectChange(
      () =>
        commitProject("Nudged selection", p => {
          const anchor = p.clips.find(c => c.id === selectedClip.id);
          if (!anchor) throw new Error(ui("Select a clip to nudge."));
          return moveClipGroup(
            p,
            selectedIds,
            anchor.id,
            anchor.start + delta,
            clipLaneNumber(anchor)
          );
        }),
      "Could not nudge the selection."
    );
  };
  const toggleClipProperty = async (property: "locked" | "muted") => {
    if (!selectedClip || (property === "muted" && selectedClip.locked)) return;
    await saveProjectChange(
      () =>
        commitProject(
          property === "locked"
            ? selectedClip.locked
              ? "Clip unlocked"
              : "Clip locked"
            : selectedClip.muted
              ? "Clip unmuted"
              : "Clip muted",
          current => ({
            ...current,
            clips: current.clips.map(clip =>
              clip.id === selectedClip.id
                ? { ...clip, [property]: !clip[property] }
                : clip
            ),
          })
        ),
      "The clip setting could not be saved."
    );
  };

  const undo = async () => {
    if (!project || revisionCursor <= 0) return;
    const nextCursor = revisionCursor - 1;
    const revision = project.revisions[nextCursor];
    if (!revision) return;
    const saved = await saveProjectChange(
      () => patchProject(current => restoreEditorRevision(current, nextCursor)),
      "Undo could not be saved."
    );
    if (!saved) return;
    const restoredClip =
      revision.clips.find(clip => clip.id === selectedClipId) ??
      revision.clips[0];
    setSelectedClipId(restoredClip?.id ?? null);
    setExtraSelection([]);
  };

  const redo = async () => {
    if (!project || revisionCursor >= project.revisions.length - 1) return;
    const nextCursor = revisionCursor + 1;
    const revision = project.revisions[nextCursor];
    if (!revision) return;
    const saved = await saveProjectChange(
      () => patchProject(current => restoreEditorRevision(current, nextCursor)),
      "Redo could not be saved."
    );
    if (!saved) return;
    const restoredClip =
      revision.clips.find(clip => clip.id === selectedClipId) ??
      revision.clips[0];
    setSelectedClipId(restoredClip?.id ?? null);
    setExtraSelection([]);
  };

  const pasteClip = async () => {
    const copied = clipboardRef.current;
    if (!copied.length || !project) return;
    let ids: string[] = [];
    const saved = await saveProjectChange(
      () =>
        commitProject("Clips pasted", current => {
          const result = pasteClipGroup(
            current,
            copied,
            playhead,
            () => createId("clip"),
            clipboardTranscript.current
          );
          ids = result.ids;
          return result.project;
        }),
      "The selection could not be pasted."
    );
    if (saved) {
      setSelectedClipId(ids[0]);
      setExtraSelection(ids.slice(1));
    }
  };

  const openLibrary = () => {
    setMediaHidden(false);
    setLeftTool("library");
    requestAnimationFrame(() =>
      document
        .getElementById("editor-media-panel")
        ?.scrollIntoView({ block: "center", behavior: "smooth" })
    );
  };
  const detachSelectedAudio = async () => {
    if (!selectedClip) return;
    await saveProjectChange(
      () =>
        commitProject("Detached source audio", p =>
          detachClipAudio(
            p,
            selectedClip.id,
            workspace.assets,
            createId("audio")
          )
        ),
      "Could not detach audio."
    );
  };
  const trimAtPlayhead = async (side: "start" | "end") => {
    if (
      !selectedClip ||
      selectedClip.locked ||
      playhead <= selectedClip.start ||
      playhead >= selectedClip.start + selectedClip.duration
    )
      return;
    const edited = trimTimelineClip(selectedClip, side, playhead);
    await saveProjectChange(
      () =>
        commitProject("Trimmed to playhead", p =>
          replaceTimelineClip(p, selectedClip.id, edited, workspace.assets)
        ),
      "Could not trim clip."
    );
  };
  const editMembership = async (
    kind: "group" | "ungroup" | "link" | "unlink"
  ) => {
    if (!selectedIds.length || selectionLocked) return;
    await saveProjectChange(
      () =>
        commitProject(`${kind} selection`, p =>
          kind === "group"
            ? groupClips(p, selectedIds, () => createId("group"))
            : kind === "ungroup"
              ? ungroupClips(p, selectedIds)
              : kind === "link"
                ? linkClips(p, selectedIds, () => createId("link"))
                : unlinkClips(p, selectedIds)
        ),
      "Could not change this selection’s group or link."
    );
  };
  const applySavedStyle = async (style: EditorSavedStyle) => {
    if (style.type === "look" && !selectedClip)
      throw new Error(ui("Select a video or image to apply this look."));
    await commitProject(`Applied saved style: ${style.name}`, p => {
      if (style.type === "captions")
        return {
          ...p,
          captionStyle: style.captionStyle,
          captionAppearance: structuredClone(style.captionAppearance),
        };
      if (style.type === "look") {
        const clip = p.clips.find(c => c.id === selectedClip?.id);
        if (
          !clip ||
          clip.graphic ||
          !clip.assetId ||
          clip.track === "audio" ||
          clip.track === "captions"
        )
          throw new Error(ui("Select a video or image to apply this look."));
        return replaceTimelineClip(
          p,
          clip.id,
          { ...clip, ...structuredClone(style.settings) },
          workspace.assets
        );
      }
      if (playhead >= p.duration)
        throw new Error(
          ui(
            "Move the playhead inside the edit before inserting a saved graphic."
          )
        );
      const id = createId("saved-graphic");
      const next = applyEditOperation(p, {
        id,
        type: "graphic",
        label: style.graphic.text || style.name,
        reason: "Applied saved editable graphic",
        start: playhead,
        end: Math.min(p.duration, playhead + style.graphicDuration),
        confidence: 1,
        intensity: "balanced",
        targetClipIds: [],
        status: "proposed",
        parameters: { graphic: structuredClone(style.graphic) },
      });
      return {
        ...next,
        clips: next.clips.map(c =>
          c.id === id ? { ...c, graphicDuration: style.graphicDuration } : c
        ),
      };
    });
  };
  useEffect(() => {
    const handleKeyboard = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (
        !project ||
        exportOpen ||
        target?.closest(
          "input:not([type='range']):not([type='checkbox']):not([type='button']), textarea, select, [contenteditable]:not([contenteditable='false']), [role='textbox'], [role='combobox'], dialog[open], [role='dialog'], [role='listbox'], [role='menu']"
        )
      )
        return;
      // Composer actions have their own keyboard focus. A target removal
      // must not start playback or delete the selected timeline clips.
      if (target?.closest("[data-chat-composer] button[type='button']") &&
        (event.code === "Space" || event.key === " " || event.key === "Enter" ||
          event.key === "Backspace" || event.key === "Delete")) return;
      // Space here belongs to the held picture button, not the global player.
      if (
        target?.closest("[data-shot-peek]") &&
        (event.key === " " || event.key === "Enter" ||
          (event.key === "Escape" && target.closest('[aria-pressed="true"]')))
      ) return;
      if (previewExpanded && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setPreviewExpanded(false);
        return;
      }
      const actionId = matchEditorKeybinding(event, keybindings);
      if (!actionId) return;
      if (
        ["copy", "cut"].includes(actionId) &&
        window.getSelection()?.toString()
      )
        return;
      if (
        target?.closest("input[type=range]") &&
        !["play", "undo", "redo"].includes(actionId)
      )
        return;
      const needsClip: EditorActionId[] = [
        "copy",
        "cut",
        "duplicate",
        "delete",
        "rippleDelete",
        "nudgeLeft",
        "nudgeRight",
        "nudgeSecondLeft",
        "nudgeSecondRight",
        "split",
        "detachAudio",
        "mute",
        "lock",
        "trimStart",
        "trimEnd",
        "group",
        "ungroup",
        "link",
        "unlink",
      ];
      if (needsClip.includes(actionId) && !selectedClip) return;
      if (actionId === "paste" && !clipboardRef.current.length) return;
      const copySelection = () => {
        clipboardRef.current = structuredClone(
          selectedClips
            .filter(c => !c.transitionHandle)
            .map(c => transitionFreeClip(project, c))
        );
        clipboardTranscript.current = structuredClone(project.transcript);
      };
      const actions: Record<EditorActionId, () => void | Promise<unknown>> = {
        undo,
        redo,
        selectAll: () => {
          setSelectedClipId(
            project.clips.find(c => !c.transitionHandle)?.id ?? null
          );
          setExtraSelection(
            project.clips
              .slice(1)
              .filter(c => !c.transitionHandle)
              .map(c => c.id)
          );
        },
        copy: copySelection,
        cut: async () => {
          if (selectionLocked) return;
          copySelection();
          await deleteSelectedClip();
        },
        paste: pasteClip,
        duplicate: duplicateSelectedClip,
        delete: deleteSelectedClip,
        rippleDelete: rippleDeleteSelected,
        nudgeLeft: () => nudgeSelection(-1 / (project.frameRate ?? 30)),
        nudgeRight: () => nudgeSelection(1 / (project.frameRate ?? 30)),
        nudgeSecondLeft: () => nudgeSelection(-1),
        nudgeSecondRight: () => nudgeSelection(1),
        split: splitSelectedClip,
        detachAudio: detachSelectedAudio,
        lock: () => toggleClipProperty("locked"),
        mute: () => toggleClipProperty("muted"),
        trimStart: () => trimAtPlayhead("start"),
        trimEnd: () => trimAtPlayhead("end"),
        snapping: () => setSnapping(v => !v),
        start: () => seekTimeline(0),
        end: () => seekTimeline(project.duration),
        seekBackward: () => seekTimeline(playhead - 1),
        seekForward: () => seekTimeline(playhead + 1),
        secondBackward: () => seekTimeline(playhead - 1),
        secondForward: () => seekTimeline(playhead + 1),
        frameBackward: () =>
          seekTimeline(playhead - 1 / (project.frameRate ?? 30)),
        frameForward: () =>
          seekTimeline(playhead + 1 / (project.frameRate ?? 30)),
        play: toggleTimelinePlayback,
        zoomIn: () => setTimelineZoom(z => Math.min(1600, z * 1.25)),
        zoomOut: () => setTimelineZoom(z => Math.max(25, z / 1.25)),
        zoomFit: () => setTimelineZoom(100),
        deselect: () => {
          setSelectedClipId(null);
          setExtraSelection([]);
        },
        library: openLibrary,
        inspector: () => {
          setInspectorScope("clip");
          setInspectorOpen(true);
        },
        shortcuts: () => setShortcutsOpen(true),
        group: () => editMembership("group"),
        ungroup: () => editMembership("ungroup"),
        link: () => editMembership("link"),
        unlink: () => editMembership("unlink"),
      };
      const action = actions[actionId];
      event.preventDefault();
      // Capture before a timeline button can treat Space as a click or scroll.
      event.stopPropagation();
      if (event.code === "Space" || event.key === " ") {
        consumedSpace.current = true;
        // Space switches :focus-visible on for the last pointer-focused lane.
        // Keep keyboard focus in the editor without outlining or activating a row.
        if (document.activeElement?.closest(".editor-timeline-scroll")) {
          document
            .getElementById("editor-timeline-panel")
            ?.focus({ preventScroll: true });
        }
      }
      if (
        (event.repeat &&
          !EDITOR_KEYBOARD_ACTIONS.find(row => row.id === actionId)?.repeat) ||
        busyAction ||
        keyboardActionPending.current
      )
        return;
      keyboardActionPending.current = true;
      void Promise.resolve()
        .then(action)
        .finally(() => {
          keyboardActionPending.current = false;
        });
    };
    // A focused button activates on keyup. Consume both halves of an editor
    // Space command, even if playback caused a render between them.
    const handleKeyUp = (event: KeyboardEvent) => {
      if (
        (event.code === "Space" || event.key === " ") &&
        consumedSpace.current
      ) {
        consumedSpace.current = false;
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener("keydown", handleKeyboard, true);
    window.addEventListener("keyup", handleKeyUp, true);
    return () => {
      window.removeEventListener("keydown", handleKeyboard, true);
      window.removeEventListener("keyup", handleKeyUp, true);
    };
  });

  const saveTranscript = async () => {
    if (!project || !lines || lines.submitted) return;
    const transcript = prepareTranscriptRevision(lines.draft, project.duration, lines.base);
    if (!transcript) {
      setLocalError(ui("Correct the caption time ranges before saving."));
      return;
    }
    const conflict = ui(
      "Captions changed while you were editing. Load the saved captions before applying another revision."
    );
    if (!matchesAdjustment(lines, project)) {
      setLocalError(conflict);
      return;
    }
    // Trimming whitespace and dropping blank rows can yield the original.
    if (matchesAdjustment(lines, { ...project, transcript })) {
      adjustments.finish(lines);
      return;
    }
    await saveProjectChange(
      () => commitProject("Transcript updated", current => {
        if (!matchesAdjustment(lines, current)) throw new Error(conflict);
        if (transcript.some(segment => segment.end > current.duration))
          throw new Error(ui("Correct the caption time ranges before saving."));
        // Keep the current parent record for server-side verification of edits.
        return { ...current, transcript };
      }, revision => adjustments.submit(lines, revision)),
      "The transcript revision could not be saved."
    );
  };

  const mutateTranscript = (
    updater: (current: TranscriptSegment[]) => TranscriptSegment[]
  ) => {
    if (speechDraft) {
      setSpeechDraft(draft => draft && {
        ...draft, checked: false, lines: updater(draft.lines),
      });
      return;
    }
    setTranscriptDraft(updater);
  };

  const transcribeActiveAsset = async () => {
    if (!previewAsset || !project || localSpeechController.current) return;
    if (lines) return reviewDrafts();
    const controller = new AbortController();
    localSpeechController.current = controller;
    setBusyAction("transcribe");
    setLocalError(null);
    try {
      const { transcribeMediaLocally } =
        await import("@/lib/local-transcription");
      const { captureUploadRequestScope, verifyUploadRequestScope } =
        await import("@/lib/platform-api");
      const scope = await captureUploadRequestScope();
      controller.signal.throwIfAborted();
      // Preserve a previously completed manual transcription with no words.
      const { saved: prior, refresh } = sourceSpeechCache(project, previewAsset, workspace.projects);
      const cached = prior ?? project.sourceSpeech?.find(s => s.assetId === previewAsset.id);
      const recognize = () => transcribeMediaLocally(
        previewAsset,
        undefined,
        project.id,
        undefined,
        controller.signal,
        scope
      );
      const result = cached
        ? (refresh ? await refreshBorrowedSpeech(recognize, cached) : undefined) ?? cached
        : await recognize();
      await verifyUploadRequestScope(scope);
      controller.signal.throwIfAborted();
      const mapped = mapChatTranscript(
        project,
        previewAsset.id,
        result.segments
      );
      await commitProject("Media transcribed", current => ({
        ...current,
        transcript: mapped,
        transcriptProvenance: result.provenance,
        sourceSpeech: [
          ...(current.sourceSpeech ?? []).filter(
            s => s.assetId !== previewAsset.id
          ),
          {
            assetId: previewAsset.id,
            segments: result.segments,
            provenance: result.provenance,
            ...(result.localRecognition && { localRecognition: result.localRecognition }),
            ...("range" in result && result.range && { range: result.range }),
          },
        ],
      }));
    } catch (cause) {
      if (!controller.signal.aborted)
        setLocalError(
          cause instanceof Error
            ? ui(cause.message)
            : ui("Speech timings could not be verified for this source.")
        );
    } finally {
      localSpeechController.current = null;
      setBusyAction(null);
    }
  };

  const addTranscriptSegment = () => {
    mutateTranscript(current => [
      ...current,
      {
        id: createId("segment"),
        start: playhead,
        end: Math.min(project?.duration ?? playhead + 2, playhead + 2),
        text: "",
      },
    ]);
  };

  const persistPlayhead = () => {
    if (project) {
      void saveProjectChange(
        () => patchProject({ playhead }),
        "The playhead position could not be saved."
      );
    }
  };

  const downloadEditBrief = async (signal: AbortSignal) => {
    if (!project) return;
    // The modal owns its read lock. Never replace a running insertion task.
    setBusyAction(action => action ?? "export-brief");
    setLocalError(null);
    try {
      const owner = workspace.profile.email.toLowerCase();
      const brand = selectedBrand(owner);
      const scope = await captureUploadRequestScope();
      const payload = await currentEditBrief(
        project,
        () => {
          const current = getWorkspaceSnapshot();
          if (scope.ownerEmail !== owner || scope.brandId !== brand ||
              current.profile.email.toLowerCase() !== owner || selectedBrand(owner) !== brand) return;
          return current.projects.find(p => p.id === project.id);
        },
        () => platformApi.editBrief(project.id, { scope, signal }),
        signal
      );
      signal.throwIfAborted();
      if (!payload)
        throw new Error("Your edit changed. Please try again with the current timeline.");
      const blob = new Blob([JSON.stringify(payload.brief, null, 2)], {
        type: "application/json",
      });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = href;
      anchor.download = payload.filename;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(href), 0);
    } finally {
      setBusyAction(action => action === "export-brief" ? null : action);
    }
  };

  const runningProject = workspace.projects.find(
    p => p.id === autoEditProjectId
  );
  // Stable sibling position preserves the explicitly started run across the
  // editor/project-browser view. Leaving this route still aborts on unmount.
  const withAutoEdit = (content: React.ReactNode) => (
    <>
      {runningProject && (
        <AutonomousEditor
          key={runningProject.id}
          project={runningProject}
          selectedClipIds={runningProject.id === project?.id ? selectedIds : []}
          saveCorrection={runningProject.id === project?.id ? commitProject : undefined}
          activityHost={autoEditActivityHost}
          retryActivityId={autoEditRetryActivity}
          open={autoEditOpen && runningProject.id === selectedProjectId}
          onBusyChange={setAutoEditing}
          onReviewedTranscription={deferInsertionSpeech}
          onOpenChange={open => {
            if (!open) setAutoEditRetryActivity(undefined);
            setAutoEditOpen(open);
          }}
          onFinished={summary => {
            setAutoEditRetryActivity(undefined);
            setAutoEditSummary(summary);
            setAutoEditOpen(false);
          }}
        />
      )}
      {autoEditing &&
        runningProject &&
        selectedProjectId !== runningProject.id && (
          <section className="mb-4 rounded-xl border border-primary/25 bg-primary/5 p-3">
            <button
              type="button"
              className="text-xs font-medium text-primary"
              onClick={() => openSavedProject(runningProject)}
            >
              {runningProject.title}
            </button>
            <div
              ref={setAutoEditActivityHost}
              id={`editor-autoedit-activity-${runningProject.id}`}
            />
          </section>
        )}
      {content}
    </>
  );

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-foreground/60">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          {ui("Opening your studio")}
        </div>
      </div>
    );
  }

  if (!project) {
    return withAutoEdit(
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mono-eyebrow mb-2 text-primary">
              {ui("Editing studio")}
            </p>
            <h1 className="max-w-2xl text-3xl font-semibold sm:text-4xl">
              {ui("Start with footage. Keep control of every cut.")}
            </h1>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-foreground/60">
              {ui(
                "Build on a real timeline, then use AI for inspectable changes you can accept, reject, and undo."
              )}
            </p>
          </div>
          {workspace.projects.length > 0 && (
            <span className="text-xs text-foreground/70">
              {ui("Saved projects")} · {workspace.projects.length}
            </span>
          )}
        </div>

        {(localError || workspaceError) && (
          <div role="alert" className="mb-5 flex items-start gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-4 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{localError ?? workspaceError}</span>
          </div>
        )}

        {pendingAsset ? (
          <section className="relative mb-6 overflow-hidden rounded-2xl border border-primary/25 bg-primary/[0.06] p-5 shadow-card">
            <div className="absolute -right-8 -top-10 h-28 w-28 rounded-full bg-primary/10 blur-2xl" />
            <div className="relative flex flex-wrap items-center gap-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-card">
                {pendingAsset.kind === "image" ? (
                  <ImageIcon className="h-5 w-5" />
                ) : pendingAsset.kind === "audio" ? (
                  <Music2 className="h-5 w-5" />
                ) : (
                  <Film className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="mono-eyebrow text-primary">
                  {ui("Ready for Edit")}
                </p>
                <h2 className="mt-1 truncate font-medium">
                  {pendingAsset.name}
                </h2>
                <p className="mt-1 text-xs text-foreground/70">
                  {ui(
                    "Choose an existing project below or start a new timeline with this"
                  )}{" "}
                  {ui("file")} {ui("already placed.")}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void createProjectWithPendingAsset()}
                  disabled={Boolean(busyAction) || saving || canRetrySave}
                  className="rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-transform hover:-translate-y-0.5 disabled:opacity-45"
                >
                  {busyAction === "library-handoff"
                    ? ui("Adding…")
                    : ui("New edit with media")}
                </button>
                <button
                  type="button"
                  onClick={clearPendingAsset}
                  className="rounded-lg border border-border bg-surface px-3 py-2.5 text-sm text-foreground/70 hover:text-foreground"
                >
                  {ui("Cancel")}
                </button>
              </div>
            </div>
          </section>
        ) : null}

        <button
          type="button"
          {...newEditDrop.dropZoneProps}
          onClick={() => fileInputRef.current?.click()}
          disabled={Boolean(busyAction)}
          className={`group mb-8 flex w-full flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-12 text-center transition-all ${
            newEditDrop.isDragging
              ? "scale-[1.005] border-primary bg-primary/10 shadow-[0_0_0_4px_hsl(var(--primary)/0.12)]"
              : "border-primary/30 bg-primary/[0.035] hover:border-primary/60 hover:bg-primary/[0.06]"
          }`}
        >
          <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-card">
            {busyAction === "upload" ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Upload className="h-5 w-5" />
            )}
          </span>
          <span className="text-base font-medium">
            {newEditDrop.isDragging
              ? ui("Drop files to start the edit")
              : ui("Upload to create a project")}
          </span>
          <span className="mt-1 text-sm text-foreground/70">
            {ui("Drop files here to create a new project, or choose files.")}
          </span>
          {uploadProgress !== null && (
            <span className="mt-4 font-mono text-xs text-primary">
              {ui("Uploading")} {uploadProgress}%
            </span>
          )}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="video/*,image/*,audio/*"
          onChange={handleFileInput}
          className="hidden"
        />

        {preparingShort}
        <ProjectBrowser
          busy={Boolean(busyAction)}
          onDuplicate={pendingAsset ? undefined : duplicateProject}
          onOpenShort={openShortForEditing}
          onCreate={() => void createProject("blank")}
          onCreateSequence={id => void createProject(id)}
          onOpen={item =>
            void (pendingAsset
              ? addPendingAssetToProject(item)
              : openSavedProject(item))
          }
        />
      </div>
    );
  }

  const canvasMatch = shortCanvas(project, workspace.assets);
  const canvasContent = (
    <div className="grid gap-4">
      <label className="text-sm" htmlFor="editor-project-aspect-ratio">
        {ui("Aspect ratio")}
        <CompactSelect
          id="editor-project-aspect-ratio"
          aria-label={ui("Aspect ratio")}
          value={project.aspectRatio}
          options={[
            { value: "9:16", label: "9:16" },
            { value: "16:9", label: "16:9" },
            { value: "1:1", label: "1:1" },
          ]}
          onValueChange={value => {
            setPreviewZoom(100);
            setPreviewPan({ x: 0, y: 0 });
            void saveProjectChange(
              () =>
                commitProject("Aspect ratio changed", p => ({
                  ...p,
                  aspectRatio: value as EditProject["aspectRatio"],
                })),
              "Could not change format."
            );
          }}
          className="mt-2"
        />
      </label>
      {canvasMatch && (
        <label className="text-sm" htmlFor="editor-canvas-color">
          {ui("Canvas color")}
          <CompactSelect
            id="editor-canvas-color"
            aria-label={ui("Canvas color")}
            value={canvasMatch.enabled ? "source" : "black"}
            disabled={Boolean(busyAction) || project.clips.some(c => c.track === "video" && c.locked)}
            options={[
              { value: "source", label: ui("Use source color") },
              { value: "black", label: ui("Black") },
            ]}
            onValueChange={value =>
              void saveProjectChange(
                () => commitProject("Changed canvas color", p => {
                  const changed = setShortCanvas(p, workspace.assets, canvasMatch, value === "source");
                  if (!changed) throw new Error(ui("Could not change canvas color."));
                  return changed;
                }),
                ui("Could not change canvas color.")
              )
            }
            className="mt-2"
          />
        </label>
      )}
      <label className="text-sm" htmlFor="editor-project-frame-rate">
        {ui("Project frame rate")}
        <CompactSelect
          id="editor-project-frame-rate"
          aria-label={ui("Project frame rate")}
          value={String(project.frameRate ?? 30)}
          disabled={Boolean(busyAction)}
          options={exportFrameRates.map(value => ({
            value: String(value),
            label: `${value} fps`,
          }))}
          onValueChange={value =>
            void saveProjectChange(
              () =>
                commitProject("Changed project frame rate", p => ({
                  ...p,
                  frameRate: Number(value) as ExportFrameRate,
                })),
              "Could not change frame rate."
            )
          }
          className="mt-2"
        />
      </label>
      <button
        type="button"
        onClick={() => setMixerOpen(true)}
        className="rounded-lg border border-border px-3 py-2 text-sm"
      >
        {ui("Tracks and audio mixer")}
      </button>
      <label className="flex items-center gap-2 text-sm">
        {ui("Video duration")}
        <input
          aria-label={ui("Total video duration in seconds")}
          type="text"
          inputMode="decimal"
          value={durationDraft ?? project.duration.toFixed(1)}
          onChange={e => {
            const value = e.target.value.replace(/,/g, ".");
            if (/^\d*(\.\d?)?$/.test(value)) setDurationDraft(value);
          }}
          className="w-24 rounded-lg border border-border bg-background px-2 py-2 font-mono"
        />{" "}
        s
      </label>
      <button
        type="button"
        onClick={() =>
          void saveProjectChange(
            () =>
              commitProject("Video duration changed", p =>
                resizeTimeline(
                  p,
                  durationDraft && Number(durationDraft) > 0
                    ? Number(durationDraft)
                    : p.duration
                )
              ),
            "Could not change duration."
          )
        }
        className="rounded-lg border border-border px-3 py-2 text-sm"
      >
        {ui("Set end")}
      </button>
      <button
        type="button"
        onClick={() =>
          void saveProjectChange(
            () =>
              commitProject("Fitted timeline to content", p => ({
                ...p,
                duration: contentDuration(p.clips),
              })),
            "Could not fit timeline."
          )
        }
        className="rounded-lg border border-border px-3 py-2 text-sm"
      >
        {ui("Fit to content")}
      </button>
    </div>
  );
  const looksContent = (
    <div className="space-y-4">
      <p className="text-sm text-foreground/65">
        {selectedClip
          ? ui("Apply to {{name}}", { name: selectedClip.label })
          : ui("Select a video or image on the timeline.")}
      </p>{" "}
      <EditorPresetLibrary
        mode="looks"
        disabled={!selectedClip || selectedClip?.locked || Boolean(busyAction)}
        onClipLook={preset =>
          void saveProjectChange(
            () =>
              commitProject(`Applied ${preset.name}`, current =>
                selectedClip
                  ? replaceTimelineClip(current, selectedClip.id, {
                      ...current.clips.find(c => c.id === selectedClip.id)!,
                      ...preset.settings,
                    })
                  : current
              ),
            "The look could not be applied."
          )
        }
        onFadePreset={settings =>
          void saveProjectChange(
            () =>
              commitProject("Applied clip transition", current =>
                selectedClip
                  ? replaceTimelineClip(current, selectedClip.id, {
                      ...current.clips.find(c => c.id === selectedClip.id)!,
                      ...settings,
                    })
                  : current
              ),
            "The transition could not be applied."
          )
        }
      />
      <ShotTransitionPanel
        clip={selectedClip ?? undefined}
        project={project}
        disabled={!selectedClip || selectionLocked || Boolean(busyAction)}
        onApply={async (incomingId, kind, duration) => {
          if (!selectedClip) return;
          await commitProject(`Applied ${kind} between shots`, p =>
            applyShotTransition(
              p,
              workspace.assets,
              selectedClip.id,
              incomingId,
              kind,
              duration
            )
          );
        }}
        onRemove={async (outgoingId, incomingId) => {
          await commitProject("Removed shot transition", p =>
            removeAdjacentTransition(p, outgoingId, incomingId)
          );
        }}
      />
    </div>
  );
  const inspectorContent = (
    <div>
      <ClipInspector
        draft={clipDraft}
        time={playhead}
        onSeek={seekTimeline}
        setDraft={setClipDraft}
        asset={previewAsset}
        duration={project.duration}
        canvas={canvasContent}
        aspectRatio={project.aspectRatio}
        onApply={applyClipDraft}
        onToggle={toggleClipProperty}
        onDetach={detachSelectedAudio}
        graphicSaveScope={sectionsRunKey}
        onGraphic={async graphic => {
          if (!clipDraft) return;
          try {
            await commitProject("Updated motion graphic", p => ({
              ...p,
              clips: saveInspectorGraphic(p.clips, clipDraft, graphic),
            }));
          } catch (error) {
            const message = ui(error instanceof Error ? error.message : "Save failed");
            setLocalError(message);
            throw new Error(message);
          }
        }}
        tracking={
          selectedClip?.graphic && (
            <ObjectTrackingPanel
              key={`${selectedClip.id}:${JSON.stringify(selectedClip)}`}
              project={project}
              clip={selectedClip}
              assets={workspace.assets}
              onApply={async (result, expectedSource) => {
                const expectedGraphic = selectedClip;
                const expectedAspectRatio = project.aspectRatio;
                await commitProject(
                  "Applied observed region tracking",
                  current => {
                    const source = current.clips.find(
                      c => c.id === expectedSource.id
                    );
                    const graphic = current.clips.find(
                      c => c.id === expectedGraphic.id
                    );
                    if (
                      !graphic ||
                      graphic.locked ||
                      current.aspectRatio !== expectedAspectRatio ||
                      JSON.stringify(source) !==
                        JSON.stringify(expectedSource) ||
                      JSON.stringify(graphic) !==
                        JSON.stringify(expectedGraphic)
                    )
                      throw new Error(
                        ui(
                          "The source or graphic changed during tracking. Track the current version again."
                        )
                      );
                    return {
                      ...current,
                      clips: current.clips.map(c =>
                        c.id === graphic.id ? result : c
                      ),
                    };
                  }
                );
              }}
            />
          )
        }
      />
      {selectedClip &&
        !selectedClip.graphic &&
        previewAsset &&
        (["video", "audio"].includes(previewAsset.kind) ||
          (previewAsset.kind === "export" &&
            previewAsset.contentType.startsWith("video/"))) && (
          <ClipTimingTools
            key={`${selectedClip.id}:${selectedClip.duration}`}
            project={project}
            clip={selectedClip}
            disabled={Boolean(busyAction) || selectionLocked}
            onApply={async (mode, value) => {
              await saveProjectChange(
                () =>
                  commitProject(
                    mode === "slip"
                      ? "Slipped source window"
                      : mode === "roll"
                        ? "Rolled adjacent cut"
                        : "Rate stretched clip",
                    p =>
                      mode === "slip"
                        ? slipTimelineSource(
                            p,
                            selectedClip.id,
                            value,
                            workspace.assets
                          )
                        : mode === "roll"
                          ? rollTimelineCut(
                              p,
                              selectedClip.id,
                              value,
                              workspace.assets
                            )
                          : rateStretchTimelineClip(
                              p,
                              selectedClip.id,
                              value,
                              workspace.assets
                            )
                  ),
                "Could not change the clip timing."
              );
            }}
          />
        )}
    </div>
  );
  const editorLines = speechDraft?.lines ?? transcriptDraft;
  const numberHold = leftTool === "captions" && !speechDraft && !lines && project
    ? numberHoldSuggestion(project) : undefined;
  const linePreset = getCaptionPreset(project.captionStyle, project.captionAppearance);
  const speechBusy = saving || Boolean(busyAction) || reelBusy || autoEditing;
  const addSpeechCaptions = async () => {
    if (!speechDraft || speechBusy) return;
    const saved = await saveProjectChange(
      () => commitProject("Transcript updated", (current, sources) => {
        const updated = applySpeechCaptions(current, sources, speechDraft, () => createId("caption"));
        if (!updated)
          throw new Error(ui("Your edit changed. Please try again with the current timeline."));
        return updated;
      }),
      "The transcript revision could not be saved."
    );
    if (saved?.projects.some(p => p.id === project.id && p.transcript.length))
      setSpeechDraft(draft => draft === speechDraft ? undefined : draft);
  };
  const captionsContent = (
    <>
      {checkLanguages && (
        <p role="note" className="mb-3 text-xs leading-5 text-foreground/80">
          {ui("Check names and language changes against the recording.")}
        </p>
      )}
      {availableSpeech && !speechDraft && (
        <button
          type="button"
          disabled={speechBusy}
          onClick={() => setSpeechDraft(availableSpeech)}
          className="mb-3 w-full rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-sm font-medium text-primary disabled:opacity-50"
        >
          {ui("Draft captions from saved speech")}
        </button>
      )}
      {!speechDraft && <TranscriptCutPanel
        project={project}
        assets={workspace.assets}
        busy={Boolean(busyAction)}
        canRestore={
          revisionCursor > 0 &&
          project.revisions[revisionCursor]?.label ===
            "Removed selected transcript words"
        }
        onRestore={undo}
        onCut={async selections => {
          const saved = await saveProjectChange(
            () =>
              commitProject("Removed selected transcript words", p =>
                cutTranscriptWords(p, workspace.assets, selections)
              ),
            "Could not cut the selected words."
          );
          if (saved) {
            setSelectedClipId(null);
            setExtraSelection([]);
          }
        }}
      />}
      {
        <div>
          {speechDraft ? (
            <div ref={captionReview} tabIndex={-1} className="mb-3 space-y-2 rounded-xl border border-primary/30 bg-primary/5 p-3 text-sm">
              <p role="status">
                {speechDraft.multilingualReview
                  ? ui("Listen for names and language changes. Check the words and picture before adding captions.")
                  : ui("Draft from recognized words in this cut. Check the text and picture before adding captions.")}
              </p>
              {(speechPreview?.below || speechDraft.belowPicture) && (
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0"
                    disabled={speechBusy}
                    checked={Boolean(speechDraft.belowPicture)}
                    onChange={event => setSpeechDraft({
                      ...speechDraft, checked: false, belowPicture: event.target.checked,
                    })}
                  />
                  {ui("Fit the picture above the captions")}
                </label>
              )}
              <button type="button" disabled={speechBusy} onClick={() => setSpeechDraft(undefined)}
                className="text-xs font-medium text-primary underline disabled:opacity-50">
                {ui("Cancel")}
              </button>
            </div>
          ) : <>
          <details className="mb-4 rounded-xl border border-border p-3">
            <summary className="cursor-pointer text-sm font-medium">
              {ui("Caption style library")}
            </summary>
            <div className="mt-3">
              <EditorPresetLibrary
                mode="captions"
                selectedCaptionId={project.captionStyle}
                onCaptionPreset={(id, appearance) =>
                  adjustments.appearance && !adjustments.appearance.submitted
                    ? reviewDrafts()
                    : void saveProjectChange(
                    () =>
                      commitProject("Caption style changed", current => ({
                        ...current,
                        captionStyle: id,
                        captionAppearance: appearance,
                      })),
                    "Caption style could not be saved."
                  )
                }
              />
            </div>
          </details>
          <div className="mb-4">
            <CaptionAppearanceEditor
              key={`${project.captionStyle}:${JSON.stringify(project.captionAppearance)}`}
              presetId={project.captionStyle}
              appearance={adjustments.appearance?.submitted
                ? project.captionAppearance ?? {}
                : adjustments.appearance?.draft ?? project.captionAppearance ?? {}}
              setDraft={adjustments.setAppearance}
              sample={
                transcriptDraft.find(
                  s => s.start <= playhead && s.end > playhead
                )?.text ??
                transcriptDraft[0]?.text ??
                ""
              }
              onApply={async captionAppearance => {
                const row = adjustments.appearance;
                if (!row) return;
                await saveProjectChange(
                  () =>
                    commitProject("Caption appearance changed", p => {
                      if (!matchesAdjustment(row, p))
                        throw new Error(ui("Your edit changed. Please try again with the current timeline."));
                      return { ...p, captionAppearance };
                    }, revision => adjustments.submit(row, revision)),
                  "Could not save caption style."
                );
              }}
            />
          </div>
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <p className="mono-eyebrow text-primary">
                {ui("Editable transcript")}
              </p>
              <h2 className="mt-2 text-lg font-medium">
                {ui("Words are edit points")}
              </h2>
            </div>
            <button
              type="button"
              onClick={addTranscriptSegment}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border hover:bg-background"
              aria-label={ui("Add transcript line")}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {transcriptConflict && (
            <div
              role="status"
              className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
            >
              {ui(
                "Captions changed while you had an unsaved draft. Your draft is kept here for comparison."
              )}
              <button
                type="button"
                className="mt-2 block font-medium underline"
                onClick={() => {
                  if (lines) adjustments.finish(lines);
                  setLocalError(null);
                }}
              >
                {ui("Load saved captions")}
              </button>
            </div>
          )}
          <div className="mb-4">
            {lines ? (
              <div className="flex flex-wrap gap-2">
                <button type="button" className="rounded-lg border border-border px-3 py-2 text-xs"
                  onClick={reviewDrafts}>
                  {ui("Import SRT / VTT")} · {ui("Review")} · {ui("Draft")}
                </button>
                <CaptionDownload segments={transcriptDraft} duration={project.duration} />
              </div>
            ) : <CaptionFileTools
              key={sectionsRunKey}
              segments={transcriptDraft}
              duration={project.duration}
              onImport={segments => {
                void saveProjectChange(
                  () =>
                    commitProject("Captions imported", current => ({
                      ...current,
                      transcript: segments,
                      transcriptProvenance: undefined,
                    })),
                  "Imported captions could not be saved."
                );
              }}
            />}
          </div>

          {previewAsset && (
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={
                  busyAction === "transcribe" || busyAction === "local-speech"
                }
                onClick={() => void transcribeActiveAsset()}
                className="flex flex-1 items-center justify-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2.5 text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-50"
              >
                {busyAction === "transcribe" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <AudioLines className="h-3.5 w-3.5" />
                )}
                {ui("Transcribe locally · free")}
              </button>
              {busyAction === "transcribe" && (
                <button
                  type="button"
                  className="rounded-lg px-3 py-2 text-xs font-medium text-primary hover:bg-primary/10"
                  onClick={() => localSpeechController.current?.abort()}
                >
                  {ui("Stop")}
                </button>
              )}
            </div>
          )}

          {transcriptionProvenance ? (
            <div className="mb-4">
              <AiProvenanceBadge provenance={transcriptionProvenance} compact />
              {project.sourceSpeech?.some(row =>
                row.provenance?.recordId === transcriptionProvenance.recordId &&
                row.localRecognition?.language === "mul" &&
                (!row.provenance?.humanReview || row.provenance.humanReview.status === "not-reviewed")
              ) && (
                <p className="mt-1 text-xs text-muted-foreground" role="note">
                  {ui("Word timings are approximate. Verify the transcript against the recording. Speech recognition does not identify music or sound effects.")}
                </p>
              )}
            </div>
          ) : null}

          </>}
          <fieldset disabled={Boolean(speechDraft && speechBusy)} className="min-w-0 space-y-2">
            {editorLines.map((segment, index) => {
              const context = listeningContext?.get(segment);
              return (
              <div
                key={segment.id}
                className="rounded-xl border border-border bg-background/55 p-3"
              >
                <div className="mb-2 flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={segment.start}
                    onChange={event => {
                      const value = event.target.value;
                      mutateTranscript(current =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? {
                                ...item,
                                start: Number(value),
                              }
                            : item
                        )
                      );
                    }}
                    className="w-16 rounded border border-border bg-surface px-1.5 py-1 font-mono text-xs"
                    aria-label={ui("Line {{number}} start", {
                      number: index + 1,
                    })}
                  />
                  <span className="text-xs text-foreground/70">{ui("to")}</span>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={segment.end}
                    onChange={event => {
                      const value = event.target.value;
                      mutateTranscript(current =>
                        current.map((item, itemIndex) =>
                          itemIndex === index
                            ? { ...item, end: Number(value) }
                            : item
                        )
                      );
                    }}
                    className="w-16 rounded border border-border bg-surface px-1.5 py-1 font-mono text-xs"
                    aria-label={ui("Line {{number}} end", {
                      number: index + 1,
                    })}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      mutateTranscript(current =>
                        current.filter(item => item.id !== segment.id)
                      )
                    }
                    className="ml-auto text-foreground/70 hover:text-destructive"
                    aria-label={ui("Delete line {{number}}", {
                      number: index + 1,
                    })}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {numberHold && segment.id === numberHold.id && index === editorLines.length - 1 && (
                  <button type="button" className="mb-2 min-h-9 rounded-lg border border-border px-2 py-1 text-start text-xs hover:bg-primary/10"
                    onClick={() => {
                      setPlaying(false);
                      setTranscriptDraft(current => current.map((item, i) =>
                        i === index && item.id === segment.id && item.end === segment.end
                          ? { ...item, end: numberHold.end } : item
                      ));
                      seekTimeline(numberHold.previewAt);
                    }}>
                    {ui("Hold until the number appears · {{time}}", { time: formatTime(numberHold.end) })}
                  </button>
                )}
                {!speechDraft && (
                  <CaptionPosition row={segment} rows={editorLines} preset={linePreset}
                    index={index} change={side => {
                      setTranscriptDraft(current => current.map((item, itemIndex) => {
                        if (itemIndex !== index || item.id !== segment.id) return item;
                        const updated = { ...item };
                        if (side) updated.captionSide = side;
                        else delete updated.captionSide;
                        return updated;
                      }));
                    }}
                  />
                )}
                <textarea
                  aria-label={ui("Type the spoken line")}
                  value={segment.text}
                  onSelect={event => {
                    captionCursors.current[segment.id] =
                      event.currentTarget.selectionStart;
                  }}
                  rows={2}
                  placeholder={ui("Type the spoken line")}
                  onChange={event => {
                    const value = event.target.value;
                    mutateTranscript(current =>
                      current.map((item, itemIndex) =>
                        itemIndex === index
                          ? {
                              ...item,
                              text: value,
                              words: normalizeTranscriptWords(
                                value,
                                item.words
                              ),
                            }
                          : item
                      )
                    );
                  }}
                  className="w-full resize-none bg-transparent text-sm leading-5 outline-none placeholder:text-foreground/70"
                />
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => seekTimeline(segment.start)}
                    className="rounded-md border border-border px-2 py-1.5"
                  >
                    {ui("Preview")}
                  </button>
                  {(speechDraft || checkLanguages) && (
                    <button
                      type="button"
                      aria-label={context ? undefined : ui("Listen to line {{number}}", { number: index + 1 })}
                      title={ui("Listen to line {{number}}", { number: index + 1 })}
                      disabled={!Number.isFinite(segment.start) || !Number.isFinite(segment.end) ||
                        segment.start < 0 || segment.end <= segment.start || segment.end > project.duration}
                      onClick={() => {
                        if (context) seekTimeline(context.start, context.end);
                        else seekTimeline(Math.max(0, segment.start - 0.35), segment.end + 0.35);
                        setPlaying(true);
                      }}
                      className="inline-flex min-h-8 min-w-8 max-w-full items-center justify-center gap-1.5 rounded-md border border-border px-1.5 hover:bg-accent disabled:opacity-50"
                    >
                      <Headphones className="h-4 w-4 shrink-0" aria-hidden="true" />
                      {context && (
                        <span className="min-w-0 break-words py-1 text-start leading-4">
                          {ui("Listen in context")} · <bdi className="font-medium">{context.text}</bdi>{" "}
                          <bdi>{new Intl.NumberFormat(getUiLocale(), {
                            style: "unit", unit: "second", maximumFractionDigits: 2,
                          }).format(context.seconds)}</bdi>
                          <span className="sr-only"> {ui("Listen to line {{number}}", { number: index + 1 })}</span>
                        </span>
                      )}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        const parts = splitCaption(
                          segment,
                          captionCursors.current[segment.id] ?? 0,
                          playhead,
                          createId("caption")
                        );
                        mutateTranscript(rows =>
                          rows.flatMap(row =>
                            row.id === segment.id ? parts : [row]
                          )
                        );
                      } catch (e) {
                        setLocalError(
                          e instanceof Error
                            ? e.message
                            : "Could not split caption."
                        );
                      }
                    }}
                    className="rounded-md border border-border px-2 py-1.5"
                  >
                    {ui("Split at playhead")}
                  </button>
                  <EditorInfo label={ui("Split a caption")}>
                    {ui(
                      "Place the playhead at the spoken break, then put the text cursor before the next phrase. Split keeps those words and uses your chosen time; it does not guess word timing."
                    )}
                  </EditorInfo>
                  {index < editorLines.length - 1 && (
                    <button
                      type="button"
                      disabled={
                        segment.sourceClipId !==
                        editorLines[index + 1]?.sourceClipId
                      }
                      title={
                        segment.sourceClipId !==
                        editorLines[index + 1]?.sourceClipId
                          ? ui(
                              "Keep captions from different source clips separate."
                            )
                          : undefined
                      }
                      onClick={() =>
                        mutateTranscript(rows =>
                          rows.flatMap((row, i) =>
                            i === index
                              ? [mergeCaptions(row, rows[i + 1])]
                              : i === index + 1
                                ? []
                                : [row]
                          )
                        )
                      }
                      className="rounded-md border border-border px-2 py-1.5"
                    >
                      {ui("Merge next")}
                    </button>
                  )}
                </div>
                {captionIssues(segment, editorLines, project.duration).map(
                  issue => (
                    <p
                      key={issue}
                      className="mt-2 text-xs text-amber-600 dark:text-amber-300"
                    >
                      {issue}
                    </p>
                  )
                )}
              </div>
              );
            })}
          </fieldset>

          {speechDraft ? (
            <SpeechCaptionActions
              draft={speechDraft}
              duration={project.duration}
              status={speechDraft.belowPicture && speechPreview && !speechPreview.below
                ? "overflow" : speechCaptionStatus(project, availableSpeech, speechDraft)}
              onRemoveFit={() => setSpeechDraft({ ...speechDraft, checked: false, belowPicture: false })}
              busy={speechBusy}
              onCheck={checked => setSpeechDraft({ ...speechDraft, checked })}
              onCancel={() => setSpeechDraft(undefined)}
              onSave={() => void addSpeechCaptions()}
            />
          ) : <>
          {transcriptDraft.length === 0 && (
            <div className="rounded-xl border border-dashed border-border p-6 text-center text-sm leading-5 text-foreground/70">
              {ui(
                "Add lines manually or transcribe the selected media locally."
              )}
            </div>
          )}
          <button
            type="button"
            disabled={!lines || !!lines.submitted || transcriptConflict}
            onClick={() => void saveTranscript()}
            className="mt-4 w-full rounded-lg bg-primary px-3 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            {ui("Save transcript revision")}
          </button>
          </>}
        </div>
      }
    </>
  );

  return withAutoEdit(
    <div className="min-w-0">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,image/*,audio/*"
        onChange={handleFileInput}
        className="hidden"
      />

      <header className="mb-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => {
            setPlaying(false);
            stopLocalSpeech();
            setSelectedProjectId(null);
            setAutoEditOpen(false);
            setSearchParams(
              params => {
                params.delete("project");
                return params;
              },
              { replace: true }
            );
          }}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-surface text-foreground/70 hover:text-foreground"
          aria-label={ui("Back to projects")}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="min-w-[180px] flex-1">
          <ProjectTitleInput
            key={project.id}
            label={ui("Project title")}
            title={project.title}
            draft={titleDraft}
            onDraft={value => setPendingTitle(value === null ? null : { projectId: project.id, value })}
            onRename={title => {
              void saveProjectChange(
                () => patchProject({ title }),
                "The project title could not be saved."
              );
            }}
          />
          <div className="mt-1 flex items-center gap-2 text-xs text-foreground/70">
            <span>{PLATFORM_LABELS[project.platform]}</span>
            <span>·</span>
            <span>{project.aspectRatio}</span>
            <span>·</span>
            <span>{formatTime(project.duration)}</span>
          </div>
        </div>
        <div className="editor-header-tools flex items-center gap-2">
          <div className="hidden min-[1100px]:block">
            <PageGuideButton compact />
          </div>
          <div className="hidden min-[1100px]:block">
            <CreditBalanceChip refreshKey={project.id} />
          </div>
          <button
            type="button"
            disabled={
              !capabilities.editStyleTemplates ||
              !canCaptureEditStyle(project) ||
              styleSaveBusy ||
              Boolean(busyAction)
            }
            onClick={() => openOutput("style")}
            title={styleLabel.title}
            aria-label={styleLabel.title}
            aria-live="polite"
            className={`flex items-center gap-1.5 rounded-lg border ${styleLabel.failed ? "border-destructive/50 text-destructive" : "border-border text-muted-foreground hover:text-foreground"}`}
          >
            {styleSaveBusy ? (
              <Loader2 size={14} className="animate-spin" />
            ) : styleLabel.failed ? (
              <AlertCircle size={14} />
            ) : (
              <BookmarkPlus size={14} />
            )}
            <span>{styleLabel.text}</span>
          </button>
          <button
            type="button"
            onClick={() => openOutput("export")}
            className="editor-export flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
          >
            <FileOutput className="h-3.5 w-3.5" />
            {ui("Export video")}
          </button>
        </div>
      </header>

      {(localError || workspaceError) && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
          <span className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {workspaceError ?? localError}
          </span>
          {canRetrySave && (
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                void retrySave();
              }}
              className="ml-auto shrink-0 text-xs font-medium underline"
            >
              {ui("Retry save")}
            </button>
          )}
          <button
            type="button"
            onClick={() => setLocalError(null)}
            aria-label={ui("Dismiss error")}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {preparingShort}
      <ResizableWorkspace mediaHidden={mediaHidden}>
        <section
          id="editor-media-panel"
          className="min-w-0 max-h-[560px] overflow-y-auto rounded-xl border border-border bg-surface md:col-start-1 md:row-start-1 md:h-[540px] xl:h-[620px] xl:max-h-none"
        >
          {" "}
          <EditorCreationDock
            onAssist={context => setChatSeed({ text: context, id: Date.now() })}
            activeTool={leftTool}
            onToolChange={setLeftTool}
            captions={captionsContent}
            adjustment={inspectorContent}
            color={
              <ColorPanel
                key={selectedClip?.id}
                clip={selectedClip ?? null}
                disabled={Boolean(busyAction)}
                onPreview={patch =>
                  selectedClip &&
                  setColorPreview(current => ({
                    id: selectedClip.id,
                    patch: {
                      ...(current?.id === selectedClip.id ? current.patch : {}),
                      ...patch,
                    },
                  }))
                }
                onChange={async patch => {
                  if (!selectedClip) return;
                  await commitProject("Color adjusted", p =>
                    replaceTimelineClip(p, selectedClip.id, {
                      ...(p.clips.find(c => c.id === selectedClip.id) ??
                        selectedClip),
                      ...patch,
                    })
                  );
                  setColorPreview(undefined);
                }}
                onAssist={() =>
                  setChatSeed({
                    text: "Inspect the selected footage and optimize its exposure, white balance, tonal separation and color naturally. Preserve skin tones and intentional lighting.",
                    id: Date.now(),
                  })
                }
              />
            }
            effects={looksContent}
            project={project}
            playhead={playhead}
            onInsert={addLibraryAssetAtPlayhead}
            onApplyLook={
              selectedClip &&
              !selectedClip.locked &&
              !selectedClip.graphic &&
              ["video", "overlay"].includes(selectedClip.track) &&
              !busyAction
                ? async look => {
                    await commitProject("Color adjusted", p => {
                      const clip = p.clips.find(c => c.id === selectedClip.id);
                      if (
                        !clip ||
                        clip.locked ||
                        clip.graphic ||
                        !["video", "overlay"].includes(clip.track)
                      ) {
                        throw new Error(
                          ui(
                            "Select footage on the timeline to adjust its color."
                          )
                        );
                      }
                      return replaceTimelineClip(p, clip.id, {
                        ...clip,
                        colorLut: look,
                      });
                    });
                    setColorPreview(undefined);
                  }
                : undefined
            }
            onMotionKit={async draft => {
              const identity = createId("motion-kit");
              await commitProject("Added motion kit", p =>
                insertMotionKit(p, workspace.assets, draft, playhead, identity)
              );
              setSelectedClipId(`${identity}-${draft.logoAssetId ? 1 : 0}`);
              setExtraSelection([]);
            }}
            onGraphic={async (graphic, seconds) => {
              await commitProject("Added motion graphic", p =>
                applyEditOperation(p, {
                  id: createId("graphic-operation"),
                  type: "graphic",
                  label: graphic.text || graphic.kind,
                  reason: "Manually added graphic",
                  start: playhead,
                  end: Math.min(p.duration, playhead + seconds),
                  confidence: 1,
                  intensity: "balanced",
                  targetClipIds: [],
                  status: "proposed",
                  parameters: { graphic },
                })
              );
            }}
          />
          <details className="border-t border-border p-4">
            <summary className="cursor-pointer text-sm font-medium">
              {ui("Search project footage")}
            </summary>
            <div className="mt-4">
              <ProjectFootageSearch
                project={project}
                assets={workspace.assets}
                onSelect={(clipId, time) => {
                  setSelectedClipId(clipId);
                  setExtraSelection([]);
                  seekTimeline(time);
                }}
              />
            </div>
          </details>
          <details
            id="saved-editor-styles"
            open={stylesOpen}
            onToggle={event => setStylesOpen(event.currentTarget.open)}
            className="border-t border-border p-4"
          >
            <summary className="cursor-pointer text-sm font-medium">
              {ui("Saved graphics and styles")}
            </summary>
            <div className="mt-4">
              <div className="mb-4">
                <EditStyleTemplates
                  project={project}
                  disabled={hasAdjustments || Boolean(busyAction)}
                />
              </div>
              <SavedEditorStyles
                focusedStyleId={styleDestination}
                styles={workspace.editorStyles ?? []}
                selectedClip={selectedClip}
                project={project}
                time={playhead}
                disabled={hasAdjustments || Boolean(busyAction)}
                onSave={async draft => {
                  await updateWorkspace(w => ({
                    ...w,
                    editorStyles: addEditorSavedStyle(w.editorStyles, {
                      ...draft,
                      id: createId("style"),
                    }),
                  }));
                }}
                onDelete={async id => {
                  await updateWorkspace(w => ({
                    ...w,
                    editorStyles: removeEditorSavedStyle(w.editorStyles, id),
                  }));
                }}
                onApply={applySavedStyle}
              />
            </div>
          </details>
        </section>
        <main className="contents">
          <section
            id="editor-preview-panel"
            {...previewDrop.dropZoneProps}
            data-viewport-expanded={previewExpanded || undefined}
            className={`relative min-w-0 overflow-hidden rounded-xl border md:col-start-2 md:row-start-1 md:h-[540px] xl:h-[620px] bg-[#0D0C0E] shadow-card transition-all ${
              previewDrop.isDragging
                ? "border-[#A894FF] ring-4 ring-[#A894FF]/20"
                : "border-white/5"
            }`}
          >
            <div className="editor-preview-heading relative flex h-8 items-center justify-between px-2">
              <button
                type="button"
                onClick={() => setMediaHidden(!mediaHidden)}
                aria-label={ui(
                  mediaHidden ? "Show media panel" : "Hide media panel"
                )}
                style={canvasFit ? {
                  ...previewCornerPosition,
                  left: `clamp(8px, calc(50% - ${canvasFit.width * previewZoom / 200 - previewPan.x}px), calc(100% - 40px))`,
                } : undefined}
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
              >
                {mediaHidden ? (
                  <PanelLeftOpen size={17} />
                ) : (
                  <PanelLeftClose size={17} />
                )}
              </button>
              <button
                type="button"
                disabled={!canRetrySave && !hasAdjustments && !speechDraft}
                onClick={() => {
                  if (!canRetrySave) return hasAdjustments ? reviewDrafts() : reviewCaptions();
                  setLocalError(null);
                  void retrySave();
                }}
                title={workspaceError || (hasAdjustments || speechDraft ? ui("Review") : undefined)}
                style={canvasFit ? {
                  ...previewCornerPosition,
                  right: `clamp(8px, calc(50% - ${canvasFit.width * previewZoom / 200 + previewPan.x}px), calc(100% - 120px))`,
                } : undefined}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs  ${
                  workspaceError
                    ? "bg-destructive/10 text-destructive"
                    : "bg-surface text-foreground/70"
                }`}
              >
                {saving ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : workspaceError ? (
                  <AlertCircle className="h-3 w-3" />
                ) : hasAdjustments || speechDraft || titleDraft !== null ? (
                  <Keyboard className="h-3 w-3" />
                ) : (
                  <Check className="h-3 w-3 text-success" />
                )}
                {saving
                  ? ui("Saving")
                  : workspaceError
                    ? ui(canRetrySave ? "Retry save" : "Save failed")
                    : hasAdjustments || speechDraft || titleDraft !== null
                      ? ui("Draft") + (hasAdjustments ? " (" + adjustments.rows.length + ")" : "")
                      : ui("Saved")}
              </button>
            </div>
            <button
              type="button"
              aria-label={ui(
                previewFullscreen ? "Exit fullscreen" : "Fullscreen preview"
              )}
              title={ui(
                previewFullscreen ? "Exit fullscreen" : "Fullscreen preview"
              )}
              onClick={async () => {
                const panel = document.getElementById("editor-preview-panel");
                if (!panel) return;
                if (previewExpanded) {
                  setPreviewExpanded(false);
                  return;
                }
                if (document.fullscreenElement === panel) {
                  await document.exitFullscreen();
                  return;
                }
                if (typeof panel.requestFullscreen === "function" && document.fullscreenEnabled !== false) {
                  try {
                    await panel.requestFullscreen();
                    return;
                  } catch {
                    // Some embedded browsers deny native fullscreen.
                  }
                }
                setPreviewExpanded(true);
              }}
              className="absolute right-2 top-10 z-20 rounded-lg border border-white/15 bg-black/40 p-2 text-white/70 hover:text-white"
            >
              {previewFullscreen ? (
                <Minimize2 size={16} />
              ) : (
                <Maximize2 size={16} />
              )}
            </button>
            <div
              className={`editor-preview-stage relative flex h-[400px] touch-none items-center justify-center overflow-hidden p-5 md:h-[410px] xl:h-[490px] ${previewZoom > 100 ? "cursor-grab active:cursor-grabbing" : ""}`}
              onPointerDown={e => {
                if (previewZoom <= 100 || ![0, 1].includes(e.button)) return;
                if (e.button === 0 && !e.altKey && e.target !== e.currentTarget)
                  return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                previewDrag.current = {
                  x: e.clientX,
                  y: e.clientY,
                  ox: previewPan.x,
                  oy: previewPan.y,
                };
              }}
              onPointerMove={e => {
                const d = previewDrag.current;
                if (d)
                  setPreviewPan({
                    x: d.ox + e.clientX - d.x,
                    y: d.oy + e.clientY - d.y,
                  });
              }}
              onPointerUp={() => {
                previewDrag.current = null;
              }}
              onPointerCancel={() => {
                previewDrag.current = null;
              }}
            >
              {previewDrop.isDragging ? (
                <div className="pointer-events-none absolute inset-4 z-20 flex items-center justify-center rounded-xl border border-dashed border-[#A894FF] bg-black/75 text-sm font-medium text-white backdrop-blur-sm">
                  {ui("Drop media into this edit")}
                </div>
              ) : null}
              <TimelinePreview
                project={
                  speechPreview?.rendered ?? (colorPreview?.id === selectedClipId
                    ? {
                        ...project,
                        clips: project.clips.map(c =>
                          c.id === colorPreview.id
                            ? { ...c, ...colorPreview.patch }
                            : c
                        ),
                      }
                    : project)
                }
                captionDraft={captionDraft}
                assets={workspace.assets}
                time={playhead}
                playing={playing}
                prepareNativeTransitions={!exportOpen}
                onBufferingChange={playbackClock.setBlocked}
                attachMedia={playbackClock.attachMedia}
                cueClock={playbackClock.cueClock}
                seekVersion={previewSeekVersion}
                zoom={previewZoom / 100}
                pan={previewPan}
                onCanvasFit={setCanvasFit}
                selectedClipId={selectedClipId}
                selectedClipIds={selectedIds}
                onTransformMany={async changes => {
                  await commitProject("Transformed in preview", p =>
                    changes.reduce((next, { id, change }) => {
                      const clip = next.clips.find(c => c.id === id);
                      return clip && !clip.locked
                        ? replaceTimelineClip(
                            next,
                            id,
                            transformPreviewClip(clip, change)
                          )
                        : next;
                    }, p)
                  );
                }}
                onSelectClip={fittingPicture ? undefined : (id, additive) => {
                  const next = additive
                    ? selectedIds.includes(id)
                      ? selectedIds.filter(v => v !== id)
                      : [...selectedIds, id]
                    : [id];
                  setSelectedClipId(next[0] ?? null);
                  setExtraSelection(next.slice(1));
                  setLeftTool("adjust");
                  setMediaHidden(false);
                }}
                onTransform={fittingPicture ? undefined : async (id, change) => {
                  await commitProject("Transformed in preview", p => {
                    const clip = p.clips.find(c => c.id === id);
                    return clip && !clip.locked
                      ? replaceTimelineClip(
                          p,
                          id,
                          transformPreviewClip(clip, change)
                        )
                      : p;
                  });
                }}
                onInspectClip={id => {
                  setSelectedClipId(id);
                  setInspectorScope("clip");
                  setInspectorOpen(true);
                }}
                onClipAction={async (id, action) => {
                  await commitProject("Adjusted selected item", p => {
                    const clip = p.clips.find(c => c.id === id);
                    if (!clip || clip.locked) return p;
                    let next = clip;
                    if (action === "rotate")
                      next = transformPreviewClip(clip, { rotation: 90 });
                    if (action === "fit" || action === "fill")
                      next = {
                        ...clip,
                        fit: action === "fit" ? "contain" : "cover",
                      };
                    if (action === "flip")
                      next = {
                        ...clip,
                        visual: patchVisual(clip, {
                          flipX: !normalizeVisual(clip.visual).flipX,
                        }),
                      };
                    if (action === "reset")
                      next = clip.graphic
                        ? {
                            ...clip,
                            graphic: {
                              ...clip.graphic,
                              x: 50,
                              y: 50,
                              rotation: 0,
                              motion: [],
                            },
                          }
                        : { ...clip, visual: normalizeVisual() };
                    return replaceTimelineClip(p, id, next);
                  });
                }}
              />
            </div>
            <div className="editor-preview-controls flex flex-wrap items-center gap-2 border-t border-white/10 bg-black/30 px-3 py-2 text-white">
              <button
                type="button"
                onClick={() => void toggleTimelinePlayback()}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 hover:bg-white/15"
                aria-label={
                  playing ? ui("Pause timeline") : ui("Play timeline")
                }
              >
                {playing ? (
                  <Pause className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <Play className="h-3.5 w-3.5 fill-current" />
                )}
              </button>
              <span className="shrink-0 font-mono text-[11px] text-white/65">
                {formatTime(playhead)}
              </span>
              <input
                type="range"
                min={0}
                max={project.duration}
                ref={returnPlayhead}
                step={0.05}
                value={playhead}
                onChange={event => seekTimeline(Number(event.target.value))}
                onPointerUp={persistPlayhead}
                className="h-1 min-w-12 flex-1 accent-[#8A76EA]"
                aria-label={ui("Playhead")}
              />
              <span className="shrink-0 text-right font-mono text-[11px] text-white/40">
                {formatTime(project.duration)}
              </span>
              <CompactSelect
                aria-label={ui("Preview aspect ratio")}
                value={project.aspectRatio}
                onValueChange={value => {
                  setPreviewPan({ x: 0, y: 0 });
                  setPreviewZoom(100);
                  void saveProjectChange(
                    () =>
                      commitProject("Aspect ratio changed", p => ({
                        ...p,
                        aspectRatio: value as EditProject["aspectRatio"],
                      })),
                    "Could not change format."
                  );
                }}
                options={[
                  { value: "9:16", label: "9:16 Portrait" },
                  { value: "16:9", label: "16:9 Landscape" },
                  { value: "1:1", label: "1:1 Square" },
                ]}
                className="w-28"
              />
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 text-sm"
                  >
                    <ZoomIn className="size-4" />
                    {previewZoom === 100 ? ui("Fit") : `${previewZoom}%`}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-64 rounded-xl">
                  <p className="mb-3 text-sm font-semibold">
                    {ui("Preview zoom")}
                  </p>
                  <input
                    type="range"
                    min={25}
                    max={400}
                    step={5}
                    value={previewZoom}
                    aria-label={ui("Preview zoom")}
                    onChange={e => {
                      setPreviewZoom(Number(e.target.value));
                      setPreviewPan({ x: 0, y: 0 });
                    }}
                    className="w-full accent-primary"
                  />
                  <div className="mt-3 flex gap-2">
                    {[50, 100, 200, 400].map(value => (
                      <button
                        type="button"
                        key={value}
                        className="rounded-md border border-border px-2 py-1 text-xs"
                        onClick={() => {
                          setPreviewZoom(value);
                          setPreviewPan({ x: 0, y: 0 });
                        }}
                      >
                        {value === 100 ? ui("Fit") : `${value}%`}
                      </button>
                    ))}
                  </div>
                  <p className="mt-3 text-xs leading-relaxed text-foreground/65">
                    {ui(
                      "Hold Alt and drag to pan. Zoom does not change the exported framing."
                    )}
                  </p>
                </PopoverContent>
              </Popover>
              <button
                type="button"
                onClick={() => {
                  setInspectorScope("project");
                  setInspectorOpen(true);
                }}
                className="flex items-center gap-2 rounded-lg border border-border px-2.5 py-2 text-sm"
              >
                <SlidersHorizontal className="size-4" /> {ui("Adjust")}
              </button>
            </div>
          </section>

          <section
            id="editor-timeline-panel"
            tabIndex={-1}
            {...timelineDrop.dropZoneProps}
            className={`min-w-0 overflow-hidden rounded-xl border bg-surface shadow-card md:col-span-2 md:row-start-2 xl:col-span-3 transition-all ${
              timelineDrop.isDragging
                ? "border-primary ring-4 ring-primary/10"
                : "border-border"
            }`}
          >
            <div className="timeline-toolbar flex flex-wrap items-start gap-1 border-b border-border p-2">
              <div className="timeline-upload relative flex flex-col items-start">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={Boolean(busyAction)}
                  className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-background disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {busyAction === "upload" ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {ui("Upload")}
                </button>
                <button
                  type="button"
                  aria-label={ui("Clip snapping")}
                  aria-pressed={snapping}
                  onClick={() => setSnapping(!snapping)}
                  title={ui("Snap clips to nearby edges")}
                  className="timeline-snapping inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-primary"
                >
                  <Magnet size={14} />
                  {ui("Clip snapping")} · {snapping ? ui("On") : ui("Off")}
                </button>
              </div>
              <span className="mx-1 pt-2 text-xs text-foreground/45">
                {ui("or")}
              </span>
              <button
                type="button"
                onClick={openLibrary}
                disabled={Boolean(busyAction)}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-background disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Library className="h-3.5 w-3.5" />
                {ui("Add from library")}
              </button>
              <span className="mx-1 mt-1.5 h-5 w-px bg-border" />
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="rounded-lg px-3 py-2 text-xs font-medium hover:bg-background"
                  >
                    {ui("Groups and links")}
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-64 space-y-2">
                  <button
                    type="button"
                    aria-pressed={selectGroups}
                    onClick={() => {
                      setSelectGroups(value => !value);
                      setExtraSelection([]);
                    }}
                    className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm"
                  >
                    {ui("Select grouped clips:")}{" "}
                    {selectGroups ? ui("On") : ui("Off")}
                  </button>
                  {(["group", "ungroup", "link", "unlink"] as const).map(
                    kind => (
                      <button
                        key={kind}
                        type="button"
                        disabled={
                          Boolean(busyAction) ||
                          selectionLocked ||
                          !selectedIds.length ||
                          (["group", "link"].includes(kind) &&
                            selectedIds.length < 2)
                        }
                        onClick={() => void editMembership(kind)}
                        className="block w-full rounded-lg px-3 py-2 text-left text-sm capitalize hover:bg-background disabled:opacity-40"
                      >
                        {kind} {ui("selection")}
                      </button>
                    )
                  )}
                  <p className="text-xs text-foreground/65">
                    {ui(
                      "Linked video and audio move and trim together. Unlink to edit them independently."
                    )}
                  </p>
                </PopoverContent>
              </Popover>
              <button
                type="button"
                onClick={() => setMixerOpen(true)}
                className="rounded-lg px-3 py-2 text-xs font-medium hover:bg-background"
              >
                {ui("Tracks and mixer")}
              </button>
              <button
                type="button"
                onClick={() => setRhythmOpen(true)}
                disabled={Boolean(busyAction)}
                className="rounded-lg px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-40"
              >
                {ui("Beat cuts and zoom")}
              </button>

              <button
                type="button"
                disabled={!selectedClips.length || selectionLocked}
                title={ui("Split at playhead")}
                onClick={() => void splitSelectedClip()}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-30"
              >
                <Scissors className="h-3.5 w-3.5" />
                {ui("Split")}
              </button>
              <button
                type="button"
                disabled={!selectedClip}
                title={ui("Duplicate selection")}
                onClick={() => void duplicateSelectedClip()}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium hover:bg-background disabled:opacity-30"
              >
                <Copy className="h-3.5 w-3.5" />
                {ui("Duplicate")}
              </button>
              <button
                type="button"
                disabled={!selectedClips.length || selectionLocked}
                title={ui("Delete selection")}
                onClick={() => void deleteSelectedClip()}
                className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-destructive hover:bg-destructive/5 disabled:opacity-30"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {ui("Delete")}
                {selectedClips.length > 1 ? ` (${selectedClips.length})` : ""}
              </button>
              <button
                type="button"
                disabled={!selectedClips.length || selectionLocked}
                title={ui(
                  "Remove the selected time intervals across all unlocked tracks and close the gaps"
                )}
                onClick={() => void rippleDeleteSelected()}
                className="rounded-lg px-3 py-2 text-xs font-medium text-destructive hover:bg-destructive/5 disabled:opacity-30"
              >
                {ui("Ripple delete")}
              </button>

              <div className="ml-auto flex items-center gap-2 pr-1">
                <button
                  type="button"
                  disabled={revisionCursor <= 0}
                  onClick={() => void undo()}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-foreground/70 hover:text-foreground disabled:opacity-30"
                  aria-label={ui("Undo")}
                >
                  <Undo2 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={revisionCursor >= project.revisions.length - 1}
                  onClick={() => void redo()}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-surface text-foreground/70 hover:text-foreground disabled:opacity-30"
                  aria-label={ui("Redo")}
                >
                  <Redo2 className="h-4 w-4" />
                </button>

                {uploadProgress !== null && (
                  <span className="font-mono text-xs text-primary">
                    {uploadProgress}%
                  </span>
                )}
                <span className="text-xs text-foreground/70">Zoom</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={(Math.log(timelineZoom / 25) / Math.log(64)) * 100}
                  onChange={event =>
                    setTimelineZoom(
                      25 * Math.pow(64, Number(event.target.value) / 100)
                    )
                  }
                  className="h-1 w-36 sm:w-44 accent-primary"
                  aria-label={ui("Timeline zoom")}
                  aria-valuetext={`${Math.round(timelineZoom)}%`}
                />
                <button
                  type="button"
                  onClick={() => setTimelineZoom(100)}
                  className="rounded-md px-2 py-1 text-xs text-foreground/65 hover:bg-background"
                >
                  {ui("Fit")}
                </button>
                <button
                  type="button"
                  onClick={() => setShortcutsOpen(true)}
                  title={ui("Keyboard shortcuts (Ctrl/⌘ + /)")}
                  className="flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 text-xs"
                >
                  <Keyboard className="size-4" />
                  <span className="hidden sm:inline">{ui("Shortcuts")}</span>
                </button>
              </div>
            </div>

            <TimelineTracks
              sections={
                <TimelineSections
                  key={project.id}
                  beats={(project.storyBeats ?? []).map(beat => {
                    const original =
                      beat.reelOriginal ??
                      project.revisions
                        .flatMap(r => r.storyBeats ?? [])
                        .find(b => b.id === beat.id && b.origin === "ai");
                    return original
                      ? {
                          ...beat,
                          reelOriginal: {
                            label: original.label,
                            kind: original.kind,
                            start: original.start,
                            end: original.end,
                          },
                        }
                      : beat;
                  })}
                  duration={project.duration}
                  selectedIds={selectedSections}
                  onToggle={id =>
                    setSelectedSections(current =>
                      current.includes(id)
                        ? current.filter(x => x !== id)
                        : [...current, id]
                    )
                  }
                  onChange={async storyBeats => {
                    await commitProject("Sections updated", p => ({
                      ...p,
                      storyBeats,
                    }));
                  }}
                  onSend={beats =>
                    setChatSeed({
                      text: "",
                      id: Date.now(),
                      range: {
                        start: Math.min(...beats.map(b => b.start)),
                        end: Math.max(...beats.map(b => b.end)),
                      },
                      ranges: beats.map(b => ({ start: b.start, end: b.end })),
                      sections: beats,
                    })
                  }
                  disabled={Boolean(busyAction)}
                />
              }
              highlightedSections={(project.storyBeats ?? []).filter(beat =>
                selectedSections.includes(beat.id)
              )}
              onTrackGain={async (lane, gain) => {
                await commitProject("Track volume", p =>
                  updateTimelineTrack(p, lane, { gain })
                );
              }}
              project={project}
              assets={workspace.assets}
              time={playhead}
              zoom={timelineZoom}
              snapping={snapping}
              onSnappingChange={setSnapping}
              onTrackToggle={async (lane, property) => {
                await saveProjectChange(
                  () =>
                    commitProject(
                      `Changed ${lane.kind} ${lane.number} ${property}`,
                      p => toggleTimelineLane(p, lane, property)
                    ),
                  "The track’s clips could not be changed."
                );
              }}
              selectedClipId={selectedClipId}
              selectedClipIds={selectedIds}
              disabled={Boolean(busyAction)}
              onSeek={seekTimeline}
              onSelect={(clip, time, additive) => {
                const related = expandLinkedSelection(project, [clip.id], {
                  groups: selectGroups,
                  links: true,
                });
                if (additive && selectedIds.includes(clip.id)) {
                  const remaining = selectedIds.filter(
                    id => !related.includes(id)
                  );
                  setSelectedClipId(remaining[0] ?? null);
                  setExtraSelection(remaining.slice(1));
                } else {
                  setSelectedClipId(clip.id);
                  setExtraSelection(
                    additive
                      ? [...new Set([...selectedIds, ...related])].filter(
                          id => id !== clip.id
                        )
                      : related.filter(id => id !== clip.id)
                  );
                  setLeftTool("adjust");
                  setMediaHidden(false);
                }
                seekTimeline(time);
              }}
              onAssetDrop={(asset, time, lane) =>
                dropLibraryAsset(asset, time, lane)
              }
              onFilesDrop={async (files, time, lane) => {
                const selection = validateFileSelection(files, {
                  text: ui,
                  multiple: true,
                  purpose: "media",
                });
                if (selection.error) {
                  setLocalError(selection.error);
                  return;
                }
                await addUploadedFiles(selection.files, project.id, time, lane);
              }}
              onMove={moveTimelineClip}
              onTrim={async clip => {
                await saveProjectChange(
                  () =>
                    commitProject("Clip trimmed", current =>
                      replaceTimelineClip(
                        current,
                        clip.id,
                        clip,
                        workspace.assets
                      )
                    ),
                  "The clip could not be trimmed."
                );
              }}
              onCaptionSelect={time => {
                setLeftTool("captions");
                seekTimeline(time);
              }}
            />
          </section>
        </main>

        <aside
          id="editor-chat-panel"
          className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-primary/20 bg-surface md:col-span-2 xl:col-span-1 xl:col-start-3 xl:row-start-1 xl:h-[620px]"
        >
          <div className="min-h-0 flex-1">
            <EditorChat
              onActivityHost={
                project.id === autoEditProjectId
                  ? setAutoEditActivityHost
                  : undefined
              }
              key={sectionsRunKey}
              project={project}
              playhead={playhead}
              selectedClipId={selectedClipId}
              selectedClipIds={selectedIds}
              seed={chatSeed}
              onSeek={seekTimeline}
              onFindSections={() => void findStorySections()}
              findingSections={findingSections}
              onAutoEdit={retryActivityId => {
                if (!reelBusy && !autoEditing && !findingSections) {
                  if (isEditableShort(project)) {
                    void openShortForEditing(project, true);
                    return;
                  }
                  setAutoEditProjectId(project.id);
                  setAutoEditRetryActivity(retryActivityId);
                  setAutoEditOpen(true);
                }
              }}
              onBusyChange={setReelBusy}
              externalBusy={autoEditing || findingSections}
              busyElsewhere={autoEditing && project.id !== autoEditProjectId}
              hasAutoActivity={project.id === autoEditProjectId && (autoEditing || Boolean(autoEditSummary))}
            />
          </div>
        </aside>
      </ResizableWorkspace>

      {hasAdjustments && reviewScope === sectionsRunKey && (
        <AdjustmentReview
          rows={adjustments.rows}
          project={project}
          close={() => setReviewScope(undefined)}
          review={row => {
            setReviewScope(undefined);
            setMediaHidden(false);
            if (row.kind !== "clip") return setLeftTool("captions");
            setSelectedClipId(row.base.id);
            setExtraSelection([]);
            seekTimeline(row.base.start);
            setLeftTool("adjust");
            setInspectorScope("clip");
            setInspectorOpen(true);
          }}
          discard={row => {
            if (adjustments.rows.length === 1) setReviewScope(undefined);
            adjustments.finish(row);
          }}
        />
      )}
      {captionDecision && speechDraft && (
        <Dialog open onOpenChange={open => { if (!open) setCaptionDecision(undefined); }}>
          <DialogContent className="sm:max-w-md">
            <DialogTitle>{ui("Captions")} · {ui("Draft")}</DialogTitle>
            <DialogDescription>
              {ui("Only saved changes will be included. Review your draft captions or continue without them.")}
            </DialogDescription>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="rounded-lg border border-border px-3 py-2 text-sm"
                onClick={() => {
                  setCaptionDecision(undefined);
                  reviewCaptions();
                }}
              >
                {ui("Review")}
              </button>
              <button
                type="button"
                className="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground disabled:opacity-50"
                disabled={speechBusy}
                onClick={() => openOutput(captionDecision, true)}
              >
                {captionDecision === "export" ? ui("Export video") : ui("Save style")}
              </button>
            </div>
          </DialogContent>
        </Dialog>
      )}
      <Dialog open={saveTemplateOpen} onOpenChange={open => { if (!open) closeStyleDialog(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogTitle>{ui("Save style")}</DialogTitle>
          <DialogDescription>
            {ui("Save the reference video and every edit setting.")}
          </DialogDescription>
          {saveTemplateOpen && canCaptureEditStyle(project) && (
            <SaveEditStyleTemplate
              project={project}
              profile={captureEditStyle(project)}
              source="edit"
              onSaved={closeStyleDialog}
              showDescription={false}
            />
          )}
        </DialogContent>
      </Dialog>

      <EditorShortcuts
        open={shortcutsOpen}
        onOpenChange={setShortcutsOpen}
        bindings={keybindings}
        onChange={next => {
          setKeybindings(next);
          if (!saveEditorKeybindings(next))
            setLocalError(
              ui(
                "These shortcuts work for this session, but this browser could not save them."
              )
            );
        }}
      />
      <Dialog open={rhythmOpen} onOpenChange={setRhythmOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>{ui("Beat cuts and speech zoom")}</DialogTitle>
          <DialogDescription>
            {ui("Measure existing audio and make reversible rhythm edits.")}
          </DialogDescription>
          <RhythmTools
            key={project.id}
            project={project}
            assets={workspace.assets}
            selectedIds={selectedIds}
            onSeek={seekTimeline}
            onCommit={async (label, transform) => {
              await commitProject(label, transform);
              setRhythmOpen(false);
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={mixerOpen} onOpenChange={setMixerOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>{ui("Tracks and audio mixer")}</DialogTitle>
          <DialogDescription>
            {ui("Rename, reorder and mix the tracks in this project.")}
          </DialogDescription>
          <TimelineMixer
            project={project}
            disabled={Boolean(busyAction)}
            onUpdate={async (lane, patch) => {
              await saveProjectChange(
                () =>
                  commitProject("Updated track settings", p =>
                    updateTimelineTrack(p, lane, patch)
                  ),
                "Could not update this track."
              );
            }}
            onReorder={async (lane, direction) => {
              await saveProjectChange(
                () =>
                  commitProject("Reordered tracks", p =>
                    reorderTimelineTrack(p, lane, direction)
                  ),
                "Could not reorder tracks."
              );
            }}
          />
        </DialogContent>
      </Dialog>
      <Dialog open={inspectorOpen} onOpenChange={setInspectorOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogTitle>
            {ui(inspectorScope === "project" ? "Canvas & duration" : "Adjust")}
          </DialogTitle>
          <DialogDescription>
            {ui(
              inspectorScope === "project"
                ? "Canvas and duration for the complete edit."
                : "Clip settings, canvas and the end of your edit."
            )}
          </DialogDescription>
          {inspectorScope === "clip" && clipDraft && (
            <div className="rounded-xl border border-border bg-black p-3">
              <div className="mx-auto max-w-[280px]">
                <TimelinePreview
                  project={{
                    ...project,
                    clips: project.clips.map(c =>
                      c.id === clipDraft.id ? clipDraft : c
                    ),
                  }}
                  assets={workspace.assets}
                  time={Math.min(
                    playhead,
                    clipDraft.start + clipDraft.duration - 0.0001
                  )}
                  playing={false}
                />
              </div>
              <label className="mt-3 flex items-center gap-3 text-sm text-white">
                <span className="tabular-nums">{playhead.toFixed(1)}s</span>
                <input
                  aria-label={ui("Adjustment preview time")}
                  type="range"
                  min={0}
                  max={project.duration}
                  step={1 / (project.frameRate ?? 30)}
                  value={playhead}
                  onChange={e => seekTimeline(Number(e.target.value))}
                  className="w-full accent-primary"
                />
              </label>
            </div>
          )}
          {inspectorScope === "project" ? canvasContent : inspectorContent}
        </DialogContent>
      </Dialog>

      {exportOpen && (
        <RenderExportPanel
          project={project}
          onClose={() => setExportOpen(false)}
          onReviewReturn={() => {
            returnPlayhead.current?.focus({ preventScroll: true });
            document.getElementById("editor-preview-panel")?.scrollIntoView({ block: "nearest" });
          }}
          onReviewSeek={at => {
            playbackClock.stop();
            setPlaying(false);
            seekTimeline(at);
          }}
          onBrief={downloadEditBrief}
          briefHold={hasAdjustments ? ui("Draft") : editBriefHold(busyAction, titleDraft, ui)}
        />
      )}
    </div>
  );
}
