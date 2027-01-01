import type { Asset, EditProject, WorkspaceDocument } from "@contracts/workspace";
import type { AnalyzerOptimization, SavedAnalyzerReport } from "@contracts/analyzer-report";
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
      asset.createdAt !== source.createdAt ||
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

/** A matching decision can have several cuts. Never infer which one to open
 * from project order, title, source alone or the most recent save time. */
export function linkedAnalyzerProjects(
  projects: readonly EditProject[],
  asset: Asset,
  platform: string,
  request: AnalyzerOptimization,
  speech?: SourceSpeech
) {
  if (!request.reportRecordId || !request.brief.trim() || asset.status !== "ready" ||
      !asset.duration || request.assetId !== asset.id || asset.duration !== request.sourceDuration)
    return [];
  const ids = new Set<string>();
  const duplicates = new Set<string>();
  for (const project of projects) {
    if (ids.has(project.id)) duplicates.add(project.id);
    ids.add(project.id);
  }
  return projects.filter(project => {
    const saved = project.analyzerOptimization;
    return saved?.version === 1 && Boolean(project.id) && !duplicates.has(project.id) &&
      project.platform === platform && saved.assetId === request.assetId &&
      saved.sourceDuration === request.sourceDuration && saved.brief === request.brief &&
      (saved.reportRecordId ?? saved.selection?.recordId ?? saved.experiment?.recordId) === request.reportRecordId &&
      JSON.stringify(saved.selection) === JSON.stringify(request.selection) &&
      JSON.stringify(saved.experiment) === JSON.stringify(request.experiment) &&
      project.clips.some(c => c.track === "video" && c.assetId === asset.id) &&
      JSON.stringify(findAnalyzerSourceSpeech(asset, [project])) === JSON.stringify(speech);
  });
}
