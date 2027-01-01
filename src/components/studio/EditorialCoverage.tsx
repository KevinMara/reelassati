import { EDITORIAL_REPAIR_NOTES } from "@contracts/editorial-repair-notes";
import type { EditorialCoverageReview, EditorialSceneDecision, EditorialSourceFact } from "@contracts/editorial-coverage";
import type { SourceEvidence } from "@contracts/edit-decision-evidence";
import type { EditOperation } from "@contracts/workspace";
import { planningReviewNote } from "@/lib/planning-review-note";
import type { StoryLink } from "@contracts/story-moments";
import { editorChatTime } from "@/lib/editor-chat-target";
import { Clock3 } from "lucide-react";

/** Planning decisions remain in chat, separate from video copy and receipts. */
export function EditorialCoverage({
  review,
  sources,
  moments,
  onSeek,
  ui,
  appliedChanges = [],
}: {
  review?: EditorialCoverageReview;
  sources?: readonly SourceEvidence[];
  moments?: readonly StoryLink[];
  onSeek?: (time: number) => void;
  appliedChanges?: ReadonlyArray<Pick<EditOperation, "id" | "label" | "status">>;
  ui: (text: string, values?: Record<string, string | number>) => string;
}) {
  if (!review?.scenes.length) return null;
  const describe = (facts: readonly EditorialSourceFact[]) => facts.map(fact => {
    if (fact === "stills") return ui("Sampled frames supplied");
    if (fact === "original") return ui("Original media supplied");
    if (fact === "review") return ui("Timed review notes");
    if (fact === "silence") return ui("Source silence measured locally");
    return ui("Dialogue");
  }).join(" · ");
  const referenceIssue = (s: EditorialSceneDecision) => {
    if (s.issues.includes("invalid-evidence"))
      return ui("A reference does not match the source for this section.");
    if (!s.issues.includes("missing-evidence") || s.issues.includes("missing-decision")) return "";
    return s.sourceFacts?.length === 0
      ? ui("No timed source information is available for this section.")
      : ui("No dialogue or timed review note is cited.");
  };
  // Old receipts identify what was sent for planning, but do not bind
  // those inputs to the original section clocks. Keep them at plan level.
  const first = review.scenes[0].sourceFacts;
  const shared = first && review.scenes.every(s => s.sourceFacts?.join() === first.join());
  const legacy: EditorialSourceFact[] = [];
  if (sources && review.scenes.every(s => !s.sourceFacts)) {
    if (sources.some(s => s.input === "original")) legacy.push("original");
    if (sources.some(s => s.input === "stills" && s.times?.length)) legacy.push("stills");
  }
  const header = describe(shared ? first : legacy);
  const issue = referenceIssue(review.scenes[0]);
  const common = review.scenes.length > 1 && issue && review.scenes.every(s => referenceIssue(s) === issue);
  return (
    <details className="mt-3 text-[13px] leading-relaxed">
      <summary className="cursor-pointer text-foreground/65">
        {ui("Content decisions")}
      </summary>
      {header && <p className="mt-2 text-foreground/65">{header}</p>}
      {!!moments?.length && onSeek && (
        <div className="mt-2 flex flex-wrap gap-2">
          {moments.map(({ role, at }) => (
            <button key={role} type="button" onClick={() => onSeek(at)}
              className="inline-flex min-h-9 max-w-full flex-wrap items-center gap-1.5 rounded-lg border border-border px-2.5 py-1 text-xs text-primary hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary">
              <Clock3 className="size-3.5" aria-hidden="true" />
              {role === "opening" ? ui("Hook") : ui("Payoff")}
              <span className="tabular-nums" dir="ltr">{editorChatTime(at)}s</span>
            </button>
          ))}
        </div>
      )}
      {sources?.map(source => source.reviewCopy && source.input !== "original" && (
        <p key={source.assetId} className="mt-2 text-foreground/65">
          {planningReviewNote(source.reviewCopy, ui)}
        </p>
      ))}
      {common && <p className="mt-2 text-amber-600 dark:text-amber-300">{issue}</p>}
      {review.scenes.some(scene => scene.captionHold === "layout") && (
        <p className="mt-2 text-foreground/65">
          {ui("Automatic captions are skipped where existing text cannot be checked.")}
        </p>
      )}
      <ol className="mt-2 space-y-3">
        {review.scenes.map(scene => {
          // Both fields are generated prose. A withheld caption can be claimed
          // in either one, including when a different operation survived.
          const held = scene.captionHold;
          const evidence = held ? [
            scene.speechIds.length && `${ui("Dialogue")} · ${scene.speechIds.length}`,
            scene.observationIndexes.length && `${ui("Visual")} · ${scene.observationIndexes.length}`,
          ].filter(Boolean).join(" · ") : "";
          const retained = scene.retainedOperations ??
            appliedChanges.filter(op => op.status === "accepted" && scene.operationIds.includes(op.id));
          const limitations = [
            ...new Set(
              scene.issues.map(issue => {
                if (issue === "missing-decision")
                  return ui("No content decision was supplied.");
                if (issue === "missing-evidence" || issue === "invalid-evidence")
                  return common ? "" : referenceIssue(scene);
                if (issue === "missing-reason")
                  return ui("The decision needs a source-based explanation.");
                if (issue === "unresolved-source")
                  return ui("The source limitation remains unresolved.");
                if (issue === "missing-operation" && retained.length)
                  return ui("Some planned changes were left out. Retained: {changes}.")
                    .replace("{changes}", held ? String(retained.length) : retained.map(op => op.label).join(" · "));
                return ui(
                  "The planned operations do not resolve this content need."
                );
              }).filter(Boolean)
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
                {held ? (evidence && ` · ${evidence}`) : scene.purpose ? ` · ${scene.purpose}` : ""}
              </p>
              {!shared && !!scene.sourceFacts?.length && (
                <p className="text-foreground/65">{describe(scene.sourceFacts)}</p>
              )}
              {!held && scene.reason && !(scene.decision === "improve" && scene.issues.includes("missing-operation")) && (
                <p className="whitespace-pre-wrap break-words text-foreground/65">
                  {EDITORIAL_REPAIR_NOTES.includes(scene.reason)
                    ? ui(scene.reason) : scene.reason}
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
