import type { Asset, EditProject } from "./workspace";

export type SourceSpeech = NonNullable<EditProject["sourceSpeech"]>[number];

/** Rejection applies to this recording's words wherever that same receipt
 * was copied. A separate approval or fresh transcription stays eligible. */
export function sourceSpeechEligibility(
  project: EditProject,
  assetId: string,
  workspaceProjects: readonly EditProject[] = []
) {
  const rejected = new Set<string>();
  for (const candidate of [project, ...workspaceProjects]) {
    for (const row of candidate.sourceSpeech ?? []) {
      if (row.assetId === assetId && row.provenance?.humanReview?.status === "rejected" &&
          row.provenance.recordId) rejected.add(row.provenance.recordId);
    }
  }
  return ({ provenance }: Pick<SourceSpeech, "provenance">) =>
    provenance?.humanReview?.status !== "rejected" &&
    !(provenance?.recordId && rejected.has(provenance.recordId));
}

export function savedSourceSpeech(
  project: EditProject,
  assetId: string,
  workspaceProjects: readonly EditProject[] = []
): SourceSpeech | undefined {
  const eligible = sourceSpeechEligibility(project, assetId, workspaceProjects);
  const find = (candidate: EditProject, own = false) =>
    candidate.sourceSpeech?.find(
      item =>
        item.assetId === assetId &&
        eligible(item) &&
        (!item.range || (own && project.clips.filter(c => c.assetId === assetId).every(c =>
          c.inPoint >= item.range!.start && c.outPoint <= item.range!.end
        ))) &&
        item.segments.some(
          segment =>
            segment.text.trim() &&
            Number.isFinite(segment.start) &&
            Number.isFinite(segment.end) &&
            segment.end > segment.start
        )
    );
  const own = find(project, true);
  if (own) return own;
  for (const candidate of workspaceProjects) {
    if (candidate.id === project.id) continue;
    const speech = find(candidate);
    if (speech) return speech;
  }
}

/** Reuse only source recordings on this timeline and in this owner's Library.
 * The returned planning view does not copy captions or edit another project. */
export function projectWithSavedSourceSpeech(
  project: EditProject,
  workspaceProjects: readonly EditProject[],
  assets: ReadonlyArray<Pick<Asset, "id">>
): EditProject {
  const owned = new Set(assets.map(asset => asset.id));
  const borrowed = new Map<string, SourceSpeech>();
  for (const assetId of new Set(project.clips.map(clip => clip.assetId))) {
    if (!assetId || !owned.has(assetId)) continue;
    const speech = savedSourceSpeech(project, assetId, workspaceProjects);
    if (speech && !project.sourceSpeech?.includes(speech))
      borrowed.set(assetId, speech);
  }
  if (!borrowed.size) return project;
  return {
    ...project,
    sourceSpeech: [
      ...(project.sourceSpeech ?? []).filter(source => !borrowed.has(source.assetId)),
      ...borrowed.values(),
    ],
  };
}
