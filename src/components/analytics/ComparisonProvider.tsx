import { useLayoutEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import {
  ComparisonSession,
  createComparisonSession,
} from "./comparison-handoff";

export function ComparisonProvider({ children }: { children: ReactNode }) {
  const [session] = useState(createComparisonSession);
  const location = useLocation();
  useLayoutEffect(() => session.visit(location), [session, location]);
  return (
    <ComparisonSession.Provider value={session}>
      {children}
    </ComparisonSession.Provider>
  );
}
