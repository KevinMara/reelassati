import type { EditorChatMessage } from "@contracts/editor-chat";
import { creditReceiptSummary } from "@contracts/credit-receipt";
import type { EditProject } from "@contracts/workspace";
import type { TFunction } from "i18next";

/** A missing receipt is not a pending request or proof that a step was free. */
export function editorCreditReceipt(
  message: Pick<
    EditorChatMessage,
    "status" | "creditReceipts" | "creditReceiptsComplete"
  >,
  ui: TFunction<"ui">
) {
  if (message.status === "planning" || message.status === "running") return "… cr";
  const receipts = message.creditReceipts;
  const { credits, reserved } = creditReceiptSummary(receipts);
  if (!Number.isSafeInteger(credits)) return ui("Credit total unavailable");
  if (message.creditReceiptsComplete === true && receipts && !reserved)
    return `${credits} cr`;
  return credits > 0
    ? ui("{{credits}} cr confirmed · total unavailable", { credits })
    : ui("Credit total unavailable");
}

/** Execution state owns the headline; planning prose stays in the details. */
export function editorChatReceipt(
  message: EditorChatMessage,
  ui: (text: string) => string,
  clips?: EditProject["clips"]
): string | undefined {
  if (message.activity || !message.plan?.actions.length) return;
  const actions = message.plan.actions;
  const done = actions.filter(action => action.status === "completed");
  if (done.length) {
    const categories = done.map(action => {
      if (action.kind === "edit") {
        const targets = action.operation.targetClipIds;
        if (
          targets?.length &&
          targets.every(
            id => clips?.find(clip => clip.id === id)?.track === "audio"
          )
        )
          return ui("Updated the sound.");
        if (action.operation.type === "graphic")
          return ui("Updated the graphics.");
        if (action.operation.type === "caption")
          return ui("Updated the captions.");
        if (["sound", "audio"].includes(action.operation.type))
          return ui("Updated the sound.");
        if (action.operation.type === "broll")
          return ui("Added supporting shots.");
        if (action.operation.type === "style")
          return ui("Updated the visual treatment.");
        if (
          targets?.length &&
          targets.every(
            id => clips?.find(clip => clip.id === id)?.graphic != null
          )
        )
          return ui("Updated the graphics.");
        // Deleted targets no longer exist in the saved timeline. Without
        // evidence of their media kind, never claim that picture cuts changed.
        if (
          action.operation.type === "delete" &&
          targets?.some(id => !clips?.some(clip => clip.id === id))
        )
          return ui("Edit saved.");
        return ui("Refined the pacing and cuts.");
      }
      if (action.kind === "generate")
        return action.insert
          ? ui("Added supporting shots.")
          : ui("Saved to Library");
      if (action.kind === "catalog-audio")
        return action.insert
          ? ui("Updated the sound.")
          : ui("Saved to Library");
      if (action.kind === "shared-media")
        return action.insert
          ? ui(
              action.catalog.kind === "audio"
                ? "Updated the sound."
                : "Updated the visual treatment."
            )
          : ui("Saved to Library");
      if (action.kind === "catalog-effect")
        return action.insert
          ? ui("Updated the visual treatment.")
          : ui("Saved to Library");
      if (action.kind === "transcribe") return ui("I transcribed the footage.");
      if (action.kind === "analyze") return ui("I reviewed the footage.");
      if (action.kind === "seek") return ui("I moved the playhead.");
      if (action.kind === "story-beats")
        return ui("I organized the story sections.");
      return ui("Edit saved.");
    });
    const specific = categories.filter(
      category => category !== ui("Edit saved.")
    );
    const summary = [...new Set(specific.length ? specific : categories)]
      .slice(0, 2)
      .join(" ");
    if (
      actions.some(action =>
        ["failed", "blocked", "interrupted"].includes(action.status)
      )
    )
      return `${summary} ${ui("Some steps could not finish; see the details below.")}`;
    if (actions.some(action => action.status === "awaiting-approval"))
      return `${summary} ${ui("Would you like me to add the suggested extras too?")}`;
    if (
      message.status === "running" &&
      actions.some(action => ["running", "pending"].includes(action.status))
    )
      return `${ui("I'm working on your edit…")} ${summary}`;
    return summary;
  }
  if (actions.some(action => action.status === "running"))
    return ui("I'm working on your edit…");
  if (message.status === "failed" || message.status === "stopped")
    return ui(
      "I couldn't complete this edit. Your saved work is still available."
    );
  if (message.request?.executionMode === "plan" && !message.planApproved)
    return ui("Here's my plan. Apply it when you're ready.");
  return ui("I've prepared the steps for your edit.");
}
