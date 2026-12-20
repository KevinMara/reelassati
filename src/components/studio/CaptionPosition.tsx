import { useMemo } from "react";
import { sideCaptionLayout, type CaptionSide } from "@contracts/caption-side";
import type { CaptionPreset } from "@contracts/editor-presets";
import type { TranscriptSegment } from "@contracts/workspace";
import { useUiText } from "@/lib/i18n/ui";

export function CaptionPosition({
  row, rows, preset, index, change,
}: {
  row: TranscriptSegment;
  rows: readonly TranscriptSegment[];
  preset: CaptionPreset;
  index: number;
  change: (side?: CaptionSide) => void;
}) {
  const ui = useUiText();
  const available = useMemo(() => !!sideCaptionLayout(row, preset, rows, "left"),
    [row, preset, rows]);
  if (!available && !row.captionSide) return null;
  const options = [
    ["left", ui("Left")],
    [undefined, available ? ui("Center") : ui("Reset")],
    ["right", ui("Right")],
  ] as const;
  return (
    <div role="group" aria-label={ui("Caption position") + " " + (index + 1)}
      className="mt-2 min-w-0 text-xs [overflow-wrap:anywhere]">
      <div>{ui("Caption position")}</div>
      <div className="mt-1 flex min-w-0 flex-wrap gap-1" dir="ltr">
        {options.map(([side, label]) => (
          <button key={side ?? "center"} type="button" dir="auto"
            className="min-w-0 max-w-full flex-[1_1_4.5rem] whitespace-normal [overflow-wrap:anywhere] rounded-md border border-border px-2 py-2 aria-pressed:bg-primary aria-pressed:text-primary-foreground disabled:opacity-50"
            aria-pressed={side === row.captionSide}
            disabled={!!side && !available}
            onClick={() => change(side)}
          >{label}</button>
        ))}
      </div>
    </div>
  );
}
