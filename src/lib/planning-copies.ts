import type { Asset, EditProject } from "@contracts/workspace";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import type { UploadRequestScope } from "./platform-api";
import { ANALYSIS_PROXY_BYTES } from "./analysis-proxy";
import { TIMELINE_MEDIA_LIMITS } from "./timeline-media";

export type PlanningCopy = (asset: Asset) => Blob | undefined;
type Destination = Pick<UploadRequestScope, "ownerEmail" | "brandId"> & {
  projectId: string;
};
type Scope = Destination & Pick<UploadRequestScope, "ownerId">;

function identity(a: Asset) {
  // A renewed signed URL or a Library rename leaves the upload unchanged.
  return JSON.stringify([
    a.id,
    a.createdAt,
    a.size,
    a.kind,
    a.contentType,
    a.duration,
    a.width,
    a.height,
  ]);
}

/** Recheck the real timeline after slow local work. Transcripts and renewed
 * links may change during preparation without altering the pictures. */
export function copyInputsCurrent(
  before: EditProject,
  assets: Asset[],
  after: EditProject | undefined,
  current: Asset[]
) {
  if (!after || after.id !== before.id) return false;
  const layout = (p: EditProject) =>
    JSON.stringify([p.duration, p.aspectRatio, p.trackSettings, p.clips]);
  if (layout(before) !== layout(after)) return false;
  const ids = new Set(before.clips.map(c => c.assetId).filter(Boolean));
  const fresh = new Map(current.map(asset => [asset.id, asset]));
  return assets
    .filter(a => ids.has(a.id) && a.kind === "video")
    .every(a => {
      const updated = fresh.get(a.id);
      return updated?.status === "ready" && identity(a) === identity(updated);
    });
}

/** Component-local, never persisted. Only the analysis path that has checked
 * every frame, timing and decode may supply a copy. Nothing here starts a job. */
export function createPlanningCopies() {
  const copies = new Map<
    string,
    {
      identity: string;
      scope: Scope;
      blob: Blob;
      expires: number;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  const remove = (id: string) => {
    const row = copies.get(id);
    if (row) clearTimeout(row.timer);
    copies.delete(id);
  };
  function available(asset: Asset, scope: Destination) {
    const row = copies.get(asset.id);
    return row &&
      row.expires > Date.now() &&
      asset.status === "ready" &&
      row.scope.ownerEmail === scope.ownerEmail &&
      row.scope.brandId === scope.brandId &&
      row.scope.projectId === scope.projectId &&
      row.identity === identity(asset)
      ? row
      : undefined;
  }
  return {
    remember(
      asset: Asset,
      scope: Scope,
      blob: Blob,
      duration: number,
      forPlanning = false
    ) {
      if (
        asset.kind !== "video" ||
        asset.status !== "ready" ||
        !asset.createdAt ||
        !Number.isSafeInteger(asset.size) ||
        asset.size <=
          (forPlanning
            ? MAX_AI_MEDIA_BYTES
            : TIMELINE_MEDIA_LIMITS.videoBytes) ||
        !asset.duration ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        Math.abs(asset.duration - duration) > 0.15 ||
        blob.type !== "video/mp4" ||
        !blob.size ||
        blob.size > ANALYSIS_PROXY_BYTES
      )
        return;
      remove(asset.id);
      // One analysis-copy budget across the project, even for many inputs.
      let used = blob.size;
      for (const row of copies.values()) used += row.blob.size;
      for (const [id, row] of copies) {
        if (used <= ANALYSIS_PROXY_BYTES && copies.size < 18) break;
        used -= row.blob.size;
        remove(id);
      }
      const lifetime = 10 * 60 * 1000;
      copies.set(asset.id, {
        identity: identity(asset),
        scope: { ...scope },
        blob,
        expires: Date.now() + lifetime,
        timer: setTimeout(() => remove(asset.id), lifetime),
      });
    },
    // UI eligibility alone can never authorize a read.
    has(asset: Asset, scope: Destination) {
      return Boolean(available(asset, scope));
    },
    reader(scope: Scope, pinForRetry = false): PlanningCopy {
      // Only a Build already requested by the user may outlive the retry
      // window. Hold references for that call, without extending cache life.
      const active = pinForRetry
        ? new Map(
            [...copies].filter(
              ([, row]) =>
                row.expires > Date.now() &&
                row.scope.ownerId === scope.ownerId &&
                row.scope.ownerEmail === scope.ownerEmail &&
                row.scope.brandId === scope.brandId &&
                row.scope.projectId === scope.projectId
            )
          )
        : undefined;
      return asset => {
        if (active) {
          const row = active.get(asset.id);
          return row &&
            asset.status === "ready" &&
            row.identity === identity(asset)
            ? row.blob
            : undefined;
        }
        const row = available(asset, scope);
        return row && row.scope.ownerId === scope.ownerId
          ? row.blob
          : undefined;
      };
    },
    clear() {
      for (const id of copies.keys()) remove(id);
    },
  };
}
