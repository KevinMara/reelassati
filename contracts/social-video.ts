export type SocialVideoProvider =
  "instagram" | "tiktok" | "facebook" | "youtube" | "x";

export function facebookVideoHost(host: string) {
  return ["facebook.com", "www.facebook.com", "m.facebook.com"].includes(host);
}

export function facebookVideoId(url: URL): string | undefined {
  if (!facebookVideoHost(url.hostname)) return;
  const ids = url.searchParams.getAll("v");
  if (ids.length > 1) return;
  if (/^\/(?:watch(?:\/live)?\/?|video\.php)$/.test(url.pathname))
    return ids.length === 1 && /^\d+$/.test(ids[0]) ? ids[0] : undefined;

  // Shared posts can insert a single title slug before the numeric video ID.
  // A second numeric segment or conflicting query would make the ID ambiguous.
  const post = /^\/([\w.-]+)\/videos\/(?:([\w-]{1,200})\/)?(\d+)\/?$/.exec(url.pathname);
  if (post) {
    if (/^(?:login(?:\.php)?|checkpoint|consent|recover|two_step_verification|unsupportedbrowser)$/i.test(post[1]))
      return;
    if (post[2] && !/[a-z]/i.test(post[2])) return;
  }
  const pathId = post?.[3] ?? /^\/reel\/(\d+)\/?$/.exec(url.pathname)?.[1];
  return ids.length === 0 || ids[0] === pathId ? pathId : undefined;
}

/** Keep the initial request, redirects and player lookup bound to one video. */
export function youtubeVideoId(url: URL): string | undefined {
  const host = url.hostname.replace(/^www\./, "");
  const short = host === "youtu.be";
  if (!short && host !== "youtube.com" && host !== "m.youtube.com") return;
  const ids = url.searchParams.getAll("v");
  if (ids.length > 1) return;
  if (!short && url.pathname === "/watch")
    return ids.length === 1 && /^[\w-]{11}$/.test(ids[0]) ? ids[0] : undefined;
  const route = short
    ? /^\/([\w-]{11})\/?$/
    : /^\/(?:shorts|embed)\/([\w-]{11})\/?$/;
  const pathId = route.exec(url.pathname)?.[1];
  return ids.length === 0 || ids[0] === pathId ? pathId : undefined;
}

/** A creator share and a canonical link identify the same case-sensitive post. */
export function instagramPostId(url: URL): string | undefined {
  if (!["instagram.com", "www.instagram.com"].includes(url.hostname)) return;
  const post = /^\/(?:([\w.]{1,30})\/)?(?:p|reel|reels|tv)\/([\w-]+)\/?$/.exec(url.pathname);
  if (!post) return;
  const creator = post[1];
  if (creator && (
    /^\.|\.$|\.\./.test(creator) ||
    /^(?:accounts|challenge|checkpoint|consent|login|oauth|api|p|reel|reels|tv)$/i.test(creator)
  )) return;
  return post[2];
}

/** Only known public post routes; not profiles, arbitrary hosts or login pages. */
export function socialVideoSource(
  value: string
): { provider: SocialVideoProvider; url: string } | undefined {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port)
      return;
    const host = url.hostname.replace(/^www\./, "");
    let provider: SocialVideoProvider | undefined;
    if (instagramPostId(url)) {
      provider = "instagram";
      // Discard the optional handle before passing the link to the importer.
      url.pathname = url.pathname.replace(/^\/[\w.]+\/(?=(?:p|reel|reels|tv)\/[\w-]+\/?$)/, "/");
    }
    if (
      ["tiktok.com", "m.tiktok.com"].includes(host) &&
      /^\/@[^/]+\/video\/\d+\/?$/.test(url.pathname)
    )
      provider = "tiktok";
    if (
      ["vm.tiktok.com", "vt.tiktok.com"].includes(host) &&
      /^\/[\w-]+\/?$/.test(url.pathname)
    )
      provider = "tiktok";
    if (facebookVideoId(url)) provider = "facebook";
    if (youtubeVideoId(url)) provider = "youtube";
    if (
      ["x.com", "twitter.com"].includes(host) &&
      /^\/[^/]+\/status\/\d+\/?$/.test(url.pathname)
    )
      provider = "x";
    if (!provider) return;
    url.hash = "";
    for (const key of [...url.searchParams.keys()])
      if (key !== "v") url.searchParams.delete(key);
    return { provider, url: url.href };
  } catch {
    return;
  }
}

export const SOCIAL_VIDEO_UNAVAILABLE =
  "This video isn't available right now. Try another link or upload the file.";
