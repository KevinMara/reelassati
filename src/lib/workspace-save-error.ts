/** A confirmed stale write of one newly uploaded export. The file is
 * already in Library and the isolated optimistic change has been undone. */
export class LibraryExportConflict extends Error {
  constructor() {
    super("A newer workspace copy exists.");
  }
}

/** Only a definitively rejected, isolated Analyzer write can be retried. */
export class AnalyzerSaveConflict extends Error {
  constructor() {
    super("A newer workspace copy exists.");
  }
}

export function workspaceSaveError(cause: unknown): string {
  const status =
    typeof cause === "object" && cause !== null && "status" in cause
      ? Number(cause.status)
      : 0;
  if (status === 401) return "Sign in again to save your changes.";
  if (status === 409) return "A newer workspace copy exists.";
  if (status === 413)
    return "The workspace is full. Download a backup before removing unused items.";
  return "Your changes are kept here. Check your connection and retry saving.";
}
