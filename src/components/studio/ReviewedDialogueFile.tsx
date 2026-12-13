import { useRef, useState } from "react";
import type { EditProject } from "@contracts/workspace";
import { dialogueRecording, reviewedDialogueForPlan, type ReviewedDialogue } from "@contracts/reviewed-dialogue";
import { parseSubtitleFile } from "@/lib/subtitle-files";
import { useUiText } from "@/lib/i18n/ui";

type Choice = {
  scope: string;
  busy?: boolean;
  reference?: ReviewedDialogue;
};

export async function readDialogueFile(file: File, project: EditProject) {
  const recording = dialogueRecording(project);
  if (!recording || file.size > 2_000_000 || !/\.(srt|vtt)$/i.test(file.name))
    return;
  const parsed = parseSubtitleFile(await file.text(), recording.duration);
  if (parsed.skipped || parsed.clipped) return;
  return reviewedDialogueForPlan(project, {
    assetId: recording.assetId,
    text: parsed.segments.map(s => s.text).join(" "),
  });
}

/** Only an explicit selection on this open form is valid. Even a late read
 * of the same file cannot repopulate a closed or switched project. */
export function useReviewedDialogue(project: EditProject, runKey: string, open: boolean) {
  const recording = open && dialogueRecording(project);
  const scope = recording ? JSON.stringify([runKey, recording]) : "";
  const [selected, setSelected] = useState<Choice>();
  if (selected && selected.scope !== scope) setSelected(undefined);
  const choice = scope && selected?.scope === scope ? selected : undefined;
  async function select(file: File) {
    if (!scope) return;
    const pending = { scope, busy: true };
    setSelected(pending);
    const reference = await readDialogueFile(file, project).catch(() => undefined);
    setSelected(active => active === pending ? { scope, reference } : active);
  }
  return {
    available: Boolean(scope),
    choice,
    select,
    clear: () => setSelected(undefined),
  };
}

export function ReviewedDialogueFile({
  dialogue, disabled,
}: { dialogue: ReturnType<typeof useReviewedDialogue>; disabled: boolean }) {
  const ui = useUiText();
  const input = useRef<HTMLInputElement>(null);
  if (!dialogue.available) return null;
  const { choice } = dialogue;
  return (
    <div className="mt-3 space-y-1 text-xs">
      <input ref={input} type="file" className="hidden"
        disabled={disabled}
        accept=".srt,.vtt,text/vtt,application/x-subrip"
        aria-label={ui("Reviewed dialogue (SRT/VTT)")}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void dialogue.select(file);
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="rounded-md border border-border px-2 py-1.5"
          disabled={disabled || choice?.busy}
          onClick={() => input.current?.click()}>
          {ui("Reviewed dialogue (SRT/VTT)")}
        </button>
        {choice && (
          <button type="button" className="underline" disabled={disabled}
            onClick={dialogue.clear}>{ui("Cancel")}</button>
        )}
      </div>
      <p className="text-muted-foreground">
        {ui("Reel uses the words for this edit only. No captions are added.")}
      </p>
      {choice && !choice.busy && !choice.reference && (
        <p role="alert" className="text-destructive">
          {ui("Choose a valid SRT or VTT for this video with up to 12,000 characters.")}
        </p>
      )}
      {choice?.reference && (
        <p role="status" dir="auto" className="line-clamp-2 break-words">
          {choice.reference.text}
        </p>
      )}
    </div>
  );
}
