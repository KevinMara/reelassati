import type {
  EditProject,
  EditRevision,
  WorkspaceDocument,
} from "@contracts/workspace";
import { shortCanvas } from "./short-canvas";
import { selectedBrand } from "./workspace-scope";

export class ProjectCopyError extends Error {}

type Options = {
  sourceId: string;
  owner: string;
  brand: string;
  copyTitle: (name: string) => string;
  getWorkspaceSnapshot: () => WorkspaceDocument;
  updateWorkspace: (
    update: (current: WorkspaceDocument) => WorkspaceDocument,
    undoRejected: (current: WorkspaceDocument) => WorkspaceDocument
  ) => Promise<WorkspaceDocument>;
};

/** Project, revision and save identities are independent. IDs inside the
 * timeline stay local to it so transitions, cues, groups, caption ownership
 * and beat evidence still resolve. Library files stay with their owner. */
export async function duplicateSavedProject({
  sourceId,
  owner,
  brand,
  copyTitle,
  getWorkspaceSnapshot,
  updateWorkspace,
}: Options): Promise<EditProject> {
  const id = `project-${crypto.randomUUID()}`;
  function requireScope(current: WorkspaceDocument) {
    if (
      current.profile.email.toLowerCase() !== owner ||
      selectedBrand(owner) !== brand
    )
      throw new ProjectCopyError(
        "Your account or brand changed. Reopen the intended workspace."
      );
  }
  const saved = await updateWorkspace(
    current => {
      requireScope(current);
      const source = current.projects.find(p => p.id === sourceId);
      if (!source)
        throw new ProjectCopyError("The project is no longer available.");
      const ready = new Set(
        current.assets.filter(a => a.status === "ready").map(a => a.id)
      );
      if (source.clips.some(c => c.assetId && !ready.has(c.assetId)))
        throw new ProjectCopyError(
          "Some media is unavailable. Check your Library before duplicating this project."
        );

      const base = copyTitle(source.title);
      const titles = new Set(current.projects.map(p => p.title));
      let title = base;
      for (let n = 2; titles.has(title); ++n) title = `${base} (${n})`;
      const now = new Date().toISOString();
      const timeline = structuredClone({
        duration: source.duration,
        aspectRatio: source.aspectRatio,
        frameRate: source.frameRate,
        clips: source.clips,
        transcript: source.transcript,
        trackSettings: source.trackSettings,
        storyBeats: source.storyBeats,
        captionStyle: source.captionStyle,
        captionAppearance: source.captionAppearance,
      });
      // Rebind only an eligible saved choice. Keep the measured source, clip
      // IDs and derivative owner unchanged, including on a copy of a copy.
      const match = shortCanvas(source, current.assets);
      for (const clip of timeline.clips) {
        if (!clip.canvasMatch) continue;
        if (!match || clip.track !== "video") delete clip.canvasMatch;
        else {
          clip.canvasMatch.sourceProjectId = match.sourceProjectId ?? source.id;
          clip.canvasMatch.projectId = id;
        }
      }
      const first: EditRevision = {
        ...structuredClone(timeline),
        id: `revision-${crypto.randomUUID()}`,
        label: title,
        createdAt: now,
      };
      // Start from editable material only. Old proposals, chat, approval state,
      // undo history and signed transcript records belong to the original.
      const copy: EditProject = {
        ...timeline,
        id,
        title,
        createdAt: now,
        updatedAt: now,
        template: source.template,
        folderId: source.folderId,
        platform: source.platform,
        status: "editing",
        playhead: 0,
        activeAssetId:
          source.activeAssetId && ready.has(source.activeAssetId)
            ? source.activeAssetId
            : undefined,
        referenceStyleBrief: source.referenceStyleBrief,
        editStyleTemplate: structuredClone(source.editStyleTemplate),
        sourceSpeech: structuredClone(
          source.sourceSpeech
            ?.filter(s => ready.has(s.assetId))
            .map(({ assetId, segments, range, localRecognition }) => ({
              assetId,
              segments,
              range,
              localRecognition,
            }))
        ),
        sourceReviews: structuredClone(
          source.sourceReviews?.filter(r => ready.has(r.assetId))
        ),
        analyzerOptimization:
          source.analyzerOptimization &&
          ready.has(source.analyzerOptimization.assetId)
            ? structuredClone(source.analyzerOptimization)
            : undefined,
        revisions: [first],
        revisionIndex: 0,
        proposedChanges: [],
        qualitySignals: [],
      };
      return { ...current, projects: [copy, ...current.projects] };
    },
    current => ({
      ...current,
      projects: current.projects.filter(p => p.id !== id),
    })
  );

  const current = getWorkspaceSnapshot();
  requireScope(saved);
  requireScope(current);
  const copy = current.projects.find(p => p.id === id);
  if (!copy || !saved.projects.some(p => p.id === id))
    throw new ProjectCopyError(
      "Copy not confirmed. Check Projects before trying again."
    );
  return copy;
}
