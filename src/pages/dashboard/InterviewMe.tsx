import { aiCreditCosts } from "@contracts/billing";
import { useUiText } from "@/lib/i18n/ui";
import { StudioSelect } from "@/components/ui/studio-select";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  Lightbulb,
  Loader2,
  MessageCircle,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import type { Platform, ScriptDraft } from "@contracts/workspace";
import { useScriptDelivery, useScriptOwner } from "@/lib/script-delivery";
import { platformApi, PlatformApiError } from "@/lib/platform-api";
import { useWorkspace } from "@/providers/workspace";
import { isEditorialNotice } from "@contracts/action-tariff";
import { quoteWorkspace } from "@/lib/quote-workspace";
import { AiProvenanceBadge } from "@/components/compliance/AiProvenanceBadge";
import { copyTextWithProvenance } from "@/lib/provenance";

interface InterviewQuestion {
  id: string;
  eyebrow: string;
  prompt: string;
  guidance: string;
}

const PLATFORM_OPTIONS: Array<{ value: Platform; label: string }> = [
  { value: "tiktok", label: "TikTok" },
  { value: "instagram", label: "Instagram Reels" },
  { value: "youtube", label: "YouTube Shorts" },
  { value: "linkedin", label: "LinkedIn" },
  { value: "twitter", label: "X / Twitter" },
];

function describeError(cause: unknown) {
  if (cause instanceof PlatformApiError && cause.missing.length > 0) {
    return `${cause.message} Missing: ${cause.missing.join(", ")}.`;
  }
  return cause instanceof Error ? cause.message : "Script generation failed.";
}

export default function InterviewMe({
  embedded = false,
}: {
  embedded?: boolean;
}) {
  const ui = useUiText();
  const owner = useScriptOwner();
  return owner ? <InterviewSession key={owner} embedded={embedded} /> :
    <p role="status">{ui("Opening your script workspace…")}</p>;
}

function InterviewSession({ embedded }: { embedded: boolean }) {
  const ui = useUiText();
  const { workspace, capabilities, captureForWorkspace } = useWorkspace();
  const delivery = useScriptDelivery("Interview script generated");
  const generating = useRef(false);
  const quotedFor = quoteWorkspace(workspace.profile.email);
  const scriptCost = aiCreditCosts(capabilities.specialistModels).script;
  const [topic, setTopic] = useState("");
  const [niche, setNiche] = useState("");
  const [platform, setPlatform] = useState<Platform>("instagram");
  const [step, setStep] = useState<
    "setup" | "interview" | "generating" | "done"
  >("setup");
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [script, setScript] = useState<ScriptDraft | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const questionHeadingRef = useRef<HTMLHeadingElement>(null);

  const questions = useMemo<InterviewQuestion[]>(
    () => [
      {
        id: "tension",
        eyebrow: "The hook",
        prompt: `What is the most surprising, painful or counter-intuitive truth about ${topic || "this topic"}?`,
        guidance:
          "Name the tension plainly. Avoid an introduction—start where attention is already at stake.",
      },
      {
        id: "before",
        eyebrow: "The old belief",
        prompt: "What did you believe or do before you learned this?",
        guidance:
          "A clear before-state makes the transformation concrete and relatable.",
      },
      {
        id: "moment",
        eyebrow: "The proof",
        prompt:
          "Describe one specific moment, result or mistake that changed your mind.",
        guidance:
          "Use an observable detail: a number, a scene, a decision or a consequence.",
      },
      {
        id: "method",
        eyebrow: "The value",
        prompt: "What are the 2–3 steps someone can copy immediately?",
        guidance:
          "Keep each step executable. This becomes the useful center of the short.",
      },
      {
        id: "voice",
        eyebrow: "The point of view",
        prompt:
          "What would you say that a generic creator would be afraid to say?",
        guidance: "Give the script a defensible opinion and your actual voice.",
      },
      {
        id: "action",
        eyebrow: "The close",
        prompt: "What is the single next action the viewer should take?",
        guidance:
          "Choose one outcome: try, save, comment, follow or visit—never all of them.",
      },
    ],
    [topic]
  );

  const currentQuestion = questions[questionIndex];
  const currentAnswer = answers[currentQuestion?.id] || "";

  useEffect(() => {
    if (step !== "interview") return;
    const frame = window.requestAnimationFrame(() =>
      questionHeadingRef.current?.focus()
    );
    return () => window.cancelAnimationFrame(frame);
  }, [questionIndex, step]);

  const startInterview = () => {
    if (!topic.trim()) return;
    setError("");
    setQuestionIndex(0);
    setAnswers({});
    setScript(null);
    setStep("interview");
  };

  const generateScript = async () => {
    if (!capabilities.ai) {
      setError(
        ui(
          "AI generation is temporarily unavailable. Your interview answers remain on this screen so you can try again later."
        )
      );
      return;
    }

    if (generating.current) return;
    generating.current = true;
    setStep("generating");
    setError("");
    const interviewContext = questions
      .map(
        (question, index) =>
          `${index + 1}. ${question.prompt}\nAnswer: ${answers[question.id]?.trim() || "(not answered)"}`
      )
      .join("\n\n");
    try {
      const scope = await captureForWorkspace();
      const result = await platformApi.generateScript({
        acceptedCredits: scriptCost,
        topic: [
          `Create one short-form script about: ${topic.trim()}.`,
          niche.trim() ? `Creator niche: ${niche.trim()}.` : "",
          "Use the interview evidence below. Preserve the creator's facts and point of view; do not invent results, credentials or anecdotes.",
          interviewContext,
        ]
          .filter(Boolean)
          .join("\n\n"),
        platform,
        tone: "direct, specific, human",
        duration: 45,
        language: workspace.profile.contentLanguage,
        brandVoice: workspace.brandKit.voice || undefined,
      }, { scope, quotedFor });
      setScript(result.script);
      setStep("done");
      await delivery.save(result.script, scope);
    } catch (cause) {
      setError(describeError(cause));
      setStep("interview");
    } finally {
      generating.current = false;
    }
  };

  const advance = async () => {
    if (!currentAnswer.trim()) return;
    if (questionIndex === questions.length - 1) {
      await generateScript();
      return;
    }
    setQuestionIndex(current => current + 1);
  };

  const copyScript = async () => {
    if (!script) return;
    try {
      await copyTextWithProvenance(script.fullScript, script.provenance);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(
        ui(
          "Clipboard access was blocked. Select the script and copy it manually."
        )
      );
    }
  };

  const reset = () => {
    setTopic("");
    setNiche("");
    setPlatform("instagram");
    setQuestionIndex(0);
    setAnswers({});
    setScript(null);
    setError("");
    setStep("setup");
  };

  return (
    <div className={`mx-auto max-w-4xl ${embedded ? "pb-4" : ""}`}>
      <div className="mb-8">
        <p className="mono-eyebrow mb-2 text-primary">
          {ui("Story extractor")}
        </p>
        <h1 className="text-3xl font-semibold">{ui("Interview Me")}</h1>
        <p className="mt-2 max-w-2xl text-foreground/60">
          {ui(
            "Answer a focused editorial interview, then turn your own evidence into one production-ready short-form script."
          )}
        </p>
        <p className="mt-3 inline-flex rounded-full border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs text-primary">
          {ui(
            "AI writes the final draft only after your guided answers are complete."
          )}
        </p>
      </div>

      {!capabilities.ai && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/5 p-4">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <p className="text-sm text-foreground/65">
            {ui(
              "The guided interview is available. Final script generation requires the server-side AI integration; REELassati will not pretend a local template is an AI result."
            )}
          </p>
        </div>
      )}

      {error && (
        <div className="mb-6 rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-red-500">
          {isEditorialNotice(error) ? ui(error) : error}
        </div>
      )}

      <AnimatePresence mode="wait">
        {step === "setup" && (
          <motion.section
            key="setup"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="rounded-xl border border-border bg-surface p-6"
          >
            <div className="space-y-5">
              <div>
                <label
                  htmlFor="interview-topic"
                  className="mb-2 block text-sm font-medium"
                >
                  {ui("What should this short be about?")}
                </label>
                <input
                  id="interview-topic"
                  value={topic}
                  onChange={event => setTopic(event.target.value)}
                  placeholder={ui(
                    "The lesson I learned after launching too early…"
                  )}
                  className="w-full rounded-lg border border-border bg-background px-4 py-3 text-sm outline-none focus:ring-2 focus:ring-primary/30"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="interview-niche"
                    className="mb-2 block text-sm font-medium"
                  >
                    {ui("Niche")}
                  </label>
                  <input
                    id="interview-niche"
                    value={niche}
                    onChange={event => setNiche(event.target.value)}
                    placeholder={ui("Design, fitness, business…")}
                    className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label
                    htmlFor="interview-platform"
                    className="mb-2 block text-sm font-medium"
                  >
                    {ui("Destination")}
                  </label>
                  <StudioSelect
                    id="interview-platform"
                    value={platform}
                    onChange={event =>
                      setPlatform(event.target.value as Platform)
                    }
                    className="w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm"
                  >
                    {PLATFORM_OPTIONS.map(option => (
                      <option key={option.value} value={option.value}>
                        {ui(option.label)}
                      </option>
                    ))}
                  </StudioSelect>
                </div>
              </div>
              <button
                type="button"
                onClick={startInterview}
                disabled={!topic.trim()}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-primary py-3 font-medium text-white transition-colors hover:bg-primary-hover disabled:opacity-40"
              >
                <MessageCircle className="h-4 w-4" />
                {ui("Start the interview")}
              </button>
            </div>
          </motion.section>
        )}

        {step === "interview" && currentQuestion && (
          <motion.section
            key={currentQuestion.id}
            initial={{ opacity: 0, x: 18 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -18 }}
          >
            <div className="mb-4 flex items-center justify-between text-xs text-foreground/70">
              <span>
                {ui("Question")} {questionIndex + 1} {ui("of")}{" "}
                {questions.length}
              </span>
              <span>
                {Math.round(((questionIndex + 1) / questions.length) * 100)}%
              </span>
            </div>
            <div className="mb-5 h-1.5 overflow-hidden rounded-full bg-surface">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{
                  width: `${((questionIndex + 1) / questions.length) * 100}%`,
                }}
              />
            </div>

            <div className="rounded-xl border border-border bg-surface p-6">
              <p className="mono-eyebrow mb-3 text-primary">
                {currentQuestion.eyebrow}
              </p>
              <h2
                ref={questionHeadingRef}
                tabIndex={-1}
                className="text-xl font-semibold leading-snug outline-none"
              >
                {currentQuestion.prompt}
              </h2>
              <div className="mt-4 flex items-start gap-2 rounded-lg bg-primary/5 p-3 text-xs leading-relaxed text-foreground/70">
                <Lightbulb className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                {currentQuestion.guidance}
              </div>
              <label htmlFor="interview-answer" className="sr-only">
                {ui("Your answer to:")} {currentQuestion.prompt}
              </label>
              <textarea
                id="interview-answer"
                value={currentAnswer}
                onChange={event =>
                  setAnswers(current => ({
                    ...current,
                    [currentQuestion.id]: event.target.value,
                  }))
                }
                placeholder={ui(
                  "Answer in your own words. Specific beats polished."
                )}
                rows={7}
                className="mt-5 w-full resize-none rounded-lg border border-border bg-background px-4 py-3 text-sm leading-relaxed outline-none focus:ring-2 focus:ring-primary/30"
              />

              <div className="mt-5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() =>
                    questionIndex === 0
                      ? setStep("setup")
                      : setQuestionIndex(current => current - 1)
                  }
                  className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm font-medium hover:bg-background"
                >
                  <ArrowLeft className="h-4 w-4" />
                  {ui("Back")}
                </button>
                <button
                  type="button"
                  onClick={() => void advance()}
                  disabled={!currentAnswer.trim()}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-white hover:bg-primary-hover disabled:opacity-40"
                >
                  {questionIndex === questions.length - 1 ? (
                    <>
                      <Sparkles className="h-4 w-4" />
                      {ui("Generate script")} · {scriptCost} {ui("credits")}
                    </>
                  ) : (
                    <>
                      {ui("Next question")}
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>
              </div>
            </div>
          </motion.section>
        )}

        {step === "generating" && (
          <motion.div
            key="generating"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="rounded-xl border border-border bg-surface py-20 text-center"
          >
            <Loader2 className="mx-auto mb-4 h-10 w-10 animate-spin text-primary" />
            <p className="text-lg font-medium">
              {ui("Writing from your answers…")}
            </p>
            <p className="mt-2 text-sm text-foreground/70">
              {ui("One request, then one persisted script—sequentially.")}
            </p>
          </motion.div>
        )}

        {step === "done" && script && (
          <motion.section
            key="done"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
          >
            {delivery.state(script) === "saved" ? (
              <div role="status" className="mb-4 flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-3 text-sm text-emerald-600">
                <CheckCircle2 className="h-4 w-4" />
                {ui("Script saved to your workspace")}
              </div>
            ) : delivery.state(script) === "failed" ? (
              <div role="alert" className="mb-4 rounded-lg border border-amber-500/30 p-3 text-sm">
                {ui("Save failed")}{" "}
                <button type="button" className="font-medium underline" onClick={() => void delivery.retry(script)}>
                  {ui("Retry saving without generating again")}
                </button>
              </div>
            ) : <p role="status">{ui("Saving…")}</p>}
            <article className="rounded-xl border border-border bg-surface p-6">
              <div className="mb-5 flex items-start justify-between gap-4">
                <div>
                  <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium uppercase tracking-wide text-primary">
                    {script.platform}
                  </span>
                  <h2 className="mt-3 text-xl font-semibold">{script.title}</h2>
                  <div className="mt-2">
                    <AiProvenanceBadge provenance={script.provenance} />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void copyScript()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium hover:border-primary/40"
                >
                  {copied ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? ui("Copied") : ui("Copy")}
                </button>
              </div>

              <div className="space-y-5">
                <div>
                  <p className="mono-eyebrow mb-2 text-primary">{ui("Hook")}</p>
                  <p className="text-base font-medium leading-relaxed">
                    {script.hook}
                  </p>
                </div>
                <div>
                  <p className="mono-eyebrow mb-2 text-primary">{ui("Body")}</p>
                  <p className="whitespace-pre-wrap text-sm leading-7 text-foreground/75">
                    {script.body}
                  </p>
                </div>
                <div>
                  <p className="mono-eyebrow mb-2 text-primary">
                    {ui("Call to action")}
                  </p>
                  <p className="text-sm font-medium">{script.cta}</p>
                </div>
              </div>
            </article>
            <button
              type="button"
              onClick={reset}
              className="mt-5 w-full rounded-lg border border-border py-3 text-sm font-medium hover:bg-surface"
            >
              {ui("Start a new interview")}
            </button>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
