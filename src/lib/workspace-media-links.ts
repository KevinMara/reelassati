import type { Asset, WorkspaceDocument } from "@contracts/workspace";

const RENEW_BEFORE_MS = 60_000;

export function signedMediaIdentity(url: string) {
  try {
    const parsed = new URL(url, "https://workspace.invalid");
    const expires = Number(parsed.searchParams.get("expires"));
    if (!/^\/api\/media\/[^/]+$/.test(parsed.pathname) ||
        !parsed.searchParams.has("token") || !Number.isFinite(expires) || expires <= 0)
      return undefined;
    return { origin: parsed.origin, path: parsed.pathname, expires: expires * 1000 };
  } catch { return undefined; }
}

export function nextMediaLinkRefresh(assets: Asset[], now = Date.now()) {
  const expirations = assets.flatMap(asset => {
    const media = signedMediaIdentity(asset.url);
    return media ? [media.expires] : [];
  });
  return expirations.length ? Math.max(0, Math.min(...expirations) - now - RENEW_BEFORE_MS) : null;
}

/** A link refresh is not a workspace reload or save acknowledgement. Keep
 * every local edit, deletion, name, revision and project unchanged. */
export function renewWorkspaceMediaLinks(current: WorkspaceDocument, incoming: Asset[]) {
  const fresh = new Map(incoming.map(asset => [asset.id, asset]));
  let changed = false;
  const assets = current.assets.map(asset => {
    const replacement = fresh.get(asset.id);
    const oldLink = signedMediaIdentity(asset.url);
    const newLink = replacement && signedMediaIdentity(replacement.url);
    if (!oldLink || !newLink || oldLink.origin !== newLink.origin ||
        oldLink.path !== newLink.path || newLink.expires <= oldLink.expires)
      return asset;
    changed = true;
    return { ...asset, url: replacement!.url };
  });
  return changed ? { ...current, assets } : current;
}

/** Reuse an authenticated read even when the revision did not change.
 * A missing or revoked source must not keep rotating unrelated URLs and
 * rescheduling the renewal timer every minute. */
export function renewDueWorkspaceMediaLinks(
  current: WorkspaceDocument,
  incoming: WorkspaceDocument,
  now = Date.now()
) {
  if (current.profile.email.toLowerCase() !== incoming.profile.email.toLowerCase())
    return current;
  const cutoff = now + RENEW_BEFORE_MS;
  const due = new Set(current.assets.filter(a =>
    (signedMediaIdentity(a.url)?.expires ?? Infinity) <= cutoff
  ).map(a => a.id));
  if (!due.size) return current;
  return renewWorkspaceMediaLinks(current, incoming.assets.filter(a =>
    due.has(a.id) && (signedMediaIdentity(a.url)?.expires ?? 0) > cutoff
  ));
}
