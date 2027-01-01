import {
  MAX_COHORT_BYTES,
  comparePostOutcomes,
  comparisonOutcome,
  cohortTemplate,
  type CohortMetric,
  type CohortReport,
} from "@contracts/post-outcomes";
import type { SocialPostMetrics } from "@contracts/social-analytics";
import { useContext, useLayoutEffect, useState, useRef } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { editorialExperiment } from "@contracts/editorial-experiments";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { StudioSelect } from "@/components/ui/studio-select";
import {
  EarlierWeakResult,
  ExperimentEvidence,
  ExperimentNote,
  ExperimentTitle,
} from "./ExperimentNote";
import {
  ComparisonSession,
  useComparisonLinks,
  useComparisonResult,
} from "./comparison-handoff";

function download(posts: readonly SocialPostMetrics[]) {
  const blob = new Blob(["\uFEFF", cohortTemplate(posts)], {
    type: "text/csv;charset=utf-8",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "reelassati-post-comparison.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function ComparisonRow({
  label,
  metric,
  measured = metric?.measured,
}: {
  label: string;
  metric?: CohortMetric;
  measured?: number | null;
}) {
  const locale = getUiLocale();
  const number = (n: number) =>
    n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const marker =
    metric?.direction === "higher"
      ? "↑"
      : metric?.direction === "lower"
        ? "↓"
        : "";
  return (
    <tr className="border-t border-border">
      <th scope="row" className="py-2 pe-2 text-start font-normal">
        {label}
      </th>
      <td className="px-1 text-end">
        {measured != null ? number(measured) : "—"} {marker}
      </td>
      <td className="ps-2 text-end">
        {metric ? (
          <>
            {number(metric.median)}{" "}
            <span className="text-muted-foreground">
              ({number(metric.peers)})
            </span>
          </>
        ) : (
          "—"
        )}
      </td>
    </tr>
  );
}

export function PostComparison({
  posts = [],
  coach = false,
}: {
  posts?: readonly SocialPostMetrics[];
  coach?: boolean;
}) {
  const ui = useUiText();
  const locale = getUiLocale();
  const [loaded, setLoaded] = useState<{ report: CohortReport; entry: string }>();
  const [invalid, setInvalid] = useState(false);
  const [index, setIndex] = useState(0);
  const [reading, setReading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [params] = useSearchParams();
  const session = useContext(ComparisonSession);
  const links = useComparisonLinks();
  const location = useLocation();
  const report = loaded?.entry === location.key ? loaded.report : undefined;
  const comparison = report?.comparisons[index];
  const [includeOutcome, setIncludeOutcome] = useState(
    () => session?.included(location) ?? true
  );
  const [dismissed, setDismissed] = useState(false);
  const incoming = coach
    ? session?.coachExperiment(location) ?? editorialExperiment(params.get("experiment"))
    : undefined;
  const carried = useComparisonResult(incoming);
  const experiment = comparison?.experiment ?? incoming ?? "opening";
  const selected = comparison ? comparisonOutcome(comparison) : carried;
  const outcome = includeOutcome ? selected : undefined;

  useLayoutEffect(() => {
    if (!coach || !comparison || !session) return;
    const signals = comparisonOutcome(comparison);
    if (signals) session.selectInCoach(location, signals, includeOutcome);
    else session.clear();
  }, [coach, comparison, session, location, includeOutcome]);

  async function load(file: File) {
    session?.clear();
    setDismissed(false);
    setReading(true);
    setInvalid(false);
    setLoaded(undefined);
    // Permission to compare a file locally does not include sending any
    // result to the next brief. Every fresh import starts unchecked.
    setIncludeOutcome(false);
    try {
      const result =
        file.size <= MAX_COHORT_BYTES
          ? comparePostOutcomes(await file.text())
          : undefined;
      setIndex(0);
      setLoaded(result && { report: result, entry: location.key });
      setInvalid(!result);
    } catch {
      setInvalid(true);
    } finally {
      setReading(false);
    }
  }

  return (
    <details
      className="mt-4 rounded-xl border border-border bg-surface p-4 text-sm"
      open={coach || undefined}
    >
      <summary className="cursor-pointer font-semibold">
        {ui("Compare similar posts")}
      </summary>
      <div className="mt-3 space-y-3">
        <p className="text-xs leading-relaxed text-muted-foreground">
          {ui(
            "Use your own organic posts, including weak results. Your CSV stays on this page."
          )}
        </p>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {ui(
            "Match at least five earlier posts by creator, topic, format, language, length and platform. Measure after 24 hours or 7 days."
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted"
            onClick={() => download(posts)}
          >
            {ui("Download CSV template")}
          </button>
          <button
            type="button"
            className="rounded-lg border border-border px-3 py-2 text-xs hover:bg-muted disabled:opacity-50"
            onClick={() => input.current?.click()}
            disabled={reading}
          >
            {ui("Compare CSV")}
          </button>
          <input
            hidden
            ref={input}
            type="file"
            accept=".csv,text/csv"
            onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void load(file);
            }}
          />
          {(report || invalid) && (
            <button
              type="button"
              className="text-xs text-primary hover:underline"
              onClick={() => {
                session?.clear();
                setLoaded(undefined);
                setInvalid(false);
                setIndex(0);
              }}
            >
              {ui("Clear")}
            </button>
          )}
        </div>
        <p
          dir="ltr"
          className="break-words font-mono text-[11px] leading-relaxed text-muted-foreground"
        >
          {
            "distribution = organic · permission = yes · 2026-01-15T12:00:00Z · ≤ 2 MB"
          }
        </p>
        {invalid && (
          <p role="alert" className="text-xs text-destructive">
            {ui("Check the CSV headers, size and rows.")}
          </p>
        )}
        {report && (
          <div
            role="status"
            className="space-y-2 text-xs text-muted-foreground"
          >
            <p>
              {ui("Comparisons {{n}} · Skipped {{s}} · Too few matches {{m}}", {
                n: report.comparisons.length,
                s: report.invalid + report.excluded + report.repeated,
                m: report.insufficient,
              })}
            </p>
            {report.invalid > 0 && (
              <p>{ui("Check the CSV headers, size and rows.")}</p>
            )}
          </div>
        )}
        {report && comparison && (
          <>
            <StudioSelect
              value={index}
              onChange={event => {
                const next = Number(event.target.value);
                if (next !== index) setIncludeOutcome(false);
                setIndex(next);
              }}
              aria-label={ui("Post")}
              className="w-full min-w-0 max-w-full rounded-lg border border-border bg-background p-2 text-xs"
            >
              {report.comparisons.map((row, i) => (
                <option key={i} value={i}>
                  {row.platform} · {row.post} ·{" "}
                  {new Date(row.published).toLocaleDateString(locale, {
                    timeZone: "UTC",
                  })}{" "}
                  · {row.age} h
                </option>
              ))}
            </StudioSelect>
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr>
                  <th scope="col" className="py-2 text-start">
                    {ui("Post")}
                  </th>
                  <th scope="col" className="px-1 text-end">
                    {ui("Result")}
                  </th>
                  <th scope="col" className="ps-2 text-end">
                    {ui("Median (posts)")}
                  </th>
                </tr>
              </thead>
              <tbody>
                <ComparisonRow label={ui("Reach")} metric={comparison.reach} />
                <ComparisonRow
                  label={ui("Non-follower reach")}
                  metric={comparison.nonFollowers}
                  measured={comparison.measuredNonFollowers}
                />
                <ComparisonRow
                  label={ui("Shares per 1,000 reached")}
                  metric={comparison.sharesPerThousand}
                  measured={comparison.measuredSharesPerThousand}
                />
              </tbody>
            </table>
            <p className="text-xs text-muted-foreground">
              {ui("Shares")} ·{" "}
              {comparison.rawShares?.toLocaleString(locale) ?? "—"}
            </p>
            {!outcome && (
              <p className="text-xs text-muted-foreground">
                <EarlierWeakResult outcome={selected} />
                {ui("Differences suggest a test. They do not prove a cause.")}
              </p>
            )}
          </>
        )}
        {selected && (
          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              className="mt-0.5 shrink-0"
              checked={includeOutcome}
              onChange={event => {
                const include = event.target.checked;
                if (carried) session?.setIncluded(location, include);
                setIncludeOutcome(include);
              }}
            />
            {ui("Include the comparison in the next brief")}
          </label>
        )}
        {!dismissed && !reading && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            {incoming && !comparison ? (
              <ExperimentNote
                experiment={incoming}
                disabled={reading}
                outcome={outcome}
                onRemove={() => setDismissed(true)}
              />
            ) : (
              <span className="text-sm font-medium">
                <ExperimentTitle experiment={experiment} />
                <ExperimentEvidence
                  experiment={experiment}
                  outcome={outcome}
                  hasTable={!!comparison}
                />
              </span>
            )}
            <div className="flex flex-wrap gap-4 text-xs font-medium text-primary">
              <Link
                className="hover:underline"
                {...links(
                  `/dashboard/script?experiment=${experiment}`,
                  outcome
                )}
              >
                {ui("Script")}
              </Link>
              <Link
                className="hover:underline"
                {...links(
                  `/dashboard/analyze?experiment=${experiment}`,
                  outcome
                )}
              >
                {ui("Analyze video")}
              </Link>
              {!coach && (
                <Link
                  className="hover:underline"
                  {...links(
                    `/dashboard/coaching?experiment=${experiment}`,
                    outcome
                  )}
                >
                  {ui("Weekly coach")}
                </Link>
              )}
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
