import { useRef } from "react";
import type { EditProject } from "@contracts/workspace";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { matchesAdjustment, type Adjustment } from "@/lib/adjustment-drafts";
import { useUiText } from "@/lib/i18n/ui";

export function AdjustmentReview({ rows, project, close, review, discard }: {
  rows: Adjustment[];
  project: EditProject;
  close: () => void;
  review: (row: Adjustment) => void;
  discard: (row: Adjustment) => void;
}) {
  const ui = useUiText();
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog open onOpenChange={open => { if (!open) close(); }}>
      <DialogContent
        className="max-h-[85vh] grid-cols-1 overflow-y-auto break-words sm:max-w-md"
        onOpenAutoFocus={() => {
          // Multiple editor controls can open this dialog without a DialogTrigger.
          const active = document.activeElement;
          opener.current = active instanceof HTMLElement ? active : null;
        }}
        onCloseAutoFocus={event => {
          if (document.activeElement !== document.body || !opener.current?.isConnected) return;
          event.preventDefault();
          opener.current.focus({ preventScroll: true });
        }}
      >
        <DialogTitle className="pr-8">{ui("Review pending changes")} ({rows.length})</DialogTitle>
        <DialogDescription>
          {ui("Open each draft to apply your changes, or discard it to keep the saved version.")}
        </DialogDescription>
        {rows.map(row => {
          const stale = !matchesAdjustment(row, project);
          const title = row.kind === "clip"
            ? row.base.start.toFixed(2) + "s · " + row.draft.label
            : row.kind === "lines" ? ui("Editable transcript") : ui("Customize captions");
          return (
            <div key={row.kind === "clip" ? "clip:" + row.base.id : row.kind}
              className="flex flex-wrap items-center gap-2 border-t border-border pt-3 text-sm">
              <span className="min-w-0 basis-full break-words" dir="auto">{title}</span>
              <button type="button" className="rounded-lg bg-primary px-3 py-2 text-primary-foreground"
                disabled={row.kind === "clip" && !project.clips.some(c => c.id === row.base.id)}
                onClick={() => review(row)}>
                {ui("Review")}
              </button>
              <button type="button" className="rounded-lg border border-border px-3 py-2"
                onClick={() => discard(row)}>
                {ui("Delete draft")}
              </button>
              {stale && <p className="w-full text-amber-600">{ui("Your edit changed. Please try again with the current timeline.")}</p>}
            </div>
          );
        })}
      </DialogContent>
    </Dialog>
  );
}
