import { v4 as createUuid } from "uuid";
import {
  acceptsAnalysisCheckpoint,
  layoutCheckpoint,
  type AnalysisCheckpoint,
} from "@contracts/analyzer-checkpoint";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import type { ReviewScope } from "@contracts/source-analysis";
import type { Asset, EditProject } from "@contracts/workspace";
import { ChangedAnalysisSource, savedSubmission } from "./register-analysis";
import { findSavedAutonomousReview } from "./autonomous-preparation";

type Session = Parameters<typeof savedSubmission>[0];
type Confirmation = {
  filedAnalysis?: string;
  provenance: { recordId: string };
};

/** One authorized source review. Reconcile only the exact submission in the
 * authenticated workspace, even if its response was lost. Never synthesize a
 * credit receipt, fall back to the latest report or repeat a provider call. */
export async function fileAutonomousReview(input: {
  session: Session;
  scope: ReviewScope;
  asset: Asset;
  platform: EditProject["platform"];
  specialist: boolean;
  language: string;
  reports?: SavedAnalyzerReport[];
  submit: (target: AnalysisCheckpoint) => Promise<Confirmation>;
}) {
  const { session, scope, asset, platform, specialist, language, reports } =
    input;
  const previous = reports?.find(
    row => row.assetId === asset.id && row.platform === platform
  )?.result.provenance.recordId;
  const target = layoutCheckpoint(
    asset,
    platform,
    previous,
    createUuid(),
    scope,
    language,
    specialist
  );
  if (
    !acceptsAnalysisCheckpoint(
      target,
      { assets: [asset], analyzerReports: reports },
      asset.id,
      platform
    )
  )
    throw new ChangedAnalysisSource();
  const attempt = {
    source: { asset, platform, previous },
    submission: target.submission,
  };
  session.signal.throwIfAborted();
  let confirmed: Confirmation | undefined;
  let failure: unknown;
  try {
    confirmed = await input.submit(target);
  } catch (error) {
    failure = error;
  }
  session.signal.throwIfAborted();
  // Refresh after success too. Filing advances the server revision and a
  // second client-side save could overwrite a later decision or pay twice.
  const report = await savedSubmission(session, attempt).catch(error => {
    throw failure ?? error;
  });
  if (!report) throw failure ?? new ChangedAnalysisSource();
  if (
    (confirmed &&
      (confirmed.filedAnalysis !== target.submission ||
        confirmed.provenance.recordId !== report.result.provenance.recordId)) ||
    report.creditsUsed !== target.acceptedCredits
  )
    throw new ChangedAnalysisSource();
  const review = findSavedAutonomousReview(
    asset,
    platform,
    [report],
    true,
    language,
    scope
  );
  if (!review?.sourceAnalysis) throw new ChangedAnalysisSource();
  return { review, report };
}
