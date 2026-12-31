import type { Asset, WorkspaceDocument } from "@contracts/workspace";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import type { SourceSpeech } from "@contracts/source-speech";
import { findAnalyzerSourceSpeech } from "@contracts/analyzer-speech";

/** Creating a project is additive. A newer unrelated script or timeline can be
 * kept. Never attach a stale review, measurement or transcript to a replaced
 * recording. A media URL renewal does not replace the source. */
export function currentAnalyzerSource(
  fresh: WorkspaceDocument,
  source: Asset,
  report: SavedAnalyzerReport | undefined,
  recordId: string | undefined,
  handoff?: { platform: string; speech?: SourceSpeech }
): Asset | undefined {
  const sources = fresh.assets.filter(item => item.id === source.id);
  const asset = sources[0];
  if (sources.length !== 1 || asset.kind !== "video" || asset.status !== "ready" ||
      !asset.duration || asset.duration !== source.duration ||
      asset.contentType !== source.contentType || asset.size !== source.size ||
      asset.width !== source.width || asset.height !== source.height) return;
  if (!handoff) return asset;
  if (!recordId || report?.result.provenance.recordId !== recordId ||
      source.name !== asset.name || report.platform !== handoff.platform ||
      report.assetId !== source.id) return;
  const reports = fresh.analyzerReports?.filter(entry =>
    entry.assetId === source.id && entry.platform === handoff.platform);
  if (reports?.length !== 1 || reports[0].result.provenance.recordId !== recordId ||
      JSON.stringify(reports[0]) !== JSON.stringify(report)) return;
  const speech = findAnalyzerSourceSpeech(asset, fresh.projects, reports[0].sourceSpeech);
  if (JSON.stringify(speech) !== JSON.stringify(handoff.speech)) return;
  return asset;
}
