import { needsMultilingualReview } from "@contracts/analyzer-speech";
import { reportSpeechRows, sourceSpeechEligibility, withBoundedReview, type SourceSpeech } from "@contracts/source-speech";
import type { EditProject, WorkspaceDocument } from "@contracts/workspace";

async function id(parts: unknown[]) {
  const source = new TextEncoder().encode(JSON.stringify(parts));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", source));
  return (
    "project-short-" +
    Array.from(hash.slice(0, 16), n => n.toString(16).padStart(2, "0")).join("")
  );
}

// Imported cues receive fresh IDs on every parse. An edit outside this
// short must not create another project or invalidate its Auto-edit copy.
function selectedWords(speech: SourceSpeech, start: number, end: number) {
  return speech.segments
    .filter(s => s.start < end && s.end > start)
    .map(s => [
      s.start, s.end, s.text, s.speaker, s.emphasis,
      s.words?.map(w => [w.start, w.end, w.text]),
    ]);
}

type Sources = Pick<WorkspaceDocument, "projects" | "analyzerReports">;

export function sameRecording(a: SourceSpeech, b: SourceSpeech) {
  if (
    a.assetId !== b.assetId || a.range || b.range ||
    needsMultilingualReview(a) !== needsMultilingualReview(b) ||
    a.provenance?.recordId !== b.provenance?.recordId ||
    a.provenance?.humanReview?.status === "rejected" ||
    b.provenance?.humanReview?.status === "rejected"
  ) return false;
  if (a === b) return true;
  // Preserve the exact evidence contract of signed machine records.
  if (a.provenance || b.provenance)
    return JSON.stringify(a.segments) === JSON.stringify(b.segments);
  return JSON.stringify(selectedWords(a, 0, Infinity)) ===
    JSON.stringify(selectedWords(b, 0, Infinity));
}

/** A matching ID alone is insufficient after a conflicting save or review. */
export function reusableShort(
  project: EditProject,
  workspace: Sources,
  assetId: string,
  start: number,
  end: number,
  speech?: SourceSpeech,
  platform?: EditProject["platform"]
) {
  if (platform && project.platform !== platform) return false;
  const prior = project.sourceSpeech?.find(s => s.assetId === assetId);
  if (prior) {
    const eligible = sourceSpeechEligibility(
      project,
      assetId,
      workspace.projects,
      (workspace.analyzerReports ?? []).flatMap(r => r.sourceSpeech ? [r.sourceSpeech] : [])
    );
    if (!eligible(prior)) return false;
  }
  if (!speech || speech.assetId !== assetId) return true;
  // Keep the user's existing short if the old warning can be restored.
  // Equal words alone cannot substitute a warned take for an explicit import.
  const comparable = prior && withBoundedReview(prior, workspace.projects, reportSpeechRows(workspace.analyzerReports));
  if (needsMultilingualReview(comparable) !== needsMultilingualReview(speech)) return false;
  return JSON.stringify(selectedWords(speech, start, end)) ===
    JSON.stringify(prior ? selectedWords(prior, start, end) : []);
}

/** Use the historical range key for the first short. Reuse an existing
 * correction on reimport, including when its original was later deleted.
 * A rejected or edited copy can occupy a variant key, never overwrite it. */
export async function shortProjectId(
  assetId: string,
  start: number,
  end: number,
  workspace: Sources,
  supplied?: SourceSpeech,
  preserveSourceCaptions = false,
  platform?: EditProject["platform"]
) {
  const parts = [assetId, start, end];
  // Never reuse or overwrite an earlier edit with a generated subtitle layer.
  if (preserveSourceCaptions) parts.push("source-captions-v1");
  // An Instagram or YouTube handoff must never reopen a TikTok project.
  if (platform && platform !== "tiktok") parts.push("destination-v1", platform);
  const base = await id(parts);
  const projects = new Map(workspace.projects.map(p => [p.id, p]));
  const matches = (p: EditProject) =>
    reusableShort(p, workspace, assetId, start, end, supplied, platform);
  const previous = projects.get(base);
  if (previous && matches(previous)) return base;
  if (!previous && (!supplied || supplied.assetId !== assetId)) return base;
  const words = supplied && supplied.assetId === assetId
    ? selectedWords(supplied, start, end) : [];
  const seed = [...parts, "speech-v1", words];
  let variant = await id(seed);
  // Advance only on a real collision. Each step consumes an occupied ID.
  for (let n = 1; n <= projects.size; n++) {
    const found = projects.get(variant);
    if (!found) break;
    if (matches(found)) return variant;
    variant = await id([variant, n]);
  }
  return previous ? variant : base;
}
