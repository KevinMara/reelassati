import { ANALYZER_DEADLINE_MS } from "../contracts/analyzer-transport";
import type { BillingEnvironment, CreditReservation } from "./billing";
import type { WorkspaceDocument } from "../contracts/workspace";
import {
  acceptsAnalysisCheckpoint,
  type AnalysisCheckpoint,
} from "../contracts/analyzer-checkpoint";
import {
  checkpointAnalyzerReport,
  type SavedAnalyzerReport,
} from "../contracts/analyzer-report";

type Input = {
  db: BillingEnvironment["DB"];
  ownerEmail: string;
  brandId: string;
  workspaceKey: string;
  checkpoint: AnalysisCheckpoint;
  initialStamp: string;
  reservation: CreditReservation;
  signal: AbortSignal;
  read: (serialized: string) => Promise<WorkspaceDocument>;
  encode: (doc: WorkspaceDocument) => Promise<string>;
};

/** Old snapshots can have a rounded creation time. The owner-scoped assets
 * row supplies the canonical stamp. Pin the stored value too so a second
 * change during inference cannot look like the originally observed drift. */
export function storedAnalysisSource(
  current: WorkspaceDocument,
  target: AnalysisCheckpoint,
  initialStamp?: string
) {
  const asset = current.assets.find(a => a.id === target.assetId);
  if (
    !asset?.createdAt ||
    (initialStamp !== undefined && asset.createdAt !== initialStamp)
  )
    return;
  const stored = { ...target, createdAt: asset.createdAt };
  if (
    acceptsAnalysisCheckpoint(stored, current, target.assetId, target.platform)
  )
    return asset;
}

/** Choose the earliest inserted live reservation for these exact inputs.
 * Read its workspace revision in the same snapshot. A first request may
 * already have filed its report since this request checked the prior.
 * A preflight protects the last available credits from a misleading 402.
 * Check again with the actual reservation to close concurrent submissions.
 * Never release or reuse the other request's reservation. */
export async function firstFileReview({
  db,
  read,
  workspaceKey,
  ownerEmail,
  checkpoint,
  initialStamp,
  reservation,
  reviewKey,
  initialRevision,
}: Pick<
  Input,
  "db" | "read" | "workspaceKey" | "ownerEmail" | "checkpoint" | "initialStamp"
> & { reviewKey: string; initialRevision?: number; reservation?: CreditReservation }) {
  const now = Date.now();
  const current = await db
    .prepare(
      `SELECT revision, (
        SELECT id FROM credit_ledger WHERE owner_email=? AND created_at>=?
          AND status='reserved' AND applied=1 AND category='analysis' AND reference_id=?
          AND CASE WHEN json_valid(metadata_json) THEN
            coalesce(json_extract(metadata_json,'$.reviewKey'),json_extract(metadata_json,'$.layoutKey'))=?
            AND json_extract(metadata_json,'$.analyzerDeadlineAt')>? ELSE 0 END
        ORDER BY rowid LIMIT 1
      ) AS winner FROM workspace_state WHERE owner_email=?`
    )
    .bind(
      ownerEmail,
      new Date(now - ANALYZER_DEADLINE_MS).toISOString(),
      checkpoint.assetId,
      reviewKey,
      now,
      workspaceKey
    )
    .first<{ revision: number; winner: string | null }>();
  if (!current) return "stale";
  if (current.winner && current.winner !== reservation?.id) return "overlap";
  if (reservation && current.winner !== reservation.id) return "stale";
  if (current.revision === initialRevision) return "ready";
  const row = await db
    .prepare("SELECT document FROM workspace_state WHERE owner_email=?")
    .bind(workspaceKey)
    .first<{ document: string }>();
  return row && storedAnalysisSource(await read(row.document), checkpoint, initialStamp) ? "ready" : "stale";
}

/** A completed user-requested review and its debit are a single transaction.
 * Never rehydrate or rewrite other fields through a fresh default workspace.
 * Only retry a stale snapshot. A rejection releases the hold in runPaidAiAction.
 * The file and its decision must belong to this exact account and brand. */
export async function fileAnalysis(
  {
    db,
    ownerEmail,
    brandId,
    workspaceKey,
    checkpoint: target,
    initialStamp,
    reservation,
    signal,
    read,
    encode,
  }: Input,
  result: SavedAnalyzerReport["result"]
) {
  if (
    !result.provenance?.recordId ||
    reservation.cost !== target.acceptedCredits
  )
    return false;
  const now = new Date().toISOString();
  const report: SavedAnalyzerReport = {
    assetId: target.assetId,
    platform: target.platform,
    duration: target.duration,
    createdAt: now,
    creditsUsed: reservation.cost,
    submission: target.submission,
    result,
  };
  const id = crypto.randomUUID();
  for (let n = 0; n < 3; n++) {
    signal.throwIfAborted();
    const row = await db
      .prepare(
        "SELECT document,revision FROM workspace_state WHERE owner_email=?"
      )
      .bind(workspaceKey)
      .first<{ document: string; revision: number }>();
    if (!row?.document || !Number.isSafeInteger(row.revision)) return false;
    const current = await read(row.document);
    const asset = storedAnalysisSource(current, target, initialStamp);
    if (!asset) return false;
    const saved = checkpointAnalyzerReport(current.analyzerReports, report);
    if (
      saved[0]?.submission !== target.submission ||
      (target.layout && !saved[0].result.sourceAnalysis) ||
      saved[0].result.provenance.recordId !== result.provenance.recordId
    )
      return false;
    const document = await encode({
      ...current,
      updatedAt: now,
      revision: row.revision + 1,
      analyzerReports: saved,
      assets: current.assets.map(a =>
        a === asset ? { ...a, createdAt: target.createdAt } : a
      ),
      activity: [
        {
          id,
          type: "generation" as const,
          label: "Video analysis completed",
          detail: asset.name,
          createdAt: now,
        },
        ...(current.activity ?? []),
      ].slice(0, 100),
    });
    signal.throwIfAborted();
    // A one-use write marker links both statements. No write can settle an
    // older reservation or observe a cancellation halfway through a batch.
    const marker = "analyzer:" + crypto.randomUUID();
    const [write, paid] = await db.batch([
      db
        .prepare(
          `UPDATE workspace_state SET document=?,updated_at=?,revision=revision+1,last_write_id=?,last_write_hash=NULL
        WHERE owner_email=? AND revision=?
        AND EXISTS(SELECT 1 FROM credit_ledger WHERE id=? AND owner_email=? AND status='reserved' AND applied=1 AND amount=?)
        AND EXISTS(SELECT 1 FROM assets WHERE id=? AND owner_email=? AND brand_id=? AND kind='video'
          AND created_at=? AND bytes=? AND content_type=?)`
        )
        .bind(
          document,
          now,
          marker,
          workspaceKey,
          row.revision,
          reservation.id,
          ownerEmail,
          -reservation.cost,
          asset.id,
          ownerEmail,
          brandId,
          target.createdAt,
          target.size,
          target.contentType
        ),
      db
        .prepare(
          `UPDATE credit_ledger SET status='settled',settled_at=?
        WHERE id=? AND owner_email=? AND status='reserved' AND applied=1 AND amount=?
        AND EXISTS(SELECT 1 FROM workspace_state WHERE owner_email=? AND revision=? AND last_write_id=?)`
        )
        .bind(
          now,
          reservation.id,
          ownerEmail,
          -reservation.cost,
          workspaceKey,
          row.revision + 1,
          marker
        ),
    ]);
    if (write.meta?.changes === 1 && paid.meta?.changes === 1) return true;
    if (write.meta?.changes !== 0 || paid.meta?.changes !== 0)
      throw new Error("Unconfirmed review save.");
  }
  return false;
}
