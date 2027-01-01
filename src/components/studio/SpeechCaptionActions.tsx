import type {
  SpeechCaptionDraft,
  speechCaptionStatus,
} from "@/lib/speech-caption-draft";
import { useUiText } from "@/lib/i18n/ui";
import { CaptionDownload } from "./CaptionFileTools";

export function SpeechCaptionActions({
  draft,
  status,
  duration,
  busy,
  onCheck,
  onRemoveFit,
  onSave,
  onCancel,
}: {
  draft: SpeechCaptionDraft;
  status: ReturnType<typeof speechCaptionStatus> | "overflow";
  onRemoveFit: () => void;
  duration: number;
  busy: boolean;
  onCheck: (value: boolean) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const ui = useUiText();
  return (
    <div className="mt-4 space-y-3 text-xs leading-5">
      {status === "ready" ? (
        <label className="flex items-start gap-2">
          <input
            type="checkbox"
            className="mt-1 shrink-0"
            disabled={busy}
            checked={draft.checked}
            onChange={event => onCheck(event.target.checked)}
          />
          {ui(
            "I checked the words and timing. These captions won’t cover existing text."
          )}
        </label>
      ) : status === "overflow" ? (
        <div className="space-y-2">
          <p role="status" className="text-amber-700 dark:text-amber-300">
            {ui("These captions don’t fit below the picture. Shorten the lines or turn this option off.")}
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1 shrink-0"
              checked
              disabled={busy}
              onChange={onRemoveFit}
            />
            {ui("Fit the picture above the captions")}
          </label>
        </div>
      ) : (
        <p role="status" className="text-amber-700 dark:text-amber-300">
          {status === "protected"
            ? ui(
                "These shots already have subtitles. Download the SRT separately."
              )
            : status === "stale"
              ? ui(
                  "Your edit changed. Please try again with the current timeline."
                )
              : ui(
                  "Check each line and keep its times within its clip, without overlaps."
                )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(status === "ready" || status === "protected" || status === "overflow") && (
          <CaptionDownload segments={draft.lines} duration={duration} />
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-lg border border-border px-3 py-2 disabled:opacity-50"
        >
          {ui("Cancel")}
        </button>
      </div>
      {status === "ready" && (
        <button
          type="button"
          disabled={busy || !draft.checked}
          onClick={onSave}
          className="w-full rounded-lg bg-primary px-3 py-2.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
        >
          {ui("Add captions to video")}
        </button>
      )}
    </div>
  );
}
