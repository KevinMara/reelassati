import { useId, useRef } from "react";
import { Upload } from "lucide-react";
import {
  SOCIAL_VIDEO_UNAVAILABLE,
  type SocialVideoProvider,
} from "@contracts/social-video";
import { useUiText } from "@/lib/i18n/ui";

const names: Record<SocialVideoProvider, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  instagram: "Instagram",
  facebook: "Facebook",
  x: "X",
};

/** The user supplies the source. Never claim the file came from the publisher. */
export function SocialOriginalUpload({
  provider,
  disabled,
  onChoose,
}: {
  provider: SocialVideoProvider;
  disabled: boolean;
  onChoose: (file: File) => void;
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
    </div>
  );
}
