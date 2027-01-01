import {
  testMetric,
  type ComparisonOutcome,
  type EditorialExperiment,
  type ResultDirection,
} from "@contracts/editorial-experiments";
import { useContext } from "react";
import { ComparisonSession } from "./comparison-handoff";
import { useUiText } from "@/lib/i18n/ui";
import { useSearchParams } from "react-router-dom";

export function ExperimentTitle({
  experiment,
}: {
  experiment: EditorialExperiment;
}) {
  const ui = useUiText();
  return experiment === "opening"
    ? ui("Test a new opening. Keep the ending.")
    : ui("Test a new ending. Keep the opening.");
}

const metrics = ["reach", "nonFollowers", "shares"] as const;

function useMetricLabels() {
  const ui = useUiText();
  return {
    reach: ui("Reach"),
    nonFollowers: ui("Non-follower reach"),
    shares: ui("Shares per 1,000 reached"),
  };
}

export function EarlierWeakResult({ outcome }: { outcome?: ComparisonOutcome }) {
  const ui = useUiText();
  const labels = useMetricLabels();
  const earlier = metrics.filter(name => outcome?.earlierWeak?.[name] === "lower");
  return earlier.length ? (
    <span className="block">
      {ui("Earlier result below median")} ·{" "}
      {earlier.map(name => labels[name]).join(" · ")}
    </span>
  ) : null;
}

export function ExperimentEvidence({
  experiment,
  outcome,
  hasTable,
}: {
  experiment: EditorialExperiment;
  outcome?: ComparisonOutcome;
  hasTable?: boolean;
}) {
  const ui = useUiText();
  const direction = (value?: ResultDirection) => {
    switch (value) {
      case "higher":
        return ui("Above median");
      case "lower":
        return ui("Below median");
      case "similar":
        return ui("No clear difference");
      default:
        return ui("Unavailable");
    }
  };
  const labels = useMetricLabels();
  return (
    <span className="mt-1 block space-y-1 break-words text-xs font-normal leading-relaxed text-muted-foreground">
      {outcome ? (
        <>
          {!hasTable && (
            <span className="block font-medium">
              {ui("Organic post")} · {outcome.age} h
            </span>
          )}
          {!hasTable &&
            metrics.map(name => (
              <span className="block" key={name}>
                {labels[name]} · {direction(outcome[name])}
              </span>
            ))}
          <EarlierWeakResult outcome={outcome} />
          <span className="block">
            {ui("Differences suggest a test. They do not prove a cause.")}
          </span>
        </>
      ) : (
        <span className="block">
          {ui("Hypothesis only. No matched comparison attached.")}
        </span>
      )}
      <span className="block text-foreground">
        {ui("Compare {{metric}} with the median after {{hours}} h.", {
          metric: ui(testMetric(experiment, outcome)),
          hours: outcome?.age ?? 24,
        })}
      </span>
    </span>
  );
}

export function ExperimentNote({
  experiment,
  disabled,
  optimizationOnly,
  outcome,
  onRemove,
}: {
  experiment: EditorialExperiment;
  disabled: boolean;
  optimizationOnly?: boolean;
  outcome?: ComparisonOutcome;
  onRemove?: () => void;
}) {
  const session = useContext(ComparisonSession);
  const ui = useUiText();
  const [, update] = useSearchParams();
  return (
    <div
      role="note"
      className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm"
    >
      <span className="min-w-0 break-words">
        <ExperimentTitle experiment={experiment} />
        <ExperimentEvidence experiment={experiment} outcome={outcome} />
        {optimizationOnly && (
          <span className="mt-1 block text-xs text-muted-foreground">
            {ui("Applies only to “{{action}}”.", {
              action: ui("Optimize this video"),
            })}
          </span>
        )}
      </span>
      <button
        className="text-xs text-primary hover:underline disabled:opacity-60"
        type="button"
        disabled={disabled}
        onClick={() => {
          session?.clear();
          onRemove?.();
          update(
            params => {
              const next = new URLSearchParams(params);
              next.delete("experiment");
              return next;
            },
            { replace: true }
          );
        }}
      >
        {ui("Remove")}
      </button>
    </div>
  );
}
