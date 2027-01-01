import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { editorFailureMessage } from "@contracts/editor-errors";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { WandSparkles } from "lucide-react";
import { SaveEditStyleTemplate } from "./EditStyleTemplates";
import { ReferenceGuidance, referenceAspectLabel } from "./ReferenceGuidance";
import {
  normalizeReferenceEditStyle,
  type EditStyleProfile,
} from "@contracts/edit-style-template";
import { editReference } from "@contracts/reference-brief";
import type { Asset } from "@contracts/workspace";
import { CompactSelect } from "@/components/ui/compact-select";
import { AI_CREDIT_COSTS, timedCreditCost } from "@contracts/billing";
import { validateVideoImportUrl } from "@contracts/public-video";
import { useWorkspace } from "@/providers/workspace";
import { useAuth } from "@/hooks/useAuth";
import {
  platformApi,
  captureUploadRequestScope,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "@/lib/platform-api";
import { selectedBrand } from "@/lib/workspace-scope";
import { importDirectVideo, privateVideoSaveProgress, VideoImportCancelled } from "@/lib/direct-video-import";
import { useVideoOnlyChoice } from "@/hooks/useVideoOnlyChoice";
import { resolveMediaDuration } from "@/lib/media-metadata";
import { validateFileSelection } from "@/lib/file-validation";
import {
  EDIT_REFERENCE_ASPECTS,
  SCRIPT_REFERENCE_ASPECTS,
  buildReferenceEvidence,
  referenceEvidenceBrief,
} from "@/lib/reference-evidence";

interface ReferenceStylePanelProps {
  onChange: (brief: string) => void;
  disabled: boolean;
  purpose?: "edit" | "script";
  projectId?: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
}
export function ReferenceStylePanel(props: ReferenceStylePanelProps) {
  const { user } = useAuth();
  const scope = JSON.stringify([
    user?.id,
    user?.email,
    selectedBrand(user?.email),
    props.projectId,
    props.purpose,
  ]);
  return <ReferenceStyleSession key={scope} {...props} />;
}
function ReferenceStyleSession({
  onChange,
  disabled,
  purpose = "edit",
  projectId,
  open,
  onOpenChange,
  onBusyChange,
}: ReferenceStylePanelProps) {
  const ui = useUiText();
  const { workspace, updateWorkspace, getWorkspaceSnapshot, capabilities } =
    useWorkspace();
  const { user } = useAuth();
  const aspects =
    purpose === "script" ? SCRIPT_REFERENCE_ASPECTS : EDIT_REFERENCE_ASPECTS;
  const project = purpose === "edit" && projectId
    ? workspace.projects.find(p => p.id === projectId)
    : undefined;
  // Direct evidence wins over a stale template in an interrupted handoff,
  // as in projectWithActiveStyle.
  const brief = project?.referenceStyleBrief;
  const saved = useMemo(() => {
    const ref = editReference(brief);
    return ref && workspace.assets.some(a => a.id === ref.assetId && a.kind === "video" &&
      a.status === "ready" && a.duration === ref.duration) ? ref : undefined;
  }, [brief, workspace.assets]);
  // Until the user edits the picker, follow the current project's own saved
  // selection. This is display state, never authority to run another analysis.
  const [picked, setAssetId] = useState<string>();
  const [choices, setSelected] = useState<string[]>();
  const assetId = picked ?? saved?.assetId ?? "";
  const selected: readonly string[] = choices ?? saved?.aspects ?? aspects;
  const matchesSaved = saved && assetId === saved.assetId &&
    selected.length === saved.aspects.length && selected.every(a => saved.aspects.includes(a));
  const videoOnly = useVideoOnlyChoice();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => {
    if (!busy || !onBusyChange) return;
    onBusyChange(true);
    return () => onBusyChange(false);
  }, [busy, onBusyChange]);
  const [detail, setDetail] = useState("");
  const [result, setResult] = useState("");
  const [styleProfile, setStyleProfile] = useState<EditStyleProfile>();
  const [error, setError] = useState("");
  const asset = workspace.assets.find(a => a.id === assetId);
  const measured =
    !!asset && Number.isFinite(asset.duration) && asset.duration! > 0;
  const cost = measured
    ? timedCreditCost(asset.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute)
    : null;
  const context = {
    ownerId: user?.id ?? "",
    ownerEmail: user?.email.toLowerCase() ?? "",
    brandId: selectedBrand(user?.email),
    projectId,
    sourceKey: JSON.stringify([assetId, url, purpose]),
  };
  const contextRef = useRef(context);
  useLayoutEffect(() => {
    contextRef.current = {
      ownerId: context.ownerId,
      ownerEmail: context.ownerEmail,
      brandId: context.brandId,
      projectId,
      sourceKey: context.sourceKey,
    };
  }, [
    context.ownerId,
    context.ownerEmail,
    context.brandId,
    projectId,
    context.sourceKey,
  ]);
  const mounted = useRef(true);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const refreshing = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    // Cancel an outstanding refresh if another save changed its selection.
    if (refreshing.current !== undefined && (!saved || brief !== refreshing.current))
      controller.current?.abort();
  }, [brief, saved]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);

  function clearDirection() {
    // Editing one control must preserve the other when the project save clears the old brief.
    setAssetId(assetId);
    setSelected([...selected]);
    onChange("");
  }

  function invalidate(clear = true) {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    refreshing.current = undefined;
    setBusy(false);
    setResult("");
    setStyleProfile(undefined);
    setDetail("");
    if (clear) clearDirection();
  }

  async function run(
    task: (
      scope: UploadRequestScope,
      signal: AbortSignal,
      current: () => void,
      progress: (stage: string) => void
    ) => Promise<void>,
    replacing?: string
  ) {
    const expected = { ...contextRef.current };
    const id = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    refreshing.current = replacing;
    const current = () => {
      abort.signal.throwIfAborted();
      const active = contextRef.current;
      if (
        !mounted.current ||
        generation.current !== id ||
        active.ownerId !== expected.ownerId ||
        active.ownerEmail !== expected.ownerEmail ||
        active.brandId !== expected.brandId ||
        active.projectId !== expected.projectId ||
        active.sourceKey !== expected.sourceKey ||
        (expected.projectId &&
          !getWorkspaceSnapshot().projects.some(
            p => p.id === expected.projectId &&
              (replacing === undefined || p.referenceStyleBrief === replacing)
          ))
      ) {
        abort.abort();
        throw new DOMException(
          "Reference task cancelled because its workspace or source changed.",
          "AbortError"
        );
      }
    };
    const progress = (stage: string) => {
      current();
      setDetail(stage);
    };
    setBusy(true);
    setError("");
    setDetail("");
    setResult("");
    // A deliberate refresh of the same selection replaces the saved facts
    // only on success. A cancellation or failed request leaves them usable.
    if (replacing === undefined) clearDirection();
    setStyleProfile(undefined);
    try {
      const scope = await captureUploadRequestScope();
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
      await task(scope, abort.signal, current, progress);
    } catch (cause) {
      if (mounted.current && generation.current === id) {
        setDetail("");
        if (!abort.signal.aborted && !(cause instanceof VideoImportCancelled))
          setError(ui(editorFailureMessage(cause, ui)));
      }
    } finally {
      if (mounted.current && generation.current === id) {
        setBusy(false);
        controller.current = null;
        refreshing.current = undefined;
      }
    }
  }

  async function saveImported(
    imported: Asset,
    scope: UploadRequestScope,
    current: () => void
  ) {
    await verifyUploadRequestScope(scope);
    current();
    await updateWorkspace(w => {
      current();
      if (w.profile.email.toLowerCase() !== scope.ownerEmail)
        throw new Error(
          ui("The destination workspace changed. Start the import again.")
        );
      return {
        ...w,
        assets: [...w.assets.filter(a => a.id !== imported.id), imported],
      };
    });
    current();
    setAssetId(imported.id);
    setUrl("");
    setDetail(
      imported.duration === undefined
        ? ui("Video saved to Library.")
        : ui("Reference saved · {{duration}}. Review the analysis estimate below.", {
            duration: imported.duration.toLocaleString(getUiLocale(), {
              style: "unit",
              unit: "second",
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            }),
          })
    );
  }

  function upload(file: File) {
    const checked = validateFileSelection([file], {
      text: ui,
      purpose: "media",
      multiple: false,
      maxFiles: 1,
    });
    if (checked.error || !file.type.startsWith("video/")) {
      setError(checked.error || ui("Choose a video file."));
      return;
    }
    void run(async (scope, signal, current, progress) => {
      progress(ui("Measuring reference duration…"));
      const objectUrl = URL.createObjectURL(file);
      let duration: number;
      try {
        duration = await resolveMediaDuration({
          id: "local-reference",
          name: file.name,
          kind: "video",
          contentType: file.type,
          size: file.size,
          url: objectUrl,
          status: "ready",
          createdAt: new Date().toISOString(),
        });
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
      current();
      const imported = await platformApi.uploadAsset(
        file,
        "video",
        percent => progress(privateVideoSaveProgress(percent)),
        undefined,
        { scope, signal }
      );
      current();
      await saveImported({ ...imported, duration }, scope, current);
    });
  }

  function importLink() {
    void run(async (scope, signal, current, progress) => {
      const imported = await importDirectVideo(url, {
        scope,
        signal,
        onVideoOnly: videoOnly.ask,
        onProgress: progress,
      });
      current();
      await saveImported(imported, scope, current);
    });
  }

  function measureSelected() {
    if (!asset) return;
    const source = asset;
    void run(async (scope, _signal, current, progress) => {
      progress(ui("Measuring reference duration…"));
      const duration = await resolveMediaDuration(source);
      await verifyUploadRequestScope(scope);
      current();
      if (!getWorkspaceSnapshot().assets.some(a => a.id === source.id))
        throw new Error(ui("The reference was removed."));
      await updateWorkspace(w => {
        current();
        return {
          ...w,
          assets: w.assets.map(a =>
            a.id === source.id ? { ...a, duration } : a
          ),
        };
      });
      current();
      setDetail(ui("Duration measured. Review the analysis estimate below."));
    });
  }

  function analyze() {
    if (!measured || !asset || !selected.length) return;
    const source = asset;
    const chosen = [...selected];
    void run(async (scope, signal, current, progress) => {
      current();
      if (!getWorkspaceSnapshot().assets.some(a => a.id === source.id))
        throw new Error(ui("The reference was removed."));
      const response = await (
        await import("@/lib/analyze-media")
      ).analyzeReference(
        source,
        chosen,
        purpose,
        progress,
        signal,
        scope
      );
      current();
      const localAudio = purpose === "edit" && chosen.includes("Music mood and sound placement")
        ? await import("@/lib/reference-audio")
            .then(({ measureReferenceAudio }) => measureReferenceAudio(source, signal, scope))
            .catch(error => {
              if (error?.name === "AbortError") throw error;
              signal.throwIfAborted();
              return undefined;
            })
        : undefined;
      await verifyUploadRequestScope(scope);
      current();
      if (!getWorkspaceSnapshot().assets.some(a => a.id === source.id &&
        a.duration === source.duration && a.size === source.size && a.status === "ready"))
        throw new Error(ui("The reference was removed."));
      const evidence = buildReferenceEvidence(
        { assetId: source.id, duration: source.duration!, localAudio },
        response,
        chosen,
        purpose
      );
      const brief = referenceEvidenceBrief(evidence);
      setResult(brief);
      if (purpose === "edit") {
        const profile = normalizeReferenceEditStyle(response.editingStyle);
        if (profile) {
          if (!chosen.includes("Cut pacing")) {
            profile.traits.pacing = "unknown";
            profile.shotSeconds = null;
          }
          if (!chosen.includes("Framing and color")) {
            profile.traits.framing = "unknown";
            profile.traits.color = "unknown";
            profile.traits.motion = "unknown";
          }
          if (!chosen.includes("Caption treatment"))
            profile.traits.captions = "unknown";
          if (!chosen.includes("Transitions and graphics")) {
            profile.traits.transitions = "unknown";
            profile.traits.graphics = "unknown";
            profile.graphicsPerMinute = null;
          }
          if (!chosen.includes("Music mood and sound placement"))
            profile.traits.sound = "unknown";
          setStyleProfile(profile);
        }
      }
      onChange(brief);
      setDetail(
        ui("Valid source intervals · {{intervals}}. Exact settings are unknown.", {
          intervals: evidence.observations.length,
        })
      );
    }, matchesSaved ? brief : undefined);
  }

  const analysisOffer = (
    <>
      {measured && (
        <p className="text-xs text-foreground/70">
          {ui("Measured reference:")} {asset!.duration!.toLocaleString(getUiLocale(), {
            minimumFractionDigits: 2, maximumFractionDigits: 2,
          })}{" "}
          {ui("seconds · analysis costs")} {cost} {ui("credits.")}
        </p>
      )}
      <button
        type="button"
        disabled={
          !selected.length ||
          !measured ||
          !capabilities.analysis ||
          capabilities.analysisTransportVersion !== "foreground-v1" ||
          (purpose === "edit" && !capabilities.editStyleTemplates)
        }
        onClick={analyze}
        className={
          purpose === "script"
            ? "inline-flex items-center gap-2 rounded-md border border-primary/25 bg-primary/10 px-3 py-2 text-xs font-medium text-primary disabled:opacity-40"
            : "ai-magic inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm disabled:opacity-40"
        }
      >
        {cost === null
          ? ui("Measure a reference before analysis")
          : ui("Analyze reference · {{credits}} credits", { credits: cost })}
        <WandSparkles aria-hidden="true" className="h-3.5 w-3.5" />
      </button>
    </>
  );
  const Panel = purpose === "script" ? "section" : "details";
  const Heading = purpose === "script" ? "h2" : "summary";
  return (
    <Panel
      {...(purpose === "edit" && open !== undefined ? { open } : {})}
      className={
        purpose === "script"
          ? "reference-style-panel rounded-xl border border-primary/20 bg-primary/[0.035] p-4"
          : "reference-style-panel my-3 border-t border-border pt-3"
      }
    >
      <Heading
        onClick={
          onOpenChange
            ? event => {
                event.preventDefault();
                onOpenChange(!open);
              }
            : undefined
        }
        className={
          purpose === "script"
            ? "text-sm font-medium"
            : "cursor-pointer text-xs font-medium"
        }
      >
        {purpose === "script"
          ? ui("Learn from a reference hook or script")
          : ui("Match a link or Library video")}
      </Heading>
      <fieldset
        disabled={busy || disabled}
        className="mt-3 space-y-3 disabled:opacity-50"
      >
        <div className="grid gap-2 sm:grid-cols-[auto_minmax(0,1fr)] items-center">
          <label className="flex h-8 cursor-pointer items-center justify-center gap-2 rounded-md border border-border bg-background px-3 text-xs hover:border-primary/50 focus-within:ring-2 focus-within:ring-primary">
            {ui("Upload reference")}
            <input
              type="file"
              accept="video/*"
              className="sr-only"
              aria-label={ui("Upload reference")}
              onChange={e => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) upload(file);
              }}
            />
          </label>
          <CompactSelect
            aria-label={ui("Reference video")}
            value={assetId}
            onValueChange={value => {
              invalidate();
              setAssetId(value);
              setUrl("");
            }}
            options={[
              { value: "", label: ui("Media library") },
              ...workspace.assets
                .filter(a => a.kind === "video" && a.status === "ready")
                .map(a => ({ value: a.id, label: a.name })),
            ]}
          />
        </div>
        {!assetId && (
          <>
            <input
              type="url"
              aria-label={ui("Video link")}
              value={url}
              onChange={e => {
                invalidate();
                setUrl(e.target.value);
              }}
              placeholder={ui("Paste a video or social link")}
              className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs"
            />
            <button
              type="button"
              disabled={
                !url.trim() ||
                !!validateVideoImportUrl(url) ||
                !capabilities.uploads
              }
              onClick={importLink}
              className="rounded-lg border border-border px-2.5 py-1.5 text-xs disabled:opacity-40"
            >
              {ui("Import reference")}
            </button>
          </>
        )}
        <button
          type="button"
          className="block text-xs text-primary"
          onClick={() => {
            invalidate();
            setSelected(selected.length === aspects.length ? [] : [...aspects]);
          }}
        >
          {selected.length === aspects.length
            ? ui("Deselect all")
            : ui("Select all")}
        </button>
        <div className="grid gap-x-5 gap-y-2 px-2 sm:grid-cols-2">
          {aspects.map(aspect => (
            <label key={aspect} className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={selected.includes(aspect)}
                onChange={e => {
                  invalidate();
                  setSelected(e.target.checked
                    ? [...new Set([...selected, aspect])]
                    : selected.filter(x => x !== aspect)
                  );
                }}
              />
              {referenceAspectLabel(aspect, ui)}
            </label>
          ))}
        </div>
        {asset && !measured && (
          <button
            type="button"
            onClick={measureSelected}
            className="rounded-lg border border-border px-3 py-2 text-xs"
          >
            {ui("Measure duration · no AI credits")}
          </button>
        )}
        {matchesSaved ? (
          <details className="text-xs">
            <summary className="cursor-pointer">
              {ui("Refresh review")} · {ui("{{credits}} credits", { credits: cost })}
            </summary>
            {analysisOffer}
          </details>
        ) : analysisOffer}
      </fieldset>
      {videoOnly.dialog}
      {busy && (
        <button
          type="button"
          onClick={() => invalidate(false)}
          className="mt-2 text-xs text-primary"
        >
          {ui("Cancel")}
        </button>
      )}
      {(busy || detail) && (
        <p role="status" className="ai-status-text mt-2 text-xs">
          {detail || ui("Preparing reference…")}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}
      {result && <ReferenceGuidance brief={result} summaryOnly={purpose === "edit"} />}
      {styleProfile && purpose === "edit" && (
        <div className="mt-3">
          <SaveEditStyleTemplate
            profile={styleProfile}
            source="reference"
            disabled={disabled || busy}
          />
        </div>
      )}
    </Panel>
  );
}
