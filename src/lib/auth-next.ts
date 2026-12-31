const AUTH_NEXT_KEY = "reelassati.authNext";

export function safeDashboardNext(value: string | null | undefined): string {
  if (!value || !value.startsWith("/dashboard") || value.startsWith("//")) {
    return "/dashboard";
  }
  return value;
}

export function rememberAuthNext(value: string | null | undefined): string {
  const next = safeDashboardNext(value);
  if (next !== "/dashboard") sessionStorage.setItem(AUTH_NEXT_KEY, next);
  return next;
}

export function consumeAuthNext(fallback?: string | null): string {
  const stored = sessionStorage.getItem(AUTH_NEXT_KEY);
  sessionStorage.removeItem(AUTH_NEXT_KEY);
  return safeDashboardNext(fallback || stored);
}

const reopen = "/dashboard/reopen-project";

// Analyzer creates UUIDs directly. Other editors also use project-prefixed
// IDs. Both routes carry a locator only, with ownership resolved on return.
export function isSavedProjectId(id: string) {
  return /^(?:project-[a-zA-Z0-9_-]{1,120}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/.test(id);
}

function projectId(search: string) {
  const values = new URLSearchParams(search).getAll("project");
  const id = values[0];
  return values.length === 1 && isSavedProjectId(id)
    ? id : undefined;
}

/** Carry only an inert project locator through the existing password/OAuth flow.
 * A fresh authenticated workspace must resolve it before the editor mounts. */
export function editorSignInNext(path: string, search: string) {
  if (path !== "/dashboard/edit" && path !== reopen) return;
  const id = projectId(search);
  return id ? reopen + "?project=" + id : "/dashboard/edit";
}

export function studioSignIn(path: string, search: string, signedOut: boolean) {
  const next = signedOut ? "/dashboard" : editorSignInNext(path, search);
  return next ? "/auth/login?next=" + encodeURIComponent(next) : "/auth/login";
}

export function resolveSavedProject(
  path: string, search: string, email: string,
  workspace: { profile: { email: string }; projects: readonly { id: string }[] }
) {
  if (path !== reopen) return;
  const id = projectId(search);
  return id && email && workspace.profile.email.toLowerCase() === email.toLowerCase() &&
    workspace.projects.some(project => project.id === id)
    ? "/dashboard/edit?project=" + id
    : "/dashboard";
}
