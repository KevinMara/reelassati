import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { WorkspaceDocument } from "@contracts/workspace";
import { useAuth } from "@/hooks/useAuth";
import {
  acknowledgeAdjustments, AdjustmentAcknowledgement, AdjustmentContext, type Adjustment,
} from "@/lib/adjustment-drafts";

// Keep unfinished work across SPA routes, including Home -> browser Back.
// Scope it to the signed-in session and never write drafts to browser storage.
export function AdjustmentProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  return <AdjustmentSession key={user?.email.toLowerCase()}>{children}</AdjustmentSession>;
}

function AdjustmentSession({ children }: { children: ReactNode }) {
  const state = useState<Adjustment[]>([]);
  const [rows, update] = state;
  const acknowledge = useCallback((owner: string, brand: string, saved: WorkspaceDocument) => {
    update(previous => acknowledgeAdjustments(previous, owner, brand, saved));
  }, [update]);
  const pending = rows.length > 0;
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
  return (
    <AdjustmentAcknowledgement.Provider value={acknowledge}>
      <AdjustmentContext.Provider value={state}>{children}</AdjustmentContext.Provider>
    </AdjustmentAcknowledgement.Provider>
  );
}
