import { useScriptDelivery, useScriptOwner } from "@/lib/script-delivery";
import { newVoiceId } from "@contracts/voices";
import { speechCreditsText } from "@/lib/i18n/locales/ui-voice-price";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { AudioPlayer } from "@/components/ui/audio-player";
import { StudioSelect } from "@/components/ui/studio-select";
import { resolveMediaDuration } from "@/lib/media-metadata";
import { VoiceSelector } from "@/components/studio/VoiceSelector";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  AudioLines,
  Check,
  Copy,
  FileAudio,
  FileText,
  Loader2,
  Mic,
  Save,
  Sparkles,
  Upload,
  Volume2,
} from "lucide-react";
import type {
  Asset,
  Platform,
  ScriptDraft,
  WorkspaceEvent,
} from "@contracts/workspace";
import {
  type UploadRequestScope,
  verifyUploadRequestScope,
  platformApi,
  PlatformApiError,
} from "@/lib/platform-api";
import { useWorkspace } from "@/providers/workspace";
import { quoteWorkspace } from "@/lib/quote-workspace";
import { CREDIT_QUOTE_CHANGED, UNCONFIRMED_EDITORIAL_DELIVERY } from "@contracts/action-tariff";
import { textAttempt } from "@/lib/text-attempt";
import { speechCopy } from "@/lib/speech-copy";
import { scriptOpeningNeedsReview } from "@/lib/script-visual-plan";
import { CONTENT_LANGUAGES, localizedLanguageLabel } from "@/lib/languages";
import { useTranslation } from "react-i18next";
import { useFileDropZone } from "@/hooks/useFileDropZone";
import {
  withoutTextProvenanceMarker,
  type ContentProvenance,
} from "@contracts/compliance";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { EditAssetLink } from "@/components/studio/EditAssetLink";
import { copyTextWithProvenance } from "@/lib/provenance";
import { validateFileSelection } from "@/lib/file-validation";
import posthog from "@/lib/posthog";
import {
  AI_CREDIT_COSTS,
  aiCreditCosts,
  speechCreditCost,
  speechCharacterCount,
  timedCreditCost,
} from "@contracts/billing";

type BusyAction = "upload" | "transcribe" | "script" | "speech" | null;

const SCRIPT_PLATFORMS: Array<{ value: Platform; label: string }> = [
  { value: "tiktok", label: "TikTok" },
  { value: "instagram", label: "Instagram Reels" },
  { value: "youtube", label: "YouTube Shorts" },
  { value: "linkedin", label: "LinkedIn" },
];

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

export default function VoiceNotes() {
  const ui = useUiText();
  const owner = useScriptOwner();
  return owner ? <VoiceSession key={owner} /> :
    <p role="status">{ui("Opening your script workspace…")}</p>;
}

function VoiceSession() {
  const delivery = useScriptDelivery("Voice note turned into script");
  const generatingScript = useRef(false);
  const ui = useUiText();
  const { i18n } = useTranslation();
  const { workspace, capabilities, loading, updateWorkspace, captureForWorkspace } = useWorkspace();
  const quotedFor = quoteWorkspace(workspace.profile.email);
  const scriptCost = aiCreditCosts(capabilities.specialistModels).script;
  const [searchParams] = useSearchParams();
  const requestedScriptId = searchParams.get("script") ?? "";
  const requestedScript = workspace.scripts.find(
    script => script.id === requestedScriptId
  );
  const initialScriptPlatform: Platform =
    requestedScript?.platform === "instagram" ||
    requestedScript?.platform === "youtube" ||
    requestedScript?.platform === "linkedin"
      ? requestedScript.platform
      : "tiktok";
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileDuration, setFileDuration] = useState<number | undefined>();

  const [title, setTitle] = useState("");
  const [sourceAsset, setSourceAsset] = useState<Asset | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [language, setLanguage] = useState(
    workspace.profile.contentLanguage || "auto"
  );
  const [transcription, setTranscription] = useState("");
  const [transcriptionProvenance, setTranscriptionProvenance] =
    useState<ContentProvenance | null>(null);
  const [segmentCount, setSegmentCount] = useState(0);
  const [scriptPlatform, setScriptPlatform] = useState<Platform>(
    initialScriptPlatform
  );
  const [generatedScript, setGeneratedScript] = useState<ScriptDraft | null>(
    null
  );
  const heldOpening = scriptOpeningNeedsReview(requestedScript);
  const [speechText, setSpeechText] = useState(() =>
    heldOpening ? "" : speechCopy(requestedScript?.fullScript ?? "")
  );
  const [selectedVoice, setVoiceId] = useState<string>();
  const voiceId = selectedVoice ?? newVoiceId(capabilities.specialistModels);
  const [speechAssetName, setSpeechAssetName] = useState(
    requestedScript
      ? `${requestedScript.title} · voiceover`
      : "Untitled voice track"
  );
  const [speechAsset, setSpeechAsset] = useState<Asset | null>(null);
  const [voiceRightsConfirmed, setVoiceRightsConfirmed] = useState(false);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<
    string | { action: "speech" | "transcribe"; message: string } | null
  >(null);
  const speechPending = useRef(false);
  const speechMounted = useRef(false);
  useEffect(() => {
    speechMounted.current = true;
    return () => {
      speechMounted.current = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    if (!file) return;
    const url = URL.createObjectURL(file);
    void resolveMediaDuration({ kind: "audio", url } as Asset)
      .then(duration => {
        if (active) setFileDuration(duration);
      })
      .catch(() => {
        if (active)
          setError(
            "The recording duration could not be read. Choose a playable audio file."
          );
      });
    return () => {
      active = false;
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const invalidateVoiceAttestation = () => {
    setVoiceRightsConfirmed(false);
  };

  const selectAudioFile = (nextFile: File | null) => {
    setFile(nextFile);
    setFileDuration(undefined);
    setSourceAsset(null);
    setUploadProgress(0);
    setTranscription("");
    setTranscriptionProvenance(null);
    setGeneratedScript(null);
    setSpeechText("");
    setSpeechAsset(null);
    invalidateVoiceAttestation();
  };

  const acceptAudioFiles = (files: File[]) => {
    const selection = validateFileSelection(files, {
      purpose: "audio",
      text: ui,
    });
    if (selection.error) {
      setError(selection.error);
      return;
    }
    setError(null);
    selectAudioFile(selection.files[0]);
  };

  const { isDragging, dropZoneProps } = useFileDropZone({
    disabled: !capabilities.uploads || Boolean(busyAction),
    onFiles: acceptAudioFiles,
  });

  const audioAssets = useMemo(
    () => workspace.assets.filter(asset => asset.kind === "audio"),
    [workspace.assets]
  );

  const saveAsset = async (asset: Asset, label: string) => {
    await updateWorkspace(current => ({
      ...current,
      assets: [
        asset,
        ...current.assets.filter(candidate => candidate.id !== asset.id),
      ],
      activity: [
        createEvent("upload", label, asset.name),
        ...current.activity,
      ].slice(0, 100),
    }));
  };

  const uploadSelectedFile = async (scope?: UploadRequestScope) => {
    if (sourceAsset) return sourceAsset;
    if (!file) throw new Error(ui("Choose an audio file first."));
    if (!capabilities.uploads)
      throw new Error(ui("Upload storage is not configured."));

    const uploaded = await platformApi.uploadAsset(
      file,
      "audio",
      setUploadProgress,
      undefined,
      { scope }
    );
    const renamed = title.trim()
      ? (await platformApi.renameAsset(uploaded.id, title.trim())).asset
      : uploaded;
    const asset = { ...renamed, duration: await resolveMediaDuration(renamed) };
    setSourceAsset(asset);
    await saveAsset(asset, "Voice note uploaded");
    return asset;
  };

  const handleUpload = async () => {
    if (!file || busyAction) return;
    setBusyAction("upload");
    setError(null);
    try {
      await uploadSelectedFile();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The audio could not be uploaded."
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleTranscribe = async () => {
    if ((!sourceAsset && !file) || busyAction || !capabilities.transcription)
      return;
    setBusyAction("transcribe");
    setError(null);
    setGeneratedScript(null);
    const transcriptionSource = sourceAsset
      ? "existing_asset"
      : "uploaded_file";
    try {
      const scope = await captureForWorkspace();
      if (scope.ownerEmail !== quotedFor.ownerEmail || scope.brandId !== quotedFor.brandId)
        throw new PlatformApiError(CREDIT_QUOTE_CHANGED, 409);
      const asset = await uploadSelectedFile(scope);
      if (!speechMounted.current) return;
      await verifyUploadRequestScope(scope);
      const { transcribeMedia } = await import("@/lib/transcribe-media");
      const result = await transcribeMedia(
        { ...asset, duration: sourceAsset?.duration ?? fileDuration },
        language === "auto" ? undefined : language,
        undefined, undefined, undefined, scope
      );
      await verifyUploadRequestScope(scope);
      if (!speechMounted.current) return;
      if (!result.provenance)
        throw new Error(ui("No speech was found in this recording."));
      setTranscription(result.transcript);
      setTranscriptionProvenance(result.provenance);
      setSpeechText(withoutTextProvenanceMarker(result.transcript));
      invalidateVoiceAttestation();
      setSegmentCount(result.segments.length);
      posthog?.capture("voice_note_transcribed", {
        source: transcriptionSource,
        language: language === "auto" ? "auto" : language,
        segment_count: result.segments.length,
      });
      await updateWorkspace(current => ({
        ...current,
        activity: [
          createEvent(
            "generation",
            "Voice note transcribed",
            `${asset.name} · ${result.segments.length} timestamped segments`
          ),
          ...current.activity,
        ].slice(0, 100),
      }));
    } catch (cause) {
      setError({
        action: "transcribe",
        message: cause instanceof Error
          ? cause.message
          : "The voice note could not be transcribed.",
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateScript = async () => {
    if (!transcription.trim() || busyAction || !capabilities.ai || generatingScript.current) return;
    generatingScript.current = true;
    setBusyAction("script");
    setError(null);
    try {
      const scope = await captureForWorkspace();
      const result = await platformApi.generateScript({
        acceptedCredits: scriptCost,
        topic: withoutTextProvenanceMarker(transcription).trim(),
        platform: scriptPlatform,
        tone: "conversational",
        duration: 45,
        language:
          language === "auto" ? workspace.profile.contentLanguage : language,
        brandVoice: [
          workspace.brandKit.voice
            ? `Keep this brand voice: ${workspace.brandKit.voice}`
            : "",
          "Preserve the speaker's core argument and phrasing. Remove filler, not meaning.",
        ]
          .filter(Boolean)
          .join("\n"),
      }, { scope, quotedFor });
      setGeneratedScript(result.script);
      await delivery.save(result.script, scope);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The script could not be generated."
      );
    } finally {
      generatingScript.current = false;
      setBusyAction(null);
    }
  };

  const speechCredits = speechCreditCost(
    speechCharacterCount(speechText.trim()),
    voiceId,
    undefined,
    capabilities.specialistModels
  );
  const handleSynthesize = async () => {
    if (
      !speechText.trim() ||
      !voiceId.trim() ||
      !voiceRightsConfirmed ||
      busyAction ||
      speechPending.current ||
      !capabilities.speech
    ) {
      return;
    }
    speechPending.current = true;
    const input = {
      acceptedCredits: speechCredits,
      text: speechText.trim(),
      voice: voiceId.trim(),
      assetName: speechAssetName.trim(),
      projectId: workspace.projects[0]?.id,
      rightsConfirmed: true as const,
    };
    setBusyAction("speech");
    setError(null);
    setSpeechAsset(null);
    let attempt: Awaited<ReturnType<typeof textAttempt>> | undefined;
    let received = false;
    try {
      const scope = await captureForWorkspace();
      if (!speechMounted.current) return;
      if (scope.ownerEmail !== quotedFor.ownerEmail || scope.brandId !== quotedFor.brandId)
        throw new PlatformApiError(CREDIT_QUOTE_CHANGED, 409);
      // Remounting must not lose an uncertain purchase. Keep its opaque ID
      // until the exact response has also reached this private workspace.
      attempt = await textAttempt("/api/ai/speech", scope, input, speechCredits);
      if (!speechMounted.current) return;
      const asset = await platformApi.synthesizeSpeech(
        { ...input, ...attempt.fields },
        { scope, quotedFor }
      );
      received = true;
      if (!speechMounted.current) return;
      await saveAsset(asset, "Speech generated");
      await attempt.finish();
      if (speechMounted.current) setSpeechAsset(asset);
    } catch (cause) {
      if (!received && cause instanceof PlatformApiError && cause.generationRejected)
        await attempt?.finish();
      if (!speechMounted.current) return;
      setError({
        action: "speech",
        message: cause instanceof TypeError || received ||
          (cause instanceof PlatformApiError && !cause.generationRejected &&
            (cause.status >= 500 || cause.pendingGeneration || cause.status === 200))
          ? UNCONFIRMED_EDITORIAL_DELIVERY
          : cause instanceof Error ? cause.message : "Speech could not be generated.",
      });
    } finally {
      speechPending.current = false;
      if (speechMounted.current) setBusyAction(null);
    }
  };

  const copyScript = async () => {
    if (!generatedScript) return;
    try {
      await copyTextWithProvenance(
        generatedScript.fullScript,
        generatedScript.provenance
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(
        ui(
          "Clipboard access is blocked. Select the script and copy it manually."
        )
      );
    }
  };

  const resetSource = () => {
    setFile(null);
    setSourceAsset(null);
    setTitle("");
    setUploadProgress(0);
    setTranscription("");
    setTranscriptionProvenance(null);
    setSegmentCount(0);
    setGeneratedScript(null);
    setSpeechText("");
    setSpeechAsset(null);
    invalidateVoiceAttestation();
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const notice = error ? (
    <div className="my-3 flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/5 p-3 text-sm text-red-500" role="alert">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <p>{ui(typeof error === "string" ? error : error.message)}</p>
    </div>
  ) : null;

  return (
    <div className="creation-workspace mx-auto max-w-6xl">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {ui("Audio Studio")}
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-foreground/60">
          {ui("Turn audio into an editable transcript, script or voiceover.")}
        </p>
      </div>

      {!loading &&
      (!capabilities.uploads ||
        !capabilities.transcription ||
        !capabilities.speech) ? (
        <div
          className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"
          role="status"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-medium">
              {ui("Some voice tools need setup")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-foreground/70">
              {ui(
                "Available controls stay active; unavailable AI actions are disabled without pretending to process audio."
              )}
            </p>
          </div>
        </div>
      ) : null}

      {typeof error === "string" && notice}

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium">
                  {ui("Source voice note")}
                </h2>
                <p
                  id="voice-source-description"
                  className="mt-1 text-xs text-foreground/65"
                >
                  {ui("Choose an audio file")}
                </p>
              </div>
              <Mic className="h-5 w-5 text-primary" />
            </div>

            <label
              className="mb-2 block text-xs font-medium"
              htmlFor="voice-title"
            >
              {ui("Working title")}
            </label>
            <input
              id="voice-title"
              value={title}
              onChange={event => setTitle(event.target.value)}
              placeholder={ui("Launch idea — raw voice note")}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />

            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={event => {
                acceptAudioFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
            <button
              type="button"
              {...dropZoneProps}
              onClick={() => fileInputRef.current?.click()}
              disabled={!capabilities.uploads || Boolean(busyAction)}
              className={`mt-4 flex min-h-24 w-full items-center justify-center gap-3 rounded-xl border border-dashed p-5 text-left transition-all disabled:cursor-not-allowed disabled:opacity-45 ${
                isDragging
                  ? "scale-[1.01] border-primary bg-primary/10 shadow-[0_0_0_4px_hsl(var(--primary)/0.12)]"
                  : "border-border bg-background hover:border-primary/50"
              }`}
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                <FileAudio className="h-5 w-5 text-primary" />
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {file?.name ?? ui("Choose an audio file")}
                </span>
                <span className="mt-1 block text-xs text-foreground/65">
                  {file
                    ? ui("{{size}} MB", {
                        size: new Intl.NumberFormat(getUiLocale(), {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        }).format(file.size / 1024 / 1024),
                      })
                    : isDragging
                      ? ui("Drop it here")
                      : ui("Drop audio here, or click · MP3, WAV, M4A")}
                </span>
              </span>
            </button>

            {file && !sourceAsset ? (
              <button
                type="button"
                onClick={() => void handleUpload()}
                disabled={Boolean(busyAction) || !capabilities.uploads}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-background py-2 text-sm font-medium hover:border-primary/45 disabled:opacity-45"
              >
                {busyAction === "upload" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {ui("Uploading")} {uploadProgress}%
                  </>
                ) : (
                  <>
                    <Upload className="h-4 w-4" />
                    {ui("Upload to workspace")}
                  </>
                )}
              </button>
            ) : null}

            {sourceAsset ? (
              <div className="mt-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3">
                <div className="flex items-center gap-2 text-sm font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="h-4 w-4" />
                  {ui("Stored as")} {sourceAsset.name}
                </div>
                <AudioPlayer
                  key={sourceAsset.id}
                  downloadName={sourceAsset.name}
                  src={sourceAsset.url}
                  controls
                  preload="metadata"
                  onLoadedMetadata={event => {
                    const duration = event.currentTarget.duration;
                    if (Number.isFinite(duration) && duration > 0)
                      setFileDuration(duration);
                  }}
                  aria-label={ui("Voice-note preview: {{name}}", {
                    name: sourceAsset.name,
                  })}
                  aria-describedby="voice-source-description"
                  className="mt-3 w-full"
                />
              </div>
            ) : null}

            <div className="my-5 flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <span className="text-xs uppercase tracking-wider text-foreground/70">
                {ui("or existing asset")}
              </span>
              <div className="h-px flex-1 bg-border" />
            </div>

            <label
              className="mb-2 block text-xs font-medium"
              htmlFor="saved-audio"
            >
              {ui("Saved audio")}
            </label>
            <StudioSelect
              id="saved-audio"
              disabled={Boolean(busyAction)}
              value={sourceAsset?.id ?? ""}
              onChange={event => {
                const asset =
                  audioAssets.find(
                    candidate => candidate.id === event.target.value
                  ) ?? null;
                setSourceAsset(asset);
                setFile(null);
                setFileDuration(undefined);
                setTranscription("");
                setTranscriptionProvenance(null);
                setGeneratedScript(null);
                setSpeechText("");
                setSpeechAsset(null);
                invalidateVoiceAttestation();
              }}
              className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            >
              <option value="">{ui("No saved audio selected")}</option>
              {audioAssets.map(asset => (
                <option key={asset.id} value={asset.id}>
                  {asset.name}
                </option>
              ))}
            </StudioSelect>

            <p className="mt-4 flex items-center gap-1.5 text-xs text-foreground/65">
              <Sparkles className="h-3 w-3 text-primary" aria-hidden="true" />
              {ui("REELassati AI transcription")}
            </p>
            {typeof error === "object" && error?.action === "transcribe" && notice}
            <div className="mt-2 flex gap-2">
              <StudioSelect
                aria-label={ui("Transcription language")}
                disabled={Boolean(busyAction)}
                value={language}
                onChange={event => setLanguage(event.target.value)}
                className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
              >
                {CONTENT_LANGUAGES.map(item => (
                  <option key={item.code} value={item.code}>
                    {localizedLanguageLabel(
                      item.code,
                      i18n.resolvedLanguage || "en"
                    )}
                  </option>
                ))}
              </StudioSelect>
              <button
                type="button"
                onClick={() => void handleTranscribe()}
                disabled={
                  (!sourceAsset && !file) ||
                  Boolean(busyAction) ||
                  !capabilities.transcription ||
                  !(sourceAsset?.duration || fileDuration)
                }
                className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busyAction === "transcribe" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {uploadProgress > 0 && uploadProgress < 100
                      ? ui("Uploading {{progress}}%", {
                          progress: uploadProgress,
                        })
                      : ui("Transcribing")}
                  </>
                ) : (
                  <>
                    <AudioLines className="h-4 w-4" />
                    {ui("Transcribe ·")}{" "}
                    {timedCreditCost(
                      sourceAsset?.duration ?? fileDuration,
                      AI_CREDIT_COSTS.transcriptionPerMinute
                    )}{" "}
                    {ui("credits")}
                  </>
                )}
              </button>
            </div>
          </section>

          <AnimatePresence mode="wait">
            {transcription ? (
              <motion.section
                key="transcript"
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                className="rounded-xl border border-border bg-surface p-5"
              >
                <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="mono-eyebrow mb-1 text-primary">
                      {ui("Transcript")}
                    </p>
                    <h2 className="text-sm font-medium">
                      {ui("Clean the thought before writing")}
                    </h2>
                  </div>
                  <span className="rounded-full bg-foreground/[0.06] px-2.5 py-1 text-xs text-foreground/65">
                    {segmentCount} {ui("timestamped segments")}
                  </span>
                </div>
                <AiProvenanceBadge
                  provenance={transcriptionProvenance || undefined}
                />
                <textarea
                  value={transcription}
                  onChange={event => {
                    setTranscription(
                      withoutTextProvenanceMarker(event.target.value)
                    );
                    setTranscriptionProvenance(null);
                    setGeneratedScript(null);
                  }}
                  rows={15}
                  aria-label={ui("Editable transcript")}
                  className="w-full resize-y rounded-lg border border-border bg-background px-4 py-3 text-sm leading-relaxed"
                />
                <p className="mt-2 text-xs text-foreground/65">
                  {ui(
                    "Transcript edits affect the script brief. The original uploaded audio asset remains unchanged."
                  )}
                </p>

                <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                  <StudioSelect
                    value={scriptPlatform}
                    onChange={event =>
                      setScriptPlatform(event.target.value as Platform)
                    }
                    aria-label={ui("Script platform")}
                    className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  >
                    {SCRIPT_PLATFORMS.map(item => (
                      <option key={item.value} value={item.value}>
                        {ui(item.label)}
                      </option>
                    ))}
                  </StudioSelect>
                  <button
                    type="button"
                    onClick={() => void handleGenerateScript()}
                    disabled={
                      !transcription.trim() ||
                      (generatedScript !== null && delivery.state(generatedScript) === "saving") ||
                      Boolean(busyAction) ||
                      !capabilities.ai
                    }
                    className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {busyAction === "script" ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {ui("Writing from transcript")}
                      </>
                    ) : (
                      <>
                        <FileText className="h-4 w-4" />
                        {ui("Turn into short-form script")} · {scriptCost} {ui("credits")}
                      </>
                    )}
                  </button>
                </div>
              </motion.section>
            ) : (
              <motion.section
                key="transcript-empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex min-h-48 flex-col items-center justify-center rounded-xl border border-border bg-surface p-5 text-center"
              >
                <AudioLines className="h-6 w-6 text-primary/50" />
                <h2 className="mt-3 text-sm font-medium text-foreground/65">
                  {ui("Your transcript will stay editable")}
                </h2>
                <p className="mt-2 max-w-sm break-words text-sm text-foreground/65">
                  {sourceAsset?.name ?? file?.name ?? ui("Choose an audio file")}
                </p>
              </motion.section>
            )}
          </AnimatePresence>

          {generatedScript ? (
            <motion.section
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-border bg-surface p-5"
            >
              <div className="mb-4 flex items-start justify-between gap-3">
                <div>
                  {delivery.state(generatedScript) === "failed" ? (
                    <div role="alert" className="mb-2 text-sm text-amber-700 dark:text-amber-300">
                      {ui("Save failed")}{" "}
                      <button type="button" className="font-medium underline"
                        onClick={() => void delivery.retry(generatedScript)}>
                        {ui("Retry saving without generating again")}
                      </button>
                    </div>
                  ) : (
                    <p role="status" className="mono-eyebrow mb-1 text-primary">
                      {delivery.state(generatedScript) === "saved" ? ui("Saved script") : ui("Saving…")}
                    </p>
                  )}
                  <h2 className="text-sm font-medium">
                    {generatedScript.title}
                  </h2>
                  <p className="mt-1 text-xs text-foreground/65">
                    {generatedScript.platform} · {generatedScript.duration}s
                  </p>
                  <div className="mt-2">
                    <AiProvenanceBadge
                      provenance={generatedScript.provenance}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void copyScript()}
                  className="rounded-lg p-2 hover:bg-background"
                  aria-label={ui("Copy generated script")}
                >
                  {copied ? (
                    <Check className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <Copy className="h-4 w-4" />
                  )}
                </button>
              </div>
              <div className="space-y-3">
                <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                  <p className="text-xs font-medium uppercase tracking-wider text-primary">
                    {ui("Hook")}
                  </p>
                  <p className="mt-2 text-base font-semibold">
                    {generatedScript.hook}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground/70">
                    {generatedScript.body}
                  </p>
                </div>
                <div className="rounded-lg border border-border bg-background p-4">
                  <p className="text-xs font-medium uppercase tracking-wider text-foreground/65">
                    {ui("Call to action")}
                  </p>
                  <p className="mt-2 text-sm font-medium">
                    {generatedScript.cta}
                  </p>
                </div>
              </div>
            </motion.section>
          ) : null}

          {file || sourceAsset || transcription ? (
            <button
              type="button"
              onClick={resetSource}
              disabled={Boolean(busyAction)}
              className="w-full rounded-lg border border-border bg-surface py-2 text-sm font-medium transition-colors hover:border-primary/45 disabled:opacity-45"
            >
              {ui("Start a new voice note")}
            </button>
          ) : null}
        </div>
        <div
          className={`min-w-0 space-y-4 ${requestedScript ? "order-first lg:order-last" : ""}`}
        >
          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-medium">
                  {ui("Speech synthesis")}
                </h2>
                <p className="mt-1 text-xs text-foreground/65">
                  {ui("Render approved copy into a saved audio asset.")}
                </p>
              </div>
              <Volume2 className="h-5 w-5 text-primary" />
            </div>
            <label
              className="mb-2 block text-xs font-medium"
              htmlFor="speech-asset-name"
            >
              {ui("Audio name")}
            </label>
            <input
              id="speech-asset-name"
              value={speechAssetName}
              maxLength={110}
              onChange={event => setSpeechAssetName(event.target.value)}
              placeholder={ui("Launch voice-over — final")}
              className="mb-4 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />
            <label
              className="mb-2 block text-xs font-medium"
              htmlFor="speech-copy"
            >
              {ui("Copy to speak")}
            </label>
            {heldOpening && requestedScript && !speechText && (
              <p role="status" className="mb-2 rounded-lg border border-amber-500/30 p-3 text-xs">
                {ui("Review the generated hook, body, and ending. Check factual claims, then save the script or continue refining it.")}{" "}
                <Link
                  className="font-medium underline"
                  to={"/dashboard/script?script=" + encodeURIComponent(requestedScript.id)}
                >
                  {ui("Script Generator")}
                </Link>
              </p>
            )}
            <textarea
              id="speech-copy"
              value={speechText}
              onChange={event => {
                const next = speechCopy(event.target.value);
                if (next === speechText) return;
                setSpeechText(next);
                invalidateVoiceAttestation();
              }}
              rows={5}
              placeholder={ui(
                "Paste final voice-over copy or transcribe a note first."
              )}
              className="w-full resize-y rounded-lg border border-border bg-background px-3 py-3 text-sm leading-relaxed"
            />
            <label
              className="mb-2 mt-4 block text-sm font-medium"
              htmlFor="voice-id"
            >
              {ui("Voice")}
            </label>
            <VoiceSelector
              id="voice-id"
              specialist={capabilities.specialistModels}
              value={voiceId}
              onChange={voice => {
                setVoiceId(voice);
                invalidateVoiceAttestation();
              }}
            />
            <p className="mt-2 text-xs leading-relaxed text-foreground/65">
              {ui(
                "Choose the voice that fits your story. Your generated audio stays in this brand’s Library."
              )}
            </p>
            <p className="mt-3 flex items-center gap-1.5 text-xs text-foreground/65">
              <Sparkles className="h-3 w-3 text-primary" aria-hidden="true" />
              {ui("REELassati AI-generated audio")}
            </p>
            {typeof error === "object" && error?.action === "speech" && notice}
            <label className="mt-2 flex items-start gap-2 rounded-lg border border-border bg-background p-3 text-xs leading-relaxed text-foreground/60">
              <input
                type="checkbox"
                checked={voiceRightsConfirmed}
                onChange={event =>
                  setVoiceRightsConfirmed(event.target.checked)
                }
                className="mt-0.5 accent-primary"
              />
              <span>
                {ui(
                  "I may use this text and voice. If the voice identifies a real person, I have documented consent or another verified legal basis."
                )}
              </span>
            </label>
            <button
              type="button"
              onClick={() => void handleSynthesize()}
              disabled={
                !speechText.trim() ||
                !voiceId.trim() ||
                !speechAssetName.trim() ||
                !voiceRightsConfirmed ||
                Boolean(busyAction) ||
                !capabilities.speech
              }
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2 text-sm font-medium text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {busyAction === "speech" ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {ui("Synthesizing")}
                </>
              ) : (
                <>
                  <Sparkles className="h-4 w-4" />
                  {ui("Generate speech")}
                  {speechText.trim() && <> · {speechCreditsText(speechCredits, getUiLocale())}</>}
                </>
              )}
            </button>

            {speechAsset ? (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="mt-4 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                  <Save className="h-3.5 w-3.5" />
                  {ui("Saved to your audio library")}
                </div>
                <div className="mt-2">
                  <AiProvenanceBadge provenance={speechAsset.provenance} />
                </div>
                <AudioPlayer
                  src={speechAsset.url}
                  downloadName={speechAsset.name}
                  controls
                  preload="metadata"
                  aria-label={ui("Generated speech preview: {{name}}", {
                    name: speechAsset.name,
                  })}
                  aria-describedby="generated-speech-transcript"
                  className="mt-3 w-full"
                />
                <p id="generated-speech-transcript" className="sr-only">
                  {ui("Spoken text:")} {speechText}
                </p>
                <EditAssetLink
                  assetId={speechAsset.id}
                  label={ui("Add audio to Edit")}
                  className="mt-3"
                />
              </motion.div>
            ) : null}
          </section>
        </div>
      </div>
    </div>
  );
}
