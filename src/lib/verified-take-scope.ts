import { reportSpeechRows, sourceSpeechEligibility, type SourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject, WorkspaceDocument } from "@contracts/workspace";
import { timelineFingerprint } from "./autonomous-live-publish";

type Inputs = Pick<WorkspaceDocument, "assets" | "projects" | "analyzerReports">;

// Server round-trips can reorder fields. Array order still matters for words,
// clips and temporal evidence. Never adopt the latest workspace as a baseline.
function key(value: unknown) {
  return JSON.stringify(value, (_, v) => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
}

function speechFacts(row: SourceSpeech) {
  const p = row.provenance;
  return [row.assetId, row.range, row.parentSpeechRecordId, row.segments, p?.recordId,
    p?.operation, p?.origin, p?.provider, p?.model, p?.marking?.status,
    p?.humanReview?.status ?? "not-reviewed"];
}

function assetFacts(asset?: Asset) {
  return asset && [asset.id, asset.createdAt, asset.size, asset.kind, asset.contentType,
    asset.duration, asset.width, asset.height, asset.status, asset.provenance?.recordId];
}

/** Bind a verified cut to its original timeline and source, including this
 * Build's own speech/report checkpoints. Only the publisher can advance it. */
export function createVerifiedTakeScope(
  original: EditProject,
  prepared: EditProject,
  assets: Asset[],
  reports: Inputs["analyzerReports"]
) {
  const id = original.id, platform = original.platform, assetId = original.clips[0]?.assetId;
  const asset = assets.find(a => a.id === assetId);
  const mediaKey = key(assetFacts(asset));
  const reportKey = (rows: Inputs["analyzerReports"]) => key((rows ?? [])
    .filter(r => r.assetId === assetId && r.platform === platform)
    .map(r => [r.createdAt, r.duration, r.result.provenance?.recordId,
      r.result.provenance?.humanReview?.status ?? "not-reviewed", r.result.preparation,
      r.result.review, r.result.insights, r.sourceSpeech && speechFacts(r.sourceSpeech)]));
  const expectedReports = reportKey(reports);
  const speech = structuredClone(prepared.sourceSpeech?.find(s => s.assetId === assetId));
  const sourceKey = (p: EditProject) => key([
    (p.sourceSpeech ?? []).filter(s => s.assetId === assetId).map(speechFacts),
    (p.sourceReviews ?? []).filter(r => r.assetId === assetId),
  ]);
  const preparedSource = sourceKey(prepared);
  const projectKey = (p: EditProject, history: boolean) => key([
    p.id, p.platform, p.referenceStyleBrief?.trim() || "", p.analyzerOptimization,
    p.lastCommand?.trim() || "", JSON.parse(timelineFingerprint(p)), sourceKey(p),
    history && [p.revisionIndex ?? p.revisions.length - 1, p.revisions.map(r => r.id)],
  ]);
  const prior = original.sourceSpeech?.find(s => s.assetId === assetId);
  let valid = !!assetId && asset?.status === "ready" && prepared.id === id && !!speech && !!prior &&
    key(speechFacts(speech)) === key(speechFacts(prior));
  let publishing = false;
  let expected = projectKey(original, true);
  return {
    current(workspace: Inputs) {
      const live = workspace.projects.find(p => p.id === id);
      if (!valid || !live || !assetId || !speech ||
          mediaKey !== key(assetFacts(workspace.assets.find(a => a.id === assetId))) ||
          expectedReports !== reportKey(workspace.analyzerReports) ||
          expected !== projectKey(live, !publishing)) return false;
      // Rejection follows a registration even when it happened on a sibling
      // project absent from this editor's cache key.
      return sourceSpeechEligibility(live, assetId, workspace.projects,
        [speech, ...reportSpeechRows(workspace.analyzerReports)])(speech);
    },
    advance(step: EditProject) {
      // The publisher owns the Undo pair and checks its revision IDs itself.
      // Importing media does not advance this scope or invalidate the source.
      valid = valid && step.id === id && preparedSource === sourceKey(step);
      publishing = true;
      expected = projectKey(step, false);
    },
  };
}
