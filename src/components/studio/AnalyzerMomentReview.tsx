import type { compareAnalyzerMoments } from "@contracts/analyzer-return";
import type { VideoInsight } from "@contracts/video-analysis";
import { useUiText } from "@/lib/i18n/ui";

type Comparison = NonNullable<ReturnType<typeof compareAnalyzerMoments>>[number];

function range({ start, end }: { start: number; end: number }) {
  return <bdi dir="ltr" className="whitespace-nowrap tabular-nums">
    {start.toFixed(3)}–{end.toFixed(3)} s
  </bdi>;
}

function Observations({ title, target, rows }: {
  title: string;
  target: { start: number; end: number };
  rows: VideoInsight[];
}) {
  const ui = useUiText();
  return (
    <div className="min-w-0 space-y-3">
      <h4 className="font-medium">{title} · {range(target)}</h4>
      {rows.map(row => (
        <div key={row.start} className="space-y-1">
          <p className="text-xs text-muted-foreground">{range(row)} · <bdi>{row.label}</bdi></p>
          <p dir="auto">{row.rationale || row.visualEvidence || row.audioEvidence}</p>
          <p className="text-xs tabular-nums text-muted-foreground">
            {ui("Attention")} {row.attention ?? "—"} · {ui("Clarity")} {row.clarity ?? "—"} ·{" "}
            {ui("Stimulation")} {row.stimulation ?? "—"} · {ui("Processing load")} {row.processingLoad ?? "—"}
          </p>
        </div>
      ))}
    </div>
  );
}

export function AnalyzerMomentReview({ comparisons }: { comparisons: Comparison[] }) {
  const ui = useUiText();
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-surface p-5 text-sm [overflow-wrap:anywhere]">
      <h2 className="text-base font-semibold">{ui("Compare selected moments")}</h2>
      <p className="text-muted-foreground">
        {ui("Estimates cover the full sections shown. They do not measure audience retention.")}
      </p>
      {comparisons.map(({ action, moment, original, revised }) => (
        <details key={moment.id} open={comparisons.length === 1} className="border-t border-border pt-3">
          <summary className="cursor-pointer font-semibold">
            <bdi>{action.label}</bdi> · {range(moment)}
          </summary>
          <p className="mt-2 text-muted-foreground" dir="auto">{action.observation}</p>
          <div className="mt-3 grid gap-5 md:grid-cols-2">
            <Observations title={ui("Original source")} target={action} rows={original} />
            <Observations title={ui("Export")} target={moment} rows={revised} />
          </div>
        </details>
      ))}
    </section>
  );
}
