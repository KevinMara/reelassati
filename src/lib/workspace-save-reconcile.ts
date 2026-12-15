import type { WorkspaceDocument } from "@contracts/workspace";

/** Only the save that owns the latest local mutation may replace its body. */
export function reconcileAcknowledgedWorkspace(
  current: WorkspaceDocument,
  acknowledged: WorkspaceDocument,
  savingMutation: number,
  latestMutation: number
): WorkspaceDocument {
  if (savingMutation === latestMutation) return acknowledged;
  // Server revisions acknowledge persistence, not the ordering of local edits.
  // Several optimistic bodies can legitimately have the same revision number.
  return {
    ...current,
    revision: Math.max(current.revision, acknowledged.revision),
  };
}


/** The retry button restamps only the optimistic timestamp and revision.
 * A new edit, rollback, undo or refreshed object must still be written. */
export function samePendingSnapshot(
  next: WorkspaceDocument, pending: WorkspaceDocument
) {
  const keys = new Set([...Object.keys(next), ...Object.keys(pending)]);
  for (const key of keys) {
    if (key === "revision" || key === "updatedAt") continue;
    const field = key as keyof WorkspaceDocument;
    if (next[field] !== pending[field]) return false;
  }
  return true;
}
