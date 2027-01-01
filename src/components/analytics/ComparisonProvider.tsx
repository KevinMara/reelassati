import { useLayoutEffect, useState, type ReactNode } from "react";
import { createLocalEditComparison, LocalEdits } from "@/lib/local-edit-comparison";
import { useLocation } from "react-router-dom";
import {
  ComparisonSession,
  createComparisonSession,
} from "./comparison-handoff";

export function ComparisonProvider({ children }: { children: ReactNode }) {
  const [session] = useState(createComparisonSession);
  const [edits] = useState(createLocalEditComparison);
  useLayoutEffect(() => () => edits.clear(), [edits]);
  const location = useLocation();
  useLayoutEffect(() => session.visit(location), [session, location]);
  return (
    <ComparisonSession.Provider value={session}>
      <LocalEdits.Provider value={edits}>{children}</LocalEdits.Provider>
    </ComparisonSession.Provider>
  );
}
