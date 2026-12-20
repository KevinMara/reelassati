import { editorSignInNext, resolveSavedProject } from "./auth-next";
import { selectedBrand } from "./workspace-scope";

type Snapshot = { profile: { email: string }; projects: readonly { id: string }[] };

type Entry = {
  route: string;
  project: string;
  stop: AbortController;
  failure?: TypeError;
};
let entry: Entry | undefined;

function missingEditor(error: unknown): error is TypeError {
  const prefix = "Failed to fetch dynamically imported module: " + window.location.origin + "/assets/EditorPage-";
  return error instanceof TypeError && error.message.startsWith(prefix) &&
    /^[\w-]{8,64}\.js$/.test(error.message.slice(prefix.length));
}

const failedImports = new WeakMap<TypeError, string>();

/** Match only the actual lazy import and its own Vite event. React.lazy
 * caches rejected promises, so don't reuse evidence for another project. */
export async function loadEditorModule<T>(load: () => Promise<T>) {
  const href = window.location.href;
  let failure: TypeError | undefined;
  const observe = ({ payload }: WindowEventMap["vite:preloadError"]) => {
    if (missingEditor(payload)) failure = payload;
  };
  window.addEventListener("vite:preloadError", observe);
  try {
    return await load();
  } catch (error) {
    if (failure && error === failure && window.location.href === href)
      failedImports.set(failure, window.location.hash.slice(1));
    throw error;
  } finally {
    window.removeEventListener("vite:preloadError", observe);
  }
}

export function failedEditorRoute(error: unknown) {
  return error instanceof TypeError ? failedImports.get(error) : undefined;
}

/** A new tab has its own brand selection. Hand off only a canonical
 * locator, subject to another ownership check against the fresh workspace. */
export function savedEditorTab(route: string, owner: string, workspace?: Snapshot) {
  const edit = "/dashboard/edit";
  if (!workspace || !owner || !route.startsWith(edit + "?") || !window.navigator.onLine ||
      window.location.href !== window.location.origin + "/#" + route) return;
  const target = editorSignInNext(edit, route.slice(edit.length));
  if (!target) return;
  const url = new URL(target, window.location.origin);
  if (resolveSavedProject(url.pathname, url.search, owner, workspace) !== route) return;
  try {
    if (selectedBrand(owner.toLowerCase()) === "default")
      return window.location.origin + "/#" + target;
  } catch {
    // Unknown tab-local scope. Keep the existing manual Refresh option.
  }
}

/** Called once before React starts, after normalizing shared links.
 * Only watch a direct, inert saved-project URL. Never replay a reload,
 * history traversal, auth callback, import or an in-app navigation. */
export function watchSavedEditorEntry() {
  const { location, performance } = window;
  const match = /^#\/dashboard\/edit\?project=(project-[\w-]{1,120}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.exec(location.hash);
  if (!match || location.pathname !== "/" || location.search) return;
  const navigation = performance.getEntriesByType?.("navigation")[0] as
    PerformanceNavigationTiming | undefined;
  const route = location.hash.slice(1);
  if (navigation?.type !== "navigate" ||
      ![location.origin + "/", location.origin + route].includes(navigation.name.split("#")[0])) return;

  const stop = new AbortController();
  const candidate: Entry = { route, project: match[1], stop };
  entry = candidate;
  const cancel = () => stop.abort();
  const timeout = window.setTimeout(cancel, 30_000);
  stop.signal.addEventListener("abort", () => {
    window.clearTimeout(timeout);
    entry = undefined;
  });
  const options = { signal: stop.signal, capture: true };
  for (const event of ["pointerdown", "click", "keydown", "input", "change", "submit",
    "drop", "popstate", "hashchange", "pagehide"])
    window.addEventListener(event, cancel, options);

  // Vite dispatches the same error it throws into React. A component render
  // error or a failed nested tool must never initiate a page refresh.
  window.addEventListener("vite:preloadError", ({ payload }) => {
    if (missingEditor(payload)) candidate.failure = payload;
  }, options);
}

/** The inner route boundary is the sole caller. The ordinary Refresh button
 * remains usable if any precondition is missing or the browser blocks reload. */
export function recoverSavedEditorEntry(
  error: unknown,
  route: string,
  owner: string,
  workspace?: Snapshot
) {
  const pending = entry;
  if (!pending) return;
  pending.stop.abort();
  if (!pending.failure || pending.failure !== error || route !== pending.route ||
      window.location.href !== window.location.origin + "/#" + route ||
      !window.navigator.onLine || !owner ||
      workspace?.profile.email.toLowerCase() !== owner.toLowerCase() ||
      !workspace.projects.some(project => project.id === pending.project)) return;
  try {
    window.location.reload();
  } catch {
    // Keep the boundary's explicit fallback.
  }
}
