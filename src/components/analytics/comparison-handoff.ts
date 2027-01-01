import {
  createContext,
  useContext,
  useEffect,
  useState,
  type MouseEvent,
} from "react";
import { useLocation, type Location } from "react-router-dom";
import {
  matchesExperiment,
  nextExperiment,
  type ComparisonOutcome,
  type EditorialExperiment,
} from "@contracts/editorial-experiments";

// Only an opaque ticket reaches browser history. The comparison lives for
// one explicit navigation, within this tab and the current signed-in brand.
export function createComparisonSession() {
  let active:
    | {
        ticket: string;
        destination: string;
        outcome: ComparisonOutcome;
        include?: boolean;
        source?: string;
      }
    | undefined;

  const read = (location: Location, source?: string) => {
    if (
      !active ||
      active.ticket !== location.state?.comparisonTicket ||
      active.destination !== location.pathname + location.search ||
      (active.source && active.source !== source)
    )
      return;
    return active.outcome;
  };
  return {
    send(ticket: string, destination: string, outcome?: ComparisonOutcome) {
      active = outcome ? { ticket, destination, outcome } : undefined;
    },
    read,
    // Refreshing Weekly Coach remounts its controls. An opt-out belongs to
    // this ticket only, for as long as the comparison itself remains here.
    included(location: Location) {
      return !read(location) || active?.include !== false;
    },
    setIncluded(location: Location, include: boolean) {
      if (active && read(location)) active.include = include;
    },
    visit(location: Location) {
      if (!read(location, active?.source)) active = undefined;
    },
    bind(location: Location, source: string) {
      if (active && read(location, source)) active.source = source;
    },
    clear() {
      active = undefined;
    },
  };
}

export const ComparisonSession = createContext<ReturnType<
  typeof createComparisonSession
> | null>(null);

export function useComparisonResult(
  test?: EditorialExperiment,
  platform?: string,
  source?: string
) {
  const session = useContext(ComparisonSession);
  const location = useLocation();
  const outcome = session?.read(location, source);
  useEffect(() => {
    if (source && outcome) session?.bind(location, source);
  }, [session, source, outcome, location]);
  return test &&
    outcome &&
    matchesExperiment(outcome, test, platform ?? outcome.platform)
    ? outcome
    : undefined;
}

export function useComparisonLinks() {
  const session = useContext(ComparisonSession);
  // Embedded previews can expose getRandomValues without secure-context UUIDs.
  // Use only an opaque random value in navigation state, never the source data.
  const [ticket] = useState(() =>
    crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-")
  );
  return (to: string, outcome?: ComparisonOutcome) => ({
    to,
    state: outcome ? { comparisonTicket: ticket } : undefined,
    onClick(event: MouseEvent<HTMLAnchorElement>) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      session?.send(
        ticket,
        to,
        outcome && to.endsWith("?experiment=" + nextExperiment(outcome))
          ? outcome
          : undefined
      );
    },
  });
}
