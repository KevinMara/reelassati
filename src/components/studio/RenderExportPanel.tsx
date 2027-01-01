import { selectedAnalyzerMoments } from "@contracts/analyzer-return";
import { exportRevision } from "@contracts/export-review";
import { LocalEditComparison } from "./LocalEditComparison";
import { ExportCheck } from "./ExportCheck";
import { analyzerMediaDigest } from "@/lib/analyzer-media";
import { checkLibrarySource, libraryExportSource, registerLibraryExport } from "@/lib/register-library-export";
import { editAttribution, editSourceAssetIds } from "@contracts/media-attribution";
import { projectDisplayCaptions } from "@contracts/speech-cut-boundaries";
import { useAuth } from "@/hooks/useAuth";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { exportAudioNotice } from "@/lib/export-audio-check";
import posthog from "@/lib/posthog";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Download, Loader2, CheckCircle2 } from "lucide-react";
import { ExportDownload } from "./ExportDownload";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import type { Asset, EditProject } from "@contracts/workspace";
import {
  captureUploadRequestScope,
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "@/lib/platform-api";
import { selectedBrand } from "@/lib/workspace-scope";
import {
  deliverBrowserExport,
  type ExportDestination,
  type BrowserRenderResult,
} from "@/lib/export-delivery";
import { useWorkspace } from "@/providers/workspace";
import { CompactSelect } from "@/components/ui/compact-select";
import {
  isExportModuleUnavailable,
  saveBeforeExportRefresh,
} from "@/lib/export-recovery";
import {
  exportDimensions,
  exportFrameRates,
  type ExportResolution,
  type ExportFrameRate,
  type ExportFormat,
} from "@contracts/export-settings";

export function RenderExportPanel({
  project,
  onClose,
  onReviewSeek,
  onReviewReturn,
  onBrief,
  briefHold,
}: {
  project: EditProject;
  onClose: () => void;
  onReviewSeek?: (at: number) => void;
  onReviewReturn?: () => void;
  onBrief?: (signal: AbortSignal) => Promise<void>;
  briefHold?: string;
}) {
  const ui = useUiText();
  const { user } = useAuth();
  const { workspace, capabilities, updateWorkspace, refreshProjectList, getWorkspaceSnapshot, canSubmitForWorkspace, saving, error: workspaceError } = useWorkspace();
  const reviewMoved = useRef(false);
  const [reviewRevision,setReviewRevision]=useState("");
  const canReviewRevision=useMemo(
    () => Boolean(reviewRevision && reviewRevision===exportRevision(project)),
    [reviewRevision,project]
  );
  const attribution = editAttribution(project, workspace.assets);
  const sourceIds = editSourceAssetIds(project);
  const requiresMarking = Boolean(
    project.transcriptProvenance ||
    workspace.assets.some(
      a => a.provenance && sourceIds.has(a.id)
    )
  );
  const [destination, setDestination] = useState<ExportDestination>("download");
  const actualDestination = requiresMarking ? "library" : destination;
  const [localDone, setLocalDone] = useState(false);
  const [exportScope, setExportScope] = useState<UploadRequestScope | null>(
    null
  );
  const settingsId = useId();
  const [resolution, setResolution] = useState<ExportResolution>(720);
  const [frameRateOverride, setFrameRate] = useState<ExportFrameRate>();
  const frameRate = frameRateOverride ?? project.frameRate ?? 30;
  const [format, setFormat] = useState<ExportFormat>("mp4");
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const stageLabel = stage.startsWith("Rebuilding export")
    ? ui("Retry") + " · " + ui("Exporting…")
    : stage.startsWith("Checking ")
    ? ui("Checking the exported file…")
    : stage.startsWith("Saving ")
      ? ui("Saving…")
      : stage === "Rendering your video" || stage.startsWith("Rendering ")
        ? ui("Exporting…")
        : ui("Loading");
  const [busy, setBusy] = useState(false);
  const [hasRender, setHasRender] = useState(false);
  const [measurement, setMeasurement] = useState<{
    peak?: number;
    silentFile?: File;
  }>({});
  const peak = exportAudioNotice(measurement.peak, getUiLocale());
  const [error, setError] = useState<string | null>(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [saved, setSaved] = useState<Asset | null>(null);
  const [download, setDownload] = useState<File | null>(null);
  const [captionCount, setCaptionCount] = useState(0);
  const abort = useRef<AbortController | null>(null);
  const briefJob = useRef<AbortController | null>(null);
  const [readingBrief, setReadingBrief] = useState(false);
  const [briefError, setBriefError] = useState("");
  const pending = useRef<(BrowserRenderResult & Awaited<
    ReturnType<typeof import("@/lib/render-video").renderVideo>
  >) | null>(null);
  const uploaded = useRef<Asset | null>(null);
  const renderedFor = useRef<ReturnType<typeof libraryExportSource> | null>(null);
  const brandId = selectedBrand(workspace.profile.email.toLowerCase());
  const [openedFor] = useState({ id: project.id, requiresMarking });
  const workspaceChanged = Boolean(
    openedFor.id !== project.id ||
      openedFor.requiresMarking !== requiresMarking ||
      !workspace.projects.some(p => p.id === project.id) ||
      (exportScope &&
        (exportScope.ownerId !== user?.id ||
          exportScope.ownerEmail !== workspace.profile.email.toLowerCase() ||
          exportScope.brandId !== brandId))
  );
  useEffect(
    () => () => {
      abort.current?.abort();
      briefJob.current?.abort();
    },
    [project.id, workspace.profile.email, brandId, user?.id, workspaceChanged]
  );

  const briefBlocked = busy || readingBrief || workspaceChanged || saving || !!workspaceError || !!briefHold || !onBrief;
  const waitingForEdit = !busy && !readingBrief && !workspaceChanged && !saving && !workspaceError
    ? briefHold : undefined;
  async function downloadBrief() {
    if (briefBlocked || !onBrief || briefJob.current) return;
    const job = new AbortController();
    briefJob.current = job;
    setReadingBrief(true);
    setBriefError("");
    try {
      await onBrief(job.signal);
    } catch (cause) {
      if (!job.signal.aborted) {
        const changed = "Your edit changed. Please try again with the current timeline.";
        setBriefError(cause instanceof Error && cause.message === changed
          ? changed : "Could not download the edit brief. Try again.");
      }
    } finally {
      briefJob.current = null;
      setReadingBrief(false);
    }
  }

  const renderBlocked = busy || readingBrief || workspaceChanged ||
    (!hasRender && (saving || !!workspaceError || !!briefHold));
  async function create() {
    if (renderBlocked) return;
    // Reset before the asynchronous account check. A delivery retry still
    // owns the finished render, so keep its progress while saving it again.
    if (!pending.current) {
      setProgress(0);
      setStage("");
    }
    setBusy(true);
    setError(null);
    abort.current = new AbortController();
    try {
      const scope = exportScope ?? (await captureUploadRequestScope());
      setExportScope(scope);
      const assertTarget = () => {
        abort.current!.signal.throwIfAborted();
        const latest = getWorkspaceSnapshot();
        if (
          latest.profile.email.toLowerCase() !== scope.ownerEmail ||
          selectedBrand(scope.ownerEmail) !== scope.brandId ||
          !latest.projects.some(p => p.id === project.id)
        )
          throw new Error(
            ui(
              "The account, brand or project changed. Reopen export in the intended workspace."
            )
          );
      };
      assertTarget();
      await verifyUploadRequestScope(scope);
      if (!pending.current) {
        const { renderVideo } = await import("@/lib/render-video");
        const snapshot = structuredClone(project);
        renderedFor.current = libraryExportSource(snapshot, workspace.assets);
        const selected = !requiresMarking && actualDestination === "library"
          ? selectedAnalyzerMoments(snapshot, workspace, scope) : undefined;
        const result = await renderVideo(
          snapshot,
          workspace.assets,
          {
            resolution,
            frameRate,
            format,
            signal: abort.current.signal,
            ...(selected ? { analyzerSourceId: selected.sourceId } : {}),
            beforeRebuild: async () => {
              assertTarget();
              await verifyUploadRequestScope(scope);
              assertTarget();
              const latest = getWorkspaceSnapshot().projects.find(p=>p.id===snapshot.id);
              if (!latest || exportRevision(latest) !== exportRevision(snapshot))
                throw new Error(ui("Your edit changed while saving. Try again."));
            },
            onProgress: (n, label) => {
              setProgress(n);
              setStage(label);
            },
          }
        );
        pending.current = result;
        if (capabilities?.specialistModels && result.format==="mp4")
          setReviewRevision(exportRevision(snapshot));
        setHasRender(true);
        setMeasurement({
          peak: result.audioPeakDbfs,
          silentFile: result.audioPeakDbfs === -Infinity ? result.file : undefined,
        });
        assertTarget();
        setCaptionCount(
          projectDisplayCaptions(project).filter(
            s => s.text.trim() && s.end > s.start && s.start < result.duration
          ).length
        );
        // Keep the existing download fallback if an unmarked Library save fails.
        if (!requiresMarking && actualDestination === "library")
          setDownload(result.file);
        // Keep this mapping with the finished file on a Library save retry.
        // Neither the project nor its selection may be reread on that retry.
        if (selected && result.analyzerSourceSha256 === selected.sourceDigest) {
          const exportDigest = await analyzerMediaDigest(result.file, abort.current.signal);
          if (exportDigest) pending.current = { ...result, analyzerReview: {
            selected, sourceDigest: result.analyzerSourceSha256, exportDigest,
          } };
        }
      }
      const result = pending.current;
      assertTarget();
      await verifyUploadRequestScope(scope);
      const registration = {
        source: renderedFor.current!, scope, signal: abort.current.signal, assertTarget,
        refreshProjectList, updateWorkspace,
      };
      let registered: Asset | null = null;
      const retryingSave = !!uploaded.current;
      const delivery = await deliverBrowserExport(result, {
        destination: actualDestination,
        projectId: project.id,
        requiresMarking,
        upload: async () => {
          setStage("Saving to your Library");
          setProgress(99);
          assertTarget();
          if (!uploaded.current) await checkLibrarySource(registration);
          uploaded.current ??= await platformApi.uploadAsset(
            result.file,
            "video",
            undefined,
            project.id,
            { scope, signal: abort.current!.signal }
          );
          await verifyUploadRequestScope(scope);
          assertTarget();
          return uploaded.current;
        },
        save: async asset => {
          registered = await registerLibraryExport(registration, asset,
            retryingSave && !getWorkspaceSnapshot().assets.some(a => a.id === asset.id));
        },
        download: async asset => {
          const bytes = await platformApi.downloadAsset(
            asset.id,
            abort.current!.signal
          );
          await verifyUploadRequestScope(scope);
          assertTarget();
          return bytes;
        },
      });
      assertTarget();
      setDownload(delivery.file);
      setSaved(registered ?? delivery.asset);
      setLocalDone(!delivery.asset);
      posthog?.capture("video_export_completed", {
        duration: result.duration,
        resolution,
        frameRate: result.frameRate,
        format: result.format,
        destination: actualDestination,
      });
      setProgress(100);
      setStage(delivery.asset ? "Saved to Library" : "Ready to download");
    } catch (cause) {
      const staleModule = isExportModuleUnavailable(cause);
      setNeedsRefresh(staleModule);
      setError(
        abort.current.signal.aborted
          ? "Export canceled. Your project is saved."
          : staleModule
            ? ui("Refresh the editor to load the export engine.")
            : cause instanceof Error
              ? cause.message
              : "Export could not finish. Your project is saved."
      );
    } finally {
      setBusy(false);
    }
  }

  async function refreshExport() {
    setBusy(true);
    try {
      const refreshed = await saveBeforeExportRefresh(
        () => updateWorkspace(current => current),
        getWorkspaceSnapshot,
        () => {
          const url = new URL(window.location.href);
          url.hash = `/dashboard/edit?project=${encodeURIComponent(project.id)}`;
          window.history.replaceState(null, "", url);
          window.location.reload();
        }
      );
      if (!refreshed)
        setError(ui("Your edit changed while saving. Try again."));
    } catch {
      setError(ui("Your edit could not be saved. Retry before refreshing."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogContent
        data-export-panel=""
        onCloseAutoFocus={event => {
          if (reviewMoved.current && onReviewReturn && canReviewRevision &&
              !workspaceChanged && exportScope && canSubmitForWorkspace(exportScope)) {
            event.preventDefault();
            onReviewReturn();
          }
        }}
        onPlayCapture={event => {
          if (!(event.target instanceof HTMLMediaElement) || event.target.paused) return;
          for (const media of event.currentTarget.querySelectorAll<HTMLMediaElement>("video,audio")) {
            if (media !== event.target && !media.paused) media.pause();
          }
        }}
        className="sm:max-w-lg"
        onEscapeKeyDown={e => {
          if (busy) e.preventDefault();
        }}
        onPointerDownOutside={e => {
          if (busy) e.preventDefault();
        }}
      >
        <DialogTitle>{ui("Export your video")}</DialogTitle>
        <DialogDescription>
          {ui("Download your edit or save it to Library.")}
        </DialogDescription>
        <p className="font-medium">{project.title}</p>
        <label className="text-sm" htmlFor={`${settingsId}-destination`}>
          {ui("Save to")}
          <CompactSelect
            id={`${settingsId}-destination`}
            aria-label={ui("Export destination")}
            disabled={busy || hasRender || requiresMarking}
            value={actualDestination}
            onValueChange={value => setDestination(value as ExportDestination)}
            options={[
              { value: "download", label: ui("Download") },
              { value: "library", label: ui("Library") },
            ]}
          />
        </label>
        {requiresMarking && (
          <p className="text-xs text-foreground/70">
            {ui(
              "This project includes AI media. Library saving finalizes its AI source marking before download."
            )}
          </p>
        )}

        <label htmlFor={`${settingsId}-resolution`} className="text-sm">
          {ui("Resolution")}
          <CompactSelect
            id={`${settingsId}-resolution`}
            aria-label={ui("Resolution")}
            disabled={busy || hasRender}
            value={String(resolution)}
            onValueChange={value =>
              setResolution(Number(value) as ExportResolution)
            }
            className="mt-2"
            options={[
              { value: "720", label: "720p" },
              { value: "1080", label: "1080p" },
              { value: "2160", label: "4K" },
            ]}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label htmlFor={`${settingsId}-frame-rate`} className="text-sm">
            {ui("Frame rate")}
            <CompactSelect
              id={`${settingsId}-frame-rate`}
              aria-label={ui("Export frame rate")}
              className="mt-2"
              disabled={busy || hasRender}
              value={String(frameRate)}
              onValueChange={value =>
                setFrameRate(Number(value) as ExportFrameRate)
              }
              options={exportFrameRates.map(value => ({
                value: String(value),
                label: `${value} fps`,
              }))}
            />
          </label>
          <label htmlFor={`${settingsId}-format`} className="text-sm">
            {ui("Format")}
            <CompactSelect
              id={`${settingsId}-format`}
              aria-label={ui("Export format")}
              className="mt-2"
              disabled={busy || hasRender}
              value={format}
              onValueChange={value => setFormat(value as ExportFormat)}
              options={[
                { value: "mp4", label: "MP4" },
                { value: "webm", label: "WebM" },
              ]}
            />
          </label>
        </div>
        <p className="text-sm text-foreground/70">
          {project.aspectRatio} {ui("canvas ·")}{" "}
          {exportDimensions(project.aspectRatio, resolution).width} ×{" "}
          {exportDimensions(project.aspectRatio, resolution).height} ·{" "}
          {frameRate} {ui("fps · Keep this page open while exporting.")}
        </p>
        {resolution === 2160 && (
          <p className="text-sm text-foreground/70">
            {ui(
              "4K needs more memory and time, especially for long timelines or several video layers."
            )}
          </p>
        )}
        {busy && (
          <div role="status" aria-live="polite">
            <p className="mb-2 text-sm">
              {stageLabel} · {progress}%
            </p>
            <progress
              className="h-2 w-full accent-primary"
              max={100}
              value={progress}
            />
          </div>
        )}
        {attribution && (
          <details className="rounded-xl border border-border p-3 text-xs">
            <summary className="cursor-pointer font-medium">
              {ui("Media credits")}
            </summary>
            <pre className="mt-3 whitespace-pre-wrap break-words font-sans leading-relaxed">
              {attribution}
            </pre>
            <button
              type="button"
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([attribution], { type: "text/plain;charset=utf-8" })
                );
                const anchor = document.createElement("a");
                anchor.href = url;
                anchor.download = "media-credits.txt";
                anchor.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
              className="mt-3 text-primary"
            >
              {ui("Download credits")}
            </button>
          </details>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {ui(error)}
          </p>
        )}
        {workspaceChanged ? (
          <p role="alert" className="text-sm text-destructive">
            {ui(
              "The workspace changed. Close this dialog and reopen export in the intended workspace."
            )}
          </p>
        ) : localDone ? (
          <p
            role="status"
            className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm"
          >
            {ui(
              "Your video is ready to download. No copy was uploaded to Library."
            )}
          </p>
        ) : saved ? (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-5 w-5" />
              {ui("Your video is ready")}
            </p>
            <Link
              to={`/dashboard/publish?asset=${encodeURIComponent(saved.id)}`}
              className="mt-4 block rounded-lg bg-primary p-3 text-center font-medium text-primary-foreground"
            >
              {ui("Open publisher")}
            </Link>
            {saved.analyzerReturn && (
              <Link
                to={`/dashboard/analyze?asset=${encodeURIComponent(saved.id)}`}
                className="mt-2 block rounded-lg border border-border p-3 text-center font-medium"
              >
                {ui("Review this export in Video Analyzer")}
              </Link>
            )}
          </div>
        ) : (
          <button
            type="button"
            disabled={needsRefresh ? busy || readingBrief : renderBlocked}
            onClick={() => void (needsRefresh ? refreshExport() : create())}
            className="flex items-center justify-center gap-2 rounded-lg bg-primary p-3 font-medium text-primary-foreground disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            {busy
              ? ui("Exporting…")
              : needsRefresh
                ? ui("Save and refresh")
                : hasRender
                  ? ui("Retry saving to Library")
                  : ui("Create {{format}}", {
                      format: format === "mp4" ? "MP4" : "WebM",
                    })}
          </button>
        )}
        {busy && !hasRender && (
          <button
            type="button"
            className="text-sm text-foreground/70"
            onClick={() => abort.current?.abort()}
          >
            {ui("Cancel export")}
          </button>
        )}
        {!workspaceChanged && peak && (
          <p role="status" className="text-sm text-muted-foreground">
            {peak.kind === "full" && (
              <>{ui("The exported audio reaches full scale.")}{" "}</>
            )}
            {peak.kind === "quiet"
              ? ui("The exported audio is silent or very quiet.")
              : ui("Exported audio peak {{level}} dBFS", { level: peak.level })}
          </p>
        )}
        {download && !workspaceChanged && !busy && (
          <ExportDownload
            file={download}
            completed={Boolean(localDone || saved)}
            captionCount={captionCount}
          />
        )}
        {capabilities?.specialistModels && download && !workspaceChanged && !busy &&
          canReviewRevision && exportScope && (localDone || saved) && (
            <ExportCheck file={download} revision={reviewRevision} scope={exportScope}
              silentFile={measurement.silentFile}
              projectId={project.id} current={()=>getWorkspaceSnapshot().projects.find(p=>p.id===project.id)}
              onReviewSeek={onReviewSeek && (at => {
                if (!canSubmitForWorkspace(exportScope)) return false;
                onReviewSeek(at);
                reviewMoved.current = true;
                return true;
              })} />
          )}
        {!workspaceChanged && !busy && !readingBrief && (
          <LocalEditComparison key={project.id} project={project} delivery={() => {
            if (!download || !(localDone || saved)) return;
            const source = renderedFor.current;
            if (!exportScope || !source) throw new Error();
            return {
              scope: exportScope, source, file: download, revision: reviewRevision,
              // Only downloaded Library bytes can connect to a later post.
              asset: saved && download !== pending.current?.file ? saved : undefined,
            };
          }} />
        )}
        {briefError && <p role="alert" className="text-sm text-destructive">{ui(briefError)}</p>}
        {waitingForEdit && (
          <p id={`${settingsId}-brief-status`} role="status" className="text-center text-sm text-muted-foreground">
            {waitingForEdit}
          </p>
        )}
        <button
          type="button"
          title={waitingForEdit}
          aria-describedby={waitingForEdit ? `${settingsId}-brief-status` : undefined}
          disabled={briefBlocked}
          aria-busy={readingBrief || saving}
          className="text-sm text-foreground/70 underline underline-offset-4 disabled:opacity-60"
          onClick={() => void downloadBrief()}
        >
          {readingBrief ? ui("Loading") : saving ? ui("Saving workspace…") :
            workspaceError ? ui("Save failed") : ui("Download edit brief instead")}
        </button>
        <a
          href="/open-source.html"
          target="_blank"
          rel="noreferrer"
          className="text-center text-xs text-foreground/60"
        >
          {ui("Export engine licenses")}
        </a>
      </DialogContent>
    </Dialog>
  );
}
