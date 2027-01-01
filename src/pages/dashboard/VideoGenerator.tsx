import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { StudioSelect } from "@/components/ui/studio-select";
import { ScenePresets } from "@/components/studio/ScenePresets";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Layers3,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  WandSparkles,
} from "lucide-react";
import type {
  Asset,
  GenerationJob,
  ScriptDraft,
  WorkspaceEvent,
} from "@contracts/workspace";
import { platformApi } from "@/lib/platform-api";
import {
  getTemplateById,
  VIDEO_PROMPT_TEMPLATES,
} from "@/lib/videoPromptTemplates";
import { useWorkspace } from "@/providers/workspace";
import { CREDIT_QUOTE_CHANGED } from "@contracts/action-tariff";
import { quoteWorkspace } from "@/lib/quote-workspace";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { EditAssetLink } from "@/components/studio/EditAssetLink";
import { writeClipboardText } from "@/lib/clipboard";
import posthog from "@/lib/posthog";
import { clipControls, frameUrlError, VIDEO_DELIVERY_MISMATCH } from "@contracts/video-controls";
import { videoCreditCost } from "@contracts/billing";
import { useAuth } from "@/hooks/useAuth";
import { selectedBrand } from "@/lib/workspace-scope";
import {
  scriptForVideo,
  scriptShotDirection,
} from "@/lib/script-visual-plan";

const RATIOS = [
  { id: "9:16" as const, name: "9:16", description: "Reels, TikTok, Shorts" },
  { id: "16:9" as const, name: "16:9", description: "Landscape video" },
  { id: "1:1" as const, name: "1:1", description: "Square feed" },
];

const DURATIONS = Array.from({ length: 13 }, (_, index) => index + 3);
const DURATION_PATTERN = /\b(\d{1,2})\s*(?:seconds?|secs?|s)\b/gi;

interface PromptDirection {
  subject: string;
  action: string;
  location: string;
  camera: string;
  mood: string;
  dialogue: string;
  sound: string;
  avoid: string;
}

const EMPTY_DIRECTION: PromptDirection = {
  subject: "",
  action: "",
  location: "",
  camera: "",
  mood: "",
  dialogue: "",
  sound: "",
  avoid: "",
};

function buildScene(direction: PromptDirection) {
  return [
    direction.subject ? `Subject: ${direction.subject.trim()}.` : "",
    direction.action ? `Action: ${direction.action.trim()}.` : "",
    direction.location ? `Location: ${direction.location.trim()}.` : "",
    direction.camera ? `Camera direction: ${direction.camera.trim()}.` : "",
    direction.mood ? `Mood and lighting: ${direction.mood.trim()}.` : "",
    direction.dialogue
      ? `Spoken dialogue: "${direction.dialogue.trim()}".`
      : "",
    direction.sound ? `Sound direction: ${direction.sound.trim()}.` : "",
    direction.avoid ? `Avoid: ${direction.avoid.trim()}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function upsertJob(jobs: GenerationJob[], job: GenerationJob) {
  return [job, ...jobs.filter(candidate => candidate.id !== job.id)];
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

export default function VideoGenerator() {
  const [searchParams] = useSearchParams();
  const id = searchParams.get("script")?.trim();
  return id ? <ScriptVideo key={id} id={id} /> : <VideoDirector />;
}

function ScriptVideo({ id }: { id: string }) {
  const ui = useUiText();
  const { workspace, loading } = useWorkspace();
  const { user, loading: authLoading } = useAuth();
  if (
    loading ||
    authLoading ||
    !user?.email ||
    workspace.profile.email.toLowerCase() !== user.email.toLowerCase()
  )
    return <p role="status">{ui("Opening your script workspace…")}</p>;
  return (
    <VideoDirector
      key={JSON.stringify([user.id, user.email, selectedBrand(user.email)])}
      requestedScript={workspace.scripts.find(script => script.id === id)}
    />
  );
}

function VideoDirector({ requestedScript }: { requestedScript?: ScriptDraft }) {
  const ui = useUiText();
  const { workspace, capabilities, loading, updateWorkspace, captureForWorkspace } = useWorkspace();
  const quotedFor = quoteWorkspace(workspace.profile.email);
  const [searchParams] = useSearchParams();
  const requestedTemplate = getTemplateById(
    searchParams.get("template")?.trim() ?? ""
  );
  const [{ plan, outline, heldOpening, referenceText }] = useState(() =>
    scriptForVideo(requestedScript)
  );
  const fromDraft = Boolean(requestedScript && (!plan || plan.guide));
  // A script can already specify a locked shot or a particular camera move.
  // Never append the standard handheld look unless the creator chooses it.
  const initialTemplate = requestedTemplate ??
    (requestedScript ? undefined : VIDEO_PROMPT_TEMPLATES[0]);
  const routeStyle = useRef(requestedTemplate?.id);
  const initialSubject =
    searchParams.get("subject")?.trim().slice(0, 1200) ??
    (requestedScript && !fromDraft
      ? `Short-form visual concept for “${requestedScript.title}”`
      : "");
  const [selectedTemplate, setSelectedTemplate] = useState(
    initialTemplate?.id ?? ""
  );
  const [assetName, setAssetName] = useState(
    requestedScript ? `${requestedScript.title} · video` : "Untitled video"
  );
  const [direction, setDirection] = useState<PromptDirection>(() => ({
    ...EMPTY_DIRECTION,
    subject: initialSubject,
    action: requestedScript && !fromDraft
      ? "Create a coherent sequence that supports the supplied script"
      : "",
    dialogue: fromDraft ? "" : plan?.opening ?? "",
  }));
  const [ratio, setRatio] = useState<"16:9" | "9:16" | "1:1">(
    initialTemplate?.defaultRatio ?? "9:16"
  );
  const aspectChosen = useRef(false);
  const [draftDuration, setDuration] = useState(
    initialTemplate?.defaultDuration ?? 5
  );
  const [resolution, setResolution] = useState<"720p" | "1080p">("720p");
  const [generateAudio, setGenerateAudio] = useState(true);
  const [draftFirst, setFirstFrameUrl] = useState("");
  const [draftLast, setLastFrameUrl] = useState("");
  const [showReferences, setShowReferences] = useState(false);
  const [clipMode, setClipMode] = useState<"new" | "continue">("new");
  const [continuitySourceJobId, setContinuitySourceJobId] = useState("");
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [declaredPerson, setReferenceContainsRealPerson] =
    useState(false);
  const [realPersonConsentConfirmed, setRealPersonConsentConfirmed] =
    useState(false);
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [resultAsset, setResultAsset] = useState<Asset | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // An accepted order can finish even if the status reply is lost. Keep
  // its read-only recovery distinct from starting another paid order.
  const [statusInterrupted, setStatusInterrupted] = useState(false);
  const checkJob =
    statusInterrupted && !submitting && !activeJobId && !resultAsset &&
    job?.status !== "failed" ? job : null;
  const [promptCopied, setPromptCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const template = getTemplateById(selectedTemplate);
  const assetById = useMemo(
    () => new Map(workspace.assets.map(asset => [asset.id, asset])),
    [workspace.assets]
  );
  const completedVideoJobs = useMemo(
    () =>
      workspace.jobs.filter(
        candidate =>
          candidate.type === "video" &&
          candidate.status === "completed" &&
          candidate.resultAssetId &&
          assetById.has(candidate.resultAssetId)
      ),
    [assetById, workspace.jobs]
  );
  const continuitySourceJob = completedVideoJobs.find(
    candidate => candidate.id === continuitySourceJobId
  );
  const { duration, firstFrameUrl, lastFrameUrl, videoReady } = useMemo(
    () => clipControls(clipMode, draftDuration, {
      firstFrameUrl: draftFirst, lastFrameUrl: draftLast,
    }, capabilities),
    [clipMode, draftDuration, draftFirst, draftLast, capabilities]
  );
  const priorConsentRequired =
    clipMode === "continue" && continuitySourceJob?.continuity?.requiresPersonConsent === true;
  const referenceContainsRealPerson = declaredPerson || priorConsentRequired;
  const canContinueInstead = clipMode === "new" && capabilities.videoContinuation && completedVideoJobs.length > 0;
  const generationCreditCost = videoCreditCost({
    duration,
    resolution,
    generateAudio,
    continuation: clipMode === "continue",
  }, capabilities.specialistModels);
  const scene = useMemo(() => buildScene(direction), [direction]);
  const enhancedPrompt = useMemo(() => {
    if (!scene) return "";
    // buildScene already contains every field, including the spoken line.
    const styled = template?.buildPrompt(scene) ?? scene;
    const nextDirection = `${styled} Deliver one coherent ${duration}-second video in ${ratio}.`;
    if (clipMode !== "continue" || !continuitySourceJob) {
      return nextDirection;
    }
    return [
      "CONTINUITY LOCK: continue directly from the selected previous clip.",
      "Keep the same subject identity, wardrobe, props, environment, scene state, lighting, lens and visual language.",
      `Next direction: ${nextDirection}`,
    ].join(" ");
  }, [
    clipMode,
    continuitySourceJob,
    duration,
    ratio,
    scene,
    template,
  ]);

  const mentionedDurations = useMemo(() => {
    const values = new Set<number>();
    const userText = Object.values(direction).join(" ");
    for (const match of userText.matchAll(DURATION_PATTERN)) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed)) values.add(parsed);
    }
    return Array.from(values);
  }, [direction]);

  const durationConflict = mentionedDurations.some(
    mentioned => mentioned !== duration
  );
  const firstFrameError = frameUrlError(firstFrameUrl);
  const lastFrameError = frameUrlError(lastFrameUrl);

  useEffect(() => {
    if (loading || activeJobId || job) return;
    const resumable = workspace.jobs.find(
      candidate =>
        candidate.type === "video" &&
        (candidate.status === "pending" || candidate.status === "in_progress")
    );
    if (!resumable) return;
    const timer = window.setTimeout(() => {
      setJob(resumable);
      setActiveJobId(resumable.id);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeJobId, job, loading, workspace.jobs]);

  useEffect(() => {
    if (!activeJobId) return;
    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const scope = await captureForWorkspace();
        if (cancelled) return;
        const result = await platformApi.videoJob(activeJobId, { scope });
        if (cancelled) return;
        setJob(result.job);

        if (
          result.job.status === "completed" ||
          result.job.status === "failed"
        ) {
          setActiveJobId(null);
          if (result.asset) setResultAsset(result.asset);
          await updateWorkspace(current => ({
            ...current,
            jobs: upsertJob(current.jobs, result.job),
            assets: result.asset
              ? [
                  result.asset,
                  ...current.assets.filter(
                    candidate => candidate.id !== result.asset?.id
                  ),
                ]
              : current.assets,
            activity: [
              createEvent(
                "generation",
                result.job.status === "completed"
                  ? "Video generated"
                  : "Video generation failed",
                result.asset?.name ??
                  result.job.error ??
                  template?.name ??
                  "Video generation"
              ),
              ...current.activity,
            ].slice(0, 100),
          }));
          return;
        }

        timer = window.setTimeout(() => void poll(), 15_000);
      } catch (cause) {
        if (cancelled) return;
        setActiveJobId(null);
        setStatusInterrupted(true);
        setError(
          cause instanceof Error
            ? cause.message
            : "The video job status could not be checked."
        );
      }
    };

    timer = window.setTimeout(() => void poll(), 4_000);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [activeJobId, template?.name, updateWorkspace, captureForWorkspace]);

  const invalidateRightsAttestations = () => {
    setRightsConfirmed(false);
    setRealPersonConsentConfirmed(false);
    requestIdRef.current = null;
  };

  const updateDirection = (field: keyof PromptDirection, value: string) => {
    if (direction[field] === value) return;
    setDirection(current => ({ ...current, [field]: value }));
    invalidateRightsAttestations();
  };

  const selectTemplate = (id: string) => {
    if (id === selectedTemplate) return;
    const next = getTemplateById(id);
    setSelectedTemplate(id);
    invalidateRightsAttestations();
    // A style supplies the look. Keep the chosen shot length, credit
    // estimate and any format selected by the creator.
    if (next && !aspectChosen.current && clipMode === "new") setRatio(next.defaultRatio);
  };

  // A new explicit style route can reuse this director. Keep the chosen shot,
  // format and duration, and clear consent just as for a manual selection.
  useLayoutEffect(() => {
    if (routeStyle.current === requestedTemplate?.id) return;
    routeStyle.current = requestedTemplate?.id;
    selectTemplate(initialTemplate?.id ?? "");
  });

  const handleGenerate = async () => {
    if (
      checkJob ||
      activeJobId ||
      !scene ||
      !videoReady ||
      submitting ||
      firstFrameError ||
      lastFrameError ||
      (clipMode === "continue" && !continuitySourceJob) ||
      !rightsConfirmed ||
      (referenceContainsRealPerson && !realPersonConsentConfirmed)
    ) {
      return;
    }
    setSubmitting(true);
    setStatusInterrupted(false);
    setError(null);
    setJob(null);
    setResultAsset(null);

    try {
      const scope = await captureForWorkspace();
      const requestId = requestIdRef.current || crypto.randomUUID();
      requestIdRef.current = requestId;
      const result = await platformApi.createVideo({
        requestId,
        acceptedCredits: generationCreditCost,
        assetName: assetName.trim(),
        prompt: enhancedPrompt,
        duration,
        aspectRatio: ratio,
        resolution,
        generateAudio,
        firstFrameUrl: firstFrameUrl.trim() || undefined,
        lastFrameUrl: lastFrameUrl.trim() || undefined,
        continuitySourceJobId:
          clipMode === "continue" ? continuitySourceJob?.id : undefined,
        projectId: workspace.projects[0]?.id,
        rightsConfirmed,
        referenceContainsRealPerson,
        realPersonConsentConfirmed,
      }, { scope, quotedFor });
      setJob(result.job);
      setActiveJobId(result.job.id);
      requestIdRef.current = null;
      posthog?.capture("video_generation_started", {
        template_id: selectedTemplate || "custom",
        aspect_ratio: ratio,
        duration_seconds: duration,
        resolution,
        generate_audio: generateAudio,
        has_reference_frames: Boolean(
          firstFrameUrl.trim() || lastFrameUrl.trim()
        ),
        continuity_mode: clipMode,
      });
      await updateWorkspace(current => ({
        ...current,
        jobs: upsertJob(current.jobs, result.job),
        activity: [
          createEvent(
            "generation",
            clipMode === "continue"
              ? "Video continuation started"
              : "Video generation started",
            `${template?.name ?? "Custom style"} · ${duration}s · ${ratio}`
          ),
          ...current.activity,
        ].slice(0, 100),
      }));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Video generation could not start."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const copyPrompt = async () => {
    if (!enhancedPrompt) return;
    try {
      await writeClipboardText(enhancedPrompt);
      setPromptCopied(true);
      window.setTimeout(() => setPromptCopied(false), 1800);
    } catch {
      setError(
        ui(
          "Clipboard access is blocked. Select the prompt preview and copy it manually."
        )
      );
    }
  };

  return (
    <div className="creation-workspace mx-auto max-w-6xl">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {ui("Video Generator")}
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm text-foreground/60">
          {ui("Describe your scene, choose a visual style, and create a clip.")}
        </p>
      </div>

      {!loading && !videoReady ? (
        <div
          className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"
          role="status"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-medium">
              {canContinueInstead ? ui("New scene") : ui("Video generation is not configured")}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-foreground/70">
              {canContinueInstead ? ui("New scenes are temporarily unavailable. Choose Continue a clip to extend a saved video.") : ui(
                "Video generation is temporarily unavailable. Prompt design remains available in the meantime."
              )}
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(300px,0.85fr)]">
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="mb-3 flex items-center gap-2">
              <Layers3 className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-medium">{ui("Clip continuity")}</h2>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(["new", "continue"] as const).map(mode => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={clipMode === mode}
                  onClick={() => {
                    if (mode === clipMode) return;
                    setClipMode(mode);
                    if (mode === "new") setContinuitySourceJobId("");
                    else if (!continuitySourceJobId && completedVideoJobs[0]) {
                      setContinuitySourceJobId(completedVideoJobs[0].id);
                    }
                    invalidateRightsAttestations();
                  }}
                  className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                    clipMode === mode
                      ? "border-primary bg-primary/5 text-primary"
                      : "border-border bg-background hover:border-primary/35"
                  }`}
                >
                  {mode === "new" ? ui("New scene") : ui("Continue a clip")}
                </button>
              ))}
            </div>

            {clipMode === "continue" ? (
              completedVideoJobs.length > 0 ? (
                <div className="mt-4">
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="continuity-source"
                  >
                    {ui("Previous clip")}
                  </label>
                  <StudioSelect
                    id="continuity-source"
                    value={continuitySourceJobId}
                    onChange={event => {
                      setContinuitySourceJobId(event.target.value);
                      invalidateRightsAttestations();
                    }}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  >
                    {completedVideoJobs.map(candidate => {
                      const asset = candidate.resultAssetId
                        ? assetById.get(candidate.resultAssetId)
                        : undefined;
                      return (
                        <option key={candidate.id} value={candidate.id}>
                          {asset?.name ?? "Generated clip"} ·{" "}
                          {new Date(candidate.createdAt).toLocaleDateString(
                            getUiLocale()
                          )}
                        </option>
                      );
                    })}
                  </StudioSelect>
                  <p className="mt-2 text-xs leading-relaxed text-foreground/65">
                    {ui(
                      "The saved clip and scene direction guide the next shot. Frame URLs apply only to new scenes."
                    )}
                  </p>
                </div>
              ) : (
                <p className="mt-4 rounded-lg border border-border bg-background p-3 text-xs leading-relaxed text-foreground/70">
                  {ui(
                    "Generate one clip first. Completed clips will appear here as continuity sources."
                  )}
                </p>
              )
            ) : (
              <p className="mt-3 text-xs leading-relaxed text-foreground/65">
                {ui("Starts a fresh subject, setting, and visual sequence.")}
              </p>
            )}
          </section>

          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-sm font-medium">{ui("Scene direction")}</p>
                <p className="mt-1 text-xs text-foreground/65">
                  {ui(
                    "Be concrete. The selected style adds camera and production language."
                  )}
                </p>
              </div>
              <WandSparkles className="h-5 w-5 text-primary" />
            </div>

            {heldOpening && clipMode === "new" && (
              <p role="status" className="mb-4 text-xs leading-relaxed">
                {ui("Review the generated hook, body, and ending. Check factual claims, then save the script or continue refining it.")}
              </p>
            )}
            {referenceText && clipMode === "new" && (
              <section className="mb-4 space-y-3 rounded-lg border border-border p-3 text-xs">
                <h3 className="font-medium">{ui("Draft")} · {ui("Spoken")}</h3>
                <p className="max-h-64 overflow-auto whitespace-pre-wrap break-words leading-relaxed">
                  {referenceText}
                </p>
              </section>
            )}
            {outline && clipMode === "new" && (
              <section className="mb-4 space-y-3 rounded-lg border border-border p-3 text-xs">
                <h3 className="font-medium">
                  {ui("Draft")} · {ui("Spoken")} · {ui("Estimate")} · {outline.duration}s
                </h3>
                {outline.beats.map(beat => (
                  <p key={beat.field} className="break-words">
                    <strong>{beat.start}–{beat.end}s</strong> · {beat.spoken}
                  </p>
                ))}
                {(outline.duration <= 15 && outline.narration.length <= 1_200
                  ? [{start: 0, end: outline.duration, spoken: outline.narration}]
                  : outline.beats
                ).map(line => {
                  const target = Math.max(3, Math.ceil(line.end - line.start));
                  if (target > 15 || line.spoken.length > 1_200) return null;
                  return (
                    <div className="space-y-1" key={line.start}>
                      <p className="text-foreground/65">
                        {ui("Estimate")} · {target}s · {ui("Generate video ·")} {videoCreditCost({
                          duration: target, resolution, generateAudio, continuation: false,
                        }, capabilities.specialistModels)} {ui("credits")}
                      </p>
                      <button type="button" disabled={submitting}
                        className="rounded border border-border px-2 py-1 font-medium hover:border-primary"
                        onClick={() => {
                          setDuration(target);
                          setDirection(current => ({ ...current, dialogue: line.spoken }));
                          invalidateRightsAttestations();
                        }}>
                        {ui("Dialogue")} · {line.start}–{line.end}s · {ui("Use as starting point")} · {ui("Free to use · no AI credits")}
                      </button>
                    </div>
                  );
                })}
              </section>
            )}
            {plan && clipMode === "new" && (
              <details open={plan.guide ? true : undefined} className="mb-4 rounded-lg border border-border p-3 text-xs">
                <summary className="cursor-pointer break-words font-medium">
                  {plan.guide?.label ?? ui("Beat plan")} · {plan.opening}
                </summary>
                {plan.screenText && (
                  <p className="mt-2 break-words">
                    {ui("On screen")} · {plan.screenText}
                  </p>
                )}
                <p className="my-2 text-foreground/65">
                  {plan.edited && plan.shots[0]?.start !== 0
                    ? ui(
                        "The spoken script has changed. These generated options remain available; revise the beat plan before using it with the edited narration."
                      )
                    : ui(
                        "Planned seconds, spoken lines and production direction. Review the timings after recording."
                      )}
                </p>
                <ol className="max-h-64 space-y-3 overflow-y-auto">
                  {plan.shots.map(shot => {
                    const target = plan.guide ? shot.end : duration;
                    const fields = scriptShotDirection(shot, target);
                    return (
                      <li
                        key={shot.start}
                        className="space-y-1 break-words border-t border-border pt-2"
                      >
                        <p>
                          {ui("Planned time")} · {shot.start}–{shot.end}s
                        </p>
                        <p>
                          {ui("Spoken")} · {shot.spoken}
                        </p>
                        <p>
                          {ui("Visual")} · {shot.visual}
                        </p>
                        {plan.guide?.camera && (
                          <p>{ui("Camera movement")} · {plan.guide.camera}</p>
                        )}
                        {shot.screenText && (
                          <p>
                            {ui("On screen")} · {shot.screenText}
                          </p>
                        )}
                        {fields && plan.guide && (
                          <p className="text-foreground/65">
                            {ui("Estimate")} · {target}s · {ui("Generate video ·")} {videoCreditCost({
                              duration: target, resolution, generateAudio, continuation: false,
                            }, capabilities.specialistModels)} {ui("credits")}
                          </p>
                        )}
                        {fields ? (
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => {
                              if (plan.guide) setDuration(target);
                              setDirection(current => ({
                                ...current,
                                ...(plan.guide && !current.subject.trim()
                                  ? { subject: plan.guide.subject || plan.opening } : {}),
                                ...(plan.guide?.camera && !current.camera.trim()
                                  ? { camera: plan.guide.camera } : {}),
                                ...fields,
                              }));
                              invalidateRightsAttestations();
                            }}
                            className="rounded border border-border px-2 py-1 font-medium hover:border-primary"
                          >
                            {ui("Use as starting point")} · {shot.start}–
                            {shot.end}s
                            {plan.guide && <> · {ui("Free to use · no AI credits")}</>}
                          </button>
                        ) : (
                          <p className="text-foreground/65">
                            {ui("Duration")} · {duration}s · {ui("Planned time")} ·{" "}
                            {(shot.end - shot.start).toFixed(2)}s
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              </details>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label
                  className="mb-2 block text-xs font-medium"
                  htmlFor="director-subject"
                >
                  {ui("Subject")}
                </label>
                <textarea
                  rows={2}
                  id="director-subject"
                  value={direction.subject}
                  onChange={event =>
                    updateDirection("subject", event.target.value)
                  }
                  placeholder={ui("A ceramic artist in her late twenties")}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  className="mb-2 block text-xs font-medium"
                  htmlFor="director-action"
                >
                  {ui("Action")}
                </label>
                <input
                  id="director-action"
                  value={direction.action}
                  onChange={event =>
                    updateDirection("action", event.target.value)
                  }
                  placeholder={ui("Glazes a finished cup, then reveals it")}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label
                  className="mb-2 block text-xs font-medium"
                  htmlFor="director-location"
                >
                  {ui("Location")}
                </label>
                <input
                  id="director-location"
                  value={direction.location}
                  onChange={event =>
                    updateDirection("location", event.target.value)
                  }
                  placeholder={ui("A sunlit working studio")}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                />
              </div>
            </div>
            <details className="mt-4 rounded-xl border border-border p-4">
              <summary className="cursor-pointer text-sm font-medium">
                {ui("Camera, lighting, dialogue and sound")}
              </summary>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="director-camera"
                  >
                    {ui("Camera movement")}
                  </label>
                  <input
                    id="director-camera"
                    value={direction.camera}
                    onChange={event =>
                      updateDirection("camera", event.target.value)
                    }
                    placeholder={ui("Slow push-in, then a macro detail")}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="director-mood"
                  >
                    {ui("Mood and light")}
                  </label>
                  <input
                    id="director-mood"
                    value={direction.mood}
                    onChange={event =>
                      updateDirection("mood", event.target.value)
                    }
                    placeholder={ui("Warm morning light, tactile and calm")}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="director-dialogue"
                  >
                    {ui("Dialogue")}
                  </label>
                  <textarea
                    id="director-dialogue"
                    rows={3}
                    value={direction.dialogue}
                    onChange={event =>
                      updateDirection("dialogue", event.target.value)
                    }
                    placeholder={ui(
                      "The detail that makes every cup different."
                    )}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="director-sound"
                  >
                    {ui("Sound")}
                  </label>
                  <input
                    id="director-sound"
                    value={direction.sound}
                    onChange={event =>
                      updateDirection("sound", event.target.value)
                    }
                    placeholder={ui("Brush on clay, room tone, no music")}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="director-avoid"
                  >
                    {ui("Avoid")}
                  </label>
                  <input
                    id="director-avoid"
                    value={direction.avoid}
                    onChange={event =>
                      updateDirection("avoid", event.target.value)
                    }
                    placeholder={ui("Extra fingers, warped cup, logos")}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </div>
              </div>
            </details>

            {durationConflict ? (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                <p>
                  {ui("Your direction mentions")}{" "}
                  {mentionedDurations.join(", ")}{" "}
                  {ui("seconds, but output is set to")} {duration}{" "}
                  {ui(
                    "seconds. The output setting wins; align the wording to avoid contradictory motion."
                  )}
                </p>
              </div>
            ) : null}

            {clipMode === "new" && <button
              type="button"
              onClick={() => setShowReferences(current => !current)}
              aria-expanded={showReferences}
              className="mt-5 flex items-center gap-2 text-xs font-medium text-primary"
            >
              <ImageIcon className="h-3.5 w-3.5" />
              {showReferences
                ? ui("Hide reference frames")
                : ui("Add reference frames")}
            </button>}

            {clipMode === "new" && showReferences ? (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="first-frame-url"
                  >
                    {ui("First frame URL")}
                  </label>
                  <input
                    id="first-frame-url"
                    type="url"
                    inputMode="url"
                    value={draftFirst}
                    onChange={event => {
                      if (event.target.value === draftFirst) return;
                      setFirstFrameUrl(event.target.value);
                      invalidateRightsAttestations();
                    }}
                    placeholder="https://cdn.example.com/frame.jpg"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                  {firstFrameError ? (
                    <p className="mt-1 text-xs text-red-500">
                      {ui(firstFrameError)}
                    </p>
                  ) : null}
                </div>
                <div>
                  <label
                    className="mb-2 block text-xs font-medium"
                    htmlFor="last-frame-url"
                  >
                    {ui("Last frame URL")}
                  </label>
                  <input
                    id="last-frame-url"
                    type="url"
                    inputMode="url"
                    value={draftLast}
                    onChange={event => {
                      if (event.target.value === draftLast) return;
                      setLastFrameUrl(event.target.value);
                      invalidateRightsAttestations();
                    }}
                    placeholder="https://cdn.example.com/frame.jpg"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                  {lastFrameError ? (
                    <p className="mt-1 text-xs text-red-500">
                      {ui(lastFrameError)}
                    </p>
                  ) : null}
                </div>
                <p className="sm:col-span-2 text-xs text-foreground/65">
                  {ui(
                    "Only public HTTPS image URLs are accepted. Browser blob URLs and local network addresses cannot be used for generation."
                  )}
                </p>
              </div>
            ) : null}
            <ScenePresets
              direction={{ ...direction }}
              onSelect={value => {
                setDirection({ ...EMPTY_DIRECTION, ...value });
                setRightsConfirmed(false);
                setRealPersonConsentConfirmed(false);
                requestIdRef.current = null;
              }}
            />
          </section>

          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="mb-3 flex items-center gap-2">
              <Film className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-medium">{ui("Visual style")}</h2>
              <span className="ml-auto text-xs text-foreground/60">
                {VIDEO_PROMPT_TEMPLATES.length} {ui("Styles")}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {VIDEO_PROMPT_TEMPLATES.map(item => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => selectTemplate(item.id)}
                  aria-pressed={selectedTemplate === item.id}
                  title={ui(item.description)}
                  className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                    selectedTemplate === item.id
                      ? "border-primary bg-primary/5"
                      : "border-border bg-background hover:border-primary/35"
                  }`}
                >
                  {ui(item.name)}
                </button>
              ))}
            </div>
            {template ? (
              <p className="mt-3 text-xs leading-relaxed text-foreground/65">
                {ui(template.description)}
              </p>
            ) : null}
          </section>

          <details className="rounded-xl border border-border bg-surface p-4">
            <summary className="cursor-pointer text-xs font-medium">
              {ui("Compiled prompt")}
            </summary>
            <div className="mb-3 mt-3 flex items-center justify-between gap-3">
              <div>
                <p className="mt-0.5 text-xs text-foreground/65">
                  {template ? ui(template.name) : ui("Scene direction")} {ui("· ready to generate")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void copyPrompt()}
                disabled={!enhancedPrompt}
                className="rounded-lg p-2 hover:bg-background disabled:opacity-35"
                aria-label={ui("Copy compiled prompt")}
              >
                {promptCopied ? (
                  <Check className="h-4 w-4 text-emerald-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
            <div className="max-h-44 overflow-y-auto rounded-lg border border-border bg-background p-4">
              <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/65">
                {enhancedPrompt ||
                  "Complete the subject and action fields to compile the final prompt."}
              </p>
            </div>
            {template?.finishingNote ? (
              <p className="mt-3 rounded-lg border border-primary/15 bg-primary/5 p-3 text-xs leading-relaxed text-foreground/70">
                {ui("Finishing workflow:")} {template.finishingNote}
              </p>
            ) : null}
          </details>
        </div>
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="mb-3 flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-primary" />
              <h2 className="text-sm font-medium">{ui("Output controls")}</h2>
            </div>

            <label
              className="mb-2 block text-xs font-medium text-foreground/70"
              htmlFor="video-asset-name"
            >
              {ui("Video name")}
            </label>
            <input
              id="video-asset-name"
              value={assetName}
              maxLength={110}
              onChange={event => {
                if (event.target.value === assetName) return;
                setAssetName(event.target.value);
                requestIdRef.current = null;
              }}
              placeholder={ui("Summer launch — clip 01")}
              className="mb-4 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
            />

            <fieldset>
              <legend className="mb-2 text-xs font-medium text-foreground/70">
                {ui("Aspect ratio")}
              </legend>
              <div className="grid grid-cols-3 gap-2">
                {RATIOS.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      aspectChosen.current = true;
                      if (item.id === ratio) return;
                      setRatio(item.id);
                      invalidateRightsAttestations();
                    }}
                    aria-pressed={ratio === item.id}
                    title={ui(item.description)}
                    className={`rounded-lg border px-2 py-2 text-center transition-colors ${
                      ratio === item.id
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-border bg-background hover:border-primary/35"
                    }`}
                  >
                    <span className="block text-sm font-medium">
                      {item.name}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>

            <div className="mt-4">
              <label
                className="mb-2 block text-xs font-medium text-foreground/70"
                htmlFor="video-duration"
              >
                {ui("Duration")}
              </label>
              <StudioSelect
                id="video-duration"
                value={duration}
                onChange={event => {
                  const nextDuration = Number(event.target.value);
                  if (nextDuration === duration) return;
                  setDuration(nextDuration);
                  invalidateRightsAttestations();
                }}
                className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
              >
                {DURATIONS.filter(seconds => clipMode === "new" || seconds >= 4).map(seconds => (
                  <option key={seconds} value={seconds}>
                    {seconds} {ui("seconds")}
                  </option>
                ))}
              </StudioSelect>
            </div>

            <fieldset className="mt-4">
              <legend className="mb-2 text-xs font-medium text-foreground/70">
                {ui("Resolution")}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {(["720p", "1080p"] as const).map(value => (
                  <button
                    type="button"
                    key={value}
                    onClick={() => {
                      if (resolution === value) return;
                      setResolution(value);
                      invalidateRightsAttestations();
                    }}
                    aria-pressed={resolution === value}
                    className={`rounded-lg border py-2 text-xs font-medium ${
                      resolution === value
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-border bg-background"
                    }`}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </fieldset>

            <button
              type="button"
              aria-pressed={generateAudio}
              onClick={() => {
                setGenerateAudio(current => !current);
                invalidateRightsAttestations();
              }}
              className="mt-4 flex w-full items-center gap-3 rounded-lg border border-border bg-background p-3 text-left"
            >
              <span
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  generateAudio ? "bg-primary" : "bg-foreground/20"
                }`}
              >
                <span
                  className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
                    generateAudio ? "translate-x-5" : "translate-x-0"
                  }`}
                />
              </span>
              <span>
                <span className="flex items-center gap-1.5 text-sm font-medium">
                  <Volume2 className="h-3.5 w-3.5" />
                  {ui("Native audio")}
                </span>
                <span className="mt-0.5 block text-xs text-foreground/65">
                  {generateAudio
                    ? ui("Requested with the video")
                    : ui("Silent output requested")}
                </span>
              </span>
            </button>
          </section>

          <section className="rounded-xl border border-border bg-surface p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium uppercase tracking-wider text-foreground/65">
                  {ui("Ready to generate")}
                </p>
                <p className="mt-1 text-sm font-semibold">
                  {clipMode === "continue"
                    ? ui("Continuity Lock enabled")
                    : ui("New clip")}
                </p>
              </div>
              <Sparkles className="h-5 w-5 text-primary/60" />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-foreground/65">
              {ui("Generation uses REELassati credits inside your workspace.")}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg border border-border bg-background p-2.5">
                <span className="block text-foreground/65">{ui("Output")}</span>
                <span className="mt-1 block font-medium">
                  {duration}s · {resolution}
                </span>
              </div>
              <div className="rounded-lg border border-border bg-background p-2.5">
                <span className="block text-foreground/65">{ui("Format")}</span>
                <span className="mt-1 block font-medium">
                  {ratio} · {generateAudio ? ui("audio") : ui("silent")}
                </span>
              </div>
            </div>
            <div className="mt-4 space-y-2 rounded-lg border border-border bg-background p-3 text-xs leading-relaxed">
              <label className="flex items-start gap-2 text-foreground/65">
                <input
                  type="checkbox"
                  checked={rightsConfirmed}
                  onChange={event => setRightsConfirmed(event.target.checked)}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  {ui(
                    "I may use the prompt, brands, references, faces and voices in this generation."
                  )}
                </span>
              </label>
              <label className="flex items-start gap-2 text-foreground/65">
                <input
                  type="checkbox"
                  checked={referenceContainsRealPerson}
                  disabled={priorConsentRequired}
                  onChange={event => {
                    setReferenceContainsRealPerson(event.target.checked);
                    invalidateRightsAttestations();
                  }}
                  className="mt-0.5 accent-primary"
                />
                <span>
                  {ui(
                    "The prompt or a reference depicts an identifiable real person or imitates their voice."
                  )}
                </span>
              </label>
              {referenceContainsRealPerson ? (
                <label className="flex items-start gap-2 text-foreground/65">
                  <input
                    type="checkbox"
                    checked={realPersonConsentConfirmed}
                    onChange={event =>
                      setRealPersonConsentConfirmed(event.target.checked)
                    }
                    className="mt-0.5 accent-primary"
                  />
                  <span>
                    {ui(
                      "I hold documented consent or another verified legal basis."
                    )}
                  </span>
                </label>
              ) : null}
            </div>
            {checkJob ? (
              <div className="mt-5 grid gap-2">
                <button
                  type="button"
                  className="rounded-lg bg-primary px-3 py-3 text-sm font-medium text-white hover:bg-primary-hover"
                  onClick={() => {
                    setError(null);
                    setStatusInterrupted(false);
                    setActiveJobId(checkJob.id);
                  }}
                >
                  {ui("Check video status")}
                </button>
                <button
                  type="button"
                  className="rounded-lg border border-border px-3 py-3 text-xs hover:bg-background"
                  onClick={() => {
                    setStatusInterrupted(false);
                    setError(null);
                    invalidateRightsAttestations();
                  }}
                >
                  {ui("I want a separate video")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => void handleGenerate()}
                disabled={
                  !scene ||
                  !assetName.trim() ||
                  !videoReady ||
                  submitting ||
                  Boolean(activeJobId) ||
                  Boolean(firstFrameError) ||
                  Boolean(lastFrameError) ||
                  (clipMode === "continue" && !continuitySourceJob) ||
                  !rightsConfirmed ||
                  (referenceContainsRealPerson && !realPersonConsentConfirmed)
                }
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-3 text-sm font-medium text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {ui("Starting generation")}
                  </>
                ) : activeJobId ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {ui("Generation in progress")}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    {ui("Generate video ·")}{" "}
                    {generationCreditCost.toLocaleString(getUiLocale())}{" "}
                    {ui("credits")}
                  </>
                )}
              </button>
            )}
          </section>

          {job ? (
            <motion.section
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-border bg-surface p-5"
              aria-live="polite"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">
                    {activeJobId ? ui("Generating video") : ui("Video generation")}
                  </p>
                  {activeJobId && (
                    <p className="mt-1 text-xs text-foreground/65">
                      {job.continuity?.mode === "continue"
                        ? ui("Continuing the selected clip")
                        : ui("Creating a new clip")}
                    </p>
                  )}
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-medium uppercase tracking-wider ${
                    job.status === "completed"
                      ? "bg-emerald-500/10 text-emerald-500"
                      : job.status === "failed"
                        ? "bg-red-500/10 text-red-500"
                        : "bg-primary/10 text-primary"
                  }`}
                >
                  {job.status.replace("_", " ")}
                </span>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-background">
                <div
                  className={`h-full rounded-full transition-[width] duration-500 ${
                    job.status === "failed" ? "bg-red-500" : "bg-primary"
                  }`}
                  style={{
                    width: `${Math.max(4, Math.min(100, job.progress))}%`,
                  }}
                />
              </div>
              <div className="mt-2 flex justify-between text-xs text-foreground/65">
                <span>{ui("Progress")}</span>
                <span>{Math.round(job.progress)}%</span>
              </div>
              {job.error ? (
                <p role="alert" className="mt-3 text-xs text-red-500">
                  {job.error === VIDEO_DELIVERY_MISMATCH ? ui(VIDEO_DELIVERY_MISMATCH) : job.error}
                </p>
              ) : null}
            </motion.section>
          ) : (
            <section className="rounded-xl border border-border bg-surface p-5">
              <Film className="h-6 w-6 text-primary/45" />
              <p className="mt-3 text-sm font-medium">
                {ui("Your video will appear here")}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-foreground/65">
                {ui("Set the scene, confirm the rights, and start generation.")}
              </p>
            </section>
          )}

          {resultAsset ? (
            <motion.section
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="rounded-xl border border-border bg-surface p-5"
            >
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="text-sm font-medium">{ui("Generated asset")}</p>
                <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium uppercase text-emerald-500">
                  {ui("Saved")}
                </span>
              </div>
              <AiProvenanceBadge provenance={resultAsset.provenance} />
              <div
                className={`overflow-hidden rounded-lg bg-black ${
                  ratio === "9:16"
                    ? "aspect-[9/16]"
                    : ratio === "1:1"
                      ? "aspect-square"
                      : "aspect-video"
                }`}
              >
                <video
                  src={resultAsset.url}
                  controls
                  preload="metadata"
                  aria-label={ui("Generated video preview: {{name}}", {
                    name: resultAsset.name,
                  })}
                  aria-describedby="generated-video-caption-status"
                  className="h-full w-full object-contain"
                />
              </div>
              <p
                id="generated-video-caption-status"
                className="mt-2 text-xs leading-relaxed text-foreground/65"
              >
                {ui(
                  "Caption track not added yet. Open the asset in Edit to create and review captions before delivery."
                )}
              </p>
              <EditAssetLink
                assetId={resultAsset.id}
                label={ui("Add video to Edit")}
                className="mt-4"
              />
              <a
                href={resultAsset.url}
                download={resultAsset.name}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-background py-2 text-sm font-medium transition-colors hover:border-primary/45"
              >
                <Download className="h-4 w-4" />
                {ui("Download video")}
              </a>
              {job?.status === "completed" ? (
                <button
                  type="button"
                  onClick={() => {
                    setClipMode("continue");
                    setContinuitySourceJobId(job.id);
                    invalidateRightsAttestations();
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-primary/30 bg-primary/5 py-2 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
                >
                  <Layers3 className="h-4 w-4" />
                  {ui("Continue this clip")}
                </button>
              ) : null}
            </motion.section>
          ) : null}

          {error ? (
            <div
              className="flex items-start gap-2 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-500"
              role="alert"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{error === CREDIT_QUOTE_CHANGED ? ui(CREDIT_QUOTE_CHANGED) : error}</p>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
