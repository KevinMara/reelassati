import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { v4 as createUuid } from "uuid";
import { needsSupportingGeneration } from "@contracts/auto-media-choice";
import {
  isSupportingVideoJob,
  isSupportingMediaRequest,
  isSupportingImageRequest,
  type EditorChatMessage,
} from "@contracts/editor-chat";
import {
  mergeCreditReceipt,
  readCreditReceipt,
  type CreditReceipt,
} from "@contracts/credit-receipt";
import { SAVED_SHOT_UNAVAILABLE } from "@contracts/editor-errors";
import { assertSupportingMedia } from "@contracts/supporting-media";
import { exportRevision } from "@contracts/export-review";
import type {
  Asset,
  EditOperation,
  EditProject,
  GenerationJob,
} from "@contracts/workspace";
import type { UploadRequestScope } from "./platform-api";

const key = (values: unknown[]) =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(values))));

/** Keep opaque handles only on an explicit unsuccessful Build, not a new edit.
 * Retry may poll a video or read an existing image receipt, never repurchase. */
export function recoverableMediaRequests(retry?: EditorChatMessage) {
  return new Set(
    retry?.role === "assistant" &&
      retry.activity?.kind === "auto-edit" &&
      (retry.status === "failed" || retry.status === "stopped")
      ? retry.activity.supportingMediaRequests
      : undefined
  );
}

/** Match the saved direction and duration. Outer whitespace and numeric
 * formatting disappear on reopen. A disabled range leaves no stored bounds. */
function savedOptions(raw: Record<string, unknown>) {
  const values = { ...raw };
  if (typeof values.style === "string") values.style = values.style.trim();
  for (const bound of ["minimumDuration", "maximumDuration"]) {
    if (values.durationMode === "none") delete values[bound];
    else if (
      values.durationMode === "range" &&
      typeof values[bound] === "string"
    ) {
      const seconds = Number(values[bound]);
      if (Number.isFinite(seconds) && seconds > 0)
        values[bound] = String(seconds);
    }
  }
  return values;
}

/** Bind matching to the same owner, project revision, settings and individual
 * shot. A new plan may assign fresh operation IDs. Distinct visits and copies
 * must never consume the same completed asset by accident. */
export function supportingShotRequests(
  changes: readonly EditOperation[],
  scope: UploadRequestScope,
  project: EditProject,
  options: Record<string, unknown>,
  previous: ReadonlySet<string>,
  kind: "video" | "image" = "video"
) {
  const keys = new Map<string, string>();
  const reused = new Map<string, string>();
  const occurrences = new Map<string, number>();
  const shots = changes.filter(
    op => needsSupportingGeneration(op) && op.parameters?.mediaKind === kind
  );
  const isImage = kind === "image";
  if (shots.length) {
    const owner = [
      scope.ownerId,
      scope.ownerEmail,
      scope.brandId,
      exportRevision(project),
    ];
    const contextFor = (values: Record<string, unknown>) =>
      key([
        ...owner,
        Object.keys(values)
          .sort()
          .map(k => [k, values[k]]),
      ]);
    const context = contextFor(savedOptions(options));
    // Keep an exact match for already issued requests with the original fields.
    const original = previous.size ? contextFor(options) : context;
    const old = new Map<string, string>();
    for (const id of previous)
      if (isImage ? isSupportingImageRequest(id) : isSupportingVideoJob(id))
        old.set(id.slice(5, -25), id);
    for (const op of shots) {
      const shotFor = (binding: string) =>
        key([
          binding,
          op.targetClipIds,
          op.start,
          op.end,
          op.parameters!.sourceIn ?? 0,
          // The image receipt matches the complete original input, including
          // the display name. Video polling checks its own job metadata.
          ...(isImage
            ? [op.parameters!.prompt, op.label, "1K"]
            : [op.parameters!.prompt!.trim(), 5, "720p", false]),
        ]);
      const shot = shotFor(context);
      const index = occurrences.get(shot) ?? 0;
      occurrences.set(shot, index + 1);
      const signatureFor = (value: string) =>
        key([value, index]).slice(0, isImage ? 48 : 64);
      const signature = signatureFor(shot);
      keys.set(op.id, signature);
      const match =
        old.get(signature) ??
        (original !== context
          ? old.get(signatureFor(shotFor(original)))
          : undefined);
      if (match) reused.set(op.id, match);
    }
  }
  return {
    reused,
    fresh(id: string) {
      const signature = keys.get(id);
      if (!signature || reused.has(id))
        throw new Error("Missing supporting media request.");
      return (
        (isImage ? "aei1-" : "aev1-") +
        signature +
        "-" +
        createUuid().replaceAll("-", "").slice(0, 24)
      );
    },
  };
}

type PolledShot = {
  job: GenerationJob;
  asset?: Asset;
  creditReceipt?: unknown;
};

function matchesShot(
  job: GenerationJob,
  id: string,
  projectId: string,
  op: EditOperation
) {
  return (
    job.id === id &&
    job.type === "video" &&
    job.projectId === projectId &&
    job.prompt === op.parameters?.prompt?.trim() &&
    job.continuity?.mode === "new" &&
    job.continuity.rootJobId === id
  );
}

function matchesAsset(
  job: GenerationJob,
  asset: Asset | undefined,
  projectId: string
): asset is Asset {
  return (
    job.status === "completed" &&
    !!asset &&
    job.resultAssetId === asset.id &&
    asset.id === "video-" + job.id &&
    (!asset.projectId || asset.projectId === projectId) &&
    asset.kind === "video" &&
    asset.status === "ready"
  );
}

/** Only an authenticated poll of the bound job can update an earlier receipt.
 * A local decoder may still fail after the provider has settled. */
export function verifiedVideoReceipt(
  response: PolledShot,
  id: string,
  projectId: string,
  op: EditOperation
) {
  const { job, asset } = response;
  if (!isSupportingVideoJob(id) || !matchesShot(job, id, projectId, op)) return;
  const receipt = readCreditReceipt(response.creditReceipt);
  if (receipt?.status === "settled" && matchesAsset(job, asset, projectId))
    return receipt;
  if (receipt?.status === "released" && job.status === "failed" && !asset)
    return receipt;
}

/** Repair only the original failed/stopped activity. Never infer an amount
 * from the current quote or append one to the retry. */
export function reconcileMediaReceipts(
  messages: EditorChatMessage[],
  confirmed: ReadonlyMap<string, CreditReceipt>
) {
  for (const [id, receipt] of confirmed) {
    if (!isSupportingMediaRequest(id) || receipt.status === "reserved")
      continue;
    const owners = messages.flatMap(
      m => m.creditReceipts?.filter(r => r.id === receipt.id).map(() => m) ?? []
    );
    const missing = messages.filter(
      m => m.activity?.missingMediaReceipt === id
    );
    const target = owners[0] ?? missing[0];
    if (
      !target ||
      owners.length > 1 ||
      missing.length > 1 ||
      (missing.length && missing[0] !== target) ||
      !recoverableMediaRequests(target).has(id)
    )
      continue;
    const existing = target.creditReceipts;
    if (!existing) continue;
    const gap =
      target.creditReceiptsComplete === false && missing[0] === target;
    // A lost POST can leave no reservation ID. Only a single saved gap for
    // this exact job can account for it. Never guess which hold to replace.
    if (
      owners.length
        ? !existing.some(r => r.id === receipt.id && r.status === "reserved")
        : !gap ||
          existing.length >= 100 ||
          existing.some(r => r.status === "reserved")
    )
      continue;
    messages = messages.map(m =>
      m !== target
        ? m
        : {
            ...m,
            creditReceipts: mergeCreditReceipt(existing, receipt),
            ...(gap
              ? {
                  creditReceiptsComplete: true,
                  activity: { ...m.activity!, missingMediaReceipt: undefined },
                }
              : {}),
          }
    );
  }
  return messages;
}

/** A paid request specifies five seconds but cannot attest a file's clock.
 * Always read the current authenticated result before timeline validation. */
export async function measuredSupportingVideo(
  response: PolledShot,
  id: string,
  projectId: string,
  op: EditOperation,
  signal?: AbortSignal
) {
  const { job, asset } = response;
  if (!matchesShot(job, id, projectId, op))
    throw new Error("Supporting job changed.");
  if (!asset && (job.status === "pending" || job.status === "in_progress"))
    return;
  if (!matchesAsset(job, asset, projectId))
    throw new Error("Supporting video unavailable.");
  try {
    const { resolveVideoMetadata } = await import("./media-metadata");
    const measured = await resolveVideoMetadata(asset, signal);
    assertSupportingMedia(
      measured,
      op.parameters?.sourceIn ?? 0,
      op.end - op.start
    );
    return measured;
  } catch {
    signal?.throwIfAborted();
    throw new Error(SAVED_SHOT_UNAVAILABLE);
  }
}
