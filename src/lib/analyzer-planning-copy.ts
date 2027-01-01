import type { Asset } from "@contracts/workspace";
import type { UploadRequestScope } from "./platform-api";
import { createPlanningCopies } from "./planning-copies";

type Scope = UploadRequestScope & { projectId: string };
type Copies = ReturnType<typeof createPlanningCopies>;
let pending: { copies: Copies; recordId: string; projectId: string } | undefined;

/** Hand off one short-lived copy after the user creates this specific edit.
 * The copy stays in memory. Moving it never extends its original expiry. */
export function createAnalyzerCopies() {
  let copies = createPlanningCopies();
  return {
    stage(asset: Asset, scope: UploadRequestScope, recordId: string, file: Blob, duration: number) {
      copies.clear();
      if (recordId) copies.remember(asset, { ...scope, projectId: recordId }, file, duration, true);
    },
    handOff(asset: Asset, scope: Scope, recordId: string) {
      if (!recordId || !scope.projectId ||
          !copies.reader({ ...scope, projectId: recordId })(asset)) return;
      pending?.copies.clear();
      pending = { copies, recordId, projectId: scope.projectId };
      copies = createPlanningCopies();
    },
    clear() {
      copies.clear();
    },
  };
}

/** Called only for an authorized planning target after the revision check.
 * Both the browser and the Worker still check the report and exact bytes. */
export function takeAnalyzerCopy(asset: Asset, scope: Scope, recordId: string) {
  if (!pending || pending.recordId !== recordId || pending.projectId !== scope.projectId) return;
  const file = pending.copies.reader({ ...scope, projectId: recordId })(asset);
  if (!file) return;
  pending.copies.clear();
  pending = undefined;
  return file;
}
