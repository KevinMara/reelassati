import { useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useUiText } from "@/lib/i18n/ui";
import {
  supportingShotTotals,
  type SupportingShot,
} from "@/lib/autonomous-credit-estimate";

export interface MediaSelection {
  selected: ReadonlySet<string>;
  acceptedCredits: number;
}
interface Offer {
  shots: readonly SupportingShot[];
  preparationPaid?: number;
  finish: (choice?: MediaSelection) => void;
}

/** One foreground build owns the offer. Changing owner, leaving the project,
 * pressing Stop or unmounting aborts the same controller as the planner. */
export function useSupportingMediaChoice() {
  const [offer, show] = useState<Offer>();
  function choose(
    shots: readonly SupportingShot[],
    preparationPaid: number | undefined,
    signal: AbortSignal
  ) {
    signal.throwIfAborted();
    return new Promise<MediaSelection | undefined>(resolve => {
      let handled = false;
      const abort = () => finish();
      const finish = (choice?: MediaSelection) => {
        if (handled) return;
        handled = true;
        signal.removeEventListener("abort", abort);
        show(active => (active?.finish === finish ? undefined : active));
        resolve(signal.aborted ? undefined : choice);
      };
      signal.addEventListener("abort", abort, { once: true });
      show({ shots, preparationPaid, finish });
    });
  }
  return {
    choose,
    dialog: offer ? <SupportingMediaChoice {...offer} /> : null,
  };
}

export function SupportingMediaChoice({
  shots,
  preparationPaid,
  finish,
}: Offer) {
  const ui = useUiText();
  const list = useRef<HTMLDivElement>(null);
  // A quoted range leaves optional purchases undecided. Only the person
  // paying selects them, including when a new build resumes an old plan.
  const [selected, setSelected] = useState(
    () => new Set(shots.filter(s => !s.optional).map(s => s.id))
  );
  const { maximum: acceptedCredits } = supportingShotTotals(
    shots.filter(s => selected.has(s.id))
  );
  return (
    <Dialog
      open
      onOpenChange={open => {
        if (!open) finish();
      }}
    >
      <DialogContent
        className="gap-3 max-h-[92dvh] grid-rows-[auto_auto_minmax(4rem,1fr)_auto]"
        onOpenAutoFocus={event => {
          event.preventDefault();
          list.current?.focus();
        }}
      >
        <DialogTitle className="pe-8">{ui("Generate media")}</DialogTitle>
        <DialogDescription>
          {preparationPaid === undefined
            ? ui("Credit total unavailable")
            : `${ui("Credits used")} · ${preparationPaid}`}
          <span className="block mt-1 text-foreground">
            {ui("The selected media costs extra.")}
          </span>
        </DialogDescription>
        <div
          ref={list}
          className="min-w-0 overflow-y-auto overscroll-contain divide-y divide-border outline-none"
          tabIndex={-1}
          role="group"
          aria-label={ui("Supporting shots")}
        >
          {shots.map(shot => (
            <div
              key={shot.id}
              className="grid gap-1 py-3 pe-1 [overflow-wrap:anywhere]"
            >
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 shrink-0 size-4 accent-primary"
                  checked={selected.has(shot.id)}
                  disabled={!shot.optional}
                  onChange={event => {
                    const on = event.target.checked;
                    setSelected(current => {
                      const next = new Set(current);
                      if (on) next.add(shot.id);
                      else next.delete(shot.id);
                      return next;
                    });
                  }}
                />
                <span className="min-w-0 grow">
                  <bdi className="block text-sm font-medium">
                    {shot.label || shot.prompt}
                  </bdi>
                  <span className="text-muted-foreground">
                    {ui(shot.optional ? "Optional shot" : "Required shot")} ·{" "}
                    {shot.kind === "video"
                      ? ui("Video") + " 720p · 5 s"
                      : ui("Image") + " 1K"}
                  </span>
                </span>
                <span className="shrink-0 text-end tabular-nums font-medium max-w-[40%]">
                  {shot.cost} {ui("credits")}
                </span>
              </label>
              {shot.label && shot.prompt !== shot.label && (
                <p className="ps-6 text-xs text-muted-foreground" dir="auto">
                  {shot.prompt}
                </p>
              )}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap-reverse items-center justify-end gap-2">
          <button
            type="button"
            className="rounded-lg border border-border px-3 py-2.5 text-sm"
            onClick={() => finish()}
          >
            {ui("Cancel")}
          </button>
          <button
            type="button"
            className="ai-magic rounded-lg px-4 py-2.5 text-sm font-medium [overflow-wrap:anywhere]"
            onClick={() => finish({ selected, acceptedCredits })}
          >
            <span aria-live="polite">
              {ui(acceptedCredits ? "Generate media" : "Build my edit")} ·{" "}
              {acceptedCredits} {ui("credits")}
            </span>
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
