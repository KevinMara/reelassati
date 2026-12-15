import { useUiText } from "@/lib/i18n/ui";
import { useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import type { TranscriptSegment } from "@contracts/workspace";
import {
  exportSrt,
  parseCaptionFile,
  parseSubtitleFile,
} from "@/lib/subtitle-files";

export function CaptionFileTools({
  segments,
  duration,
  onImport,
}: {
  segments: readonly TranscriptSegment[];
  duration: number;
  onImport: (segments: TranscriptSegment[]) => void;
}) {
  const ui = useUiText();
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");
  const [pending, setPending] = useState<ReturnType<
    typeof parseSubtitleFile
  > | null>(null);
  const apply = (result: ReturnType<typeof parseSubtitleFile>) => {
    onImport(result.segments);
    setNotice(
      `Imported ${result.segments.length} captions.${result.skipped ? ` ${result.skipped} invalid or out-of-range cues skipped.` : ""}${result.clipped ? ` ${result.clipped} cues trimmed to the video end.` : ""}`
    );
    setPending(null);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => input.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 text-xs"
        >
          <Upload size={13} />
          {ui("Import SRT / VTT")}
        </button>
        <CaptionDownload segments={segments} duration={duration} />
      </div>
      <input
        ref={input}
        type="file"
        accept=".srt,.vtt,text/vtt,application/x-subrip"
        className="hidden"
        aria-label={ui("Import subtitle file")}
        onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          try {
            if (file.size > 2_000_000)
              throw new Error(ui("Choose a subtitle file smaller than 2 MB."));
            const parse = /\.(srt|vtt)$/i.test(file.name)
              ? parseCaptionFile
              : parseSubtitleFile;
            const result = parse(await file.text(), duration);
            if (segments.length) {
              setPending(result);
              setNotice("");
            } else apply(result);
          } catch (error) {
            setNotice(
              error instanceof Error
                ? error.message
                : "Could not import these captions."
            );
          }
        }}
      />
      {pending && (
        <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
          <p>
            {ui("Replace")} {segments.length} {ui("existing captions with")}{" "}
            {pending.segments.length} {ui("imported captions?")}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={() => apply(pending)}
              className="rounded-md bg-primary px-2.5 py-1.5 text-primary-foreground"
            >
              {ui("Replace captions")}
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="rounded-md border border-border px-2.5 py-1.5"
            >
              {ui("Cancel")}
            </button>
          </div>
        </div>
      )}
      {notice && (
        <p
          role="status"
          className="text-xs leading-relaxed text-muted-foreground"
        >
          {notice}
        </p>
      )}
    </div>
  );
}

export function CaptionDownload({
  segments,
  duration,
}: {
  segments: readonly TranscriptSegment[];
  duration: number;
}) {
  const ui = useUiText();
  const download = () => {
    const blob = new Blob([exportSrt(segments, duration)], {
      type: "application/x-subrip;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "captions.srt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <button
      type="button"
      disabled={!segments.length}
      onClick={download}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-2 text-xs disabled:opacity-40"
    >
      <Download size={13} />
      {ui("Download SRT")}
    </button>
  );
}
