import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  createEmptyWorkspace,
  type CapabilityState,
  type WorkspaceDocument,
} from "@contracts/workspace";
import {
  captureUploadRequestScope,
  type UploadRequestScope,
  platformApi,
  PlatformApiError,
} from "@/lib/platform-api";
import { AdjustmentAcknowledgement } from "@/lib/adjustment-drafts";
import { selectedBrand } from "@/lib/workspace-scope";
import { loadInitialWorkspace } from "@/lib/workspace-load";
import { WorkspaceSaveLifecycle } from "@/lib/workspace-save-lifecycle";
import { nextMediaLinkRefresh, renewDueWorkspaceMediaLinks } from "@/lib/workspace-media-links";
import { reconcileAcknowledgedWorkspace, samePendingSnapshot } from "@/lib/workspace-save-reconcile";
import { AnalyzerSaveConflict, LibraryExportConflict, workspaceSaveError } from "@/lib/workspace-save-error";
import { translateUi, useUiText } from "@/lib/i18n/ui";
import {
  workspaceLoadIssue,
  workspaceLoadMessages,
  type WorkspaceLoadIssue,
} from "@/lib/i18n/workspace-load-issue";
import { useAuth } from "@/hooks/useAuth";
import { editorSignInNext, rememberAuthNext, safeDashboardNext } from "@/lib/auth-next";

const EMPTY_CAPABILITIES: CapabilityState = {
  persistence: false,
  uploads: false,
  ai: false,
  analysis: false,
  transcription: false,
  speech: false,
  imageGeneration: false,
  videoGeneration: false,
  publishing: false,
  missing: [],
  modelRoutes: [],
};

export const WORKSPACE_SAVES_CHANNEL = "reelassati-workspace-saves";

type WorkspaceReadPurpose = "library-import" | "analyzer-project" | "library-view" | "library-export";

type DocumentScope = Pick<UploadRequestScope, "ownerEmail" | "brandId"> & { ownerId?: string };

function sameDocumentScope(loaded: DocumentScope, next: DocumentScope) {
  return loaded.ownerEmail === next.ownerEmail && loaded.brandId === next.brandId &&
    (!loaded.ownerId || loaded.ownerId === next.ownerId);
}

interface WorkspaceContextValue {
  workspace: WorkspaceDocument;
  /** Read synchronously inside async tasks; rendered state may be one update behind. */
  getWorkspaceSnapshot: () => WorkspaceDocument;
  getUntouchedWorkspace: () => WorkspaceDocument | undefined;
  capabilities: CapabilityState;
  loading: boolean;
  saving: boolean;
  error: string | null;
  updateWorkspace: (
    updater:
      WorkspaceDocument | ((current: WorkspaceDocument) => WorkspaceDocument),
    undoRejected?: (current: WorkspaceDocument, cause?: unknown) => WorkspaceDocument,
    isolatedWrite?: "library-export" | "analysis"
  ) => Promise<WorkspaceDocument>;
  adoptWorkspace: (workspace: WorkspaceDocument) => void;
  refresh: () => Promise<boolean>;
  renewMediaLinks: () => Promise<void>;
  refreshProjectList: (signal: AbortSignal, purpose?: WorkspaceReadPurpose) => Promise<WorkspaceDocument | undefined>;
  watchProjectList: (purpose?: "library-view") => () => void;
  retrySave: () => Promise<void>;
  canRetrySave: boolean;
  saveConflict: boolean;
  /** Check again just before starting a paid request from a loaded document. */
  canSubmitForWorkspace: (scope: UploadRequestScope) => boolean;
  /** Bind a paid action to this document before preparing or dispatching it. */
  captureForWorkspace: () => Promise<UploadRequestScope>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { logout, user, loading: authLoading } = useAuth();
  const acknowledgeAdjustments = useContext(AdjustmentAcknowledgement);
  const location = useLocation();
  const navigate = useNavigate();
  const [workspace, setWorkspace] = useState<WorkspaceDocument>(() =>
    createEmptyWorkspace("creator@reelassati.local")
  );
  const [capabilities, setCapabilities] =
    useState<CapabilityState>(EMPTY_CAPABILITIES);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const ui = useUiText();
  const [failure, setError] = useState<
    WorkspaceLoadIssue | { saveError: string } | null
  >(null);
  const error = failure
    ? ui(typeof failure === "object" ? failure.saveError : workspaceLoadMessages[failure])
    : null;
  const [openingSignIn, setOpeningSignIn] = useState(false);
  const [saveConflict, setSaveConflict] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const unsavedRef = useRef(false);
  const saveChannel = useRef<BroadcastChannel | null>(null);
  const projectList = useRef<{ pending?: symbol; check?: () => void }>({});
  const currentRef = useRef(workspace);
  // A late callback can run after selection changes, before navigation. Never
  // infer the old document's destination from the new session or its revision.
  const loadedScope = useRef<DocumentScope | undefined>(undefined);
  const [renderedScope, setRenderedScope] = useState<DocumentScope>();
  const ownsDocument = useCallback((request?: UploadRequestScope) => {
    const loaded = loadedScope.current;
    return !!loaded && (!renderedScope || sameDocumentScope(renderedScope, loaded)) &&
      loaded.ownerEmail === currentRef.current.profile.email.toLowerCase() &&
      selectedBrand(loaded.ownerEmail) === loaded.brandId &&
      (!request || sameDocumentScope(loaded, request));
  }, [renderedScope]);
  const saveChainRef = useRef(Promise.resolve());
  const queuedSnapshots = useRef(new Set<{ workspace: WorkspaceDocument; epoch: number }>());
  const mutationRef = useRef(0);
  const initialRead = useRef(false);
  const serverRevisionRef = useRef(0);
  const saveLifecycle = useRef(new WorkspaceSaveLifecycle());
  const readyRef = useRef(false);
  const saveConflictRef = useRef(false);
  const uncertainSave = useRef<{
    workspace: WorkspaceDocument;
    scope: Awaited<ReturnType<typeof captureUploadRequestScope>>;
    writeId: string;
    epoch: number;
  } | null>(null);
  const mediaRefreshInFlight = useRef(false);
  const mediaRefreshAfter = useRef(0);
  const mediaRefreshContext = useRef(0);

  // Every mutation below writes this ref before publishing React state. Never
  // mirror an older render back into it: in-flight editing reads the latest ref.
  const getWorkspaceSnapshot = useCallback(() => currentRef.current, []);
  // The initial read increments the counter once. A later write increments
  // it synchronously, before React publishes saving or any optimistic data.
  const getUntouchedWorkspace = useCallback(() =>
    initialRead.current && readyRef.current && ownsDocument() && mutationRef.current === 1 && saveLifecycle.current.isIdle() &&
    !unsavedRef.current && !saveConflictRef.current && !uncertainSave.current
      ? currentRef.current : undefined, [ownsDocument]);

  useEffect(() => {
    if (authLoading || !user?.id || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(WORKSPACE_SAVES_CHANNEL);
    const list = projectList.current;
    saveChannel.current = channel;
    // Keep only an invalidation, even while the board is unmounted. This
    // channel never receives its own posts and carries no workspace data.
    channel.onmessage = event => {
      if (event.data !== null) return;
      list.pending = Symbol();
      list.check?.();
    };
    return () => {
      list.pending = undefined;
      saveChannel.current = null;
      channel.onmessage = null;
      channel.close();
    };
  }, [authLoading, user?.id]);

  const setWorkspaceUnsaved = useCallback((next: boolean) => {
    unsavedRef.current = next;
    setUnsaved(next);
  }, []);

  const acceptMediaLinks = useCallback((incoming: WorkspaceDocument) => {
    const renewed = renewDueWorkspaceMediaLinks(currentRef.current, incoming);
    if (renewed !== currentRef.current) {
      currentRef.current = renewed;
      setWorkspace(renewed);
    }
  }, []);

  const refreshProjectList = useCallback(async (signal: AbortSignal, purpose?: WorkspaceReadPurpose) => {
    const pending = projectList.current.pending;
    const mutation = mutationRef.current;
    const context = mediaRefreshContext.current;
    const clean = () =>
      !signal.aborted &&
      readyRef.current && ownsDocument() &&
      !unsavedRef.current &&
      !saveConflictRef.current &&
      !uncertainSave.current &&
      saveLifecycle.current.isIdle() &&
      mutationRef.current === mutation &&
      mediaRefreshContext.current === context;

    if (!clean()) return;
    try {
      const scope = await captureUploadRequestScope();
      if (!clean() || !ownsDocument(scope)) return;
      const result = await platformApi.workspace(scope);
      if (
        !clean() ||
        !ownsDocument(scope) ||
        result.workspace.profile.email.toLowerCase() !== scope.ownerEmail ||
        !Number.isSafeInteger(result.workspace.revision) ||
        result.workspace.revision < serverRevisionRef.current
      ) return;
      // Only a valid read can consume a signal, and only the one it saw.
      if (pending === projectList.current.pending) projectList.current.pending = undefined;
      if (!purpose && result.workspace.revision === serverRevisionRef.current) {
        acceptMediaLinks(result.workspace);
        return;
      }

      currentRef.current = result.workspace;
      serverRevisionRef.current = result.workspace.revision;
      setWorkspace(result.workspace);
      setCapabilities(result.capabilities);
      return result.workspace;
    } catch {
      // Keep the current list usable if a passive refresh fails.
    }
  }, [acceptMediaLinks, ownsDocument]);

  const watchProjectList = useCallback((purpose?: "library-view") => {
    const list = projectList.current;
    const lifetime = new AbortController();
    const { signal } = lifetime;
    let reading = false;
    let revisit = false;
    // A detached Style render inserts its Library asset without changing the
    // workspace revision or broadcasting from the initiating tab.
    const library = purpose === "library-view";
    const read = async (visible = false) => {
      if (signal.aborted || (!visible && !list.pending)) return;
      if (reading) {
        if (library && visible) revisit = true;
        return;
      }
      const pending = list.pending;
      reading = true;
      await refreshProjectList(signal, purpose);
      reading = false;
      // Coalesce signals during a read. A failed read alone must not loop.
      const returned = revisit;
      revisit = false;
      if (returned || (list.pending && list.pending !== pending)) void read(returned);
    };
    const check = () => void read();
    list.check = check;
    window.addEventListener("online", () => void read(library), { signal });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void read(true);
    }, { signal });
    void read(library);
    return () => {
      lifetime.abort();
      if (list.check === check) list.check = undefined;
    };
  }, [refreshProjectList]);

  const refresh = useCallback(async () => {
    const pending = projectList.current.pending;
    mediaRefreshContext.current += 1;
    const epoch = saveLifecycle.current.reset();
    uncertainSave.current = null;
    readyRef.current = false;
    setReady(false);
    setSaving(false);
    setLoading(true);
    setError(null);
    try {
      const scope = await captureUploadRequestScope();
      if (!saveLifecycle.current.current(epoch)) return false;
      const result = await loadInitialWorkspace(scope, () =>
        saveLifecycle.current.current(epoch)
      );
      if (!result) return false;
      if (!saveLifecycle.current.current(epoch)) return false;
      if (pending === projectList.current.pending) projectList.current.pending = undefined;
      if (scope.ownerEmail !== result.workspace.profile.email.toLowerCase() ||
          scope.brandId !== selectedBrand(scope.ownerEmail))
        throw new PlatformApiError(workspaceLoadMessages.scope, 409);
      loadedScope.current = scope;
      setRenderedScope(scope);
      initialRead.current = mutationRef.current === 0;
      mutationRef.current += 1;
      setWorkspace(result.workspace);
      currentRef.current = result.workspace;
      serverRevisionRef.current = result.workspace.revision;
      setCapabilities(result.capabilities);
      readyRef.current = true;
      saveConflictRef.current = false;
      setReady(true);
      setSaveConflict(false);
      setWorkspaceUnsaved(false);
      return true;
    } catch (cause) {
      if (!saveLifecycle.current.current(epoch)) return false;
      setError(workspaceLoadIssue(cause));
      return false;
    } finally {
      if (saveLifecycle.current.current(epoch)) setLoading(false);
    }
  }, [setWorkspaceUnsaved]);

  useEffect(() => {
    if (authLoading) return;
    let active = true;
    queueMicrotask(() => {
      if (active) void refresh();
    });
    const lifecycle = saveLifecycle.current;
    return () => {
      active = false;
      mediaRefreshContext.current += 1;
      lifecycle.reset();
      readyRef.current = false;
    };
  }, [authLoading, user?.id, refresh]);

  const renewMediaLinks = useCallback(async () => {
    if (!readyRef.current || !ownsDocument() || document.visibilityState === "hidden" ||
        mediaRefreshInFlight.current || Date.now() < mediaRefreshAfter.current ||
        nextMediaLinkRefresh(currentRef.current.assets) !== 0) return;
    mediaRefreshInFlight.current = true;
    const context = mediaRefreshContext.current;
    // This is an authenticated storage read, never an inference request.
    // Failed reads wait for focus, reconnect or navigation. Returning from
    // the editor need not change visibility or fire a window focus event.
    mediaRefreshAfter.current = Date.now() + 60_000;
    try {
      const scope = await captureUploadRequestScope();
      if (!ownsDocument(scope)) return;
      const result = await platformApi.workspace(scope);
      if (context !== mediaRefreshContext.current || !readyRef.current || !ownsDocument(scope) ||
          result.workspace.profile.email.toLowerCase() !== scope.ownerEmail) return;
      acceptMediaLinks(result.workspace);
    } catch {
      // Do not turn a temporary preview refresh failure into a save failure.
    } finally { mediaRefreshInFlight.current = false; }
  }, [acceptMediaLinks, ownsDocument]);

  useEffect(() => {
    if (!ready) return;
    const onActivity = () => { void renewMediaLinks(); };
    const delay = nextMediaLinkRefresh(workspace.assets);
    const timer = delay === null ? undefined : window.setTimeout(onActivity,
      Math.max(delay, mediaRefreshAfter.current - Date.now(), 0));
    window.addEventListener("focus", onActivity);
    window.addEventListener("online", onActivity);
    document.addEventListener("visibilitychange", onActivity);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onActivity);
      window.removeEventListener("online", onActivity);
      document.removeEventListener("visibilitychange", onActivity);
    };
  }, [ready, workspace.assets, user?.id, location.key, renewMediaLinks]);

  const updateWorkspace = useCallback(
    async (
      updater:
        WorkspaceDocument | ((current: WorkspaceDocument) => WorkspaceDocument),
      undoRejected?: (current: WorkspaceDocument, cause?: unknown) => WorkspaceDocument,
      isolatedWrite?: "library-export" | "analysis"
    ) => {
      if (!readyRef.current) {
        throw new Error(
          "The workspace has not loaded, so changes are blocked."
        );
      }
      if (saveConflictRef.current) {
        throw new Error(
          translateUi(
            "Editing is paused to prevent an overwrite. Download a backup of your changes, then reload the server copy."
          )
        );
      }
      if (!ownsDocument()) throw new Error(workspaceLoadMessages.scope);
      const { ownerEmail, brandId } = loadedScope.current!;
      // Start authentication now, while keeping optimistic mutations ordered.
      // Resolve failures as values until this save reaches the queue head.
      const scopeResult = captureUploadRequestScope().then(
        scope => ({ scope, error: null }),
        error => ({ scope: null, error })
      );
      // Only a confirmed rejection of an isolated registration or report can
      // be discarded and retried. Never rebase user edits or a prior save
      // whose acknowledgement could have been lost.
      const beforeWrite = (isolatedWrite === "library-export" || isolatedWrite === "analysis") && !undoRejected &&
        typeof updater === "function" && saveLifecycle.current.isIdle() &&
        !uncertainSave.current && !unsavedRef.current ? currentRef.current : undefined;
      const next =
        typeof updater === "function" ? updater(currentRef.current) : updater;
      if (next.profile.email.toLowerCase() !== ownerEmail || !ownsDocument())
        throw new Error(workspaceLoadMessages.scope);
      const stamped = {
        ...next,
        revision: serverRevisionRef.current,
        updatedAt: new Date().toISOString(),
      };
      const mutation = ++mutationRef.current;
      const epoch = saveLifecycle.current.begin();
      const snapshot = { workspace: stamped, epoch };
      queuedSnapshots.current.add(snapshot);
      const ownsContext = () =>
        saveLifecycle.current.current(epoch) && ownsDocument();
      currentRef.current = stamped;
      setWorkspace(stamped);
      setSaving(true);
      setError(null);

      const save = async () => {
        queuedSnapshots.current.delete(snapshot);
        let pending: typeof uncertainSave.current = null;
        try {
          const captured = await scopeResult;
          if (!ownsContext())
            throw new Error(
              "The workspace changed before this save could run. No newer workspace was modified."
            );
          if (!captured.scope) throw captured.error;
          if (!ownsDocument(captured.scope))
            throw new Error(
              "Your account or brand changed before saving. Reload the intended workspace before editing."
            );
          const uncertain = uncertainSave.current;
          let result: Awaited<ReturnType<typeof platformApi.saveWorkspace>> | undefined;
          if (uncertain && uncertain.epoch === epoch) {
            const recovered = await platformApi.saveWorkspace(
              uncertain.workspace,
              uncertain.scope,
              uncertain.writeId
            );
            if (!ownsContext()) return recovered.workspace;
            serverRevisionRef.current = recovered.workspace.revision;
            uncertainSave.current = null;
            if (samePendingSnapshot(snapshot.workspace, uncertain.workspace))
              result = recovered;
            else acknowledgeAdjustments(ownerEmail, brandId, recovered.workspace);
          }
          if (!result) {
            pending = {
              workspace: { ...snapshot.workspace, revision: serverRevisionRef.current },
              scope: captured.scope,
              writeId: crypto.randomUUID(),
              epoch,
            };
            result = await platformApi.saveWorkspace(
              pending.workspace,
              pending.scope,
              pending.writeId
            );
          }
          if (!ownsContext()) return result.workspace;
          serverRevisionRef.current = result.workspace.revision;
          // Only a server acknowledgement can finish a submitted settings draft.
          // The optimistic workspace may already contain later, unconfirmed edits.
          acknowledgeAdjustments(ownerEmail, brandId, result.workspace);
          const reconciled = reconcileAcknowledgedWorkspace(
            currentRef.current,
            result.workspace,
            mutation,
            mutationRef.current
          );
          currentRef.current = reconciled;
          setWorkspace(reconciled);
          setWorkspaceUnsaved(false);
          setError(null);
          saveChannel.current?.postMessage(null);
          return result.workspace;
        } catch (cause) {
          if (!ownsContext()) throw cause;
          if (beforeWrite && pending && cause instanceof PlatformApiError &&
              cause.status === 409 && !cause.workspaceAcknowledgementPending &&
              mutationRef.current === mutation && currentRef.current === stamped) {
            currentRef.current = beforeWrite;
            setWorkspace(beforeWrite);
            throw isolatedWrite === "analysis" ? new AnalyzerSaveConflict() : new LibraryExportConflict();
          }
          if (undoRejected) {
            // Later optimistic saves can already include the rejected request.
            // Remove only its change from both the visible and queued documents.
            for (const queued of queuedSnapshots.current)
              if (queued.epoch === epoch) queued.workspace = undoRejected(queued.workspace, cause);
            currentRef.current = undoRejected(currentRef.current, cause);
            setWorkspace(currentRef.current);
          }
          if (cause instanceof PlatformApiError && cause.status === 409) {
            saveConflictRef.current = true;
            setSaveConflict(true);
          }
          if (
            pending &&
            (cause instanceof TypeError ||
              (cause instanceof PlatformApiError &&
                (cause.status >= 500 || cause.workspaceAcknowledgementPending)))
          )
            uncertainSave.current = pending;
          setWorkspaceUnsaved(true);
          setError({ saveError: workspaceSaveError(cause) });
          throw cause;
        } finally {
          if (saveLifecycle.current.finish(epoch) === true) setSaving(false);
        }
      };

      const queuedSave = saveChainRef.current.then(save, save);
      saveChainRef.current = queuedSave.then(
        () => undefined,
        () => undefined
      );
      return queuedSave;
    },
    [acknowledgeAdjustments, ownsDocument, setWorkspaceUnsaved]
  );

  const adoptWorkspace = useCallback((next: WorkspaceDocument) => {
    const ownerEmail = next.profile.email.toLowerCase();
    if (loadedScope.current) {
      if (!readyRef.current || !ownsDocument() || loadedScope.current.ownerEmail !== ownerEmail) return;
    } else {
      loadedScope.current = { ownerEmail, brandId: selectedBrand(ownerEmail) };
      setRenderedScope(loadedScope.current);
    }
    const isNewRevision = next.revision > serverRevisionRef.current;
    mediaRefreshContext.current += 1;
    saveLifecycle.current.reset();
    uncertainSave.current = null;
    setSaving(false);
    mutationRef.current += 1;
    serverRevisionRef.current = next.revision;
    currentRef.current = next;
    readyRef.current = true;
    saveConflictRef.current = false;
    setWorkspace(next);
    setReady(true);
    setSaveConflict(false);
    setWorkspaceUnsaved(false);
    setError(null);
    if (isNewRevision) saveChannel.current?.postMessage(null);
  }, [ownsDocument, setWorkspaceUnsaved]);

  const retrySave = useCallback(async () => {
    if (saveConflictRef.current || !readyRef.current) return;
    await updateWorkspace(current => current).catch(() => undefined);
  }, [updateWorkspace]);

  const canSubmitForWorkspace = useCallback((scope: UploadRequestScope) =>
    readyRef.current && !saveConflictRef.current && ownsDocument(scope), [ownsDocument]);

  const captureForWorkspace = useCallback(async () => {
    const scope = await captureUploadRequestScope();
    // Authentication can refresh while a different workspace is opening.
    // Always use this exact scope through preparation, dispatch and recovery.
    if (!canSubmitForWorkspace(scope))
      throw new PlatformApiError(translateUi(saveConflictRef.current
        ? "Editing is paused to prevent an overwrite. Download a backup of your changes, then reload the server copy."
        : workspaceLoadMessages.scope), 409);
    return scope;
  }, [canSubmitForWorkspace]);

  const value = useMemo(
    () => ({
      workspace,
      getWorkspaceSnapshot,
      getUntouchedWorkspace,
      capabilities,
      loading,
      saving,
      error,
      updateWorkspace,
      adoptWorkspace,
      refresh,
      renewMediaLinks,
      refreshProjectList,
      watchProjectList,
      retrySave,
      canRetrySave: unsaved && !saveConflict && !saving,
      saveConflict,
      canSubmitForWorkspace,
      captureForWorkspace,
    }),
    [
      workspace,
      getWorkspaceSnapshot,
      getUntouchedWorkspace,
      capabilities,
      loading,
      saving,
      error,
      updateWorkspace,
      adoptWorkspace,
      refresh,
      renewMediaLinks,
      refreshProjectList,
      watchProjectList,
      retrySave,
      unsaved,
      saveConflict,
      canSubmitForWorkspace,
      captureForWorkspace,
    ]
  );

  const downloadBackup = useCallback(() => {
    const blob = new Blob([JSON.stringify(currentRef.current, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `reelassati-workspace-backup-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 0);
  }, []);

  const openSignIn = useCallback(async () => {
    const next = editorSignInNext(location.pathname, location.search) ??
      safeDashboardNext(`${location.pathname}${location.search}`);
    rememberAuthNext(next);
    setOpeningSignIn(true);
    try {
      await logout();
    } catch {
      // The local auth state is cleared by logout's finally block even when
      // the remote session is already invalid.
    } finally {
      navigate(`/auth/login?next=${encodeURIComponent(next)}`, {
        replace: true,
      });
    }
  }, [location.pathname, location.search, logout, navigate]);

  return (
    <WorkspaceContext.Provider value={value}>
      {!loading && !ready ? (
        <WorkspaceLoadRecovery
          issue={typeof failure === "string" ? failure : "unknown"}
          openingSignIn={openingSignIn}
          openSignIn={() => void openSignIn()}
          retry={() => void refresh()}
        />
      ) : (
        children
      )}
      {ready && (saveConflict || unsaved) ? (
        <WorkspaceSaveRecovery
          saveConflict={saveConflict}
          saving={saving}
          error={error}
          downloadBackup={downloadBackup}
          reloadServerCopy={refresh}
          retrySave={retrySave}
        />
      ) : null}
    </WorkspaceContext.Provider>
  );
}

export function WorkspaceLoadRecovery({
  issue,
  openingSignIn,
  openSignIn,
  retry,
}: {
  issue: WorkspaceLoadIssue;
  openingSignIn: boolean;
  openSignIn: () => void;
  retry: () => void;
}) {
  const ui = useUiText();
  const authenticationRequired = issue === "session";
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6 text-foreground">
      <section role="alert" className="w-full max-w-lg rounded-2xl border border-border bg-surface p-7 shadow-card">
        <p className="mono-eyebrow text-primary">
          {authenticationRequired
            ? ui("Sign-in required")
            : ui("Workspace protected")}
        </p>
        <h1 className="mt-3 text-2xl font-semibold">
          {authenticationRequired
            ? ui("Your session has expired.")
            : ui("Your studio did not load.")}
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-foreground/60">
          {ui(workspaceLoadMessages[issue])}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          {authenticationRequired ? (
            <button
              type="button"
              onClick={openSignIn}
              disabled={openingSignIn}
              className="rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white transition hover:bg-primary-hover disabled:cursor-wait disabled:opacity-60"
            >
              {openingSignIn ? ui("Opening sign in…") : ui("Sign in")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={retry}
            disabled={openingSignIn}
            className={`${
              authenticationRequired
                ? "border border-border bg-background text-foreground hover:border-primary/40"
                : "bg-primary text-white hover:bg-primary-hover"
            } rounded-lg px-4 py-2.5 text-sm font-medium transition disabled:cursor-wait disabled:opacity-60`}
          >
            {ui("Try again")}
          </button>
        </div>
      </section>
    </main>
  );
}

export function WorkspaceSaveRecovery({
  saveConflict,
  saving,
  error,
  downloadBackup,
  reloadServerCopy,
  retrySave,
}: {
  saveConflict: boolean;
  saving: boolean;
  error: string | null;
  downloadBackup: () => void;
  reloadServerCopy: () => void;
  retrySave: () => void;
}) {
  const ui = useUiText();
  return (
    <aside
      role="alert"
      className="fixed bottom-4 right-4 z-[10000] w-[min(420px,calc(100vw-2rem))] rounded-xl border border-amber-500/30 bg-background p-4 shadow-xl"
    >
      <p className="text-sm font-semibold">
        {saveConflict
          ? ui("A newer workspace copy exists.")
          : ui("Some visible changes are not saved.")}
      </p>
      <p className="mt-1 text-xs leading-relaxed text-foreground/60">
        {saveConflict
          ? ui(
              "Editing is paused to prevent an overwrite. Download a backup of your changes, then reload the server copy."
            )
          : error || ui("Download a backup or try saving again.")}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={downloadBackup}
          className="rounded-lg border border-border px-3 py-2 text-xs font-medium"
        >
          {ui("Download local backup")}
        </button>
        <button
          type="button"
          onClick={reloadServerCopy}
          className={`rounded-lg px-3 py-2 text-xs font-medium ${
            saveConflict ? "bg-primary text-white" : "border border-border"
          }`}
        >
          {ui("Reload server copy")}
        </button>
        {!saveConflict ? (
          <button
            type="button"
            onClick={retrySave}
            disabled={saving}
            className="rounded-lg bg-primary px-3 py-2 text-xs font-medium text-white"
          >
            {ui("Retry save")}
          </button>
        ) : null}
      </div>
    </aside>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used within WorkspaceProvider");
  }
  return context;
}
