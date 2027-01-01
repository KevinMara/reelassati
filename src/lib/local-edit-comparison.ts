import { createContext } from "react";
import type {
  EditScope,
  EditVersion,
  EditVerdict,
} from "@contracts/edit-outcomes";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";

type Context = { scope: EditScope; workspace: WorkspaceDocument };
export type LocalDelivery = {
  source: { projectId: string; fingerprint: string };
  scope: EditScope;
  file: Blob;
  revision?: string;
  asset?: Asset;
};
type Entry = {
  consent: true;
  verdict: EditVerdict;
  project: EditProject;
  current: () => Context | undefined;
  delivery: () => LocalDelivery | undefined;
  signal: AbortSignal;
};

export function sameEditScope(a: EditScope, b: EditScope) {
  return (
    a.ownerId === b.ownerId &&
    a.ownerEmail.toLowerCase() === b.ownerEmail.toLowerCase() &&
    a.brandId === b.brandId
  );
}

/** Created by the signed dashboard provider, never shared between accounts,
 * tabs, reloads or brands. No browser storage, mutation or analytics call. */
export function createLocalEditComparison() {
  let versions: readonly EditVersion[] = [];
  let serial = 0;
  let active: AbortController | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const cancel = () => {
    serial++;
    active?.abort();
    active = undefined;
  };
  return {
    subscribe(callback: () => void) {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    read: () => versions,
    clear() {
      cancel();
      versions = [];
      notify();
    },
    async record(entry: Entry) {
      if (entry.consent !== true || entry.signal.aborted) return false;
      cancel();
      const seq = serial;
      const run = new AbortController();
      active = run;
      const abort = () => run.abort();
      entry.signal.addEventListener("abort", abort, { once: true });
      try {
        const atStart = entry.current();
        if (!atStart) return false;
        const { scope } = atStart;
        const delivery = entry.delivery();
        const { editVersion, scopedMedia } =
          await import("@contracts/edit-outcomes");
        const { exportRevision } = await import("@contracts/export-review");
        const { libraryExportSource } =
          await import("./register-library-export");
        if (run.signal.aborted) return false;
        const checked = (ctx: Context | undefined) => {
          if (!ctx || !sameEditScope(scope, ctx.scope)) return;
          const projects = ctx.workspace.projects.filter(
            p => p.id === entry.project.id
          );
          if (projects.length !== 1) return;
          const project = projects[0];
          const expected = libraryExportSource(project, ctx.workspace.assets);
          const version = editVersion(
            scope,
            ctx.workspace,
            project,
            entry.verdict
          );
          if (
            !version ||
            libraryExportSource(entry.project, ctx.workspace.assets)
              .fingerprint !== expected.fingerprint ||
            exportRevision(entry.project) !== exportRevision(project)
          )
            return;
          const saved = delivery?.asset;
          if (
            delivery &&
            (!sameEditScope(scope, delivery.scope) ||
              delivery.source.projectId !== project.id ||
              delivery.source.fingerprint !== expected.fingerprint ||
              (delivery.revision &&
                delivery.revision !== exportRevision(project)))
          )
            return;
          if (!saved) return version;
          const matches = ctx.workspace.assets.filter(
            asset => asset.id === saved.id
          );
          if (
            matches.length !== 1 ||
            saved.projectId !== project.id ||
            saved.kind !== "video" ||
            saved.timelineExport !== true ||
            saved.status !== "ready" ||
            matches[0].kind !== "video" ||
            matches[0].status !== "ready" ||
            matches[0].timelineExport !== true ||
            saved.size !== delivery!.file.size ||
            saved.contentType !== delivery!.file.type ||
            scopedMedia(scope, saved) !== scopedMedia(scope, matches[0])
          )
            return;
          return version;
        };
        const proposal = checked(atStart);
        if (
          !proposal ||
          versions.some(
            v =>
              v.project !== proposal.project ||
              v.platform !== proposal.platform ||
              v.sources !== proposal.sources
          )
        )
          return false;
        const before = versions.find(v => v.version === proposal.version);
        if (!before && versions.length >= 2) return false;
        let evidence = before?.delivery;
        if (delivery) {
          const { exportFileDigest } = await import("./analyzer-media");
          const sha = await exportFileDigest(delivery.file, run.signal);
          if (!sha || (evidence && evidence.sha !== sha)) return false;
          const asset = delivery.asset
            ? scopedMedia(scope, delivery.asset)
            : undefined;
          if (evidence?.asset && asset && evidence.asset !== asset)
            return false;
          // A second registration of the same delivered movie cannot create
          // an independent observation for a different cut.
          if (
            versions.some(
              v =>
                v !== before &&
                (v.delivery?.sha === sha ||
                  (asset && asset === v.delivery?.asset))
            )
          )
            return false;
          evidence = { sha, asset: asset ?? evidence?.asset };
        }
        if (seq !== serial || run.signal.aborted || entry.signal.aborted)
          return false;
        const final = checked(entry.current());
        if (!final || JSON.stringify(proposal) !== JSON.stringify(final))
          return false;
        const next: EditVersion = Object.freeze({
          ...proposal,
          ...(evidence ? { delivery: Object.freeze(evidence) } : {}),
        });
        if (before && JSON.stringify(before) === JSON.stringify(next))
          return true;
        versions = Object.freeze(
          before
            ? versions.map(v => (v === before ? next : v))
            : [...versions, next]
        );
        notify();
        return true;
      } catch {
        return false;
      } finally {
        entry.signal.removeEventListener("abort", abort);
        if (active === run) active = undefined;
      }
    },
  };
}

export const LocalEdits = createContext<ReturnType<
  typeof createLocalEditComparison
> | null>(null);
