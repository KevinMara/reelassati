import type { Asset, EditProject, WorkspaceDocument } from "@contracts/workspace";
import { editSourceAssetIds } from "@contracts/media-attribution";
import { savedAnalyzerReturn } from "@contracts/analyzer-return";
import type { useWorkspace } from "@/providers/workspace";
import { timelineFingerprint } from "./autonomous-live-publish";
import { LibraryExportConflict } from "./workspace-save-error";

const changed = "Your edit changed while saving. Try again.";
type Source = { projectId: string; fingerprint: string };
type Registration = {
  source: Source;
  scope: { ownerEmail: string; brandId: string };
  signal: AbortSignal;
  assertTarget: () => void;
} & Pick<ReturnType<typeof useWorkspace>, "refreshProjectList" | "updateWorkspace">;

/** Compare the actual render inputs. A renewed URL, title or playhead
 * change is not a new edit. The server marks against the saved sources. */
export function libraryExportSource(project: EditProject, assets: Asset[]): Source {
  const sources = new Map(assets.map(a => [a.id, a]));
  const media = [...editSourceAssetIds(project)].sort().map(id => {
    const a = sources.get(id);
    return [id, a?.kind, a?.status, a?.size, a?.contentType, a?.duration,
      a?.width, a?.height, a?.createdAt, a?.provenance?.recordId];
  });
  return { projectId: project.id, fingerprint: JSON.stringify([
    timelineFingerprint(project), project.transcriptProvenance?.recordId, media,
  ]) };
}

function matches(source: Source, workspace: WorkspaceDocument) {
  const project = workspace.projects.find(p => p.id === source.projectId);
  return project && libraryExportSource(project, workspace.assets).fingerprint === source.fingerprint;
}

async function latest(input: Registration) {
  input.signal.throwIfAborted();
  input.assertTarget();
  const current = await input.refreshProjectList(input.signal, "library-export");
  input.signal.throwIfAborted();
  input.assertTarget();
  if (!current || current.profile.email.toLowerCase() !== input.scope.ownerEmail ||
      !current.projects.some(p => p.id === input.source.projectId))
    throw new Error(changed);
  return current;
}

/** Do not upload a render against different saved source footage. */
export async function checkLibrarySource(input: Registration) {
  if (!matches(input.source, await latest(input))) throw new Error(changed);
}

/** Multi-second renders outlive unrelated edits in other tabs. Retry only
 * registration of this one already uploaded object, never rendering, upload,
 * a provider request, or an arbitrary workspace mutation. */
export async function registerLibraryExport(input: Registration, asset: Asset, revisit = false) {
  const { source, scope, signal, updateWorkspace, assertTarget } = input;
  if (revisit) await latest(input);
  let requireStoredFile = revisit;
  const merge = (current: WorkspaceDocument) => {
    signal.throwIfAborted();
    assertTarget();
    if (asset.projectId !== source.projectId || !asset.timelineExport ||
        current.profile.email.toLowerCase() !== scope.ownerEmail ||
        !current.projects.some(p => p.id === source.projectId))
      throw new Error(changed);
    const existing = current.assets.find(a => a.id === asset.id);
    // A user could have deleted, renamed, moved or favorited the movie
    // while the first save was in flight. Never restore a removed file.
    if (!existing && requireStoredFile) throw new Error("This file is no longer in Library.");
    if (existing && (existing.kind !== asset.kind || existing.contentType !== asset.contentType ||
        existing.createdAt !== asset.createdAt || existing.size !== asset.size ||
        existing.status !== "ready" || existing.provenance?.recordId !== asset.provenance?.recordId ||
        (existing.projectId && existing.projectId !== source.projectId)))
      throw new Error(changed);
    const sameProject = matches(source, current);
    const next = {
      ...(existing ?? asset), projectId: source.projectId, timelineExport: true as const,
      duration: asset.duration, width: asset.width, height: asset.height,
      analyzerReturn: savedAnalyzerReturn(asset, asset.analyzerReturn, current, scope),
    };
    if (existing?.timelineExport) {
      if (existing.width !== next.width || existing.height !== next.height ||
        existing.duration !== next.duration || existing.projectId !== next.projectId ||
        existing.analyzerReturn && existing.analyzerReturn.key !== asset.analyzerReturn?.key)
        throw new Error(changed);
      // The exact optimistic snapshot may still need acknowledgement.
      if (existing.analyzerReturn?.key === next.analyzerReturn?.key) return current;
    }
    return {
      ...current,
      assets: [next, ...current.assets.filter(a => a.id !== asset.id)],
      projects: sameProject ? current.projects.map(p =>
        p.id === source.projectId ? { ...p, status: "review" as const } : p
      ) : current.projects,
    };
  };
  const submit = () => updateWorkspace(merge, undefined, "library-export");
  let saved: WorkspaceDocument;
  try {
    saved = await submit();
  } catch (error) {
    if (!(error instanceof LibraryExportConflict)) throw error;
    await latest(input);
    requireStoredFile = true;
    saved = await submit();
  }
  signal.throwIfAborted();
  assertTarget();
  const registered = saved.assets.find(a => a.id === asset.id);
  if (!registered?.timelineExport || registered.projectId !== source.projectId)
    throw new Error(changed);
  return registered;
}
