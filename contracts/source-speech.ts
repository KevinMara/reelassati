import type { Asset, EditProject, WorkspaceDocument } from "./workspace";

export type SourceSpeech = NonNullable<EditProject["sourceSpeech"]>[number];

/** Sound-design assets are not dialogue, including vocal SFX such as a shout.
 * Use recorded origin, never duration or filenames, to make this decision. */
export function isAutonomousSpeechSource(asset: Asset) {
  return (
    (asset.kind === "video" || asset.kind === "audio") &&
    !asset.variantGroupId?.startsWith("builtin-audio:") &&
    !asset.variantGroupId?.startsWith("shared-catalog:") &&
    asset.provenance?.operation !== "audio-generation"
  );
}

/** Rejection evidence only. A report for another asset cannot veto this recording. */
export function reportSpeechRows(reports: WorkspaceDocument["analyzerReports"]) {
  return (reports ?? []).flatMap(report =>
    report.sourceSpeech && report.sourceSpeech.assetId === report.assetId ? [report.sourceSpeech] : []
  );
}

/** Rejection follows a receipt across copies. An approved receipt cannot
 * identify two different complete recordings. Range copies legitimately
 * contain fewer words, so they participate only in the rejection check. */
function blockedReceipts(rows: readonly SourceSpeech[]) {
  const blocked = new Set<string>();
  const approved = new Map<string, SourceSpeech>();
  for (const row of rows) {
    const id = row.provenance?.recordId?.trim();
    if (!id) continue;
    const review = row.provenance?.humanReview?.status;
    if (review === "rejected") blocked.add(id);
    if (!row.range && review === "approved") approved.set(id, row);
  }
  if (approved.size) for (const row of rows) {
    const id = row.provenance?.recordId?.trim();
    if (!id || row.range || blocked.has(id)) continue;
    const original = approved.get(id);
    if (original && original.segments !== row.segments &&
        JSON.stringify(original.segments) !== JSON.stringify(row.segments))
      blocked.add(id);
  }
  return ({ provenance, parentSpeechRecordId }: Pick<SourceSpeech, "provenance" | "parentSpeechRecordId">) =>
    provenance?.humanReview?.status !== "rejected" &&
    !(parentSpeechRecordId && blocked.has(parentSpeechRecordId.trim())) &&
    !(provenance?.recordId && blocked.has(provenance.recordId.trim()));
}

export function sourceSpeechEligibility(
  project: EditProject,
  assetId: string,
  workspaceProjects: readonly EditProject[] = [],
  additional: readonly SourceSpeech[] = []
) {
  return blockedReceipts([project, ...workspaceProjects].flatMap(p =>
    (p.sourceSpeech ?? []).filter(r => r.assetId === assetId)
  ).concat(additional.filter(r => r.assetId === assetId)));
}

function validSegments(row: SourceSpeech) {
  const ids = new Set<string>();
  return row.segments.length > 0 && row.segments.every((s, i, rows) => {
    if (!s.id?.trim() || ids.has(s.id)) return false;
    ids.add(s.id);
    return s.text.trim() && Number.isFinite(s.start) && s.start >= 0 &&
      Number.isFinite(s.end) && s.end > s.start &&
      (!i || s.start >= rows[i - 1].end);
  });
}

/** Prefer one human-approved, server-marked full take over an unreviewed
 * machine donor. Never relabel display captions or a clipped excerpt as
 * verified speech. Keep manual and reviewed defaults. */
export function preferredRecordingSpeech(
  assetId: string,
  records: readonly SourceSpeech[]
) {
  const relevant = records.filter(r => r.assetId === assetId);
  const eligible = blockedReceipts(relevant);
  const usable = relevant.filter(r =>
    !r.range && eligible(r) && validSegments(r) &&
    (r.provenance?.humanReview?.status !== "approved" ||
      (r.provenance.recordId?.trim() &&
       r.provenance.operation === "transcription" &&
       r.provenance.marking?.status === "verified"))
  );
  const first = usable[0];
  const p = first?.provenance;
  if (
    !p ||
    p.origin !== "ai-assisted" ||
    p.operation !== "transcription" ||
    (p.humanReview && p.humanReview.status !== "not-reviewed")
  )
    return first;
  const approved = usable.filter(r =>
    r.provenance?.humanReview?.status === "approved"
  );
  if (!approved.length || approved.some(
    r => r.provenance?.recordId !== approved[0].provenance?.recordId
  )) return first;
  return approved[0];
}

export function savedSourceSpeech(
  project: EditProject,
  assetId: string,
  workspaceProjects: readonly EditProject[] = [],
  additional: readonly SourceSpeech[] = []
): SourceSpeech | undefined {
  const eligible = sourceSpeechEligibility(project, assetId, workspaceProjects, additional);
  const own = project.sourceSpeech?.find(
    item =>
      item.assetId === assetId &&
      eligible(item) &&
      (!item.range ||
        project.clips
          .filter(c => c.assetId === assetId)
          .every(
            c => c.inPoint >= item.range!.start && c.outPoint <= item.range!.end
          )) &&
      item.segments.some(
        segment =>
          segment.text.trim() &&
          Number.isFinite(segment.start) &&
          Number.isFinite(segment.end) &&
          segment.end > segment.start
      )
  );
  if (own) return own;
  return preferredRecordingSpeech(
    assetId,
    workspaceProjects.flatMap(candidate =>
      candidate.id === project.id
        ? []
        : (candidate.sourceSpeech ?? []).filter(eligible)
    )
  );
}

/** An owned, eligible recording wins. A borrowed recording still needs its
 * own checkpoint. Recheck both the incoming words and any older owned copy. */
export function retainPreparedSpeech(
  project: EditProject,
  speech: SourceSpeech,
  workspace: Pick<WorkspaceDocument, "projects" | "analyzerReports">
): EditProject | undefined {
  const { assetId } = speech;
  const evidence = [...reportSpeechRows(workspace.analyzerReports), speech];
  if (!sourceSpeechEligibility(project, assetId, workspace.projects, evidence)(speech)) return;
  const prior = savedSourceSpeech(project, assetId, workspace.projects, evidence);
  if (prior && project.sourceSpeech?.includes(prior)) return project;
  return {
    ...project,
    sourceSpeech: [...(project.sourceSpeech ?? []).filter(row => row.assetId !== assetId), speech],
  };
}

/** Reuse only source recordings on this timeline and in this owner's Library.
 * The returned planning view does not copy captions or edit another project. */
export function projectWithSavedSourceSpeech(
  project: EditProject,
  workspaceProjects: readonly EditProject[],
  assets: ReadonlyArray<Pick<Asset, "id">>,
  analyzerReports?: WorkspaceDocument["analyzerReports"]
): EditProject {
  const owned = new Set(assets.map(asset => asset.id));
  const borrowed = new Map<string, SourceSpeech>();
  const excluded = new Set<SourceSpeech>();
  const reports = reportSpeechRows(analyzerReports);
  for (const assetId of new Set(project.clips.map(clip => clip.assetId))) {
    if (!assetId || !owned.has(assetId)) continue;
    const speech = savedSourceSpeech(project, assetId, workspaceProjects, reports);
    if (speech && !project.sourceSpeech?.includes(speech))
      borrowed.set(assetId, speech);
    else {
      // The boundary reader consumes every row, even when no donor exists.
      const eligible = sourceSpeechEligibility(project, assetId, workspaceProjects, reports);
      for (const row of project.sourceSpeech ?? [])
        if (row.assetId === assetId && !eligible(row)) excluded.add(row);
    }
  }
  if (!borrowed.size && !excluded.size) return project;
  return {
    ...project,
    sourceSpeech: [
      ...(project.sourceSpeech ?? []).filter(
        source => !borrowed.has(source.assetId) && !excluded.has(source)
      ),
      ...borrowed.values(),
    ],
  };
}
