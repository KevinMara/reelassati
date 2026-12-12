import { PlatformApiError } from "@/lib/platform-api";
import { STORED_WORKSPACE_UNREADABLE } from "@/lib/workspace-load";

export const workspaceLoadMessages = {
  session: "Sign in again to return to this page.",
  unreadable: STORED_WORKSPACE_UNREADABLE,
  offline: "Check your connection and try again.",
  access: "This workspace is unavailable to this account.",
  scope: "Your account or brand changed. Reopen the intended workspace.",
  busy: "Too many requests. Wait a moment and try again.",
  server: "A server error occurred. Try again in a moment.",
  unknown: "Editing is paused to protect your saved work.",
} as const;

export type WorkspaceLoadIssue = keyof typeof workspaceLoadMessages;

/** Store only a known cause. Neither server details nor browser errors are UI copy. */
export function workspaceLoadIssue(cause: unknown): WorkspaceLoadIssue {
  if (cause instanceof PlatformApiError) {
    if (cause.status === 401) return "session";
    if (cause.status === 403 || cause.status === 404) return "access";
    if (cause.status === 409) return "scope";
    if (cause.status === 429) return "busy";
    if (cause.status === 0 || cause.status === 408) return "offline";
    if (cause.message === STORED_WORKSPACE_UNREADABLE) return "unreadable";
    if (cause.status >= 500) return "server";
  }
  return cause instanceof TypeError ? "offline" : "unknown";
}
