import { ChevronDown, Film } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { useUiText } from "@/lib/i18n/ui";

type ExportFile = {
  file: File;
  completed: boolean;
  captionCount: number;
};
type PreviewState = "closed" | "open" | "failed";

// One URL for both controls. React detaches the ref on file replacement,
// workspace switch or dialog close, including while the preview is collapsed.
export function ExportDownload(props: ExportFile) {
  const { file } = props;
  const [link, setLink] = useState<{ file: File; url: string }>();
  const [preview, setPreview] = useState<PreviewState>("closed");
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      const url = URL.createObjectURL(file);
      setLink({ file, url });
      setPreview("closed");
      return () => URL.revokeObjectURL(url);
    },
    [file]
  );
  return (
    <div ref={attach} className="min-w-0">
      {link?.file === file && (
        <ExportActions
          {...props}
          url={link.url}
          preview={preview}
          onPreview={setPreview}
        />
      )}
    </div>
  );
}

function pauseOnDetach(video: HTMLVideoElement | null) {
  if (video) return () => video.pause();
}

export function ExportActions({
  file,
  completed,
  captionCount,
  url,
  preview,
  onPreview,
}: ExportFile & {
  url: string;
  preview: PreviewState;
  onPreview: (state: PreviewState) => void;
}) {
  const ui = useUiText();
  const id = useId();
  const open = preview !== "closed";
  const canPreview = completed && file.size > 0;
  return (
    <>
      <div className="flex flex-wrap items-center justify-center gap-2 text-sm font-medium">
        {canPreview && (
          <button
            type="button"
            className="flex min-h-10 items-center gap-2 rounded-lg border border-border px-3 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => onPreview(open ? "closed" : "open")}
          >
            <Film aria-hidden="true" className="size-4" />
            {ui("Preview")}
            <ChevronDown
              aria-hidden="true"
              className={open ? "size-4 rotate-180" : "size-4"}
            />
          </button>
        )}
        <a
          href={url}
          download={file.name}
          className="inline-flex min-h-10 items-center rounded-lg px-3 text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {ui("Download")} {file.type === "video/webm" ? "WebM" : "MP4"}
        </a>
      </div>
      {canPreview && (
        <div id={id} hidden={!open} className="mt-2">
          {open &&
            (preview === "failed" ? (
              <p
                role="status"
                className="text-center text-sm text-muted-foreground"
              >
                {ui("Preview unavailable")}
              </p>
            ) : (
              <>
                <video
                  ref={pauseOnDetach}
                  aria-label={ui("Preview of {{name}}", { name: file.name })}
                  aria-describedby={id + "-captions"}
                  className="max-h-[42dvh] w-full rounded-lg bg-black object-contain"
                  src={url}
                  controls
                  playsInline
                  preload="metadata"
                  onError={() => onPreview("failed")}
                />
                <span id={id + "-captions"} className="sr-only">
                  {ui("Timeline")} · {ui("Captions")} · {captionCount}
                </span>
              </>
            ))}
        </div>
      )}
    </>
  );
}
