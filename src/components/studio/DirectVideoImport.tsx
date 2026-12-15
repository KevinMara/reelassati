import { useUiText } from "@/lib/i18n/ui";
import { SOCIAL_VIDEO_UNAVAILABLE } from "@contracts/social-video";
import { Link2, Upload, Loader2 } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { Asset } from "@contracts/workspace";
import { useVideoLinkValidation } from "@/hooks/useVideoLinkValidation";
import { useVideoOnlyChoice } from "@/hooks/useVideoOnlyChoice";
import {
  importDirectVideo,
  INVALID_VIDEO_ORIGINAL,
  UnavailableSocialPost,
  VideoImportCancelled,
} from "@/lib/direct-video-import";
import { SocialOriginalUpload } from "./SocialOriginalUpload";
import {
  captureUploadRequestScope,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "@/lib/platform-api";

export function DirectVideoImport({
  disabled = false,
  onImported,
  onUpload,
  onInsertSaved,
}: {
  disabled?: boolean;
  onImported: (asset: Asset, scope: UploadRequestScope) => Promise<void> | void;
  onUpload?: () => void;
  onInsertSaved?: (asset: Asset) => void;
}) {
  const ui = useUiText();
  const inputId = useId();
  const [url, setUrl] = useState("");
  const link = useVideoLinkValidation(url);
  const videoOnly = useVideoOnlyChoice();
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState("");
  const [unavailable, setUnavailable] = useState<UnavailableSocialPost>();
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
      controller.current?.abort();
    },
    []
  );
  function invalidate() {
    generation.current++;
    controller.current?.abort();
    controller.current = null;
    setBusy(false);
    setDetail("");
  }
  async function run(original?: File) {
    if (busy || disabled || (original && !unavailable)) return;
    const id = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setDetail("");
    if (!original) setUnavailable(undefined);
    try {
      const scope = await captureUploadRequestScope();
      const asset = await importDirectVideo(url, {
        signal: abort.signal,
        scope,
        original,
        onVideoOnly: videoOnly.ask,
        onProgress: value => {
          if (generation.current === id) setDetail(value);
        },
      });
      abort.signal.throwIfAborted();
      if (generation.current !== id) return;
      await verifyUploadRequestScope(scope);
      abort.signal.throwIfAborted();
      if (generation.current !== id) return;
      await onImported(asset, scope);
      if (generation.current === id) {
        setUrl("");
        setUnavailable(undefined);
        setDetail(ui("Video saved to Library."));
      }
    } catch (error) {
      if (generation.current !== id || abort.signal.aborted) return;
      if (error instanceof VideoImportCancelled) {
        setDetail("");
      } else if (error instanceof UnavailableSocialPost) {
        setUnavailable(error);
        setDetail("");
      } else {
        const message =
          error instanceof Error && error.message === INVALID_VIDEO_ORIGINAL
            ? INVALID_VIDEO_ORIGINAL
            : original
              ? "Reel is unavailable right now. Please try again."
              : SOCIAL_VIDEO_UNAVAILABLE;
        setDetail(ui(message));
      }
    } finally {
      if (generation.current === id) {
        setBusy(false);
        controller.current = null;
      }
    }
  }
  return (
    <section
      aria-label={ui("Add media")}
      className="mb-3 rounded-lg border border-primary/20 bg-primary/5 p-2.5"
    >
      {onUpload && (
        <div className="mb-2.5 border-b border-primary/15 pb-2.5">
          <button
            type="button"
            disabled={disabled || busy}
            onClick={onUpload}
            className="flex h-8 w-full items-center justify-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 text-xs font-medium hover:bg-primary/20 disabled:opacity-40"
          >
            <Upload size={14} />
            {ui("Upload files")}
          </button>
        </div>
      )}
      <label
        htmlFor={inputId}
        className="mb-1.5 flex items-center gap-1.5 text-xs font-medium"
      >
        <Link2 size={13} />
        {ui("Import video link")}
      </label>
      <div className="flex gap-1.5">
        <input
          id={inputId}
          type="url"
          aria-label={ui("Video link")}
          {...link.inputProps}
          value={url}
          onChange={event => {
            invalidate();
            setUnavailable(undefined);
            setUrl(event.target.value);
          }}
          placeholder={ui("Paste a video or social link")}
          className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs"
          disabled={disabled}
        />
        <button
          type="button"
          aria-label={busy ? ui("Importing…") : ui("Import")}
          disabled={disabled || busy || !link.valid}
          onClick={() => void run()}
          className="flex h-8 items-center gap-1.5 rounded-md bg-primary px-2.5 text-xs font-medium text-primary-foreground disabled:opacity-40"
        >
          {busy ? <Loader2 size={13} className="animate-spin" /> : ui("Import")}
        </button>
        {busy ? (
          <button type="button" onClick={invalidate} className="text-xs">
            {ui("Cancel")}
          </button>
        ) : null}
      </div>
      {videoOnly.dialog}
      {unavailable && (
        <SocialOriginalUpload
          provider={unavailable.provider}
          disabled={disabled || busy}
          onChoose={file => void run(file)}
          saved={onInsertSaved && {
            label: ui("Add to timeline"),
            onUse: asset => {
              if (disabled || busy) return;
              invalidate();
              setUnavailable(undefined);
              setUrl("");
              onInsertSaved(asset);
            },
          }}
        />
      )}
      {link.message ? (
        <p id={link.id} role="status" className="mt-2 text-xs text-red-500">
          {link.message}
        </p>
      ) : detail ? (
        <p role="status" className="mt-2 text-xs text-foreground/70">
          {detail}
        </p>
      ) : null}
    </section>
  );
}
