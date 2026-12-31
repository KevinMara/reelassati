import { Download, Loader2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Asset } from "@contracts/workspace";
import { useAuth } from "@/hooks/useAuth";
import { useUiText } from "@/lib/i18n/ui";
import {
  libraryVideoFormat,
  prepareLibraryVideoDownload,
} from "@/lib/library-video-download";
import type { UploadRequestScope } from "@/lib/platform-api";
import { selectedBrand } from "@/lib/workspace-scope";
import { useWorkspace } from "@/providers/workspace";

type VideoLink = Awaited<ReturnType<typeof prepareLibraryVideoDownload>>;
const action =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium focus-visible:ring-2 focus-visible:ring-ring";

// Keep the final click a normal browser gesture, including after a long fetch.
export function PreparedVideoLink({
  link,
  current,
  onExpired,
}: {
  link: VideoLink;
  current: () => boolean;
  onExpired: () => void;
}) {
  const ui = useUiText();
  return (
    <a
      href={link.url}
      download={link.name}
      className={action + " border-primary bg-primary text-primary-foreground"}
      onClick={event => {
        if (!current()) {
          event.preventDefault();
          onExpired();
        }
      }}
    >
      <Download size={14} aria-hidden="true" />
      {ui("Download")} {link.format === "webm" ? "WebM" : "MP4"}
      <span className="sr-only"> · {link.name}</span>
    </a>
  );
}

export function LibraryVideoDownload({ asset }: { asset: Asset }) {
  const { user } = useAuth();
  const { workspace } = useWorkspace();
  const ownerEmail = workspace.profile.email.toLowerCase();
  if (
    !user ||
    user.email.toLowerCase() !== ownerEmail ||
    !libraryVideoFormat(asset)
  )
    return null;
  const scope = {
    ownerId: user.id,
    ownerEmail,
    brandId: selectedBrand(ownerEmail),
  };
  return (
    <ScopedDownload
      key={JSON.stringify([
        scope,
        asset.id,
        asset.size,
        asset.contentType,
        asset.name,
      ])}
      asset={asset}
      scope={scope}
    />
  );
}

function ScopedDownload({
  asset,
  scope,
}: {
  asset: Asset;
  scope: UploadRequestScope;
}) {
  const ui = useUiText();
  const { getWorkspaceSnapshot } = useWorkspace();
  const request = useRef<AbortController | null>(null);
  const [percent, setPercent] = useState(0);
  const [state, setState] = useState<"idle" | "busy" | "failed" | VideoLink>(
    "idle"
  );
  useEffect(() => () => request.current?.abort(), []);

  function current() {
    const latest = getWorkspaceSnapshot();
    return (
      latest.profile.email.toLowerCase() === scope.ownerEmail &&
      selectedBrand(scope.ownerEmail) === scope.brandId &&
      latest.assets.some(
        a =>
          a.id === asset.id &&
          a.status === "ready" &&
          a.contentType === asset.contentType &&
          a.size === asset.size &&
          a.name === asset.name
      )
    );
  }

  function reset(next: "idle" | "failed") {
    request.current?.abort();
    request.current = null;
    setState(next);
  }

  async function prepare() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPercent(0);
    setState("busy");
    try {
      const link = await prepareLibraryVideoDownload(
        asset,
        scope,
        controller.signal,
        current,
        value => {
          if (!controller.signal.aborted) setPercent(value);
        }
      );
      if (!controller.signal.aborted) setState(link);
    } catch {
      if (!controller.signal.aborted) reset("failed");
    }
  }

  const busy = state === "busy";
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1"
      aria-live="polite"
    >
      {typeof state === "object" ? (
        <PreparedVideoLink
          link={state}
          current={current}
          onExpired={() => reset("failed")}
        />
      ) : (
        <button
          type="button"
          disabled={busy}
          className={
            action + " border-border hover:bg-accent disabled:opacity-60"
          }
          onClick={() => void prepare()}
        >
          {busy ? (
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          ) : (
            <Download size={14} aria-hidden="true" />
          )}
          {busy
            ? ui("Preparing")
            : state === "failed"
              ? ui("Retry")
              : ui("Download video")}
          {busy && percent > 0 && (
            <span aria-live="off" className="tabular-nums">{percent}%</span>
          )}
          <span className="sr-only"> · {asset.name}</span>
        </button>
      )}
      {state === "failed" && (
        <span role="alert" className="text-xs text-destructive">
          {ui("Download")} · {ui("Unavailable")}
        </span>
      )}
      {(busy || typeof state === "object") && (
        <button
          type="button"
          className="rounded-md p-2 hover:bg-accent"
          aria-label={ui("Cancel") + " · " + asset.name}
          onClick={() => reset("idle")}
        >
          <X size={14} aria-hidden="true" />
        </button>
      )}
    </span>
  );
}
