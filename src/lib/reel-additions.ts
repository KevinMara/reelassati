import type { EditorChatMessage, EditorChatRequest } from "@contracts/editor-chat";

/** In-memory intent only. A reload never schedules or resumes model work. */
export interface ReelAddition {
  id: string;
  parentId?: string;
  original?: string;
}

// Storage can change property order. Keep the submitted values, including
// reference order and ranges, fixed for the lifetime of the foreground queue.
export function reelAdditionKey(request: EditorChatRequest) {
  return JSON.stringify(request, (_field, value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    const record = value as Record<string, unknown>;
    return Object.fromEntries(Object.keys(record).sort().map(key => [key, record[key]]));
  });
}

/** Continuing a saved addition can consume it while its parent still awaits
 * approval. The foreground queue alone is never permission to plan again. */
export function unstartedReelAddition(
  messages: readonly EditorChatMessage[],
  id: string,
  projectId: string,
  original: string | undefined
) {
  const row = messages.find(message => message.id === `${id}-reel`);
  const request = row?.request;
  if (row?.role !== "assistant" || row.status !== "stopped" || row.plan ||
      !row.pendingAddition || row.planningAttempted !== false ||
      row.requestId !== id || request?.requestId !== id || request.projectId !== projectId)
    return;
  const input = messages.find(message => message.id === id);
  if (input?.role !== "user" || input.requestId !== id || !input.request ||
      input.text !== request.prompt || reelAdditionKey(input.request) !== original ||
      reelAdditionKey(request) !== original) return;
  return request;
}

export function nextReelAddition(
  queue: ReelAddition[],
  messages: EditorChatMessage[]
) {
  const next = queue[0];
  if (!next) return;
  const parent = messages.find(message => message.id === next.parentId);
  if (
    parent &&
    ["failed", "stopped", "partial"].includes(parent.status ?? "")
  ) {
    queue.splice(0); // The saved request remains available for an explicit resume.
    return;
  }
  if (parent && ["planning", "running", "ready"].includes(parent.status ?? ""))
    return;
  return queue.shift();
}
