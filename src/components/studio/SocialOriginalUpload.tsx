import { useId, useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { Asset } from "@contracts/workspace";
import {
  SOCIAL_VIDEO_UNAVAILABLE,
  type SocialVideoProvider,
} from "@contracts/social-video";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { StudioSelect } from "@/components/ui/studio-select";
import { useWorkspace } from "@/providers/workspace";
import { assetOrigin } from "@/lib/library-organization";
import { platformApiUrl } from "@/lib/runtime";

const names: Record<SocialVideoProvider, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
};

// Only preview this workspace's stored media. The pasted site, an external
// asset URL or a URL for a different file must never become the preview.
function privateVideo(asset: Asset) {
  if (asset.kind !== "video" || asset.status !== "ready" || !asset.id || !asset.url) return false;
  try {
    const url = new URL(asset.url, document.baseURI);
    if (url.username || url.password) return false;
    return ["assets", "media"].some(route => {
      const path = "/api/" + route + "/" + encodeURIComponent(asset.id);
      const expected = new URL(platformApiUrl(path), document.baseURI);
      return url.origin === expected.origin && url.pathname === expected.pathname;
    });
  } catch {
    return false;
  }
}

type SavedChoice = {
  label: string;
  onUse: (asset: Asset) => void;
};

function SavedOriginal({ choice, disabled }: { choice: SavedChoice; disabled: boolean }) {
  const ui = useUiText();
  const { workspace, loading } = useWorkspace();
  const [selectedId, setSelectedId] = useState("");
  const [failed, setFailed] = useState(false);
  const videos = workspace.assets.filter(asset =>
    privateVideo(asset) && assetOrigin(asset, workspace.mediaFolders) === "uploaded"
  );
  if (loading || !videos.length) return null;
  const selected = videos.find(asset => asset.id === selectedId);
  const seconds = new Intl.NumberFormat(getUiLocale(), {
    style: "unit", unit: "second", maximumFractionDigits: 1,
  });
  return (
    <div className="min-w-0 space-y-2">
      <StudioSelect
        aria-label={ui("Or select a saved video")}
        value={selected?.id ?? ""}
        disabled={disabled}
        className="h-8 w-full text-xs"
        onChange={event => {
          setFailed(false);
          setSelectedId(event.target.value);
        }}
      >
        <option value="">{ui("Or select a saved video")}</option>
        {videos.map(asset => (
          <option key={asset.id} value={asset.id}>
            {asset.duration ? asset.name + " · " + seconds.format(asset.duration) : asset.name}
          </option>
        ))}
      </StudioSelect>
      {selected && (
        <>
          <video
            key={selected.id}
            aria-label={ui("Preview {{name}}", { name: selected.name })}
            className="max-h-44 w-full rounded-md bg-black"
            src={selected.url}
            controls
            playsInline
            preload="none"
            onError={() => setFailed(true)}
            onCanPlay={() => setFailed(false)}
          />
          <button
            type="button"
            className="min-h-8 rounded-md bg-primary px-3 py-1 font-medium text-primary-foreground disabled:opacity-40"
            disabled={disabled || failed}
            onClick={() => choice.onUse(selected)}
          >
            {choice.label}
          </button>
          {failed && <p role="alert">{ui(SOCIAL_VIDEO_UNAVAILABLE)}</p>}
        </>
      )}
    </div>
  );
}

/** The user supplies the source. Never claim the file came from the publisher. */
export function SocialOriginalUpload({
  provider,
  disabled,
  onChoose,
  saved,
}: {
  provider: SocialVideoProvider;
  disabled: boolean;
  onChoose: (file: File) => void;
  saved?: SavedChoice;
}) {
  const ui = useUiText();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="mt-2 space-y-2 text-xs">
      <p id={id} role="status" className="text-foreground/70">
        <bdi>{names[provider]}</bdi> · {ui(SOCIAL_VIDEO_UNAVAILABLE)}
      </p>
      <input
        ref={input}
        type="file"
        accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
        hidden
        disabled={disabled}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && !disabled) onChoose(file);
        }}
      />
      <button
        type="button"
        aria-describedby={id}
        disabled={disabled}
        className="inline-flex min-h-8 items-center gap-2 rounded-md border border-primary/30 bg-primary/10 px-3 py-1 font-medium hover:bg-primary/20 disabled:opacity-40"
        onClick={() => input.current?.click()}
      >
        <Upload size={14} />
        {ui("Upload original video")}
      </button>
      {saved && <SavedOriginal choice={saved} disabled={disabled} />}
    </div>
  );
}
