import { useEffect, useRef, useState } from "react";
import {
  EXPORT_REVIEW_VERSION,
  acceptsExportReview,
  exportRevision,
  packExportReview,
  matchingReview,
  pictureOnlyReview,
  silentExportSummary,
  unverifiedExportSummary,
  type CheckArea,
  type ExportReviewHeader,
  type MovieReview,
} from "@contracts/export-review";
import type { EditProject } from "@contracts/workspace";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import { DialogClose } from "@/components/ui/dialog";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { exportFileDigest } from "@/lib/analyzer-media";
import {
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "@/lib/platform-api";

// A Library download may carry different bytes after marking. The zero
// measurement belongs to the exact export, even on a saved report.
async function sameSilentDelivery(
  file: File,
  digest: string,
  measured: File | undefined,
  signal: AbortSignal
) {
  const same =
    measured &&
    (measured === file ||
      (measured.size === file.size &&
        (await exportFileDigest(measured, signal)) === digest));
  signal.throwIfAborted();
  return !!same;
}

export async function inspectExport(
  input: {
    file: File;
    silentFile?: File;
    scope: UploadRequestScope;
    revision: string;
    projectId: string;
    planId: string;
    signal: AbortSignal;
    language: string;
  },
  checkCurrent: () => boolean
) {
  const { file, scope, signal } = input;
  const verify = async () => {
    signal.throwIfAborted();
    if (!checkCurrent()) throw new Error("Export changed");
    await verifyUploadRequestScope(scope);
    signal.throwIfAborted();
    if (!checkCurrent()) throw new Error("Export changed");
  };
  await verify();
  const deliveredSha256 = await exportFileDigest(file, signal);
  if (!deliveredSha256 || file.type !== "video/mp4")
    throw new Error("Unverified export");
  await verify();
  const offer = await platformApi.exportCheckAvailable(
    input.projectId,
    input.revision,
    signal,
    scope
  );
  await verify();
  if (!offer.eligible || offer.planId !== input.planId || offer.credits !== 0)
    throw new Error("Quote no longer applies");
  const existing = matchingReview(offer, deliveredSha256);
  if (
    offer.superseded?.includes(deliveredSha256) ||
    (offer.closed && !existing)
  )
    throw new Error("Review is no longer available");
  const silent = await sameSilentDelivery(
    file,
    deliveredSha256,
    input.silentFile,
    signal
  );
  await verify();
  if (existing) return silent ? pictureOnlyReview(existing) : existing;
  const direct = file.size <= MAX_AI_MEDIA_BYTES;
  const sample = direct
    ? file
    : (
        await (
          await import("@/lib/analyze-media")
        ).makeFullReviewCopy(file, async () => file, signal)
      ).file;
  const reviewedSha256 = direct
    ? deliveredSha256
    : await exportFileDigest(sample, signal);
  if (!reviewedSha256 || sample.size > MAX_AI_MEDIA_BYTES)
    throw new Error("Incomplete review copy");
  const header: ExportReviewHeader = {
    version: EXPORT_REVIEW_VERSION,
    projectId: input.projectId,
    revision: input.revision,
    planId: input.planId,
    deliveredSha256,
    reviewedSha256,
    mode: direct ? "direct" : "copy",
    ...(silent ? { decodedSilence: true } : {}),
    language: input.language.split("-")[0].toLowerCase(),
    consent: true,
  };
  await verify();
  const report = await platformApi.reviewExport(
    packExportReview(header, sample),
    signal,
    scope
  );
  await verify();
  if (!acceptsExportReview(report, header))
    throw new Error("Review does not belong to this file");
  return silent ? pictureOnlyReview(report) : report;
}

type Props = {
  file: File;
  silentFile?: File;
  revision: string;
  scope: UploadRequestScope;
  projectId: string;
  current: () => EditProject | undefined;
  onReviewSeek?: (at: number) => boolean;
};

// Use movie time as-is. The preview has a listening lead-in. Only the editor
// maps this position through trims, speed and overlapping clips to each source.
export function seekReviewMoment(
  {
    current,
    projectId,
    revision,
    onReviewSeek,
  }: Pick<Props, "current" | "projectId" | "revision" | "onReviewSeek">,
  at: number
): boolean {
  const project = current();
  return (
    !!project &&
    project.id === projectId &&
    Number.isFinite(at) &&
    at >= 0 &&
    at < project.duration &&
    exportRevision(project) === revision &&
    !!onReviewSeek?.(at)
  );
}

export function ExportCheck({
  file,
  silentFile,
  revision,
  scope,
  projectId,
  current,
  onReviewSeek,
}: Props) {
  const ui = useUiText();
  const [offer, setOffer] = useState<{
    planId: string;
    file: File;
    revision: string;
    scope: UploadRequestScope;
    silentFile?: File;
    projectId: string;
    result?: MovieReview;
  }>();
  const [failure, fail] = useState<"stale" | "unavailable">();
  const [checking, setChecking] = useState(false);
  const job = useRef<AbortController | null>(null);
  useEffect(() => {
    const request = new AbortController();
    if (file.type === "video/mp4" && revision)
      void platformApi
        .exportCheckAvailable(projectId, revision, request.signal, scope)
        .then(async r => {
          if (request.signal.aborted || !r.eligible || r.credits !== 0) return;
          let result: MovieReview | undefined;
          if (r.closed || r.previous?.length || r.superseded?.length) {
            const digest = await exportFileDigest(file, request.signal);
            if (
              request.signal.aborted ||
              !digest ||
              r.superseded?.includes(digest)
            )
              return;
            const existing = matchingReview(r, digest);
            if (existing) {
              const silent = await sameSilentDelivery(
                file,
                digest,
                silentFile,
                request.signal
              );
              result = silent ? pictureOnlyReview(existing) : existing;
            } else if (r.closed) return;
          }
          if (!request.signal.aborted) {
            fail(undefined);
            setOffer({
              planId: r.planId,
              file,
              revision,
              scope,
              projectId,
              silentFile,
              result,
            });
          }
        })
        .catch(() => {
          /* Never block a download on a separate check. */
        });
    return () => {
      request.abort();
      job.current?.abort();
    };
  }, [scope, file, projectId, revision, silentFile]);
  if (
    !offer ||
    offer.file !== file ||
    offer.revision !== revision ||
    offer.projectId !== projectId ||
    offer.scope !== scope ||
    offer.silentFile !== silentFile
  )
    return null;
  const copy = file.size > MAX_AI_MEDIA_BYTES;
  const start = async () => {
    if (job.current || !offer) return;
    const run = new AbortController();
    job.current = run;
    fail(undefined);
    setChecking(true);
    try {
      const result = await inspectExport(
        {
          file,
          silentFile,
          projectId,
          scope,
          revision,
          planId: offer.planId,
          signal: run.signal,
          language: getUiLocale(),
        },
        () => {
          const project = current();
          return (
            !!project &&
            project.id === projectId &&
            exportRevision(project) === revision
          );
        }
      );
      if (!run.signal.aborted) setOffer({ ...offer, result });
    } catch (error) {
      if (!run.signal.aborted)
        fail(
          error instanceof Error &&
            "reason" in error &&
            error.reason === "stale_export_review"
            ? "stale"
            : "unavailable"
        );
    } finally {
      if (job.current === run) {
        job.current = null;
        setChecking(false);
      }
    }
  };
  if (failure === "stale")
    return (
      <section className="rounded-xl border border-border p-3 text-sm">
        <p role="alert">
          {ui("Your edit changed. Please try again with the current timeline.")}
        </p>
      </section>
    );
  if (offer.result)
    return (
      <MovieFindings
        report={offer.result}
        file={file}
        jump={
          onReviewSeek &&
          (at =>
            seekReviewMoment(
              { current, projectId, revision, onReviewSeek },
              at
            ))
        }
      />
    );
  return (
    <section className="space-y-2 rounded-xl border border-border p-3 text-sm">
      <p className="text-xs text-muted-foreground">
        {copy
          ? ui(
              "Send a full-length viewing copy and timeline notes for AI review. The original stays unchanged."
            )
          : ui(
              "Send this MP4 and timeline notes for AI review. Your file stays unchanged."
            )}
      </p>
      {checking ? (
        <div className="flex items-center justify-between gap-2">
          <span role="status">{ui("Checking the exported file…")}</span>
          <button
            type="button"
            className="min-h-9 underline"
            onClick={() => job.current?.abort()}
          >
            {ui("Cancel")}
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="min-h-9 text-primary underline"
          onClick={() => void start()}
        >
          {ui("Check export · included")}
        </button>
      )}
      {failure && (
        <p role="alert" className="text-xs">
          {ui("Review unavailable. You can still download the MP4.")}
        </p>
      )}
    </section>
  );
}

/** Use the editor's minute clock for long movies. Round before splitting
 * the units, so a mark near a minute boundary never reads 0:60.000.
 * The seek and jump handlers still receive the original seconds. */
export function reviewClock(seconds: number, digits: number, duration: number) {
  if (duration < 60) return seconds.toFixed(digits);
  const factor = 10 ** digits;
  const ticks = Math.round(seconds * factor);
  const minute = Math.floor(ticks / (60 * factor));
  const tail = ((ticks % (60 * factor)) / factor)
    .toFixed(digits)
    .padStart(digits + 3, "0");
  return minute + ":" + tail;
}

function MovieFindings({
  report,
  file,
  jump,
}: {
  report: MovieReview;
  file: File;
  jump?: (at: number) => boolean;
}) {
  const [position, setPosition] = useState<{ row: number; moved: boolean }>();
  const ui = useUiText(),
    player = useRef<HTMLVideoElement>(null);
  const names: Record<CheckArea, string> = {
    speech: ui("Spoken words"),
    captions: ui("Captions"),
    framing: ui("Framing"),
    continuity: ui("Cut continuity"),
    graphics: ui("Graphics"),
    mix: ui("Audio"),
    opening: ui("Hook"),
    ending: ui("Final beat"),
    instructions: ui("Your instructions"),
    playback: ui("Playback"),
  };
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const url = URL.createObjectURL(file);
    video.src = url;
    return () => {
      video.pause();
      video.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [file]);
  const seek = (at: number) => {
    const video = player.current;
    if (!video) return;
    const panel = video.closest("[data-export-panel]");
    if (panel) {
      for (const media of panel.querySelectorAll<HTMLMediaElement>(
        "video,audio"
      )) {
        if (!media.paused) media.pause();
      }
    } else video.pause();
    video.currentTime = Math.max(0, at - 0.45);
    video.focus();
  };
  const clock = (at: number, digits: number) =>
    reviewClock(at, digits, report.duration);
  const units = report.duration < 60 ? " s" : "";
  const timeControls = (
    row: number,
    area: CheckArea,
    at: number,
    end: number,
    digits = [at, end].some(t => Number(t.toFixed(2)) !== t) ? 3 : 2
  ) => (
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <button
        type="button"
        className="min-h-9 text-primary underline"
        onClick={() => seek(at)}
      >
        {names[area]} ·{" "}
        <span dir="ltr">
          {clock(at, digits)}–{clock(end, digits)}
          {units}
        </span>
      </button>
      {jump && (
        <button
          type="button"
          className="min-h-9 text-xs underline"
          onClick={() => setPosition({ row, moved: jump(at) })}
        >
          {ui("Timeline")} · {ui("Jump to moment")}
          <span dir="ltr" className="sr-only">
            {" "}
            {clock(at, digits)}
            {units}
          </span>
        </button>
      )}
      {position?.row === row && (
        <div className="flex w-full flex-wrap items-center justify-between gap-x-2 text-xs">
          <span role="status">
            {position.moved ? (
              <>
                {ui("Timeline playhead")} ·{" "}
                <span dir="ltr">
                  {clock(at, digits)}
                  {units}
                </span>
              </>
            ) : (
              ui(
                "Your edit changed. Please try again with the current timeline."
              )
            )}
          </span>
          {position.moved && (
            <DialogClose className="min-h-9 px-1 underline">
              {ui("Close")}
            </DialogClose>
          )}
        </div>
      )}
    </div>
  );
  return (
    <section className="space-y-2 rounded-xl border border-border p-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-medium">{ui("AI edit review")}</h3>
      <p className="text-xs text-muted-foreground">
        {report.mode === "copy"
          ? ui("Full-length viewing copy")
          : ui("Exported MP4")}{" "}
        · {ui("AI can miss details. Check the original.")}
      </p>
      <p
        role="status"
        dir="auto"
        className={
          report.summary === silentExportSummary ||
          report.summary === unverifiedExportSummary ||
          report.issues.some(i => i.observation === report.summary)
            ? "sr-only"
            : undefined
        }
      >
        {report.summary === silentExportSummary
          ? ui("The exported audio is silent or very quiet.")
          : report.summary === unverifiedExportSummary
            ? ui("AI can miss details. Check the original.")
            : report.summary}
      </p>
      <video
        ref={player}
        aria-label={ui("Exported MP4")}
        className="max-h-44 w-full rounded-lg bg-black"
        controls
        playsInline
        preload="metadata"
      />
      {report.issues.map((issue, i) => (
        <div key={i} className="space-y-1">
          {timeControls(i, issue.area, issue.start, issue.end)}
          <p dir="auto">{issue.observation}</p>
          <p dir="auto" className="text-muted-foreground">
            {issue.next}
          </p>
        </div>
      ))}
      {report.unresolved.length > 0 && (
        <p className="text-xs">
          {ui("Still to check")} ·{" "}
          {report.unresolved.map(area => names[area]).join(" · ")}
        </p>
      )}
      {report.manualCaptionChecks && (
        <p className="text-xs text-muted-foreground">
          {ui(
            "Some caption text was left out of the review. Check these sections in your MP4."
          )}
        </p>
      )}
      {report.manualCaptionChecks?.map(([start, end], i) => (
        <div key={"caption-" + start}>
          {timeControls(
            report.issues.length + (report.manualMixChecks?.length ?? 0) + i,
            "captions",
            start,
            end,
            3
          )}
        </div>
      ))}
      {report.manualMixChecks?.map(([start, end], i) => (
        <div key={start}>
          {timeControls(report.issues.length + i, "mix", start, end, 3)}
        </div>
      ))}
    </section>
  );
}
