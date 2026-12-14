import type { EditorialExperiment } from "@contracts/editorial-experiments";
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

export function ExperimentNote({
  experiment,
  disabled,
}: {
  experiment: EditorialExperiment;
  disabled: boolean;
}) {
  const ui = useUiText();
  const [, update] = useSearchParams();
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
      <span>
        <ExperimentTitle experiment={experiment} />
      </span>
      <button
        className="text-xs text-primary hover:underline disabled:opacity-60"
        type="button"
        disabled={disabled}
        onClick={() =>
          update(
            params => {
              const next = new URLSearchParams(params);
              next.delete("experiment");
              return next;
            },
            { replace: true }
          )
        }
      >
        {ui("Remove")}
      </button>
    </div>
  );
}
