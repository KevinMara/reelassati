import type { EditorialCoverageReview } from "@contracts/editorial-coverage";
import type { EditOperation } from "@contracts/workspace";

/** Planning decisions remain in chat, separate from video copy and receipts. */
export function EditorialCoverage({
  review,
  ui,
  appliedChanges = [],
}: {
  review?: EditorialCoverageReview;
  appliedChanges?: ReadonlyArray<Pick<EditOperation, "id" | "label" | "status">>;
  ui: (text: string) => string;
}) {
  if (!review?.scenes.length) return null;
  return (
    <details className="mt-3 text-[13px] leading-relaxed">
      <summary className="cursor-pointer text-foreground/65">
        {ui("Content decisions")}
      </summary>
      <ol className="mt-2 space-y-3">
        {review.scenes.map(scene => {
          const retained = scene.retainedOperations ??
            appliedChanges.filter(op => op.status === "accepted" && scene.operationIds.includes(op.id));
          const limitations = [
            ...new Set(
              scene.issues.map(issue => {
                if (issue === "missing-decision")
                  return ui("No content decision was supplied.");
                if (
                  issue === "missing-evidence" ||
                  issue === "invalid-evidence"
                )
                  return ui(
                    "Source evidence is missing or does not match this section."
                  );
                if (issue === "missing-reason")
                  return ui("The decision needs a source-based explanation.");
                if (issue === "unresolved-source")
                  return ui("The source limitation remains unresolved.");
                if (issue === "missing-operation" && retained.length)
                  return ui("Some planned changes were left out. Retained: {changes}.")
                    .replace("{changes}", retained.map(op => op.label).join(" · "));
                return ui(
                  "The planned operations do not resolve this content need."
                );
              })
            ),
          ];
          return (
            <li
              key={scene.sceneId}
              className="border-l border-border pl-3"
              data-content-decision={scene.decision}
            >
              <p className="font-medium text-foreground/80">
                {scene.start.toFixed(1)}–{scene.end.toFixed(1)}s
                {scene.purpose ? ` · ${scene.purpose}` : ""}
              </p>
              {scene.reason && !(scene.decision === "improve" && scene.issues.includes("missing-operation")) && (
                <p className="whitespace-pre-wrap break-words text-foreground/65">
                  {scene.reason}
                </p>
              )}
              {limitations.map(limitation => (
                <p
                  key={limitation}
                  className="text-amber-600 dark:text-amber-300"
                >
                  {limitation}
                </p>
              ))}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

export function StyleExampleSources({
  uses,
  ui,
}: {
  ui: (text: string) => string;
  uses?: import("@contracts/edit-style-template").StyleExampleUse[];
}) {
  if (!uses?.length) return null;
  const linked = uses.filter(example => example.operations.length).length;
  return (
    <details className="mt-2 text-xs">
      <summary className="cursor-pointer font-medium">
        {ui("Examples linked to planned layers")} · {linked}/{uses.length}
      </summary>
      <ul className="mt-2 space-y-1">
        {uses.map(example => (
          <li key={example.exampleId}>
            <strong>{example.name}</strong> · {example.operations.length}
            {example.operations.length > 0 && (
              <span className="ml-1">
                {example.operations.map(op => op.label).join(" · ")}
              </span>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
