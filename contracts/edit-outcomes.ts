import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { normalizeAudienceResponse } from "./analyzer-report";
import { analyzerInput } from "./analyzer-return";
import { exportRevision } from "./export-review";
import { editSourceAssetIds } from "./media-attribution";
import {
  editApprovalKey,
  type Asset,
  type EditProject,
  type Platform,
  type ScheduledPost,
  type WorkspaceDocument,
} from "./workspace";
import type { SocialAnalyticsResponse } from "./social-analytics";

/** A decision is explicit. Auto-application, rendering, publishing and views
 * are separate facts. Nothing here is an authorization to train or transmit. */
export type EditVerdict = "unrated" | "keep" | "corrected" | "redo" | "reject";
export type EditScope = Readonly<{
  ownerId: string;
  ownerEmail: string;
  brandId: string;
}>;
export type EditDelivery = Readonly<{ sha: string; asset?: string }>;
export type EditVersion = Readonly<{
  project: string;
  sources: string;
  version: string;
  platform: Platform;
  seconds: number;
  verdict: EditVerdict;
  active: number;
  rejected: number;
  undone: number;
  hasStyle: boolean;
  delivery?: EditDelivery;
}>;
const key = (values: unknown[]) =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(values))));
export const scopedEdit = (scope: EditScope, projectId: string) =>
  key([
    scope.ownerId,
    scope.ownerEmail.toLowerCase(),
    scope.brandId,
    projectId,
  ]);
export const scopedMedia = (scope: EditScope, asset: Asset) =>
  key([
    scope.ownerId,
    scope.ownerEmail.toLowerCase(),
    scope.brandId,
    asset.projectId,
    asset.id,
    asset.size,
    asset.contentType,
    asset.duration,
    asset.width,
    asset.height,
    asset.createdAt,
    asset.provenance?.recordId,
  ]);

export function validEditScope(scope: EditScope, workspace: WorkspaceDocument) {
  return Boolean(
    scope.ownerId.trim() &&
    scope.ownerEmail.trim() &&
    scope.brandId.trim() &&
    workspace.profile.email.toLowerCase() === scope.ownerEmail.toLowerCase()
  );
}

export function editVersion(
  scope: EditScope,
  workspace: WorkspaceDocument,
  project: EditProject,
  verdict: EditVerdict
): EditVersion | undefined {
  if (
    !validEditScope(scope, workspace) ||
    !project.id ||
    !Number.isFinite(project.duration) ||
    project.duration <= 0 ||
    !["unrated", "keep", "corrected", "redo", "reject"].includes(verdict)
  )
    return;
  const keys: string[] = [];
  const footage: string[] = [];
  for (const id of editSourceAssetIds(project)) {
    const assets = workspace.assets.filter(a => a.id === id);
    if (assets.length !== 1 || assets[0].status !== "ready") return;
    const asset = assets[0],
      media = scopedMedia(scope, asset);
    keys.push(media);
    if (asset.kind === "video") footage.push(media);
  }
  if (!footage.length) return;
  const hidden = new Set(project.undoneAutoEditKeys ?? []);
  const operations = new Map<string, string>();
  for (const action of project.proposedChanges) {
    const id = editApprovalKey(action);
    if (operations.has(id) && operations.get(id) !== action.status) return;
    operations.set(id, action.status);
  }
  let active = 0,
    undone = 0,
    rejected = 0;
  for (const [id, status] of operations) {
    if (status === "accepted") {
      if (hidden.has(id)) undone++;
      else active++;
    } else if (status === "rejected") rejected++;
  }
  return {
    project: scopedEdit(scope, project.id),
    sources: key(footage.sort()),
    version: key([exportRevision(project), keys.sort()]),
    platform: project.platform,
    seconds: project.duration,
    verdict,
    active,
    undone,
    rejected,
    hasStyle: Boolean(project.editStyleTemplate),
  };
}

function published(
  scope: EditScope,
  workspace: WorkspaceDocument,
  version: EditVersion
): { post: ScheduledPost; asset: Asset } | undefined {
  if (!version.delivery?.asset || !validEditScope(scope, workspace)) return;
  const projects = workspace.projects.filter(
    p => scopedEdit(scope, p.id) === version.project
  );
  if (projects.length !== 1) return;
  const linked = workspace.assets.filter(
    a =>
      a.projectId === projects[0].id &&
      a.timelineExport === true &&
      a.status === "ready" &&
      a.kind === "video" &&
      scopedMedia(scope, a) === version.delivery!.asset
  );
  if (linked.length !== 1) return;
  const asset = linked[0];
  if (workspace.assets.filter(a => a.id === asset.id).length !== 1) return;
  const posts = workspace.posts.filter(
    p =>
      p.mediaAssetId === asset.id &&
      p.status === "published" &&
      p.platforms.includes(version.platform)
  );
  const post = posts[0];
  if (
    posts.length !== 1 ||
    post.platforms.length !== 1 ||
    post.accountIds.length !== 1 ||
    !post.providerPostId?.trim() ||
    !post.publishedAt ||
    workspace.posts.filter(p => p.providerPostId === post.providerPostId)
      .length !== 1
  )
    return;
  const accounts = workspace.accounts.filter(a => a.id === post.accountIds[0]);
  if (
    accounts.length !== 1 ||
    accounts[0].status !== "connected" ||
    accounts[0].platform !== version.platform ||
    !accounts[0].providerId
  )
    return;
  return { asset, post };
}
export function hasPublishedEdit(
  scope: EditScope,
  workspace: WorkspaceDocument,
  version: EditVersion
) {
  return Boolean(published(scope, workspace, version));
}

function importedPoint(
  scope: EditScope,
  workspace: WorkspaceDocument,
  version: EditVersion,
  asset: Asset
) {
  const reports = workspace.analyzerReports?.filter(
    r => r.assetId === asset.id && r.platform === version.platform
  );
  if (reports?.length !== 1 || !version.delivery?.asset || !asset.duration)
    return;
  const report = reports[0];
  const direct = report.result?.directInput;
  const record = report.result?.provenance;
  if (
    !direct ||
    record?.operation !== "video-analysis" ||
    !record.recordId ||
    report.duration !== asset.duration ||
    report.audience?.duration !== asset.duration ||
    report.result.coverage?.input !== "full-duration-original" ||
    report.result.coverage.durationSeconds !== asset.duration ||
    direct.sha256 !== version.delivery.sha ||
    analyzerInput(
      scope,
      asset,
      version.platform,
      record.recordId,
      direct.sha256
    ).key !== direct.key
  )
    return;
  const data = normalizeAudienceResponse(
    report.audience,
    asset.id,
    asset.duration
  );
  const point = data?.points.find(p => p.time === 3);
  if (!point || !data) return;
  return { percent: point.retention, sample: data.sampleSize };
}

const count = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;

/** Read the existing, explicitly opened analytics response only. No temporal,
 * filename or title matching. No inferred zero, interpolation or winner. */
export function publishedEditOutcome(
  consent: boolean,
  scope: EditScope,
  workspace: WorkspaceDocument,
  version: EditVersion,
  response: SocialAnalyticsResponse,
  now = Date.now()
) {
  if (
    consent !== true ||
    !response.connected ||
    !response.configured ||
    response.partial ||
    !response.syncedAt ||
    !Number.isFinite(now)
  )
    return;
  const link = published(scope, workspace, version);
  if (!link) return;
  const matches = response.posts.filter(
    item => item.id === link.post.providerPostId
  );
  if (matches.length !== 1) return;
  const item = matches[0];
  const publishedAt = Date.parse(item.publishedAt);
  const recorded = Date.parse(link.post.publishedAt!);
  const assetCreated = Date.parse(link.asset.createdAt);
  const measured = Date.parse(item.updatedAt ?? "");
  const sync = Date.parse(response.syncedAt);
  if (
    item.platform.trim().toLowerCase() !== version.platform ||
    ![assetCreated, publishedAt, recorded, measured, sync].every(
      Number.isFinite
    ) ||
    assetCreated > publishedAt ||
    recorded > now ||
    Math.abs(recorded - publishedAt) > 60_000 ||
    publishedAt > measured ||
    measured > sync ||
    sync > now
  )
    return;
  const reach = count(item.metrics.reach),
    shares = count(item.metrics.shares);
  const imported = importedPoint(scope, workspace, version, link.asset);
  return {
    platform: version.platform,
    ageHours: (measured - publishedAt) / 3_600_000,
    reach,
    shares,
    sharesPerThousand:
      reach !== null && reach > 0 && shares !== null
        ? (1000 * shares) / reach
        : null,
    imported,
  };
}
