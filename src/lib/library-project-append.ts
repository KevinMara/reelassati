import type { Asset, EditProject, EditRevision, WorkspaceDocument } from "@contracts/workspace";
import { appendEditorRevisions } from "./editor-history";
import { contentDuration } from "./edit-timeline";
import { placeLibraryAsset } from "./library-insertion";
import { signedMediaIdentity } from "./workspace-media-links";

/** Stage a new blank edit with its first existing Library item in one write.
 * Never union snapshots or recreate a missing asset from the older tab. */
export function stageLibraryProject(
  fresh: WorkspaceDocument,
  draft: EditProject,
  selected: Asset,
  measured: Pick<Asset, "duration" | "width" | "height">,
  newId: (prefix: string) => string,
  snapshot: (project: EditProject, label: string) => EditRevision
) {
  const sources = fresh.assets.filter(a => a.id === selected.id);
  const [source] = sources;
  if (draft.template !== "blank" || draft.clips.length || draft.revisions.length !== 1 ||
      fresh.projects.some(p => p.id === draft.id) ||
      sources.length !== 1 || selected.status !== "ready" || source.status !== "ready" ||
      source.kind !== selected.kind || source.size !== selected.size ||
      source.contentType !== selected.contentType || source.createdAt !== selected.createdAt ||
      source.parentAssetId !== selected.parentAssetId ||
      source.duration !== selected.duration || source.width !== selected.width ||
      source.height !== selected.height) return;
  if (source.url !== selected.url) {
    const old = signedMediaIdentity(selected.url), next = signedMediaIdentity(source.url);
    if (!old || !next || old.origin !== next.origin || old.path !== next.path) return;
  }

  // Take names, folders, signed URLs and other metadata from the fresh record.
  const asset = {
    ...source, duration: measured.duration ?? source.duration,
    width: measured.width ?? source.width, height: measured.height ?? source.height,
  };
  const clips = [placeLibraryAsset(draft, asset, newId("clip"), 0)];
  const inserted = {
    ...draft, clips, duration: contentDuration(clips), activeAssetId: asset.id,
    updatedAt: new Date().toISOString(),
  };
  const project = {
    ...inserted,
    ...appendEditorRevisions(draft, [snapshot(inserted, "Added " + asset.name)], draft.revisions[0]),
  };
  const events = [
    { id: newId("event"), type: "project" as const, label: "Library media added",
      detail: asset.name, createdAt: inserted.updatedAt },
    { id: newId("event"), type: "project" as const, label: "Project created",
      detail: project.title, createdAt: project.createdAt },
  ];
  const next = {
    ...fresh,
    assets: fresh.assets.map(a => a === source ? asset : a),
    projects: [project, ...fresh.projects],
    activity: [...events, ...fresh.activity],
  };
  // Only for a definite rejection. A lost acknowledgment keeps its write receipt.
  // Never remove a changed draft or any later local edits from the backup.
  function undoConflict(current: WorkspaceDocument): WorkspaceDocument {
    if (!current.projects.includes(project)) return current;
    return {
      ...current,
      assets: current.assets.map(a => a === asset ? source : a),
      projects: current.projects.filter(p => p !== project),
      activity: current.activity.filter(e => !events.some(created => created === e)),
    };
  }
  return { asset, next, undoConflict };
}
