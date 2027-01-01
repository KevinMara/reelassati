import { editDeliveryIssue } from "@contracts/analyzer-transport";

export type EditorRunStage =
  | "activity-save"
  | "capabilities"
  | "session"
  | "source-metadata"
  | "source-review"
  | "speech"
  | "style-review"
  | "planning"
  | "supporting-media"
  | "apply";

/** Debugging breadcrumbs must never contain source URLs, transcript, prompts,
 * provider messages, tokens or account identifiers. Public copy stays separate. */
export function editorRunDiagnostic(stage: EditorRunStage, error: unknown) {
  const row =
    error && typeof error === "object"
      ? (error as { status?: unknown; name?: unknown; deliveryIssue?: unknown; speechIssue?: unknown })
      : {};
  const delivery = editDeliveryIssue(row.deliveryIssue);
  const speechIssue = stage === "speech"
    ? ["source", "decode", "worker", "recognition", "word-clock"].find(code => code === row.speechIssue)
    : undefined;
  return {
    stage,
    status:
      typeof row.status === "number" &&
      Number.isInteger(row.status) &&
      row.status >= 100 &&
      row.status <= 599
        ? row.status
        : null,
    ...(delivery ? { delivery } : {}),
    ...(speechIssue ? { speechIssue } : {}),
    kind: delivery ? "transport-or-client" :
      row.name === "AbortError"
        ? "cancelled"
        : row.name === "TypeError"
          ? "transport-or-client"
          : "request-or-validation",
  };
}
