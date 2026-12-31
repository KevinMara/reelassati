import type { EditorChatReference } from "@contracts/editor-chat";
import type { EditorTaskPresetId } from "@contracts/editor-chat-presets";
import type { EditorChatTimeTarget } from "./editor-chat-target";

export const referenceLimit = "Attach up to 8 references per message. Remove one to make room.";
export const textLimit = "Shorten text references to 16,000 characters each and 40,000 total before sending.";
export const linkHint = "Enter a complete public https:// reference link.";
export const changedTimeline = "Your edit changed. Please try again with the current timeline.";

/** Check the assembled references, including the section JSON. The request
 * parser rejects overflows and saved conversations would clip their contents. */
export function editorReferenceProblem(items: readonly EditorChatReference[], newFiles = 0) {
  if (items.length + newFiles > 8) return referenceLimit;
  let total = 0;
  for (const ref of items) {
    if ("text" in ref) {
      total += ref.text.length;
      if (ref.text.length > 16000 || total > 40000) return textLimit;
      if (!ref.name.trim()) return changedTimeline;
    } else if ("url" in ref) {
      try {
        const url = new URL(ref.url);
        if (url.protocol !== "https:" || url.username || url.password ||
            url.href.length > 2000 || ref.url.length > 2000) return linkHint;
      } catch {
        return linkHint;
      }
    } else if (!ref.assetId.trim() || ref.assetId.length > 160) return changedTimeline;
  }
}

/** Storage and the parser bound the display name to 160 UTF-16 units. Keep
 * the complete section data and attached text, and show the same label here
 * that will be saved. Otherwise the foreground queue sees an altered request. */
export function editorReferenceLabel(ref: EditorChatReference): EditorChatReference {
  if (!("text" in ref)) return ref;
  const label = ref.name.trim();
  const name = label.length > 160
    ? label.slice(0, 159).replace(/[\uD800-\uDBFF]$/, "") + "…"
    : label;
  return ref.name === name ? ref : { ...ref, name };
}

export interface EditorDraft {
  prompt: string;
  references: EditorChatReference[];
  taskPreset?: EditorTaskPresetId;
  executionMode: "plan" | "execute";
  effort: "balanced" | "max";
  timeTarget?: EditorChatTimeTarget;
  /** Undefined follows the live editor. An empty array restores a global draft. */
  clipIds?: string[];
}

export function emptyDraft(previous?: EditorDraft): EditorDraft {
  return {
    prompt: "", references: [],
    executionMode: previous?.executionMode ?? "execute",
    effort: previous?.effort ?? "max",
  };
}

export function draftWithTarget(draft: EditorDraft, clipIds?: string[]): EditorDraft {
  return draft.timeTarget ? draft : { ...draft, clipIds: draft.clipIds ?? clipIds ?? [] };
}

export function hasDraft(draft: EditorDraft) {
  return !!(draft.prompt || draft.references.length || draft.timeTarget || draft.taskPreset || draft.clipIds);
}

export function newComposer(projectId: string) {
  return {
    scope: { projectId },
    draft: emptyDraft(),
    held: [] as EditorDraft[],
    attaching: false,
    error: "",
    hint: "",
  };
}
export type EditorComposer = ReturnType<typeof newComposer>;

/** Never merge a delayed rejection with a newer request for another target. */
export function recoverDraft(current: EditorComposer, failed: EditorDraft, error = ""): EditorComposer {
  const { draft } = current;
  if (hasDraft(draft) || current.attaching ||
      draft.executionMode !== failed.executionMode || draft.effort !== failed.effort)
    return { ...current, held: [...current.held, failed] };
  return { ...current, draft: failed, error, hint: "" };
}
