import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Check, LoaderCircle, Play, Scissors } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import type { Asset, EditProject, WorkspaceDocument } from "@contracts/workspace";
import type { SourceSpeech } from "@contracts/source-speech";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import { adviceForShort, matchesEditorialSource, shortlistReport } from "@contracts/editorial-direction";
import {
  optionalClosingCard,
  reviewShortClips,
  validShortClipRange,
  type ShortClipPreset,
} from "@contracts/short-clips";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { sourceRecognitionStamp } from "@contracts/analyzer-speech";
import { AI_CREDIT_COSTS, timedCreditCost } from "@contracts/billing";
import { useWorkspace } from "@/providers/workspace";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { checkShortEnds, isClippingVideo, readShortEnds, shortReleaseTargets, type EndCheck } from "@/lib/short-speech-release";
import { shortSpeechWarning } from "@/lib/speech-cut-safety";
import { readShortOpening, shortOpening } from "@/lib/short-speech-opening";
import { readShortEnding, shortEnding, type ShortEnding } from "@/lib/short-speech-ending";
import {
  clippingCaptionReview, clippingSpeech, createClippingProject, needsMultilingualReview, protectedShortReview, shortCaptions,
} from "@/lib/clipping-project";
import {
  observeShortPreview, sampleShortCanvas, previewShortMargin, applyShortMargin,
  type CanvasSample, type ShortUpload, type ShortMargin
} from "@/lib/short-canvas-sampling";
import { shortSource } from "@/lib/short-canvas";
import { reusableShort, sameRecording, shortProjectId } from "@/lib/short-project-id";
import { resolveVideoMetadata } from "@/lib/media-metadata";
import { parseSubtitleFile } from "@/lib/subtitle-files";
import {
  captureUploadRequestScope,
  platformApi,
  verifyUploadRequestScope,
} from "@/lib/platform-api";
import { selectedBrand } from "@/lib/workspace-scope";
import { StudioSelect } from "@/components/ui/studio-select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

const button =
  "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm disabled:opacity-45";
const field =
  "w-full min-w-0 rounded-lg border border-border bg-background px-2.5 py-2 text-sm";
const primary = button + " border-primary bg-primary text-primary-foreground";

type ClipDraft = {
  id: string;
  title: string;
  start: string;
  end: string;
  selected: boolean;
  includeCard?: boolean;
  includeOpening?: boolean;
  includeEnding?: boolean;
};
type EndingCheck = {
  source: string;
  speech: SourceSpeech;
  signal: AbortSignal;
  offer?: boolean;
};
type MarginChoice = {
  source: string;
  revision: AbortSignal;
  draft?: Partial<ClipDraft>;
  speech: SourceSpeech;
  projectId: string;
  offer: ShortMargin;
  enabled: boolean;
};
type OpenShort = (project: EditProject, autoEdit: boolean) => void;

// Single-line inputs strip line breaks. Keep word boundaries in generated
// titles without normalizing the user's actual timed subtitles.
function shortTitle(value: string) {
  const line = value.replace(/\s+/gu, " ").trim();
  if (line.length <= 100) return line;
  // Prefer a whole thought to the first few words of the next sentence.
  if (typeof Intl.Segmenter === "function") {
    let cleanEnd = 0;
    for (const { index, segment } of new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(line)) {
      const end = index + segment.trimEnd().length;
      if (end > 100) break;
      if (end >= 12) cleanEnd = end;
    }
    if (cleanEnd) return line.slice(0, cleanEnd);
  }
  const boundary = line.lastIndexOf(" ", 99);
  if (boundary >= 65) {
    const fragment = line.slice(0, boundary)
      .replace(/\s+(?:at|to|of|the|and|from|with|for|in|a|an|on)$/iu, "")
      .replace(/[,،、:;，：；]$/u, "");
    return fragment + "…";
  }
  if (typeof Intl.Segmenter !== "function") {
    // Older browsers can still avoid cutting a surrogate pair in half.
    return line.slice(0, 100).replace(/[\uD800-\uDBFF]$/u, "").trimEnd();
  }
  for (const { index, segment } of new Intl.Segmenter().segment(line)) {
    if (index + segment.length > 100) return line.slice(0, index).trimEnd();
  }
  return line;
}

function clock(seconds: number) {
  const ticks = Math.round(seconds * 100);
  return [
    Math.floor(ticks / 6000),
    ((ticks % 6000) / 100).toFixed(2).padStart(5, "0"),
  ].join(":");
}

export function ClippingDialog({
  disabled,
  onOpenShort,
}: {
  disabled: boolean;
  onOpenShort: OpenShort;
}) {
  const ui = useUiText();
  const [open, setOpen] = useState(false);
  const { workspace } = useWorkspace();
  const owner = workspace.profile.email.toLowerCase();
  const [params, setParams] = useSearchParams();
  const requested = params.get("shortlist");
  const source = requested && !params.has("project") && !params.has("asset") &&
    ["shortlist", "shortReport", "shortPlatform", "preset"].every(key => params.getAll(key).length === 1) &&
    (params.get("preset") === "general" || params.get("preset") === "interview") ?
    workspace.assets.find(a => a.id === requested && a.status === "ready" && isClippingVideo(a)) : undefined;
  const target = shortlistReport(workspace.analyzerReports, source, params.get("shortReport"), params.get("shortPlatform"));
  const initial = target && source;
  const active = open || Boolean(initial && !disabled);
  const changeOpen = (next:boolean) => {
    if (!next && initial) {
      const clean=new URLSearchParams(params);
      clean.delete("shortlist");
      clean.delete("preset");
      clean.delete("shortReport");
      clean.delete("shortPlatform");
      setParams(clean,{replace:true});
    }
    setOpen(next);
  };
  return (
    <Dialog open={active} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button type="button" className={button} disabled={disabled}>
          <Scissors size={15} />
          {ui("Create shorts")}
        </button>
      </DialogTrigger>
      <DialogContent className="grid-cols-1 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{ui("Create shorts")}</DialogTitle>
          <DialogDescription>
            {ui(
              "Choose a video, review the cuts and save each short as an editable project."
            )}
          </DialogDescription>
        </DialogHeader>
        {active && (
          <SourcePicker
            key={JSON.stringify([owner, selectedBrand(owner),initial?.id,target?.platform,target?.result.provenance.recordId])}
            initialReport={target}
            initialId={initial?.id}
            initialPreset={initial && params.get("preset")==="general" ? "general" : "interview"}
            onOpenShort={(project, autoEdit) => {
              setOpen(false);
              onOpenShort(project, autoEdit);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function SourcePicker({ onOpenShort,initialId,initialPreset,initialReport }: {
  onOpenShort: OpenShort;initialId?:string;initialPreset:ShortClipPreset;
  initialReport?:ReturnType<typeof shortlistReport>;
}) {
  const ui = useUiText();
  const { workspace, updateWorkspace } = useWorkspace();
  const [sourceId, setSourceId] = useState(initialId ?? "");
  const [preset, setPreset] = useState<ShortClipPreset>(initialPreset);
  const [measured, setMeasured] = useState<Asset>();
  const [unplayableUrl, setUnplayableUrl] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  // Scoped to the open owner/brand picker. Keep only the selected upload.
  const [localUpload, setLocalUpload] = useState<ShortUpload>();
  const uploadRef = useRef<HTMLInputElement>(null);
  const uploadJob = useRef<AbortController | null>(null);
  useEffect(() => () => uploadJob.current?.abort(), []);
  const videos = workspace.assets.filter(a => a.status === "ready" && isClippingVideo(a));
  const source = videos.find(a => a.id === sourceId);
  // Read the latest row when a media field changes. Unrelated workspace
  // saves can replace the object without changing the preview or its timing.
  const selectedVideo = useEffectEvent(() => source);
  const fallbackUrl = useRef<string | null>(null);

  // A metadata-only save must not discard a verified private preview. Release
  // it on selection, file, account or link changes and when the dialog closes.
  const previewIdentity = JSON.stringify([
    source?.id,
    source?.createdAt,
    source?.size,
    source?.contentType,
    source?.url,
  ]);
  useEffect(
    () => () => {
      if (fallbackUrl.current) URL.revokeObjectURL(fallbackUrl.current);
      fallbackUrl.current = null;
    },
    [previewIdentity]
  );

  useEffect(() => {
    if (fallbackUrl.current) return;
    const selected = selectedVideo();
    const job = new AbortController();
    let localUrl: string | undefined;
    setError("");
    // Saving a newly measured asset refreshes its metadata and signed URL.
    // Keep the review and the pending save mounted while the same source refreshes.
    setMeasured(current => (current?.id === selected?.id ? current : undefined));
    async function prepare(item: Asset) {
      try {
        const video = { ...item, kind: "video" as const };
        let metadata: Asset | undefined;
        if (item.url && item.url !== unplayableUrl) {
          try {
            metadata = await resolveVideoMetadata(video, job.signal);
          } catch {
            job.signal.throwIfAborted();
          }
        }
        if (!metadata) {
          const scope = await captureUploadRequestScope();
          const { localSpeechSource } =
            await import("@/lib/local-speech-source");
          const bytes = await localSpeechSource(item, job.signal, scope);
          await verifyUploadRequestScope(scope);
          job.signal.throwIfAborted();
          localUrl = URL.createObjectURL(bytes);
          metadata = await resolveVideoMetadata(
            { ...video, url: localUrl },
            job.signal
          );
        }
        job.signal.throwIfAborted();
        setMeasured({
          ...item,
          url: localUrl ?? item.url,
          duration: metadata.duration,
          width: metadata.width,
          height: metadata.height,
        });
        if (localUrl) {
          fallbackUrl.current = localUrl;
          localUrl = undefined;
        }
      } catch (e) {
        if (!job.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Could not load the video."
          );
      } finally {
        if (localUrl) URL.revokeObjectURL(localUrl);
      }
    }
    if (selected) void prepare(selected);
    return () => job.abort();
  }, [
    previewIdentity,
    source?.duration,
    source?.width,
    source?.height,
    unplayableUrl,
  ]);

  async function upload(file?: File) {
    if (!file || uploadJob.current) return;
    const job = new AbortController();
    uploadJob.current = job;
    setUploading(true);
    setError("");
    try {
      const scope = await captureUploadRequestScope();
      const asset = await platformApi.uploadAsset(
        file,
        "video",
        undefined,
        undefined,
        { scope, signal: job.signal }
      );
      await verifyUploadRequestScope(scope);
      await updateWorkspace(current => {
        job.signal.throwIfAborted();
        if (
          scope.ownerEmail !== current.profile.email.toLowerCase() ||
          scope.brandId !== selectedBrand(scope.ownerEmail)
        )
          throw new Error(
            "Your account or brand changed. Reopen the intended workspace."
          );
        return current.assets.some(a => a.id === asset.id)
          ? current
          : { ...current, assets: [asset, ...current.assets] };
      });
      if (!job.signal.aborted) {
        setLocalUpload(file.size <= 16 * 1024 * 1024 && file.size === asset.size
          ? { id: asset.id, createdAt: asset.createdAt, file } : undefined);
        setSourceId(asset.id);
      }
    } catch (e) {
      if (!job.signal.aborted)
        setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      uploadJob.current = null;
      if (!job.signal.aborted) setUploading(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1 text-sm">
          {ui("Source video")}
          <StudioSelect
            aria-label={ui("Source video")}
            className={field}
            value={sourceId}
            disabled={uploading}
            onChange={e => {
              setUnplayableUrl("");
              setLocalUpload(undefined);
              setSourceId(e.target.value);
            }}
          >
            <option value="">{ui("Choose a video")}</option>
            {videos.map(a => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </StudioSelect>
        </label>
        <button
          type="button"
          className={button}
          disabled={uploading}
          onClick={() => uploadRef.current?.click()}
        >
          {ui(uploading ? "Uploading" : "Upload video")}
        </button>
        <input
          ref={uploadRef}
          type="file"
          accept="video/*"
          hidden
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = "";
            void upload(f);
          }}
        />
      </div>
      <div
        className="flex flex-wrap gap-2"
        role="group"
        aria-label={ui("Source type")}
      >
        {(["interview", "general"] as const).map(p => (
          <button
            key={p}
            type="button"
            aria-pressed={preset === p}
            className={
              button + (preset === p ? " border-primary bg-primary/10" : "")
            }
            onClick={() => setPreset(p)}
          >
            {p === "interview"
              ? ui("Interview or podcast")
              : ui("Tutorial or other video")}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {ui(error)}
        </p>
      )}
      {measured && measured.id === sourceId && (
        <ClipReview
          key={measured.id}
          asset={measured}
          reviewedReport={measured.id === initialId ? initialReport : undefined}
          localUpload={localUpload}
          preset={preset}
          onOpenShort={onOpenShort}
          onPreviewError={() => {
            if (source && measured.url === source.url)
              setUnplayableUrl(source.url);
            else setError("Could not load the video.");
          }}
        />
      )}
    </>
  );
}

// Native timeupdate can arrive a quarter-second after the cut. Schedule from
// the media clock, then recheck it after buffering, pauses and rate changes.
// A later range or transcript cue can be below the player. Reveal only
// the clipped part on an explicit play, without focusing the player or
// following playback as the user scrolls.
function revealPreview(video: HTMLVideoElement) {
  const panel = video.closest<HTMLElement>('[role="dialog"]');
  if (!panel) return;
  const top = panel.getBoundingClientRect().top + panel.clientTop;
  const bottom = top + panel.clientHeight;
  const rect = video.getBoundingClientRect();
  const gap = panel.clientHeight >= rect.height + 16 ? 8 : 0;
  if (rect.top < top) panel.scrollTop += rect.top - top - gap;
  else if (rect.bottom > bottom) panel.scrollTop += rect.bottom - bottom + gap;
}

function previewGuard(video: HTMLVideoElement, start: number, end: number, onFinish?: () => void) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: number | undefined;
  let starting = true;
  function cancel(pause = true) {
    if (signal.aborted) return;
    controller.abort();
    window.clearTimeout(timer);
    if (pause) video.pause();
  }
  function check() {
    window.clearTimeout(timer);
    if (
      signal.aborted ||
      video.paused ||
      video.seeking ||
      video.playbackRate <= 0
    )
      return;
    const remaining = ((end - video.currentTime) * 1000) / video.playbackRate;
    // Allow one display refresh for pause to take effect. Park at the exact
    // chosen time even when the last source frame spans the boundary.
    if (remaining <= 16) {
      if (!video.muted && video.volume > 0 && video.readyState >= 2 && video.currentTime > start)
        onFinish?.();
      cancel();
      video.currentTime = end;
      return;
    }
    timer = window.setTimeout(check, remaining - 12);
  }
  video.addEventListener(
    "seeking",
    () => {
      // A native scrub takes control back from the range preview.
      if (!starting || Math.abs(video.currentTime - start) > 0.05) cancel(false);
    },
    { signal }
  );
  video.addEventListener(
    "seeked",
    () => {
      starting = false;
      check();
    },
    { signal }
  );
  for (const event of ["playing", "pause", "ratechange", "timeupdate"])
    video.addEventListener(event, check, { signal });
  for (const event of ["emptied", "error", "ended"])
    video.addEventListener(event, () => cancel(false), { signal });
  return { signal, cancel };
}

// Predict reuse from the same range and transcript identity as Save. This
// hint never replaces the account, brand and collision checks at write time.
function SavedCut({ workspace, asset, speech, custom, start, end, platform }: {
  workspace: WorkspaceDocument;
  asset: Asset;
  speech?: SourceSpeech;
  custom?: SourceSpeech;
  platform?:EditProject["platform"];
  start: number;
  end: number;
}) {
  const ui = useUiText();
  const input = useMemo(() => ({ workspace, asset, speech, custom, start, end, platform }),
    [workspace, asset, speech, custom, start, end, platform]);
  const [match, setMatch] = useState<{ input: typeof input; title: string }>();
  useEffect(() => {
    if (!workspace.projects.some(p => p.id.startsWith("project-short-")) ||
        (custom && !speech)) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const captions = clippingCaptionReview(workspace, asset, speech, custom);
        const burned = protectedShortReview(captions, speech, start, end);
        const id = await shortProjectId(asset.id, start, end, workspace, speech, !!burned, platform);
        const prior = workspace.projects.find(p => p.id === id);
        if (active && prior) setMatch({ input, title: prior.title });
      } catch {
        // A preview lookup must never block the authoritative save or retry it.
      }
    }, 140);
    return () => { active = false; window.clearTimeout(timer); };
  }, [input, workspace, asset, speech, custom, start, end, platform]);
  if (match?.input !== input) return null;
  return (
    <p className="text-xs text-foreground/80 [overflow-wrap:anywhere]" role="status">
      {ui("This cut reuses the saved project and keeps its title.")}{" "}
      <strong dir="auto">{match.title}</strong>
    </p>
  );
}

/** Advice is read only after the actual retained range has passed the
 * source and speech checks. It is never a draft property or save input. */
function ShortAdvice({asset,preset,start,end,report}:{
  asset:Asset; preset:ShortClipPreset; start:number; end:number; report?:SavedAnalyzerReport;
}) {
  const hint=adviceForShort(report?.result.editorialDirection,asset,asset.duration!,preset,{start,end});
  if(!hint) return null;
  return <p role="note" dir="auto" className="my-1 border-l-2 border-primary/60 pl-3 text-xs leading-relaxed [overflow-wrap:anywhere]">
    <span dir="ltr" className="mr-1 tabular-nums">{clock(hint.opening)} → {clock(hint.payoff)}</span>
    {hint.reason}
  </p>;
}

function ClipReview({
  asset,
  reviewedReport,
  localUpload,
  preset,
  onOpenShort,
  onPreviewError,
}: {
  asset: Asset;
  reviewedReport?:ReturnType<typeof shortlistReport>;
  localUpload?: ShortUpload;
  preset: ShortClipPreset;
  onOpenShort: OpenShort;
  onPreviewError: () => void;
}) {
  const ui = useUiText();
  const { workspace, updateWorkspace, capabilities, getWorkspaceSnapshot, captureForWorkspace } = useWorkspace();
  const duration = asset.duration!;
  const [customSpeech, setCustomSpeech] = useState<SourceSpeech>();
  const [importError, setImportError] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const [reading, setReading] = useState<string>();
  const [saved, setSaved] = useState<{ ids: string[]; reveal: string }>();
  const savedRow = useRef<HTMLDivElement>(null);
  function showSaved(ids: string[]) {
    setSaved(previous => {
      const prior = previous?.ids ?? [];
      return {
        ids: [...new Set([...prior, ...ids])],
        reveal: ids.find(id => !prior.includes(id)) ?? ids[0],
      };
    });
  }
  useEffect(() => {
    const row = savedRow.current;
    if (!row) return;
    const list = row.parentElement;
    const dialog = row.closest('[role="dialog"]');
    const target = list && dialog && list.offsetHeight <= dialog.clientHeight
      ? list
      : row;
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    row.querySelector("button")?.focus({ preventScroll: true });
  }, [saved]);
  const subtitleInput = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const samples = useRef<CanvasSample[]>([]);
  useEffect(() => {
    samples.current = [];
  }, [asset.id, asset.url]);
  const activePreview = useRef<{ id: string; cancel: () => void } | null>(null);
  useEffect(
    () => () => activePreview.current?.cancel(),
    [asset.url, preset, customSpeech]
  );
  const jobRef = useRef<AbortController | null>(null);
  useEffect(() => () => jobRef.current?.abort(), []);
  const platform = reviewedReport?.platform;
  const report = useMemo(() => {
    // A selected review is the only source of clip advice for this handoff.
    // Manual entry can use an unambiguous report from the same recording.
    const found = reviewedReport ? [reviewedReport] : workspace.analyzerReports?.filter(r => r.assetId === asset.id);
    if (found?.length !== 1) return;
    const [item] = found;
    if (!item.result.editorialDirection || matchesEditorialSource(item.result.editorialDirection,asset)) return item;
  }, [asset, reviewedReport, workspace.analyzerReports]);
  const speech = useMemo(
    () => clippingSpeech(workspace, asset.id, customSpeech),
    [workspace, asset.id, customSpeech]
  );
  const checkLanguages = needsMultilingualReview(speech);
  const nearSpeech = useMemo(
    () => shortSpeechWarning(speech, asset.id),
    [speech, asset.id]
  );
  const review = reviewedReport ? undefined : workspace.projects
    .flatMap(p => p.sourceReviews ?? [])
    .filter(r => r.assetId === asset.id)
    .sort((a,b)=>b.reviewedAt.localeCompare(a.reviewedAt))[0];
  const sameDuration = (n: number) => Math.abs(n - duration) <= .001;
  const currentPicture = review?.observations?.length
    ? sameDuration(review.visualProtection?.sourceDuration ?? duration)
    : report && sameDuration(report.duration) &&
      sameDuration(report.result.review?.visualProtection?.sourceDuration ?? duration);
  const timedPicture = currentPicture && (!review?.observations?.length ||
    typeof review.visualProtection?.sourceDuration === "number");
  const { suggestions, statements, observations } = useMemo(() => {
    const observations = review?.observations?.length
      ? review.observations
      : report?.result.insights;
    const { suggestions, statements } = reviewShortClips({
      duration,
      preset,
      segments: speech?.segments,
      audioAbsent: (review?.observations?.length || !observations?.length
        ? review?.audio : report?.result.review?.audio) === "absent",
      observations: observations?.length
        ? observations.map(o => ({
            start: o.start,
            end: o.end,
            text: o.visualEvidence || o.audioEvidence,
            audioEvidence: o.audioEvidence,
            confidence: timedPicture ? o.confidence : null,
          }))
        : review?.moments.map(m => ({
            start: m.start,
            end: m.end,
            text: m.note,
          })),
    });
    return { suggestions, statements, observations };
  }, [duration, preset, speech?.segments, review, report, timedPicture]);
  // Keep the original suggestion key. A late measurement can only supply
  // an untouched default, never replace either edge of a manual range.
  const targets = useMemo(() => shortReleaseTargets(asset, speech, suggestions, preset),
    [asset, speech, suggestions, preset]);
  const releaseKey = targets.length ? JSON.stringify([
    asset.id, asset.createdAt, asset.url, asset.kind, asset.contentType, asset.size, duration, targets,
  ]) : undefined;
  const [measuredEnd, setMeasuredEnd] = useState<{ key: string } & EndCheck>();
  const measure = useEffectEvent((signal: AbortSignal) =>
    readShortEnds(asset, targets, signal)
  );
  useEffect(() => {
    if (!releaseKey || releaseKey === measuredEnd?.key) return;
    return checkShortEnds({ kind: asset.kind, contentType: asset.contentType, size: asset.size },
      signal => measure(signal), result => setMeasuredEnd({ key: releaseKey, ...result }));
  }, [releaseKey, measuredEnd?.key, asset.kind, asset.contentType, asset.size]);
  const release = measuredEnd?.key === releaseKey ? measuredEnd : undefined;
  const last = suggestions.at(-1);
  const closingEnd = last && targets.some(t => t.id === last.id && t.terminal)
    ? release?.ends?.get(last.id) : undefined;
  const card = last && closingEnd !== undefined && observations && currentPicture
    ? optionalClosingCard(last, closingEnd, duration, preset, observations)
    : undefined;
  const [changes, setChanges] = useState<Record<string, Partial<ClipDraft>>>(
    {}
  );
  const opening = useMemo(() =>
    typeof VideoFrame === "function" && typeof OfflineAudioContext === "function"
      ? shortOpening(asset, speech, suggestions[0], preset, workspace) : undefined,
    [asset, speech, suggestions, preset, workspace]);
  const openingKey = opening && JSON.stringify([
    asset.id, asset.createdAt, asset.url, asset.size, duration, preset, suggestions[0].id, speech?.segments[0],
  ]);
  const openingJob = useRef<AbortController | null>(null);
  const [checked, setChecked] = useState<{ key: string; signal: AbortSignal; offer?: boolean }>();
  useEffect(() => () => openingJob.current?.abort(), [openingKey]);
  const openingCheck = checked && !checked.signal.aborted && checked.key === openingKey ? checked : undefined;
  const endings = useMemo(() =>
    typeof OfflineAudioContext === "function" && speech && (speech === customSpeech || speech.provenance)
      ? suggestions.map(c => shortEnding(asset, speech, c, suggestions, preset, workspace,
          release?.comparisons?.get(c.id))) : [],
    [asset, speech, customSpeech, suggestions, preset, workspace, release]);
  const endingSource = JSON.stringify([asset.id, asset.createdAt, asset.url, asset.size, duration,
    asset.contentType, asset.width, asset.height]);
  const [endingChecks, setEndingChecks] = useState<Record<string, EndingCheck>>({});
  const endingJob = useRef<{ id: string; job: AbortController } | null>(null);
  useEffect(() => () => endingJob.current?.job.abort(), [endingSource, speech, preset]);
  const drafts = suggestions.map((c, i) => {
    const key = [preset, c.id, c.start, c.end].join(":");
    const edit = changes[key];
    const start = edit?.start ?? String(c.start);
    const ending = endings[i];
    const defaultEnd = release?.ends?.get(c.id) ?? (ending?.automatic ? ending.until : c.end);
    const end = edit?.end ?? String(defaultEnd);
    const rangeChanged = Number(start) !== c.start || Number(end) !== defaultEnd;
    const playable = !!start.trim() && !!end.trim() &&
      validShortClipRange(Number(start), Number(end), duration);
    // Assess the actual draft. A manual trim can remove either side of a
    // change of opinion, even when discovery supplied the complete exchange.
    const pairs = playable ? statements.flatMap(pair => {
      if (pair.end <= Number(start) || pair.start >= Number(end)) return [];
      const partial = pair.start < Number(start) || pair.end > Number(end);
      return partial || key === reading ? [{ ...pair, partial }] : [];
    }) : [];
    let excerpt = c.excerpt;
    if (rangeChanged && edit?.title === undefined && playable) {
      // A quote from a discarded question can reverse the remaining answer.
      // Use the same retained words as the cut. User titles always win.
      excerpt = speech ? shortCaptions(speech, {
        id: key, inPoint: Number(start), outPoint: Number(end), duration: Number(end) - Number(start),
      }).map(cue => cue.text).join(" ") : "";
    }
    // Both numeric fields stay authoritative, even if measurement finishes late.
    const untouched = edit?.end === undefined || (edit.includeCard !== undefined &&
      edit.end === String(edit.includeCard ? card?.cardEnd : card?.speechEnd));
    // Explicit opening and ending choices can coexist. A hand edit of either
    // clock takes control of both, even if it matches the original value.
    const offeredRange = (edit?.start === undefined && edit?.end === undefined) ||
      edit?.includeOpening !== undefined || edit?.includeEnding !== undefined;
    const limit = preset === "interview" ? 75 : 60;
    const check = endingChecks[key];
    return {
      id: key,
      start, end, playable, pairs,
      measuring: !release && edit?.end === undefined && targets.some(t => t.id === c.id),
      card: c === last && untouched ? card : undefined,
      opening: i === 0 && offeredRange && Number(end) <= limit ? opening : undefined,
      ending: offeredRange && ending && ending.until - Number(start) <= limit ? ending : undefined,
      endingCheck: check && !check.signal.aborted && check.source === endingSource &&
        check.speech === speech ? check : undefined,
      title: edit?.title ?? shortTitle(
        excerpt || asset.name.replace(/\.[^.]+$/, "") + " · " + (i + 1)
      ),
      selected: !c.needsContext,
      ...edit,
    };
  });
  const seconds = new Intl.NumberFormat(getUiLocale(), { useGrouping: false, maximumFractionDigits: 6 });
  const selected = drafts.filter(d => d.selected);
  const unmeasured = release && !release.ends && drafts.some((draft, i) =>
    draft.selected && changes[draft.id]?.end === undefined &&
    targets.some(t => t.id === suggestions[i].id));
  const valid = (d: ClipDraft) =>
    !!d.title.trim() &&
    d.start.trim() !== "" &&
    d.end.trim() !== "" &&
    validShortClipRange(Number(d.start), Number(d.end), duration);
  const focused = drafts.find(d => d.id === reading && d.playable && !d.measuring);
  const from = Number(focused?.start), until = Number(focused?.end);
  const words = useMemo(() => {
    if (!speech || !reading || !validShortClipRange(from, until, duration)) return [];
    return shortCaptions(speech, { id: reading, inPoint: from, outPoint: until, duration: until - from });
  }, [speech, reading, from, until, duration]);
  const change = (id: string, value: Partial<ClipDraft>) => {
    if (
      activePreview.current?.id === id &&
      ("start" in value || "end" in value)
    )
      activePreview.current.cancel();
    const draft = drafts.find(d => d.id === id);
    if (endingJob.current?.id === id && !("includeOpening" in value) &&
        ("start" in value || "end" in value || value.selected === false))
      endingJob.current.job.abort();
    const edges = draft && ("start" in value || "end" in value)
      ? { start: draft.start, end: draft.end, includeCard: undefined,
          includeOpening: "includeEnding" in value ? draft.includeOpening : undefined,
          includeEnding: "includeOpening" in value ? draft.includeEnding : undefined }
      : {};
    setChanges(s => ({ ...s, [id]: { ...s[id], ...edges, ...value } }));
  };
  const owner = workspace.profile.email.toLowerCase();
  const brand = selectedBrand(owner);
  // Keep the original workspace row separate from the measured preview.
  // A concurrent save may change its dimensions, URL or media identity.
  const marginSource = (current: WorkspaceDocument) => {
    const row = current.assets.find(a => a.id === asset.id);
    if (!row || row.status !== "ready" || row.kind !== "video" || row.url !== asset.url ||
        row.createdAt !== asset.createdAt || row.size !== asset.size || row.contentType !== asset.contentType ||
        (row.width && row.width !== asset.width) || (row.height && row.height !== asset.height) ||
        (row.duration && Math.abs(row.duration - duration) > .001)) return;
    return JSON.stringify([owner, brand, preset, asset.id, asset.url, asset.createdAt, asset.size,
      asset.contentType, asset.width, asset.height, duration, row.width, row.height, row.duration]);
  };
  const marginKey = marginSource(workspace);
  const [margins, setMargins] = useState<Record<string, MarginChoice>>({});
  const marginRun = useRef<AbortController | null>(null);
  const marginRevision = useRef<AbortController | null>(null);
  useEffect(() => () => {
    marginRun.current?.abort();
    marginRevision.current?.abort();
  }, [marginKey, customSpeech]);
  const marginFor = (d: ClipDraft) => {
    const m = margins[d.id];
    if (m && !m.revision.aborted && m.source === marginKey && d.selected &&
        m.speech === speech && speech === customSpeech && m.draft === changes[d.id] &&
        m.offer.start === Number(d.start) && m.offer.end === Number(d.end) &&
        !workspace.projects.some(p => p.id === m.projectId)) return m;
  };

  async function getSpeech(file?: File, provider = false) {
    if (jobRef.current) return;
    marginRun.current?.abort();
    marginRevision.current?.abort();
    setMargins({});
    const job = new AbortController();
    jobRef.current = job;
    setBusy("speech");
    setImportError("");
    setError("");
    setProgress("");
    try {
      let next: SourceSpeech;
      if (file) {
        if (file.size > 2_000_000)
          throw new Error("Choose a subtitle file smaller than 2 MB.");
        next = {
          assetId: asset.id,
          segments: parseSubtitleFile(await file.text(), duration).segments,
        };
        if (!clippingSpeech(workspace, asset.id, next))
          throw new Error("Some subtitle lines overlap. Check their timing and import the file again.");
      } else if (provider) {
        const scope = await captureForWorkspace();
        const { transcribeMedia } = await import("@/lib/transcribe-media");
        setProgress(ui("Transcribing"));
        const result = await transcribeMedia(
          asset,
          undefined,
          undefined,
          undefined,
          job.signal,
          scope
        );
        if (!result.segments.length)
          throw new Error("No speech was found in this recording.");
        next = {
          assetId: asset.id,
          segments: result.segments,
          provenance: result.provenance,
        };
      } else {
        const { transcribeMediaLocally } =
          await import("@/lib/local-transcription");
        const result = await transcribeMediaLocally(
          asset,
          undefined,
          undefined,
          setProgress,
          job.signal
        );
        next = {
          assetId: asset.id,
          segments: result.segments,
          provenance: result.provenance,
          ...sourceRecognitionStamp(result),
        };
      }
      if (!job.signal.aborted) {
        setCustomSpeech(next);
        setReading(undefined);
        setSaved(undefined);
        setChanges({});
        setProgress("");
      }
    } catch (e) {
      if (!job.signal.aborted) {
        const message = e instanceof Error ? e.message : "Local transcription failed.";
        if (file) setImportError(message);
        else setError(message);
        setProgress("");
      }
    } finally {
      jobRef.current = null;
      if (!job.signal.aborted) setBusy("");
    }
  }

  async function save() {
    if (jobRef.current || !selected.length ||
        selected.some(d => d.measuring) || !selected.every(valid)) return;
    const job = new AbortController();
    jobRef.current = job;
    setBusy("save");
    setError("");
    try {
      const stale = () =>
        new Error(ui("Your edit changed. Please try again with the current timeline."));
      if (customSpeech && !speech) throw stale();
      const captions = clippingCaptionReview(workspace, asset, speech, customSpeech);
      const items = await Promise.all(
        selected.map(async d => {
          const start = Number(d.start), end = Number(d.end);
          const captionReview = protectedShortReview(captions, speech, start, end);
          const choice = marginFor(d);
          return {
            ...d, captionReview, margin: choice?.enabled ? choice : undefined,
            projectId: await shortProjectId(asset.id, start, end, workspace, speech, !!captionReview, platform),
          };
        })
      );
      // Check both the existing-project shortcut and the actual write snapshot.
      // Two tabs may have independently chosen the first unused range key.
      function verifySelection(current: WorkspaceDocument) {
        const freshSource = current.assets.find(a=>a.id===asset.id && a.status==="ready" && isClippingVideo(a));
        if (reviewedReport && !shortlistReport(current.analyzerReports, freshSource,
          reviewedReport.result.provenance.recordId, reviewedReport.platform)) throw stale();
        const latest = clippingSpeech(current, asset.id, customSpeech);
        if (
          (customSpeech && !latest) ||
          (latest !== speech && JSON.stringify(latest) !== JSON.stringify(speech))
        ) throw stale();
        const latestReview = clippingCaptionReview(current, asset, latest, customSpeech);
        for (const d of items) {
          const next = protectedShortReview(latestReview, latest, Number(d.start), Number(d.end));
          if (JSON.stringify(next) !== JSON.stringify(d.captionReview)) throw stale();
          const found = current.projects.find(p => p.id === d.projectId);
          if (d.margin && (found || d.margin.revision.aborted || d.margin.source !== marginSource(current) ||
              d.margin.projectId !== d.projectId || next)) throw stale();
          if (found && !reusableShort(
            found, current, asset.id, Number(d.start), Number(d.end), speech, platform
          )) throw stale();
        }
      }
      const ids = [...new Set(items.map(d => d.projectId))];
      if (ids.every(id => workspace.projects.some(p => p.id === id))) {
        const scope = await captureUploadRequestScope();
        const { workspace: server } = await platformApi.workspace(scope);
        job.signal.throwIfAborted();
        await verifyUploadRequestScope(scope);
        if (scope.ownerEmail !== owner || scope.brandId !== brand) {
          throw new Error(
            "Your account or brand changed. Reopen the intended workspace."
          );
        }
        if (ids.every(id => server.projects.some(p => p.id === id))) {
          verifySelection(server);
          const current = getWorkspaceSnapshot();
          if (!ids.every(id => current.projects.some(p => p.id === id))) throw stale();
          verifySelection(current);
          showSaved(ids);
          return;
        }
      }
      const [draft] = items;
      const match = items.length === 1 && speech && !draft.captionReview &&
        !workspace.projects.some(p => p.id === draft.projectId)
        ? await sampleShortCanvas(asset, player.current, samples.current, draft.projectId,
            Number(draft.start), Number(draft.end), job.signal, localUpload)
        : undefined;
      await updateWorkspace(current => {
        job.signal.throwIfAborted();
        const original = current.assets.find(
          a => a.id === asset.id && a.status === "ready"
        );
        if (
          !original ||
          current.profile.email.toLowerCase() !== owner ||
          selectedBrand(owner) !== brand
        )
          throw new Error(
            "Your account or brand changed. Reopen the intended workspace."
          );
        verifySelection(current);
        const measuredSource = {
          ...original,
          duration,
          width: asset.width,
          height: asset.height,
        };
        const needsMetadata =
          original.duration !== duration ||
          original.width !== asset.width ||
          original.height !== asset.height;
        const existing = new Set(current.projects.map(p => p.id));
        const completeSpeech = current.projects
          .flatMap(p => p.sourceSpeech ?? [])
          .concat(
            (current.analyzerReports ?? []).flatMap(r =>
              r.sourceSpeech ? [r.sourceSpeech] : []
            )
          )
          .filter(record => record.assetId === asset.id && !record.range);
        // A manually supplied file may cover only one passage. Keep corrections
        // local to new shorts when there is already a usable full recording.
        let fullSpeechStored = !!speech && (
          (!!customSpeech && !customSpeech.provenance && !!clippingSpeech(current, asset.id)) ||
          completeSpeech.some(record => sameRecording(record, speech))
        );
        const additions: EditProject[] = [];
        for (const d of items) {
          if (existing.has(d.projectId)) continue;
          additions.push(
            createClippingProject({
              asset: measuredSource,
              platform,
              start: Number(d.start),
              end: Number(d.end),
              title: d.title.trim(),
              sourceSpeech: speech,
              importedSubtitles: !!customSpeech && customSpeech === speech && !customSpeech.provenance,
              captionReview: d.captionReview,
              keepFullSourceSpeech: !fullSpeechStored,
              projectId: d.projectId,
            })
          );
          const added = additions.at(-1)!;
          if (d.margin) {
            const adjusted = applyShortMargin(added, measuredSource, d.margin.offer);
            if (!adjusted) throw stale();
            additions[additions.length - 1] = adjusted;
          }
          if (customSpeech && !customSpeech.provenance && !added.captionAppearance &&
            added.transcript.some((cue, i, rows) => i > 0 && cue.start < rows[i - 1].end))
            throw new Error("Some subtitle lines overlap. Check their timing and import the file again.");
          if (match && added.transcript.length && match.projectId === added.id &&
              match.source === shortSource(measuredSource) &&
              (!original.duration || original.duration === measuredSource.duration) &&
              (!original.width || original.width === measuredSource.width) &&
              (!original.height || original.height === measuredSource.height)) {
            added.clips[0].canvasMatch = match;
          }
          existing.add(d.projectId);
          if (speech) fullSpeechStored = true;
        }
        return additions.length || needsMetadata
          ? {
              ...current,
              projects: additions.length
                ? [...additions, ...current.projects]
                : current.projects,
              assets: needsMetadata
                ? current.assets.map(a =>
                    a.id === original.id ? measuredSource : a
                  )
                : current.assets,
            }
          : current;
      });
      if (!job.signal.aborted)
        showSaved(ids);
    } catch (e) {
      if (!job.signal.aborted)
        setError(e instanceof Error ? e.message : "Save failed");
    } finally {
      jobRef.current = null;
      if (!job.signal.aborted) setBusy("");
    }
  }
  async function preview(d: ClipDraft, cue?: { start: number; end: number }) {
    if (!d.start.trim() || !d.end.trim() ||
        !validShortClipRange(Number(d.start), Number(d.end), duration)) return;
    const origin = Number(d.start);
    const start = cue ? Math.max(origin, origin + cue.start - 0.3) : origin;
    const end = cue ? Math.min(Number(d.end), origin + cue.end + 0.3) : Number(d.end);
    // Only the ordinary whole-range preview can authorize an offer.
    // Edge checks, individual transcript rows and comparison passages never do.
    const watch = marginKey && !cue && d.selected && speech && speech === customSpeech && !speech.provenance &&
      !speech.range && asset.width && asset.height && asset.width * 16 === asset.height * 9 &&
      !marginFor(d) ? speech : undefined;
    await playSource(d, start, end, watch);
  }

  async function previewOpening(d: ClipDraft) {
    if (!opening || !openingKey) return;
    if (openingCheck) return playSource(d, 0, opening.previewEnd);
    openingJob.current?.abort();
    const job = new AbortController();
    openingJob.current = job;
    setChecked({ key: openingKey, signal: job.signal });
    // The preview and manual fields work even if a decoder is unavailable.
    let offer = false;
    try {
      if (await playSource(d, 0, opening.previewEnd))
        offer = await readShortOpening(asset, opening.start, localUpload, job.signal);
    } catch {
      // A failure cannot authorize or move a boundary.
    } finally {
      if (!job.signal.aborted) setChecked({ key: openingKey, signal: job.signal, offer });
    }
  }

  async function previewEnding(d: ClipDraft, ending: ShortEnding, check?: EndingCheck) {
    if (!speech || (speech !== customSpeech && !ending.measured)) return;
    if (check?.offer) return playSource(d, ending.previewStart, ending.until);
    endingJob.current?.job.abort();
    const job = new AbortController();
    endingJob.current = { id: d.id, job };
    const entry = { source: endingSource, speech, signal: job.signal };
    setEndingChecks(s => ({ ...s, [d.id]: entry }));
    let offer = false, checked = false, finished = false;
    // A listener can copy a quiet endpoint after playing through it.
    // The automatic check can still offer it sooner. Neither changes the cut.
    function onFinish() {
      finished = true;
      if (!checked || offer || job.signal.aborted) return;
      setEndingChecks(s => s[d.id]?.signal === job.signal
        ? { ...s, [d.id]: { ...entry, offer: true } } : s);
    }
    try {
      if (await playSource(d, ending.previewStart, ending.until, undefined, onFinish)) {
        // The measured option already used the original recording. For a
        // quiet release let the listener finish the comparison first.
        if (!ending.measured) offer = await readShortEnding(asset, ending, localUpload, job.signal);
        checked = true;
      }
    } catch {
      // The manual clock is always available, including on unsupported media.
    } finally {
      if (!job.signal.aborted)
        setEndingChecks(s => ({ ...s, [d.id]: { ...entry, offer: offer || (checked && finished) } }));
      if (endingJob.current?.job === job) endingJob.current = null;
    }
  }

  async function playSource(
    d: ClipDraft, start: number, end: number, watch?: SourceSpeech, onFinish?: () => void
  ) {
    const video = player.current;
    if (!video || !validShortClipRange(start, end, duration)) return;
    activePreview.current?.cancel();
    revealPreview(video);
    const guard = previewGuard(video, start, end, onFinish);
    activePreview.current = { id: d.id, cancel: guard.cancel };
    try {
      video.currentTime = start;
      if (watch && marginKey) {
        try {
          marginRun.current?.abort();
          const job = new AbortController();
          marginRun.current = job;
          if (!marginRevision.current || marginRevision.current.signal.aborted)
            marginRevision.current = new AbortController();
          const revision = marginRevision.current.signal;
          const signal = AbortSignal.any([guard.signal, job.signal]);
          const cues = shortCaptions(watch, { id: d.id, inPoint: start, outPoint: end, duration: end - start });
          previewShortMargin(video, asset, start, end, cues, signal, offer => {
            void shortProjectId(asset.id, start, end, workspace, watch, false, platform).then(projectId => {
              if (job.signal.aborted || revision.aborted || workspace.projects.some(p => p.id === projectId)) return;
              const choice = { source: marginKey, revision, draft: changes[d.id], speech: watch,
                projectId, offer, enabled: false };
              setMargins(previous => ({ ...previous, [d.id]: choice }));
            }).catch(() => { /* Keep the unchanged cut if its identity is unavailable. */ });
          });
        } catch {
          // A missing frame or cancellation API cannot block an ordinary preview.
        }
      }
      await video.play();
      return true;
    } catch (e) {
      if (
        guard.signal.aborted ||
        (e instanceof DOMException && e.name === "AbortError")
      )
        return;
      guard.cancel(false);
      setError(e instanceof Error ? e.message : "Could not load the video.");
    }
  }

  return (
    <>
      <video
        ref={player}
        src={asset.url}
        controls
        playsInline
        preload="metadata"
        className="max-h-44 w-full rounded-lg bg-black"
        aria-label={asset.name}
        onError={onPreviewError}
        onTimeUpdate={e => observeShortPreview(e.currentTarget, asset, samples.current)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={button}
          disabled={!!busy}
          onClick={() => subtitleInput.current?.click()}
        >
          {ui("Import subtitle file")}
        </button>
        <input
          hidden
          ref={subtitleInput}
          accept=".srt,.vtt,text/vtt,application/x-subrip"
          type="file"
          onChange={e => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void getSpeech(f);
          }}
        />
        {!speech && duration <= LOCAL_SPEECH_MODEL.maxSeconds && (
          <button
            type="button"
            className={button}
            disabled={!!busy}
            onClick={() => void getSpeech()}
          >
            {ui("Transcribe locally · free")}
          </button>
        )}
        {!speech?.segments.length &&
          duration > LOCAL_SPEECH_MODEL.maxSeconds &&
          capabilities.transcription && (
            <button
              type="button"
              className={button}
              disabled={!!busy}
              onClick={() => void getSpeech(undefined, true)}
            >
              {ui("Transcribe ·")}{" "}
              {timedCreditCost(
                duration,
                AI_CREDIT_COSTS.transcriptionPerMinute
              )}{" "}
              {ui("credits")}
            </button>
          )}
        {!review && !report && asset.kind === "video" && (
          <Link
            className={button}
            to={"/dashboard/analyze?asset=" + encodeURIComponent(asset.id) +
              (capabilities.specialistModels ? "&shortlist=" + preset : "")}
          >
            {ui("Analyze source video")}
          </Link>
        )}
        {progress && <span role="status">{progress}</span>}
      </div>
      {importError && <p role="alert" className="text-sm text-destructive">{ui(importError)}</p>}
      {checkLanguages && (
        <p role="note" className="text-xs text-foreground/80">
          {ui("Check names and language changes against the recording, then select the cuts to save.")}
        </p>
      )}
      {unmeasured && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span role="status">{ui("Preview the endings. Automatic timing was unavailable.")}</span>
          {release?.retry && (
            <button type="button" className={button} disabled={!!busy}
              onClick={() => {
                activePreview.current?.cancel();
                setMeasuredEnd(undefined);
              }}>
              {ui("Retry")}
            </button>
          )}
        </div>
      )}
      <div className="space-y-3">
        {drafts.map((d, i) => (
          <fieldset
            key={d.id}
            disabled={!!busy}
            className="min-w-0 space-y-2 rounded-xl border border-border p-3"
          >
            <legend className="px-1 text-xs text-muted-foreground">
              {ui(
                suggestions[i].evidence === "time-range"
                  ? "Manual range"
                  : suggestions[i].evidence === "speech"
                    ? "Source speech"
                    : "Source observation"
              )}{" "}
              · {clock(Number(d.start) || 0)} – {clock(Number(d.end) || 0)}
            </legend>
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={d.selected}
                aria-label={d.title.trim() || asset.name + " · " + (i + 1)}
                onChange={e => change(d.id, { selected: e.target.checked })}
              />
              <input
                className={field}
                aria-label={ui("Title")}
                required={d.selected}
                aria-invalid={d.selected && !d.title.trim()}
                maxLength={100}
                value={d.title}
                onChange={e => change(d.id, { title: e.target.value })}
              />
            </div>
            {d.selected && !d.title.trim() && (
              <p role="status" className="text-xs text-foreground/80">{ui("Enter a title.")}</p>
            )}
            {!d.measuring && valid(d) && (
              <SavedCut workspace={workspace} platform={platform} asset={asset} speech={speech} custom={customSpeech}
                start={Number(d.start)} end={Number(d.end)} />
            )}
            {d.pairs.some(p => p.partial) ? (
              <p role="note" className="text-xs text-foreground/80">
                {ui("This cut leaves out part of the comparison between then and now.")}
              </p>
            ) : suggestions[i].needsContext && (
              <p role="note" className="text-xs text-foreground/80">
                {ui("Preview this passage to check that it makes sense on its own.")}
              </p>
            )}
            {suggestions[i].excerpt && d.id !== reading &&
              changes[d.id]?.start === undefined && changes[d.id]?.end === undefined && (
              <p dir="auto" className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {suggestions[i].excerpt}
              </p>
            )}
            {d.playable && !d.pairs.some(p => p.partial) && !checkLanguages &&
              !suggestions[i].needsContext && suggestions[i].evidence !== "time-range" &&
              changes[d.id]?.start === undefined && changes[d.id]?.end === undefined && (
              <ShortAdvice report={report} asset={asset} preset={preset} start={Number(d.start)} end={Number(d.end)} />
            )}
            {!!speech?.segments.length && (
              <button type="button" className="inline-flex min-h-9 items-center gap-2 text-sm text-primary"
                disabled={d.measuring || !d.playable} aria-expanded={focused?.id === d.id}
                onClick={() => {
                  activePreview.current?.cancel();
                  setReading(reading === d.id ? undefined : d.id);
                }}>
                <span aria-hidden="true">{focused?.id === d.id ? "−" : "+"}</span>
                {ui("Transcript")}
              </button>
            )}
            {!d.measuring && d.pairs.map(pair => (
              <button type="button" key={pair.start}
                className="grid w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-0.5 rounded-lg border border-border px-3 py-1.5 text-start text-sm [overflow-wrap:anywhere] disabled:opacity-45"
                onClick={() => void playSource(d, pair.start, pair.end)}>
                <Play size={15} className="row-span-2 text-primary" aria-hidden="true" />
                {ui("Listen to both statements")}
                <span dir="ltr" className="justify-self-start text-xs tabular-nums text-muted-foreground">{clock(pair.start)} – {clock(pair.end)}</span>
              </button>
            ))}
            {focused?.id === d.id && (
              <div className="max-h-52 overflow-y-auto rounded-lg border border-border">
                {!words.length && <p className="p-3 text-xs">{ui("Preview this passage to check that it makes sense on its own.")}</p>}
                {words.map((cue, j) => (
                  <button key={j} type="button" disabled={d.measuring}
                    className="flex min-h-10 w-full items-start gap-2 border-b border-border p-2 text-start text-sm last:border-b-0 hover:bg-muted focus-visible:bg-muted"
                    onClick={() => void preview(d, cue)}>
                    <span className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-xs tabular-nums text-primary">
                      <Play size={13} aria-hidden="true" />
                      <span className="sr-only">{ui("Preview")} </span>
                      <span dir="ltr">{clock(from + cue.start)}</span>
                    </span>
                    <bdi className="min-w-0 whitespace-pre-line [overflow-wrap:anywhere]">{cue.text}</bdi>
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-end gap-2">
              {(["start", "end"] as const).map(k => (
                <label key={k} className="min-w-20 flex-1 text-xs">
                  {ui(k === "start" ? "Start (seconds)" : "End (seconds)")}
                  <input
                    type="number"
                    step="any"
                    min={0}
                    max={duration}
                    value={d[k]}
                    className={field}
                    onChange={e => change(d.id, { [k]: e.target.value })}
                  />
                </label>
              ))}
              <button
                type="button"
                className={button}
                aria-busy={d.measuring}
                disabled={d.measuring || !d.playable}
                onClick={() => void preview(d)}
              >
                {d.measuring
                  ? <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />
                  : <Play aria-hidden size={14} />}
                {ui("Preview")}
              </button>
              {marginFor(d) && (
                <label className="flex w-full flex-wrap items-center gap-2 text-sm">
                  <input type="checkbox" className="size-4 shrink-0" disabled={!!busy} checked={margins[d.id].enabled}
                    onChange={e => {
                      const enabled = e.target.checked;
                      setMargins(previous => ({ ...previous, [d.id]: { ...previous[d.id], enabled } }));
                    }} />
                  {ui("Move captions into the clear space below")}
                  <span className="text-xs text-muted-foreground">
                    {ui("Safe margin")} <span dir="ltr">{margins[d.id].offer.baseline}% → {margins[d.id].offer.margin}%</span>
                  </span>
                </label>
              )}
              {d.selected && d.opening && (
                <div className="flex w-full flex-wrap items-center gap-2 text-sm">
                  <button type="button" className={button}
                    aria-busy={!!openingCheck && openingCheck.offer === undefined}
                    onClick={() => void previewOpening(d)}>
                    {openingCheck && openingCheck.offer === undefined
                      ? <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />
                      : <Play aria-hidden size={14} />}
                    {ui("Preview from the start")}
                  </button>
                  {openingCheck?.offer && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-2">
                      <input type="checkbox" className="size-4 shrink-0" checked={!!d.includeOpening}
                        onChange={e => change(d.id, {
                          includeOpening: e.target.checked,
                          start: String(e.target.checked ? 0 : d.opening!.start),
                        })} />
                      {ui("Include the original opening")} · <span dir="ltr">+{clock(d.opening.start)}</span>
                    </label>
                  )}
                </div>
              )}
              {d.selected && d.ending && (
                <div className="flex w-full flex-wrap items-center gap-2 text-sm">
                  <button type="button" className={button + " flex-wrap gap-y-0 py-1"}
                    aria-busy={!!d.endingCheck && d.endingCheck.offer === undefined}
                    onClick={() => void previewEnding(d, d.ending!, d.endingCheck)}>
                    {d.endingCheck && d.endingCheck.offer === undefined
                      ? <LoaderCircle aria-hidden size={14} className="motion-safe:animate-spin" />
                      : <Play aria-hidden size={14} />}
                    {ui("Preview past the cut")}
                    <span dir="ltr" className="text-xs tabular-nums">
                      {seconds.format(d.ending.previewStart)}–{seconds.format(d.ending.until)} s
                    </span>
                  </button>
                  {(d.ending.automatic || d.endingCheck?.offer) && (
                    <label className="flex min-h-11 cursor-pointer items-center gap-2">
                      <input type="checkbox" className="size-4 shrink-0" checked={d.includeEnding ?? !!d.ending.automatic}
                        onChange={e => change(d.id, {
                          includeEnding: e.target.checked,
                          end: String(e.target.checked ? d.ending!.until : d.ending!.end),
                        })} />
                      {ui("Include the extra time")} · <span dir="ltr">+{clock(d.ending.until - d.ending.end)}</span>
                    </label>
                  )}
                </div>
              )}
              {d.selected && d.card && (
                <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0"
                    checked={!!d.includeCard}
                    onChange={e => change(d.id, {
                      includeCard: e.target.checked,
                      end: String(e.target.checked ? d.card!.cardEnd : d.card!.speechEnd),
                    })}
                  />
                  {ui("Include the original end card")} · {clock(d.card.cardEnd)}
                </label>
              )}
            </div>
            {d.selected && valid(d) &&
              (nearSpeech(Number(d.start)) || nearSpeech(Number(d.end))) && (
                <p role="status" className="text-xs text-foreground/80">
                  {ui("Words are close together. This cut may clip a syllable.")}
                </p>
              )}
          </fieldset>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {ui(error)}
        </p>
      )}
      {selected.some(d => !d.playable) && (
        <p role="status">{ui("Choose times within the source video.")}</p>
      )}
      <button
        type="button"
        className={primary}
        aria-busy={selected.some(d => d.measuring)}
        disabled={!!busy || !selected.length || selected.some(d => d.measuring) || !selected.every(valid)}
        onClick={() => void save()}
      >
        <Scissors size={15} />
        {ui(busy === "save" ? "Saving" : "Create shorts")} ({selected.length})
      </button>
      {saved && (
        <div className="space-y-2" aria-live="polite">
          {saved.ids
            .map(id => workspace.projects.find(p => p.id === id))
            .filter((p): p is EditProject => !!p)
            .map(p => (
              <div
                ref={p.id === saved.reveal ? savedRow : undefined}
                className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2"
                key={p.id}
              >
                <Check size={15} />
                <strong className="min-w-24 flex-1 break-words">
                  {p.title}
                </strong>
                <button
                  className={button}
                  type="button"
                  onClick={() => onOpenShort(p, false)}
                >
                  {ui("Open in editor")}
                </button>
                <button
                  className={button}
                  type="button"
                  onClick={() => onOpenShort(p, true)}
                >
                  {ui("AI auto-edit")}
                </button>
              </div>
            ))}
        </div>
      )}
    </>
  );
}
