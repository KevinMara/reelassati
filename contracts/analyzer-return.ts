import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { SavedAnalyzerReport } from "./analyzer-report";
import { analyzerSelection } from "./analyzer-selection";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { VideoInsight } from "./video-analysis";
import type { Asset, EditProject, WorkspaceDocument } from "./workspace";

type Scope = { ownerEmail: string; brandId: string };
type Workspace = Pick<WorkspaceDocument, "assets" | "analyzerReports">;
type Window = { id: string; start: number; end: number };
type Origin = {
  sourceId: string;
  sourceKey: string;
  platform: string;
  moments: Window[];
};
export type AnalyzerReturn = Origin & { sha256: string; key: string };
export type AnalyzerInput = { sha256: string; key: string };

const fingerprint = (values: unknown[]) => bytesToHex(sha256(utf8ToBytes(JSON.stringify(values))));
const isDigest = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const seconds = (value: number | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

// The direct analysis and the renderer each read their actual input. Bind
// their measurements to one workspace and report without copying the owner
// into the report. These are comparison hints, never authorization or billing.
export function analyzerInput(
  scope: Scope, asset: Pick<Asset, "id" | "size" | "contentType" | "duration">,
  platform: string, recordId: string, digest: string
): AnalyzerInput {
  return {
    sha256: digest,
    key: fingerprint([scope.ownerEmail.toLowerCase(), scope.brandId, asset.id,
      asset.size, asset.contentType, asset.duration, platform, recordId, digest]),
  };
}

export function directAnalyzerDigest(bytes: ArrayBuffer) {
  // A view over the same bounded direct input. No second movie allocation.
  try { return bytesToHex(sha256(new Uint8Array(bytes))); } catch { return; }
}

function review(workspace: Workspace, scope: Scope, id: string, platform: string) {
  const sources = workspace.assets.filter(a => a.id === id);
  const reports = workspace.analyzerReports?.filter(r => r.assetId === id && r.platform === platform);
  const asset = sources.length === 1 ? sources[0] : undefined;
  const report = reports?.length === 1 ? reports[0] : undefined;
  const media = report?.result?.directInput;
  if (!scope.ownerEmail || !scope.brandId || !asset || asset.kind !== "video" ||
      asset.status !== "ready" || !seconds(asset.duration) || !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 || !report || report.duration !== asset.duration ||
      report.result.coverage?.input !== "full-duration-original" ||
      report.result.coverage.durationSeconds !== asset.duration ||
      report.result.provenance?.operation !== "video-analysis" ||
      !report.result.provenance.recordId || !isDigest(media?.sha256) ||
      media.key !== analyzerInput(scope, asset, platform, report.result.provenance.recordId, media.sha256).key) return;
  return { report, media };
}

function actionKey(report: SavedAnalyzerReport, id: string) {
  const rows = report.result.recommendations?.filter(row => row.id === id);
  const row = rows?.length === 1 ? rows[0] : undefined;
  if (!row || !Number.isFinite(row.start) || row.start < 0 ||
      !seconds(row.end) || row.start >= row.end || row.end > report.duration) return;
  return fingerprint([id, row.start, row.end, row.label, row.action]);
}

/** Capture the mapping used by this render, before any subsequent project
 * edits. A selected suggestion does not prove that the edit was made. */
export function selectedAnalyzerMoments(project: EditProject, workspace: Workspace, scope: Scope) {
  const handoff = project.analyzerOptimization;
  if (!handoff?.selection) return;
  try {
    const selection = analyzerSelection(project, handoff.brief, workspace);
    if (!selection || selection.windows.length > 10) return;
    const original = review(workspace, scope, handoff.assetId, project.platform);
    if (!original) return;
    const pictures = effectiveTimelineClips(project).filter(c =>
      !c.hidden && c.track !== "audio" && c.track !== "captions" && !c.graphic);
    const moments: Window[] = [];
    for (const window of selection.windows) {
      // A repeated shot, a disappearing source or two overlapping pictures
      // cannot identify which footage the viewer actually saw.
      const visible = pictures.filter(c => c.start < window.end && c.start + c.duration > window.start);
      if (visible.length !== 1 || visible[0].id !== window.clipId) return;
      const id = actionKey(original.report, window.actionId);
      if (!id) return;
      moments.push({ id, start: window.start, end: window.end });
    }
    return {
      sourceId: handoff.assetId, sourceDigest: original.media.sha256,
      sourceKey: original.media.key, platform: project.platform, moments,
    };
  } catch {
    // Invalid or legacy selections must not block an ordinary export.
    return;
  }
}

type Prepared = NonNullable<ReturnType<typeof selectedAnalyzerMoments>>;

function bind(asset: Asset, origin: Origin, digest: string): AnalyzerReturn | undefined {
  if (asset.kind !== "video" || !asset.timelineExport || !asset.projectId ||
      !seconds(asset.duration) || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
      typeof origin.sourceId !== "string" || !/^[\w.-]{1,160}$/.test(origin.sourceId) ||
      origin.sourceId === asset.id || !isDigest(origin.sourceKey) || !isDigest(digest) ||
      !["tiktok", "instagram", "youtube"].includes(origin.platform) ||
      !Array.isArray(origin.moments) || !origin.moments.length || origin.moments.length > 10) return;
  const moments: Window[] = [];
  for (const row of origin.moments) {
    if (!isDigest(row?.id) || !Number.isFinite(row.start) || row.start < 0 ||
        !seconds(row.end) || row.end <= row.start || row.end > asset.duration ||
        moments.some(m => m.id === row.id)) return;
    moments.push({ id: row.id, start: row.start, end: row.end });
  }
  const link = { sourceId: origin.sourceId, sourceKey: origin.sourceKey,
    platform: origin.platform, moments, sha256: digest };
  return { ...link, key: fingerprint([asset.id, asset.projectId, asset.size,
    asset.duration, asset.contentType, link]) };
}

export function linkAnalyzerExport(
  asset: Asset, selected: Prepared | undefined, sourceDigest: string | undefined,
  file: { size: number; type: string }, exportDigest: string | undefined
) {
  if (!selected || !exportDigest || selected.sourceDigest !== sourceDigest ||
      asset.size !== file.size || asset.contentType !== file.type) return asset;
  const analyzerReturn = bind(asset, selected, exportDigest);
  return analyzerReturn ? { ...asset, analyzerReturn } : asset;
}

/** Never infer the return link from filename, duration or today's timeline. */
export function savedAnalyzerReturn(
  asset: Asset, saved: AnalyzerReturn | undefined, workspace: Workspace, scope: Scope
) {
  if (!saved) return;
  const link = bind(asset, saved, saved.sha256);
  if (!link || link.key !== saved.key) return;
  const original = review(workspace, scope, link.sourceId, link.platform);
  if (!original || original.media.key !== link.sourceKey) return;
  const actions = original.report.result.recommendations;
  if (!actions || link.moments.some(m => !actions.some(row =>
    actionKey(original.report, row.id) === m.id))) return;
  return link;
}

function sections(rows: VideoInsight[], start: number, end: number) {
  const observed = rows.filter(r => r.start < end && r.end > start);
  let covered = start;
  for (const row of observed) {
    if (row.start > covered || row.end <= covered) return;
    covered = row.end;
  }
  if (covered >= end) return observed;
}

export function compareAnalyzerMoments(
  asset: Asset, platform: string, displayedRecordId: string,
  workspace: Workspace, scope: Scope
) {
  const link = savedAnalyzerReturn(asset, asset.analyzerReturn, workspace, scope);
  if (!link || link.platform !== platform) return;
  const before = review(workspace, scope, link.sourceId, platform)?.report;
  const after = review(workspace, scope, asset.id, platform);
  if (!before || !after || after.media.sha256 !== link.sha256 ||
      after.report.result.provenance.recordId !== displayedRecordId ||
      before.result.provenance.recordId === displayedRecordId) return;
  const comparisons = [];
  for (const moment of link.moments) {
    const action = before.result.recommendations?.find(r => actionKey(before, r.id) === moment.id);
    if (!action) return;
    const original = sections(before.result.insights, action.start, action.end);
    const revised = sections(after.report.result.insights, moment.start, moment.end);
    if (!original || !revised) return;
    comparisons.push({ action, moment, original, revised });
  }
  return comparisons;
}
