import { useEffect, useMemo, useRef, useState } from "react";
import { LOCAL_SILENCE_CHECK, LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import { ArrowRight, Download, Sparkles, Upload } from "lucide-react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { editorialExperiment } from "@contracts/editorial-experiments";
import { AUTO_EDIT_DETAIL_LIMIT } from "@contracts/editor-chat";
import { ExperimentNote } from "@/components/analytics/ExperimentNote";
import { useComparisonResult } from "@/components/analytics/comparison-handoff";
import {
  buildAnalyzerOptimization,
  measureAnalyzerSourceAudio,
  parseAudienceResponse,
  type AudienceResponse,
  type AnalyzerOptimization,
  type AnalyzerSourceAudio,
} from "@contracts/analyzer-report";
import type { Asset, EditProject } from "@contracts/workspace";
import type { platformApi } from "@/lib/platform-api";
import { useUiText, getUiLocale } from "@/lib/i18n/ui";
import { linkedAnalyzerProjects } from "@/lib/analyzer-project";
import { AnalysisReview } from "./AnalysisReview";

type Result = Awaited<ReturnType<typeof platformApi.analyzeVideo>>;
function downloadText(name: string, content: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AnalyzerWorkspace({
  asset,
  result,
  platform,
  onCreateProject,
  projects,
  initialSourceAudio,
  onSaveSourceAudio,
  onMeasureLargeAudio,
  sourceSpeech,
  onTranscribe,
  initialAudience,
  onAudienceChange,
}: {
  asset: Asset;
  result: Result;
  platform: string;
  projects?: readonly EditProject[];
  onCreateProject: (
    optimization: AnalyzerOptimization,
    speech?: SourceSpeech,
    destination?: { open: string } | "new",
  ) => Promise<string | undefined>;
  initialSourceAudio?: AnalyzerSourceAudio;
  onSaveSourceAudio: (audio: AnalyzerSourceAudio, signal: AbortSignal) => Promise<void>;
  onMeasureLargeAudio?: (signal: AbortSignal) => Promise<{duration: number; peaks: Float32Array}>;
  sourceSpeech?: SourceSpeech;
  onTranscribe: (signal: AbortSignal, progress: (stage: string) => void) => Promise<void>;
  initialAudience?: AudienceResponse;
  onAudienceChange?: (response: AudienceResponse | undefined) => Promise<void>;
}) {
  const ui = useUiText();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const experiment = editorialExperiment(params.get("experiment"));
  const comparison = useComparisonResult(experiment, platform,
    JSON.stringify([asset.id, platform, result.provenance.recordId]));
  const [selectedIds, setSelectedIds] = useState<string[] | undefined>();
  const candidates = result.recommendations ?? [];
  const noSelection = !experiment && selectedIds?.length === 0;
  const [audience, setAudience] = useState<AudienceResponse | undefined>(
    initialAudience
  );
  const [sourceAudio, setSourceAudio] = useState(initialSourceAudio);
  const [audioStatus, setAudioStatus] = useState<"measuring" | "unavailable" | "unsaved">();
  const audioRequest = useRef<AbortController | null>(null);
  const [canCancelAudio, setCanCancelAudio] = useState(false);
  const [source, setSource] = useState("");
  const [period, setPeriod] = useState("");
  const [views, setViews] = useState("");
  const [error, setError] = useState("");
  const [prepared, setPrepared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [createdProject, setCreatedProject] = useState<{ id: string; scope: string }>();
  const speechController = useRef<AbortController | null>(null);
  const [speechProgress, setSpeechProgress] = useState("");
  const [speechError, setSpeechError] = useState("");
  const pendingEvidence = audioStatus === "measuring" || Boolean(speechProgress);
  useEffect(
    () => () => {
      audioRequest.current?.abort();
      speechController.current?.abort();
      speechController.current = null;
    },
    []
  );
  async function measureSourceAudio() {
    if (audioRequest.current || sourceAudio) return;
    const request = new AbortController();
    audioRequest.current = request;
    setAudioStatus("measuring");
    setCanCancelAudio(true);
    let saving = false;
    try {
      const { timelineWaveform, TIMELINE_MEDIA_LIMITS } = await import("@/lib/timeline-media");
      const { duration, peaks } = onMeasureLargeAudio && asset.size > TIMELINE_MEDIA_LIMITS.videoBytes
        ? await onMeasureLargeAudio(request.signal)
        : await timelineWaveform(asset, request.signal, "analyzer");
      request.signal.throwIfAborted();
      const measurement = measureAnalyzerSourceAudio(asset.id, duration, peaks);
      saving = true;
      setCanCancelAudio(false);
      await onSaveSourceAudio(measurement, request.signal);
      request.signal.throwIfAborted();
      setSourceAudio(measurement);
      setAudioStatus(undefined);
      setProjectId("");
    } catch {
      if (!request.signal.aborted)
        setAudioStatus(saving ? "unsaved" : "unavailable");
    } finally {
      if (audioRequest.current === request) {
        audioRequest.current = null;
        setCanCancelAudio(false);
      }
    }
  }
  async function recognizeSpeech() {
    if (speechController.current) return;
    const controller = new AbortController();
    speechController.current = controller;
    setSpeechError("");
    setSpeechProgress(ui("Preparing local speech timing…"));
    try {
      await onTranscribe(controller.signal, setSpeechProgress);
    } catch (error) {
      if (!controller.signal.aborted)
        setSpeechError(
          ui(
            error instanceof Error
              ? error.message
              : "The transcript could not be saved with this analysis."
          )
        );
    } finally {
      if (speechController.current === controller) {
        speechController.current = null;
        setSpeechProgress("");
      }
    }
  }
  const optimization = useMemo(
    () =>
      buildAnalyzerOptimization({
        experiment,
        comparison,
        selectedRecommendationIds: selectedIds,
        reportRecordId: result.provenance.recordId,
        assetId: asset.id,
        sourceName: asset.name,
        duration: asset.duration!,
        platform,
        summary: result.summary,
        insights: result.insights || [],
        recommendations: result.recommendations || [],
        response: audience,
        sourceAudio,
        sourceSpeech,
      }),
    [asset, result, platform, audience, sourceAudio, sourceSpeech, experiment, comparison, selectedIds]
  );
  const tooManyActions = optimization.brief.length > AUTO_EDIT_DETAIL_LIMIT;
  const projectScope = JSON.stringify([asset.id, platform, sourceSpeech?.provenance?.recordId,
    experiment, optimization.selection, optimization.brief]);
  const projectId = !projects && createdProject?.scope === projectScope ? createdProject.id : "";
  const matches = useMemo(() => linkedAnalyzerProjects(projects ?? [], asset, platform, optimization, sourceSpeech),
    [projects, asset, platform, optimization, sourceSpeech]);
  function setProjectId(id: string) {
    setCreatedProject(id ? { id, scope: projectScope } : undefined);
  }
  const cannotCreate = busy || pendingEvidence || noSelection || tooManyActions;
  async function openEdit(destination?: { open: string } | "new") {
    setBusy(true);
    try {
      const selected = projectId || await onCreateProject(optimization, sourceSpeech, destination);
      if (selected) {
        setProjectId(selected);
        navigate(`/dashboard/edit?project=${encodeURIComponent(selected)}&optimize=1`);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5">
      <AnalysisReview
        asset={asset}
        result={result}
        audience={audience}
        sourceAudio={audioStatus ?? sourceAudio}
        onMeasureSourceAudio={() => void measureSourceAudio()}
        onCancelSourceAudio={canCancelAudio ? () => {
          audioRequest.current?.abort();
          audioRequest.current = null;
          setCanCancelAudio(false);
          setAudioStatus(undefined);
        } : undefined}
      />
      <details className="rounded-2xl border border-border bg-surface p-5 text-sm">
        <summary className="cursor-pointer font-semibold">
          {ui("Recognized source speech")}
        </summary>
        {sourceSpeech?.provenance?.model !== LOCAL_SILENCE_CHECK && (
          <>
            <p className="my-3 text-muted-foreground">
              {ui(
                "Word timings are approximate. Verify the transcript against the recording. Speech recognition does not identify music or sound effects."
              )}
            </p>
            {sourceSpeech?.provenance && (
              <p className="mb-2 text-xs text-muted-foreground">
                {ui("Model")}: {sourceSpeech.provenance.model}
              </p>
            )}
          </>
        )}
        {sourceSpeech ? (
          sourceSpeech.segments.length ? (
            <ol className="space-y-2">
              {sourceSpeech.segments.map(segment => (
                <li key={segment.id}>
                  <details>
                    <summary className="cursor-pointer">
                      <span className="font-mono">
                        {segment.start.toFixed(2)}–{segment.end.toFixed(2)} s
                      </span>{" "}
                      {segment.text}
                    </summary>
                    <ul className="pl-4">
                      {segment.words?.map((word, index) => (
                        <li key={index}>
                          <span className="font-mono">
                            {word.start.toFixed(2)}–{word.end.toFixed(2)} s
                          </span>{" "}
                          {word.text}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ))}
            </ol>
          ) : (
            <p>{ui("No speech detected")}</p>
          )
        ) : (
          <div className="space-y-2">
            {(asset.duration ?? Infinity) <= LOCAL_SPEECH_MODEL.maxSeconds ? (
              <>
                <p>{ui("First use downloads the speech model to this device.")}</p>
                <button
                  type="button"
                  className="rounded-lg border border-border px-3 py-2"
                  disabled={Boolean(speechProgress)}
                  onClick={() => void recognizeSpeech()}
                >
                  {ui("Transcribe locally · free")}
                </button>
                {speechProgress && (
                  <button
                    type="button"
                    className="ml-3 text-primary"
                    onClick={() => speechController.current?.abort()}
                  >
                    {ui("Stop")}
                  </button>
                )}
              </>
            ) : (
              <p>{ui("Local transcription supports clips up to 10 minutes.")}</p>
            )}
            {speechProgress && <p role="status">{speechProgress}</p>}
            {speechError && <p role="alert">{speechError}</p>}
          </div>
        )}
      </details>
      <section className="analyzer-response rounded-2xl border border-border bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="mono-eyebrow text-primary">{ui("Evidence")}</p>
            <h2 className="mt-1 text-lg font-semibold">
              {ui("Audience response")}
            </h2>
          </div>
          <span className="rounded-full bg-primary/10 px-3 py-1 text-xs text-primary">
            {ui(
              audience
                ? "Imported audience retention"
                : "No audience measurements attached"
            )}
          </span>
        </div>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed text-foreground/65">
          {ui(
            "AI reviews content. Import retention for this exact edit to compare actual viewing behavior. This does not measure neural activity or dopamine."
          )}
        </p>
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-medium">
            {ui("Add audience data · no AI credits")}
          </summary>
          <p className="mt-3 text-xs leading-relaxed text-foreground/65">
            {ui(
              "Use source seconds and retention percentages. Replays may exceed 100%. Import the same edit only. Data is user supplied."
            )}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <label className="text-xs">
              {ui("Data source")}
              <input
                value={source}
                onChange={e => setSource(e.target.value)}
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-border bg-background p-2.5"
                placeholder={ui("YouTube Analytics")}
              />
            </label>
            <label className="text-xs">
              {ui("Reporting period")}
              <input
                value={period}
                onChange={e => setPeriod(e.target.value)}
                maxLength={200}
                className="mt-1 w-full rounded-lg border border-border bg-background p-2.5"
                placeholder={ui("Date range and audience segment")}
              />
            </label>
            <label className="text-xs">
              {ui("Views in this dataset")}
              <input
                value={views}
                onChange={e => setViews(e.target.value)}
                type="number"
                min={1}
                step={1}
                className="mt-1 w-full rounded-lg border border-border bg-background p-2.5"
              />
            </label>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-primary/40 px-4 py-2.5 text-sm">
              <Upload className="h-4 w-4" />
              {ui("Import retention CSV")}
              <input
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={async event => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  try {
                    if (file.size > 250_000)
                      throw new Error("The retention file is too large.");
                    const response = parseAudienceResponse(await file.text(), {
                      assetId: asset.id,
                      duration: asset.duration!,
                      source,
                      period,
                      sampleSize: Number(views),
                    });
                    await onAudienceChange?.(response);
                    setAudience(response);
                    setPrepared(false);
                    setProjectId("");
                    setError("");
                  } catch (cause) {
                    setError(
                      cause instanceof Error
                        ? cause.message
                        : "The data could not be imported."
                    );
                  }
                }}
              />
            </label>
            <code className="break-all text-xs text-foreground/60">
              {"time_seconds,retention_percent"}
            </code>
            {audience ? (
              <button
                type="button"
                className="text-sm text-foreground/65 underline"
                onClick={async () => {
                  try {
                    await onAudienceChange?.(undefined);
                  } catch (cause) {
                    setError(
                      cause instanceof Error
                        ? cause.message
                        : "The data could not be saved."
                    );
                    return;
                  }
                  setAudience(undefined);
                  setPrepared(false);
                  setProjectId("");
                }}
              >
                {ui("Remove audience data")}
              </button>
            ) : null}
          </div>
        </details>
        {error ? (
          <p role="alert" className="mt-3 text-sm text-red-400">
            {ui(error)}
          </p>
        ) : null}
      </section>
      <section className="rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/10 to-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="mono-eyebrow text-primary">
              {ui("From feedback to an edit")}
            </p>
            <h2 className="mt-1 text-xl font-semibold">
              {ui("Optimize this video")}
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-foreground/65">
              {matches.length ? ui("Saved projects") : ui("Open a separate edit with these recommendations.")}
            </p>
            {experiment && <ExperimentNote experiment={experiment} disabled={busy} optimizationOnly outcome={comparison} />}
          </div>
          {matches.length ? (
            <div className="w-full space-y-2">
              {matches.map(project => (
                <button key={project.id} type="button" disabled={cannotCreate}
                  onClick={() => void openEdit({ open: project.id })}
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-4 py-2.5 text-start text-sm disabled:opacity-40">
                  <span className="min-w-0 break-words">
                    <strong>{project.title}</strong>
                    <span className="block text-xs text-muted-foreground" dir="auto">
                      {new Date(project.updatedAt).toLocaleString(getUiLocale())} · {project.duration.toFixed(2)}s
                      {matches.length > 1 && ` · ${project.id.slice(0, 8)}`}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-2 font-medium">
                    {ui("Open in Edit")} <ArrowRight className="h-4 w-4" />
                  </span>
                </button>
              ))}
              <button type="button" disabled={cannotCreate} onClick={() => void openEdit("new")}
                className="rounded-lg border border-border px-4 py-2.5 text-sm disabled:opacity-40">
                {ui("Create optimization project")}
              </button>
            </div>
          ) : (
            <button type="button" disabled={cannotCreate} onClick={() => void openEdit()}
              className="ai-magic inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-40">
              <Sparkles className="h-4 w-4" />
              {ui(busy ? "Saving…" : "Optimize this video")}
            </button>
          )}
        </div>
        {tooManyActions && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {ui("Choose fewer improvements to continue.")}
          </p>
        )}
        {!experiment && candidates.length > 0 && (
          <details className="mt-4 rounded-lg border border-border p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {ui("Choose improvements")} · {selectedIds?.length ?? candidates.length}/{candidates.length}
            </summary>
            <div className="mt-2 space-y-2">
              {candidates.map((row, index) => (
                <div key={row.id} className="flex items-start gap-2 text-xs leading-relaxed">
                  <input
                    id={`analysis-improvement-${index}`}
                    className="mt-1 accent-primary"
                    type="checkbox"
                    disabled={busy}
                    checked={selectedIds?.includes(row.id) ?? true}
                    onChange={event => {
                      const include = event.target.checked;
                      setSelectedIds(prev => {
                        const ids = prev ?? candidates.map(c => c.id);
                        return include ? [...ids, row.id] : ids.filter(id => id !== row.id);
                      });
                      setProjectId("");
                    }}
                  />
                  <label htmlFor={`analysis-improvement-${index}`} className="font-semibold tabular-nums">
                    <bdi dir="ltr">{row.start}–{row.end}s</bdi> · <bdi>{row.label}</bdi>
                    <span className="block font-normal text-muted-foreground">{row.action}</span>
                  </label>
                </div>
              ))}
            </div>
          </details>
        )}
        <button
          type="button"
          onClick={() => setPrepared(!prepared)}
          aria-expanded={prepared}
          className="mt-3 text-xs text-muted-foreground hover:text-foreground"
        >
          {ui("Optimization brief")}
        </button>
        {prepared ? (
          <div className="mt-5 space-y-3">
            <label
              className="block text-sm font-medium"
              htmlFor={`optimization-${asset.id}`}
            >
              {ui("Optimization brief")}
            </label>
            <textarea
              id={`optimization-${asset.id}`}
              value={optimization.brief}
              readOnly
              rows={12}
              className="w-full rounded-xl border border-border bg-background p-4 font-mono text-xs leading-relaxed"
            />
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                disabled={pendingEvidence}
                onClick={() =>
                  downloadText(
                    "reelassati-optimization.txt",
                    optimization.brief
                  )
                }
                className="inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2.5 text-sm"
              >
                <Download className="h-4 w-4" />
                {ui("Download brief")}
              </button>
              <button
                type="button"
                disabled={pendingEvidence}
                onClick={() =>
                  downloadText(
                    "reelassati-analysis.json",
                    JSON.stringify(
                      {
                        schemaVersion: result.schemaVersion,
                        source: {
                          id: asset.id,
                          name: asset.name,
                          duration: asset.duration,
                        },
                        platform,
                        summary: result.summary,
                        insights: result.insights,
                        structure: result.structure,
                        recommendations: result.recommendations,
                        overall: result.overall,
                        coverage: result.coverage,
                        review: result.review,
                        provenance: result.provenance,
                        scoringMethod:
                          "editorial-v1: duration-weighted 45% attention + 35% clarity + 20% processing ease; not a validated retention predictor",
                        audience,
                        sourceAudio,
                        sourceSpeech,
                        optimization,
                      },
                      null,
                      2
                    ),
                    "application/json"
                  )
                }
                className="rounded-lg border border-border px-4 py-2.5 text-sm"
              >
                {ui("Download analysis")}
              </button>
              {matches.length ? null : projectId ? (
                <Link
                  to={`/dashboard/edit?project=${encodeURIComponent(projectId)}&optimize=1`}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground"
                >
                  {ui("Open in Edit")}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : (
                <button
                  type="button"
                  disabled={cannotCreate}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const id = await onCreateProject(optimization, sourceSpeech, "new");
                      if (id) setProjectId(id);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-40"
                >
                  {ui(busy ? "Saving…" : "Create optimization project")}
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
