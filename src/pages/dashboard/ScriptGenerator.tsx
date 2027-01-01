import { useUiText } from "@/lib/i18n/ui";
import { StudioSelect } from "@/components/ui/studio-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReferenceStylePanel } from "@/components/studio/ReferenceStylePanel";
import { REFERENCE_REVIEW_LIMITS } from "@/lib/reference-evidence";
import { ScriptWritingPack } from "@/components/studio/ScriptWritingPack";
import { normalizeScriptWritingPack } from "@contracts/script-writing-pack";
import { editorialExperiment, scriptExperiment } from "@contracts/editorial-experiments";
import { ExperimentNote } from "@/components/analytics/ExperimentNote";
import { useComparisonResult } from "@/components/analytics/comparison-handoff";
import { lazy, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useNavigate, useSearchParams } from "react-router-dom";
import { sameScriptSelection, updateScriptDraft } from "@/lib/script-visual-plan";
import { oneTakeGuide, scriptNarrationOutline } from "@/lib/one-take-guide";
import {
  AlertCircle,
  ArrowRight,
  Check,
  Clock3,
  Copy,
  FileText,
  Film,
  Library,
  MessageSquareText,
  Mic,
  PenLine,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import type {
  Platform,
  ScriptDraft,
  WorkspaceEvent,
} from "@contracts/workspace";
import {
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "@/lib/platform-api";
import { useWorkspace } from "@/providers/workspace";
import { isEditorialNotice } from "@contracts/action-tariff";
import { quoteWorkspace } from "@/lib/quote-workspace";
import { useAuth } from "@/hooks/useAuth";
import { selectedBrand } from "@/lib/workspace-scope";
import { WRITING_LANGUAGES, localizedLanguageLabel } from "@/lib/languages";
import { useTranslation } from "react-i18next";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { copyTextWithProvenance } from "@/lib/provenance";
import posthog from "@/lib/posthog";
import { aiCreditCosts } from "@contracts/billing";

const InterviewMe = lazy(() => import("./InterviewMe"));

const PLATFORMS: Array<{ value: Platform; label: string }> = [
  { value: "tiktok", label: "TikTok" },
  { value: "instagram", label: "Instagram Reels" },
  { value: "youtube", label: "YouTube Shorts" },
  { value: "twitter", label: "X" },
  { value: "facebook", label: "Facebook Reels" },
  { value: "linkedin", label: "LinkedIn" },
];

const TONES = [
  "energetic",
  "professional",
  "casual",
  "dramatic",
  "educational",
  "funny",
  "inspirational",
] as const;

const DURATIONS = [15, 30, 60, 90] as const;

const HOOK_PATTERNS = [
  {
    id: "contrarian",
    name: "Contrarian reset",
    pattern:
      "Most people believe [common belief]. Here is what actually works for [topic].",
    intent:
      "Challenge an assumption, then earn attention with a specific alternative.",
  },
  {
    id: "specific-result",
    name: "Specific result",
    pattern: "I changed [one action] and got [specific result] in [timeframe].",
    intent: "Lead with an outcome the viewer can understand immediately.",
  },
  {
    id: "costly-mistake",
    name: "Costly mistake",
    pattern:
      "If you are trying to [goal], stop doing [mistake] before your next attempt.",
    intent: "Make the risk concrete without manufacturing urgency.",
  },
  {
    id: "open-loop",
    name: "Open loop",
    pattern:
      "The last step is why [topic] finally worked, but the first two make it possible.",
    intent: "Promise a useful payoff and give the viewer a reason to stay.",
  },
  {
    id: "before-after",
    name: "Before / after",
    pattern: "This is [topic] before [change]. This is what happened after.",
    intent: "Build the opening around a visible transformation.",
  },
  {
    id: "fast-proof",
    name: "Proof first",
    pattern: "Here is the result. Now I will show you exactly how I made it.",
    intent: "Show evidence before explaining the process.",
  },
] as const;

type SaveState = "idle" | "saving" | "saved" | "error";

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

function DirectScriptGenerator() {
  const ui = useUiText();
  const { user, loading: authLoading } = useAuth();
  const { workspace, loading } = useWorkspace();
  if (
    authLoading ||
    loading ||
    !user?.email ||
    workspace.profile.email.toLowerCase() !== user.email.toLowerCase()
  )
    return (
      <p
        role="status"
        className="mx-auto max-w-6xl rounded-xl border border-border bg-surface p-6 text-sm text-foreground/65"
      >
        {ui("Opening your script workspace…")}
      </p>
    );
  const contextKey = JSON.stringify([
    user?.id,
    user?.email,
    selectedBrand(user?.email),
  ]);
  return <DirectScriptSession key={contextKey} />;
}

function DirectScriptSession() {
  const ui = useUiText();
  const { i18n } = useTranslation();
  const [referenceBrief, setReferenceBrief] = useState("");
  const {
    workspace,
    capabilities,
    loading,
    saving,
    updateWorkspace,
    getWorkspaceSnapshot,
    captureForWorkspace,
    error: workspaceError,
    canRetrySave,
    saveConflict,
  } = useWorkspace();
  const quotedFor = quoteWorkspace(workspace.profile.email);
  const scriptCost = aiCreditCosts(capabilities.specialistModels).script;
  const { user } = useAuth();
  const mounted = useRef(true);
  const controllerRef = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, []);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const experiment = editorialExperiment(searchParams.get("experiment"));
  const requestedScriptId = searchParams.get("script") ?? "";
  const requestedScript = workspace.scripts.find(
    script => script.id === requestedScriptId
  );
  const [topic, setTopic] = useState(searchParams.get("topic") || "");
  const incoming = useComparisonResult(experiment);
  const [platform, setPlatform] = useState<Platform>(incoming?.platform ?? "instagram");
  const comparison = incoming?.platform === platform ? incoming : undefined;
  const [tone, setTone] = useState<(typeof TONES)[number]>("energetic");
  const [duration, setDuration] = useState<(typeof DURATIONS)[number]>(30);
  const [language, setLanguage] = useState(
    workspace.profile.contentLanguage || "en"
  );
  const [hookDirection, setHookDirection] = useState("");
  const [generatedScript, setGeneratedScript] = useState<ScriptDraft | null>(
    requestedScript ?? null
  );
  const [generating, setGenerating] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>(
    requestedScript ? "saved" : "idle"
  );
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const aiReady = capabilities.ai;
  const deliveries = useRef(new Map<string, () => Promise<void>>());

  // A workspace-level Retry save can also acknowledge an interrupted write.
  // Never finish based on the optimistic snapshot during a save or error.
  useEffect(() => {
    if (loading || saving || workspaceError || canRetrySave || saveConflict) return;
    for (const { id } of workspace.scripts) {
      const finish = deliveries.current.get(id);
      if (!finish) continue;
      deliveries.current.delete(id);
      void finish();
    }
  }, [loading, saving, workspaceError, canRetrySave, saveConflict, workspace.scripts]);

  function beginTask() {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const expected = {
      ownerId: user?.id ?? "",
      ownerEmail: user?.email.toLowerCase() ?? "",
      brandId: selectedBrand(user?.email),
    };
    const visible = () =>
      mounted.current && controllerRef.current === controller;
    const current = () => {
      controller.signal.throwIfAborted();
      if (
        !visible() ||
        !expected.ownerEmail ||
        getWorkspaceSnapshot().profile.email.toLowerCase() !==
          expected.ownerEmail ||
        selectedBrand(expected.ownerEmail) !== expected.brandId
      )
        throw new DOMException(
          "The script task was cancelled because its workspace changed.",
          "AbortError"
        );
    };
    const authenticate = async () => {
      current();
      const scope = await captureForWorkspace();
      current();
      if (
        scope.ownerId !== expected.ownerId ||
        scope.ownerEmail !== expected.ownerEmail ||
        scope.brandId !== expected.brandId
      )
        throw new Error(
          ui(
            "Your account or brand changed. Start again in the intended workspace."
          )
        );
      return scope;
    };
    return { controller, current, visible, authenticate };
  }

  const saveScript = async (
    script: ScriptDraft,
    activityLabel: string,
    task: { scope: UploadRequestScope; current(): void }
  ) => {
    await verifyUploadRequestScope(task.scope);
    task.current();
    setSaveState("saving");
    try {
      const savedWorkspace = await updateWorkspace(current => {
        task.current();
        if (current.profile.email.toLowerCase() !== task.scope.ownerEmail)
          throw new Error(
            ui("The destination workspace changed before saving this script.")
          );
        const previous = current.scripts.find(item => item.id === script.id);
        if (sameScriptSelection(script, previous)) return current;
        if (previous && activityLabel === "Script generated")
          throw new Error(ui("Save failed"));
        return {
          ...current,
          scripts: [
            script,
            ...current.scripts.filter(candidate => candidate.id !== script.id),
          ],
          activity: [
            createEvent(
              "script",
              activityLabel,
              `${script.title} · ${script.platform} · ${script.duration}s`
            ),
            ...current.activity,
          ].slice(0, 100),
        };
      });
      task.current();
      const canonical = savedWorkspace.scripts.find(
        candidate => candidate.id === script.id
      );
      if (
        savedWorkspace.profile.email.toLowerCase() !== task.scope.ownerEmail ||
        !canonical ||
        !sameScriptSelection(script, canonical)
      )
        throw new Error(ui("Save failed"));
      const finish = deliveries.current.get(canonical.id);
      if (finish) {
        deliveries.current.delete(canonical.id);
        await finish();
        task.current();
      }
      setGeneratedScript(canonical);
      setSaveState("saved");
    } catch (cause) {
      task.current();
      setSaveState("error");
      throw cause;
    }
  };

  const handleGenerate = async () => {
    if (
      !topic.trim() ||
      controllerRef.current ||
      !aiReady ||
      generating ||
      saving ||
      saveState === "saving"
    )
      return;
    const task = beginTask();
    setGenerating(true);
    setSaveState("idle");
    setError(null);

    const resolvedHook = hookDirection.trim()
      ? hookDirection.replaceAll("[topic]", topic.trim())
      : "";
    const brandInstructions = [
      workspace.brandKit.voice
        ? `Brand voice: ${workspace.brandKit.voice}`
        : "",
      workspace.brandKit.audience
        ? `Audience: ${workspace.brandKit.audience}`
        : "",
      resolvedHook ? `Preferred opening direction: ${resolvedHook}` : "",
      scriptExperiment(experiment, comparison, platform),
      referenceBrief
        ? `Reference structure: ${referenceBrief}. ${REFERENCE_REVIEW_LIMITS} Write original wording using this structure; do not copy claims or dialogue.`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const scope = await task.authenticate();
      task.current();
      let finishDelivery: (() => Promise<void>) | undefined;
      const { script } = await platformApi.generateScript(
        {
          acceptedCredits: scriptCost,
          topic: topic.trim(),
          platform,
          tone,
          duration,
          language,
          brandVoice: brandInstructions || undefined,
        },
        {
          scope, quotedFor, signal: task.controller.signal,
          onScriptDelivery: finish => { finishDelivery = finish; },
        }
      );
      task.current();
      if (finishDelivery) deliveries.current.set(script.id, finishDelivery);
      // A lost save acknowledgement may have left an already edited draft.
      const current = getWorkspaceSnapshot().scripts.find(item => item.id === script.id);
      const selected = current ?? script;
      setGeneratedScript(selected);
      await saveScript(selected, "Script generated", {
        scope,
        current: task.current,
      });
      task.current();
      posthog?.capture("script_generated", {
        platform,
        tone,
        duration_seconds: duration,
        language,
        used_hook_direction: Boolean(hookDirection.trim()),
      });
    } catch (cause) {
      if (task.visible())
        setError(
          cause instanceof Error
            ? cause.message
            : "The script could not be generated."
        );
    } finally {
      if (task.visible()) {
        setGenerating(false);
        controllerRef.current = null;
      }
    }
  };

  const updateDraft = (
    field: "title" | "hook" | "body" | "cta",
    value: string
  ) => {
    setGeneratedScript(current =>
      current ? updateScriptDraft(current, field, value) : current
    );
    setSaveState("idle");
  };

  const saveEdits = async (destination?: "video" | "voice") => {
    if (!generatedScript || saving || generating || controllerRef.current)
      return;
    const task = beginTask();
    setError(null);
    try {
      if (!destination || saveState !== "saved") {
        setSaveState("saving");
        const scope = await task.authenticate();
        await saveScript(generatedScript, "Script updated", {
          scope,
          current: task.current,
        });
      }
      if (destination) {
        task.current();
        const current = getWorkspaceSnapshot().scripts.find(
          draft => draft.id === generatedScript.id
        );
        if (!sameScriptSelection(generatedScript, current))
          throw new Error(ui("Save failed"));
        navigate(
          `/dashboard/${destination}?script=${encodeURIComponent(generatedScript.id)}`
        );
      }
    } catch (cause) {
      if (task.visible()) {
        setSaveState("error");
        setError(cause instanceof Error ? cause.message : ui("Save failed"));
      }
    } finally {
      if (task.visible()) controllerRef.current = null;
    }
  };

  const handleCopy = async () => {
    if (!generatedScript) return;
    setError(null);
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
          "Clipboard access is blocked. Select the script text and copy it manually."
        )
      );
    }
  };

  const guide = oneTakeGuide(generatedScript);
  const outline = guide ?? scriptNarrationOutline(generatedScript);
  return (
    <div className="creation-workspace mx-auto max-w-6xl">
      <div className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight">
          {ui("Script Generator")}
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm text-foreground/60">
          {ui(
            "Choose your opening, shape the brief, and write an editable script."
          )}
        </p>
      </div>

      {!loading && !aiReady ? (
        <div
          className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4"
          role="status"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-500" />
          <div>
            <p className="text-sm font-medium">
              {ui("Script generation needs AI setup")}
            </p>
            <p className="mt-1 text-xs text-foreground/70">
              {ui(
                "Script generation is temporarily unavailable. Your prompts stay in the browser until you choose Generate."
              )}
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <section className="rounded-xl border border-border bg-surface p-5">
            <label
              className="mb-2 block text-sm font-medium"
              htmlFor="script-topic"
            >
              {ui("Topic, product, or argument")}
            </label>
            <textarea
              id="script-topic"
              value={topic}
              onChange={event => setTopic(event.target.value)}
              placeholder={ui(
                "Example: Why creators should edit for retention before adding effects"
              )}
              rows={3}
              maxLength={1200}
              className="w-full resize-none rounded-lg border border-border bg-background px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />

            {experiment && <ExperimentNote experiment={experiment} disabled={generating} outcome={comparison} />}
            <fieldset className="mt-4 rounded-lg border border-primary/15 bg-primary/[0.035] p-3">
              <legend className="flex items-center gap-2 px-1 text-sm font-medium">
                <MessageSquareText className="h-4 w-4 text-primary" />
                {ui("Hook patterns")}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {HOOK_PATTERNS.map(hook => (
                  <button
                    key={hook.id}
                    type="button"
                    onClick={() => setHookDirection(hook.pattern)}
                    aria-pressed={hookDirection === hook.pattern}
                    title={ui(hook.intent)}
                    className={`rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                      hookDirection === hook.pattern
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border bg-background hover:border-primary/35"
                    }`}
                  >
                    {ui(hook.name)}
                  </button>
                ))}
              </div>
              <label
                className="mb-1.5 mt-3 block text-xs font-medium"
                htmlFor="hook-direction"
              >
                {ui("Hook direction")}{" "}
                <span className="font-normal text-foreground/60">
                  {ui("(optional)")}
                </span>
              </label>
              <textarea
                id="hook-direction"
                value={hookDirection}
                onChange={event => setHookDirection(event.target.value)}
                placeholder={ui("Choose a pattern or write your own opening.")}
                rows={2}
                className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </fieldset>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  className="mb-2 block text-sm font-medium"
                  htmlFor="script-platform"
                >
                  {ui("Platform")}
                </label>
                <StudioSelect
                  id="script-platform"
                  value={platform}
                  onChange={event =>
                    setPlatform(event.target.value as Platform)
                  }
                  className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm"
                >
                  {PLATFORMS.map(item => (
                    <option key={item.value} value={item.value}>
                      {ui(item.label)}
                    </option>
                  ))}
                </StudioSelect>
              </div>
              <div>
                <label
                  className="mb-2 block text-sm font-medium"
                  htmlFor="script-tone"
                >
                  {ui("Tone")}
                </label>
                <StudioSelect
                  id="script-tone"
                  value={tone}
                  onChange={event =>
                    setTone(event.target.value as (typeof TONES)[number])
                  }
                  className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm capitalize"
                >
                  {TONES.map(item => (
                    <option key={item} value={item}>
                      {ui(item).replace(/^./u, first =>
                        first.toLocaleUpperCase(i18n.resolvedLanguage || "en")
                      )}
                    </option>
                  ))}
                </StudioSelect>
              </div>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <fieldset>
                <legend className="mb-2 text-sm font-medium">
                  {ui("Target length")}
                </legend>
                <div className="flex gap-2">
                  {DURATIONS.map(seconds => (
                    <button
                      key={seconds}
                      type="button"
                      aria-pressed={duration === seconds}
                      onClick={() => setDuration(seconds)}
                      className={`flex-1 rounded-lg border py-2 text-xs font-medium transition-colors ${
                        duration === seconds
                          ? "border-primary/40 bg-primary/10 text-primary"
                          : "border-border bg-background hover:border-primary/50"
                      }`}
                    >
                      {seconds}s
                    </button>
                  ))}
                </div>
              </fieldset>
              <div>
                <label
                  className="mb-2 block text-sm font-medium"
                  htmlFor="script-language"
                >
                  {ui("Language")}
                </label>
                <StudioSelect
                  id="script-language"
                  value={language}
                  onChange={event => setLanguage(event.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm"
                >
                  {WRITING_LANGUAGES.map(item => (
                    <option key={item.code} value={item.code}>
                      {localizedLanguageLabel(
                        item.code,
                        i18n.resolvedLanguage || "en"
                      )}
                    </option>
                  ))}
                </StudioSelect>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={
                !topic.trim() ||
                generating ||
                saving ||
                saveState === "saving" ||
                loading ||
                !aiReady
              }
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {generating ? (
                <>
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  {ui("Generating and saving")}
                </>
              ) : (
                <>
                  <WandSparkles className="h-4 w-4" />
                  {ui("Generate script ·")} {scriptCost}{" "}
                  {ui("credits")}
                </>
              )}
            </button>

            {error ? (
              <p className="mt-3 text-sm text-red-500" role="alert">
                {isEditorialNotice(error) ? ui(error) : error}
              </p>
            ) : null}
          </section>
        </div>

        <div data-tour="script-result" className="min-w-0 space-y-4">
          <ReferenceStylePanel
            purpose="script"
            onChange={setReferenceBrief}
            disabled={generating}
          />
          {generatedScript?.writingPack ? (
            <section className="rounded-xl border border-primary/15 bg-surface p-5">
              <ScriptWritingPack
                pack={normalizeScriptWritingPack(
                  generatedScript.writingPack,
                  generatedScript.duration
                )}
                fullScript={generatedScript.fullScript}
                currentHook={generatedScript.hook}
                currentBody={generatedScript.body}
                currentCta={generatedScript.cta}
                onUseHook={hook => updateDraft("hook", hook)}
                onUseCta={cta => updateDraft("cta", cta)}
                disabled={saveState === "saving" || saving || generating}
              />
            </section>
          ) : null}
          <AnimatePresence mode="wait">
            {generatedScript ? (
              <motion.section
                key={generatedScript.id}
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                className="min-w-0 rounded-xl border border-border bg-surface p-5"
              >
                <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10">
                      <PenLine className="h-4 w-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                    <textarea
                        aria-label={ui("Script title")}
                      rows={2}
                        disabled={
                          saving || saveState === "saving" || generating
                        }
                        value={generatedScript.title}
                        onChange={event =>
                          updateDraft("title", event.target.value)
                        }
                      className="w-full resize-y break-words border-0 bg-transparent p-0 font-medium outline-none"
                      />
                      <p className="mt-1 text-xs text-foreground/65">
                        {generatedScript.duration}s · {generatedScript.platform}{" "}
                        · {generatedScript.language.toUpperCase()}
                      </p>
                      <div className="mt-2">
                        <AiProvenanceBadge
                          provenance={generatedScript.provenance}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-xs ${
                        saveState === "error"
                          ? "text-red-500"
                          : saveState === "saved"
                            ? "text-emerald-500"
                            : "text-foreground/65"
                      }`}
                      aria-live="polite"
                    >
                      {saveState === "saving"
                        ? ui("Saving")
                        : saveState === "saved"
                          ? ui("Saved")
                          : saveState === "error"
                            ? ui("Save failed")
                            : ui("Edited")}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy()}
                      className="rounded-lg p-2 transition-colors hover:bg-background"
                      aria-label={ui("Copy complete script")}
                    >
                      {copied ? (
                        <Check className="h-4 w-4 text-emerald-500" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {outline ? (
                  <section className="mb-4 space-y-3 rounded-lg border border-border p-3 text-xs leading-relaxed">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-medium">
                        {guide?.label ?? (ui("Draft") + " · " + ui("Spoken"))} · 0–{generatedScript.duration}s
                      </h3>
                      <span className="text-foreground/65">{ui("Free to use · no AI credits")}</span>
                    </div>
                    <p className="text-foreground/65">
                      {guide
                        ? ui("Planned seconds, spoken lines and production direction. Review the timings after recording.")
                        : ui("Estimate") + " · " + ui("Spoken")}
                    </p>
                    {guide?.title && generatedScript.title !== guide.title && (
                      <button
                        type="button"
                        disabled={saving || saveState === "saving" || generating}
                        className="rounded border border-border px-2 py-1 text-left hover:border-primary"
                        onClick={() => updateDraft("title", guide.title)}
                      >
                        {ui("Script title")} · {guide.title} · {ui("Use as starting point")}
                      </button>
                    )}
                    <ol className="space-y-2">
                      {outline.beats.map(beat => (
                        <li key={beat.start} className="space-y-1 break-words border-t border-border pt-2">
                          <button type="button" className="font-medium text-primary underline-offset-2 hover:underline"
                            onClick={() => document.getElementById("generated-" + beat.field)?.focus()}>
                            {ui("Planned time")} · {beat.start}–{beat.end}s · {" "}
                            {beat.field === "hook" ? ui("Hook") : beat.field === "body" ? ui("Body") : ui("Call to action")}
                          </button>
                          {"visual" in beat && <p>{beat.visual}</p>}
                          <p className="text-foreground/70">{beat.spoken}</p>
                        </li>
                      ))}
                    </ol>
                  </section>
                ) : null}
                {!generatedScript.writingPack && !guide ? (
                  <p className="mb-4 text-xs leading-relaxed text-foreground/60">
                    {ui(
                      "No writing plan is stored with this draft. You can still edit and save its script."
                    )}
                  </p>
                ) : null}

                <div className="space-y-4">
                  <div className="rounded-lg border border-primary/20 bg-primary/5 p-4">
                    <label
                      className="mb-2 block text-xs font-medium uppercase tracking-wider text-primary"
                      htmlFor="generated-hook"
                    >
                      {ui("Hook")}
                    </label>
                    <textarea
                      id="generated-hook"
                      disabled={saving || saveState === "saving" || generating}
                      value={generatedScript.hook}
                      onChange={event =>
                        updateDraft("hook", event.target.value)
                      }
                      rows={3}
                      className="w-full resize-none border-0 bg-transparent p-0 text-lg font-semibold outline-none"
                    />
                  </div>
                  <div className="rounded-lg border border-border bg-background p-4">
                    <label
                      className="mb-2 block text-xs font-medium uppercase tracking-wider text-foreground/65"
                      htmlFor="generated-body"
                    >
                      {ui("Body")}
                    </label>
                    <textarea
                      id="generated-body"
                      disabled={saving || saveState === "saving" || generating}
                      value={generatedScript.body}
                      onChange={event =>
                        updateDraft("body", event.target.value)
                      }
                      rows={10}
                      className="w-full resize-y border-0 bg-transparent p-0 text-sm leading-relaxed outline-none"
                    />
                  </div>
                  <div className="rounded-lg border border-border bg-background p-4">
                    <label
                      className="mb-2 block text-xs font-medium uppercase tracking-wider text-foreground/65"
                      htmlFor="generated-cta"
                    >
                      {ui("Call to action")}
                    </label>
                    <textarea
                      id="generated-cta"
                      disabled={saving || saveState === "saving" || generating}
                      value={generatedScript.cta}
                      onChange={event => updateDraft("cta", event.target.value)}
                      rows={2}
                      className="w-full resize-none border-0 bg-transparent p-0 text-sm font-medium outline-none"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void saveEdits()}
                  disabled={saveState === "saved" || saveState === "saving" || saving || generating}
                  className="mt-4 w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-white transition-colors hover:bg-primary-hover disabled:opacity-50"
                >
                  {saveState === "saving" || saving
                    ? ui("Saving edits")
                    : ui("Save edits")}
                </button>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={saving || saveState === "saving" || generating}
                    onClick={() => void saveEdits("video")}
                    className="group flex items-center justify-center gap-2 rounded-lg border border-primary/25 bg-primary/[0.05] px-4 py-2.5 text-sm font-medium text-primary transition-all hover:-translate-y-0.5 hover:bg-primary/10"
                  >
                    <Film className="h-4 w-4" />
                    {saveState !== "saved" && ui("Save edits") + " · "}
                    {ui("Video Generator")}
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </button>
                  <button
                    type="button"
                    disabled={saving || saveState === "saving" || generating}
                    onClick={() => void saveEdits("voice")}
                    className="group flex items-center justify-center gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-sm font-medium transition-all hover:-translate-y-0.5 hover:border-primary/30"
                  >
                    <Mic className="h-4 w-4 text-primary" />
                    {saveState !== "saved" && ui("Save edits") + " · "}
                    {ui("Make voiceover")}
                    <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </button>
                </div>
              </motion.section>
            ) : (
              <motion.section
                key="empty-script"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="flex min-h-[240px] flex-col items-center justify-center rounded-xl border border-border bg-surface p-6 text-center"
              >
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-primary/10">
                  <Sparkles className="h-5 w-5 text-primary/55" />
                </div>
                <h2 className="text-sm font-medium text-foreground/80">
                  {ui("Direct the opening. Generate the draft.")}
                </h2>
                <p className="mt-2 max-w-sm text-sm text-foreground/65">
                  {ui(
                    "Your saved draft stays editable and ready for video or voiceover."
                  )}
                </p>
              </motion.section>
            )}
          </AnimatePresence>

          {workspace.scripts.length > 0 ? (
            <section className="rounded-xl border border-border bg-surface p-5">
              <div className="mb-3 flex items-center gap-2">
                <Library className="h-4 w-4 text-primary" />
                <h2 className="text-sm font-medium">{ui("Recent drafts")}</h2>
              </div>
              <div className="space-y-2">
                {workspace.scripts.slice(0, 4).map(script => (
                  <button
                    type="button"
                    key={script.id}
                    disabled={saving || saveState === "saving" || generating}
                    onClick={() => {
                      setGeneratedScript(script);
                      setSaveState("saved");
                    }}
                    className="flex w-full items-center gap-3 rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/40"
                  >
                    <FileText className="h-4 w-4 shrink-0 text-foreground/70" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {script.title}
                      </span>
                      <span className="mt-0.5 block text-xs text-foreground/65">
                        {script.platform} · {script.duration}s
                      </span>
                    </span>
                    <Clock3 className="h-3.5 w-3.5 text-foreground/70" />
                  </button>
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function ScriptGenerator() {
  const ui = useUiText();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeMode =
    searchParams.get("mode") === "interview" ? "interview" : "generator";

  const selectMode = (mode: "generator" | "interview") => {
    const next = new URLSearchParams(searchParams);
    if (mode === "interview") next.set("mode", "interview");
    else next.delete("mode");
    setSearchParams(next, { replace: true });
  };

  return (
    <Tabs
      value={activeMode}
      onValueChange={value =>
        selectMode(value === "interview" ? "interview" : "generator")
      }
    >
      <TabsList
        className="mx-auto mb-5 flex h-auto w-full max-w-6xl justify-start gap-1 rounded-none border-b border-border bg-transparent p-0 pb-2"
        aria-label={ui("Script creation mode")}
        data-tour="script-modes"
      >
        <TabsTrigger
          value="generator"
          className={`flex-none rounded-lg px-3 py-2 text-xs font-medium transition-colors data-[state=active]:shadow-none ${
            activeMode === "generator"
              ? "bg-primary/10 text-primary"
              : "text-foreground/70 hover:bg-background hover:text-foreground"
          }`}
        >
          {ui("Write from a brief")}
        </TabsTrigger>
        <TabsTrigger
          value="interview"
          className={`flex-none rounded-lg px-3 py-2 text-xs font-medium transition-colors data-[state=active]:shadow-none ${
            activeMode === "interview"
              ? "bg-primary/10 text-primary"
              : "text-foreground/70 hover:bg-background hover:text-foreground"
          }`}
        >
          {ui("Interview me")}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="interview">
        <InterviewMe embedded />
      </TabsContent>
      <TabsContent value="generator">
        <DirectScriptGenerator />
      </TabsContent>
    </Tabs>
  );
}
