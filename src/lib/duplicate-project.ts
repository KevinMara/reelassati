import type {
  EditProject,
  EditRevision,
  WorkspaceDocument,
} from "@contracts/workspace";
import { twoViewKey, twoViewLayout, twoViewReviews, twoViewSource, type TwoViewRequest } from "./two-view-copy";
import { shortCanvas } from "./short-canvas";
import { needsMultilingualReview } from "@contracts/analyzer-speech";
import { selectedBrand } from "./workspace-scope";
import { reportSpeechRows, sourceSpeechEligibility, withBoundedReview } from "@contracts/source-speech";

export class ProjectCopyError extends Error {}

type Options = {
  sourceId: string;
  layout?: TwoViewRequest;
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
  layout,
  owner,
  brand,
  copyTitle,
  getWorkspaceSnapshot,
  updateWorkspace,
}: Options): Promise<EditProject> {
  const id = `project-${crypto.randomUUID()}`;
  const secondId = layout && "clip-" + crypto.randomUUID();
  const revisionId = layout && "revision-" + crypto.randomUUID();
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
      const reports = reportSpeechRows(current.analyzerReports);
      const speech = source.sourceSpeech?.flatMap(row => {
        const { assetId, segments, range, localRecognition, provenance } = row;
        if (!ready.has(assetId) ||
            !sourceSpeechEligibility(source, assetId, current.projects, reports)(row)) return [];
        // Keep only a rejection link. A copy must not become a new full
        // recording donor or claim an independent verification.
        const parent = row.parentSpeechRecordId?.trim() ||
          (provenance?.operation === "transcription" ? provenance.recordId?.trim() : undefined);
        const record = { assetId, segments, range, localRecognition,
          ...(needsMultilingualReview(withBoundedReview(row, current.projects, reports)) &&
            { multilingualReview: true as const }),
        };
        if (!parent) return provenance && (!range || provenance.operation === "transcription") ? [] : [record];
        const duration = current.assets.find(a => a.id === assetId)?.duration;
        const end = duration ?? source.clips.reduce((last, clip) =>
          clip.assetId === assetId ? Math.max(last, clip.outPoint) : last, 0);
        if (!range && !(Number.isFinite(end) && end > 0)) return [];
        return [{ ...record, parentSpeechRecordId: parent, range: range ?? { start: 0, end } }];
      });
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
        sourceSpeech: structuredClone(speech),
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
      if (layout) {
        const video = twoViewSource(source, current.assets, twoViewReviews(current));
        if (!video || !secondId || !revisionId ||
            (layout.side !== "left" && layout.side !== "right") ||
            !layout.label.trim() || layout.expected !== twoViewKey(source, video) ||
            source.clips[0].id === secondId || revisionId === first.id ||
            current.projects.filter(p => p.id === sourceId).length !== 1) {
          throw new ProjectCopyError("Copy not confirmed. Check Projects before trying again.");
        }
        const edited = twoViewLayout(copy, video, layout.side, secondId);
        // Keep the copied baseline for Undo. No intermediate save, chat or recognition.
        const after: EditRevision = {
          ...structuredClone(first), id: revisionId, label: layout.label,
          clips: structuredClone(edited.clips),
          captionAppearance: structuredClone(edited.captionAppearance),
        };
        return { ...current, projects: [
          { ...edited, revisions: [first, after], revisionIndex: 1 }, ...current.projects,
        ] };
      }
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
