import type {
  Asset,
  WorkspaceDocument,
  WorkspaceEvent,
} from "@contracts/workspace";
import {
  checkpointAnalyzerReport,
  type SavedAnalyzerReport,
} from "@contracts/analyzer-report";
import type { useWorkspace } from "@/providers/workspace";
import { AnalyzerSaveConflict } from "./workspace-save-error";

export class ChangedAnalysisSource extends Error {
  constructor() {
    super("The analysis changed. Reopen the saved report.");
  }
}
const stale = () => new ChangedAnalysisSource();
const locked = () => new Error("The workspace review could not be refreshed.");
type Session = Pick<
  ReturnType<typeof useWorkspace>,
  "updateWorkspace" | "refreshProjectList"
> & {
  signal: AbortSignal;
  assertOwner: (current: WorkspaceDocument) => void;
};

function sameRecording(a: Asset, b: Asset) {
  return (
    a.id === b.id &&
    a.kind === "video" &&
    b.kind === "video" &&
    a.status === "ready" &&
    b.status === "ready" &&
    a.size === b.size &&
    a.contentType === b.contentType &&
    a.createdAt === b.createdAt &&
    a.provenance?.recordId === b.provenance?.recordId
  );
}

const sameTiming = (a: Asset, b: Asset) =>
  a.duration === b.duration && a.width === b.width && a.height === b.height;

function singleRecording(current: WorkspaceDocument, measured: Asset) {
  const sources = current.assets.filter(a => a.id === measured.id);
  if (
    sources.length > 1 ||
    (sources.length && !sameRecording(sources[0], measured))
  )
    throw stale();
  return sources[0] as Asset | undefined;
}

function previousRecord(
  current: WorkspaceDocument,
  asset: Asset,
  platform: string
) {
  const found = current.analyzerReports?.filter(
    r => r.assetId === asset.id && r.platform === platform
  );
  if ((found?.length ?? 0) > 1) throw stale();
  return found?.[0]?.result.provenance.recordId;
}

export type AnalysisSource = {
  asset: Asset;
  platform: string;
  previous?: string;
};
export type AnalysisSubmission = { source: AnalysisSource; submission: string };

// A cancel or a dropped response may arrive after the atomic report and
// credit transaction. Only the exact saved submission can prove settlement.
export async function savedSubmission(
  session: Session,
  { source, submission }: AnalysisSubmission
): Promise<SavedAnalyzerReport | undefined> {
  const { signal, assertOwner } = session;
  signal.throwIfAborted();
  const fresh = await session.refreshProjectList(signal, "analyzer-project");
  signal.throwIfAborted();
  if (!fresh) throw locked();
  assertOwner(fresh);
  if (!submission) return;
  const matching = fresh.analyzerReports?.filter(
    r => r.submission === submission
  );
  if (matching?.length !== 1) return;
  const [report] = matching;
  if (
    report.platform !== source.platform ||
    report.assetId !== source.asset.id ||
    report.duration !== source.asset.duration
  )
    return;
  const asset = singleRecording(fresh, source.asset);
  if (
    !asset ||
    !sameTiming(asset, source.asset) ||
    previousRecord(fresh, asset, source.platform) !==
      report.result.provenance.recordId
  )
    throw stale();
  return report;
}

export type CompletedAnalysis = {
  serverFiled?: boolean;
  source: AnalysisSource;
  report: SavedAnalyzerReport;
  activity: WorkspaceEvent;
};

/** Read the acknowledged workspace each side of the paid call. Only replay
 * the isolated write on a definite conflict. Never replay a model request. */
async function register(
  session: Session,
  merge: (current: WorkspaceDocument) => WorkspaceDocument
) {
  const { signal, assertOwner } = session;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    const fresh = await session.refreshProjectList(signal, "analyzer-project");
    signal.throwIfAborted();
    if (!fresh) throw locked();
    assertOwner(fresh);
    const next = merge(fresh);
    if (next === fresh) return fresh;
    try {
      const saved = await session.updateWorkspace(
        current => {
          signal.throwIfAborted();
          assertOwner(current);
          if (current !== fresh) throw locked();
          return next;
        },
        undefined,
        "analysis"
      );
      signal.throwIfAborted();
      assertOwner(saved);
      return saved;
    } catch (error) {
      if (attempt || !(error instanceof AnalyzerSaveConflict)) throw error;
    }
  }
}

/** Estimating an existing recording must not add upload activity, shuffle
 * the Library or undo a concurrent rename, folder move or URL renewal. */
export async function registerAnalysisSource(
  session: Session,
  selected: Asset | null,
  measured: Asset,
  platform: string,
  uploaded: () => WorkspaceEvent
): Promise<AnalysisSource> {
  const saved = await register(session, current => {
    const source = singleRecording(current, measured);
    if (selected && (!source || !sameRecording(selected, measured)))
      throw stale();
    if (!source)
      return {
        ...current,
        assets: [measured, ...current.assets],
        activity: [uploaded(), ...current.activity].slice(0, 100),
      };
    const measuredAlready = sameTiming(source, measured);
    if (selected && measuredAlready) return current;
    if (
      !measuredAlready &&
      (selected
        ? !sameTiming(source, selected)
        : source.duration && source.duration !== measured.duration)
    )
      throw stale();
    const updated = {
      ...source,
      duration: measured.duration,
      width: measured.width,
      height: measured.height,
    };
    // The upload service may already have registered the file on the read.
    // Record the actual import once even when timing needs no correction.
    return {
      ...current,
      assets: current.assets.map(a => (a === source ? updated : a)),
      ...(!selected && {
        activity: [uploaded(), ...current.activity].slice(0, 100),
      }),
    };
  });
  const asset = singleRecording(saved, measured);
  if (!asset || !sameTiming(asset, measured)) throw stale();
  return { asset, platform, previous: previousRecord(saved, asset, platform) };
}

export async function registerAnalysisReport(
  session: Session,
  completed: CompletedAnalysis
) {
  const { source, report, activity } = completed;
  const recordId = report.result.provenance.recordId;
  if (
    !recordId ||
    report.assetId !== source.asset.id ||
    report.platform !== source.platform ||
    report.duration !== source.asset.duration
  )
    throw stale();
  const saved = await register(session, current => {
    const asset = singleRecording(current, source.asset);
    if (!asset || !sameTiming(asset, source.asset)) throw stale();
    const previous = previousRecord(current, asset, source.platform);
    if (previous === recordId) return current;
    if (completed.serverFiled || previous !== source.previous) throw stale();
    return {
      ...current,
      analyzerReports: checkpointAnalyzerReport(
        current.analyzerReports,
        report
      ),
      activity: [activity, ...current.activity].slice(0, 100),
    };
  });
  if (previousRecord(saved, source.asset, source.platform) !== recordId)
    throw stale();
}
