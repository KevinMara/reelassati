import {
  facebookVideoHost,
  facebookVideoId,
  instagramPostId,
  socialVideoSource,
  youtubeVideoId,
  SOCIAL_VIDEO_UNAVAILABLE,
  type SocialVideoProvider,
} from "../contracts/social-video";
import { PUBLIC_VIDEO_MAX_BYTES } from "../contracts/public-video";
import { preferInstagramAudio } from "./instagram-rendition";
import { publicPlayerUrls } from "./public-player-sources";

// Workers may send no User-Agent. Identify the app on public Facebook pages
// without forwarding the editor's browser, session or account headers.
const FACEBOOK_PAGE_USER_AGENT = "REELassati/1.0 (https://www.reelassati.app/)";

const CDN: Record<SocialVideoProvider, string[]> = {
  instagram: ["cdninstagram.com", "fbcdn.net"],
  facebook: ["fbcdn.net"],
  tiktok: [
    "tiktokcdn.com",
    "tiktokcdn-us.com",
    "tiktokcdn-eu.com",
    "tiktokv.com",
    "byteoversea.com",
    "ibytedtos.com",
  ],
  youtube: ["googlevideo.com"],
  x: ["video.twimg.com"],
};
export function allowedSocialMediaUrl(
  value: string,
  provider: SocialVideoProvider
) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      CDN[provider].some(
        domain => url.hostname === domain || url.hostname.endsWith(`.${domain}`)
      )
    );
  } catch {
    return false;
  }
}

function decodeHtml(text: string) {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#(?:x([0-9a-f]+)|(\d+));/gi, (_, hex, dec) => {
      const code = parseInt(hex ?? dec, hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "";
    });
}

/** Extract only published media fields. Never execute page scripts or decipher protected URLs. */
export function socialMediaCandidates(
  html: string,
  provider: SocialVideoProvider,
  requestedPostId?: string
): string[] {
  const scopedPost =
    ["x", "instagram", "facebook"].includes(provider) &&
    Boolean(requestedPostId);
  const found = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== "string") return;
    const url = decodeHtml(value);
    if (allowedSocialMediaUrl(url, provider)) found.add(url);
  };
  if (provider === "youtube" || provider === "tiktok") {
    publicPlayerUrls(html, provider, requestedPostId).forEach(add);
    return [...found].slice(0, 4);
  }
  if (!(provider === "instagram" && requestedPostId)) {
    const metaMedia: string[] = [];
    let matchingPage = false;
    for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
      const attrs = Object.fromEntries(
        [...tag[0].matchAll(/([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)].map(m => [
          m[1].toLowerCase(),
          decodeHtml(m[3]),
        ])
      );
      if (
        provider === "facebook" &&
        requestedPostId &&
        attrs.property === "og:url" &&
        attrs.content
      ) {
        const page = socialVideoSource(attrs.content);
        matchingPage =
          page?.provider === "facebook" &&
          facebookVideoId(new URL(page.url)) === requestedPostId;
      }
      if (
        /^(og:video(?::url|:secure_url)?|twitter:player:stream)$/.test(
          attrs.property ?? attrs.name ?? ""
        )
      )
        metaMedia.push(attrs.content);
    }
    if (provider !== "facebook" || !requestedPostId || matchingPage)
      metaMedia.forEach(add);
  }
  if (!scopedPost) {
    for (const match of html.matchAll(
      /"(?:video_url|contentUrl|playAddr|downloadAddr|browser_native_hd_url|browser_native_sd_url)"\s*:\s*("(?:\\.|[^"\\])*")/g
    )) {
      try {
        add(JSON.parse(match[1]));
      } catch {
        /* Not a JSON string. */
      }
    }
  }
  let visited = 0;
  function walk(value: unknown, depth = 0) {
    if (!value || typeof value !== "object" || depth > 24 || ++visited > 30000)
      return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const row = value as Record<string, unknown>;
    if (
      provider === "facebook" &&
      requestedPostId &&
      row.id === requestedPostId
    ) {
      add(row.browser_native_sd_url);
      add(row.browser_native_hd_url);
      const fields = row.videoDeliveryLegacyFields as Record<
        string,
        unknown
      > | null;
      if (
        row.__typename === "Video" &&
        fields &&
        (!fields.id || fields.id === requestedPostId)
      ) {
        add(fields.browser_native_sd_url);
        add(fields.browser_native_hd_url);
      }
    }
    if (provider === "instagram" && requestedPostId) {
      const media = row.if_not_gated_logged_out as
        | {
            code?: string;
            media_type?: number;
            video_versions?: { url?: string }[];
          }
        | null
        | undefined;
      if (
        media?.code === requestedPostId &&
        media.media_type === 2 &&
        Array.isArray(media.video_versions)
      ) {
        for (const version of media.video_versions) add(version?.url);
      }
    }
    // A public X thread can include replies and quoted videos alongside the post.
    if (
      provider === "x" &&
      scopedPost &&
      row.rest_id === requestedPostId &&
      Array.isArray(row.media_entities2)
    ) {
      for (const media of row.media_entities2) {
        if (
          media?.type !== "video" ||
          !Array.isArray(media.video_info?.variants)
        )
          continue;
        const variants = media.video_info.variants as {
          content_type?: string;
          bitrate?: number;
          url?: string;
        }[];
        const progressive = variants.filter(
          (
            v
          ): v is { content_type: "video/mp4"; bitrate: number; url: string } =>
            v?.content_type === "video/mp4" &&
            typeof v.url === "string" &&
            typeof v.bitrate === "number" &&
            Number.isFinite(v.bitrate)
        );
        progressive.sort((a, b) => b.bitrate - a.bitrate);
        for (const variant of progressive) add(variant.url);
      }
    }
    for (const [key, item] of Object.entries(row)) {
      if (
        !scopedPost &&
        [
          "video_url",
          "contentUrl",
          "playAddr",
          "downloadAddr",
          "browser_native_hd_url",
          "browser_native_sd_url",
        ].includes(key)
      ) {
        add(item);
        if (item && typeof item === "object") {
          const list = (item as { UrlList?: unknown }).UrlList;
          if (Array.isArray(list)) list.forEach(add);
        }
      }
      walk(item, depth + 1);
    }
  }
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      walk(JSON.parse(script[1]));
    } catch {
      /* Non-data scripts are never evaluated. */
    }
    // Some public Instagram and X pages pass an escaped JSON string to a loader.
    // Parse literal data only; do not run the surrounding JavaScript.
    for (const literal of script[1].matchAll(/"(?:\\.|[^"\\])*"/g)) {
      if (!literal[0].startsWith('"{\\"')) continue;
      try {
        walk(JSON.parse(JSON.parse(literal[0])));
      } catch {
        /* Not JSON data. */
      }
    }
  }
  return [...found].slice(0, 4);
}

/** A public Instagram widget can also describe suggested videos and carousel
 * children. Only its requested top-level video can become the imported asset. */
function instagramWidgetCandidates(html: string, shortcode: string, verified: () => void): string[] {
  let structured = false;
  for (const match of html.matchAll(/"contextJSON"\s*:\s*("(?:\\.|[^"\\])*")/g)) {
    let widget;
    try {
      widget = JSON.parse(JSON.parse(match[1]));
    } catch {
      continue;
    }
    if (!widget?.context) continue;
    structured = true;
    if (widget.context.shortcode !== shortcode) continue;
    if (widget.context.copyright_blocked === true)
      throw new SocialVideoError("post-access-gate");
    const video = widget.gql_data?.shortcode_media;
    if (video?.shortcode === shortcode && video.__typename === "GraphVideo" &&
        video.is_video === true && typeof video.video_url === "string" &&
        allowedSocialMediaUrl(video.video_url, "instagram")) {
      if (widget.context.copyright_blocked === false && video.has_audio !== false &&
          !video.is_private && !video.owner?.is_private && !video.copyright_blocked) verified();
      return [video.video_url];
    }
  }
  if (structured) return [];
  // Older embeds publish their own media in page-level OpenGraph tags.
  const metadata = (html.match(/<meta\b[^>]*>/gi) ?? []).join("\n");
  return socialMediaCandidates(metadata, "instagram");
}

// Recovery is deliberately narrower than initial discovery. Only the exact
// top-level, public post may supply renditions. Never follow suggestions,
// embedded child IDs, separate sound URLs or arbitrary player references.
function instagramAlternatives(html: string, code: string): string[] {
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    let post;
    try {
      post = JSON.parse(match[1])?.data?.xig_polaris_media?.if_not_gated_logged_out;
    } catch { continue; }
    if (post?.code !== code || post.media_type !== 2) continue;
    if (post.copyright_blocked || post.is_private || post.user?.is_private || post.owner?.is_private ||
        post.has_audio === false || !Array.isArray(post.video_versions)) return [];
    const urls = new Set<string>();
    for (const version of post.video_versions.slice(0, 4)) {
      const url = version?.url;
      if (version?.copyright_blocked || version?.is_private || version?.has_audio === false) continue;
      if (typeof url === "string" && allowedSocialMediaUrl(url, "instagram")) urls.add(url);
    }
    return [...urls];
  }
  return [];
}

type FailureStage =
  | "source-url"
  | "post-request"
  | "post-status"
  | "post-redirect"
  | "post-redirect-location"
  | "post-redirect-origin"
  | "post-redirect-browser"
  | "post-redirect-host"
  | "post-redirect-video-route"
  | "post-redirect-route"
  | "post-redirect-video"
  | "post-access-gate"
  | "post-login"
  | "post-body"
  | "post-size"
  | "no-published-media"
  | "media-request"
  | "media-redirect"
  | "media-status"
  | "media-type"
  | "media-size"
  | "media-body"
  | "cancelled"
  | "timeout";
export class SocialVideoError extends Error {
  constructor(
    readonly stage: FailureStage,
    readonly httpStatus?: number,
    readonly candidateCount?: number
  ) {
    super(SOCIAL_VIDEO_UNAVAILABLE);
  }
}

function fetchFailure(
  signal: AbortSignal,
  stage: FailureStage,
  status?: number,
  candidateCount?: number
) {
  return new SocialVideoError(
    signal.aborted
      ? signal.reason?.name === "TimeoutError"
        ? "timeout"
        : "cancelled"
      : stage,
    status,
    candidateCount
  );
}

async function boundedText(
  response: Response,
  maxBytes: number,
  signal: AbortSignal
) {
  if (!response.body) throw new SocialVideoError("post-body", response.status);
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  const decoder = new TextDecoder();
  let size = 0,
    text = "";
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes)
        throw new SocialVideoError("post-size", response.status);
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    throw error instanceof SocialVideoError
      ? error
      : fetchFailure(signal, "post-body", response.status);
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function playerPostId(url: URL, provider: SocialVideoProvider): string | undefined {
  if (provider === "instagram") return instagramPostId(url);
  if (provider === "facebook") return facebookVideoId(url);
  if (provider === "tiktok") return /\/video\/(\d+)\/?$/.exec(url.pathname)?.[1];
  if (provider === "youtube") return youtubeVideoId(url);
}

async function publicPostHtml(
  pageUrl: string,
  provider: SocialVideoProvider,
  signal: AbortSignal,
  fetcher: typeof fetch,
  requestedId?: string,
  redirectLimit = 3
): Promise<{ html: string; url: URL }> {
  for (let redirects = 0; redirects <= redirectLimit; redirects++) {
    signal.throwIfAborted();
    const response = await fetcher(pageUrl, {
      redirect: "manual",
      signal,
      headers: provider === "facebook"
        ? { Accept: "text/html", "User-Agent": FACEBOOK_PAGE_USER_AGENT }
        : { Accept: "text/html" },
    }).catch(() => {
      throw fetchFailure(signal, "post-request");
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      const next =
        location && URL.canParse(location, pageUrl)
          ? new URL(location, pageUrl)
          : undefined;
      if (!next) throw new SocialVideoError("post-redirect-location", response.status);
      if (provider === "facebook") {
        const host = next.hostname;
        if (next.protocol !== "https:" || next.username || next.password || next.port ||
            !(host === "facebook.com" || host.endsWith(".facebook.com")))
          throw new SocialVideoError("post-redirect-origin", response.status);
        if (/^\/(?:privacy\/consent|consent|checkpoint|two_step_verification|recover)(?:\/|$)/i.test(next.pathname))
          throw new SocialVideoError("post-access-gate", response.status);
      }
      if (/\/(?:accounts\/)?login(?:\.php)?(?:\/|$)/i.test(next.pathname))
        throw new SocialVideoError("post-login", response.status);
      if (socialVideoSource(next.href)?.provider !== provider) {
        // Classify rejected first-party destinations without logging URLs or
        // following a browser interstitial, unsupported host or ambiguous ID.
        if (provider === "facebook") {
          if (/^\/unsupportedbrowser(?:\/|$)/i.test(next.pathname))
            throw new SocialVideoError("post-redirect-browser", response.status);
          if (!facebookVideoHost(next.hostname))
            throw new SocialVideoError("post-redirect-host", response.status);
          if (/^\/(?:watch|video\.php|reel|[^/]+\/videos)(?:\/|$)/.test(next.pathname))
            throw new SocialVideoError("post-redirect-video-route", response.status);
        }
        throw new SocialVideoError(provider === "facebook" ? "post-redirect-route" : "post-redirect", response.status);
      }
      const nextId = playerPostId(next, provider);
      if (requestedId && nextId !== requestedId)
        throw new SocialVideoError("post-redirect-video", response.status);
      if (nextId) requestedId = nextId;
      pageUrl = next.href;
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new SocialVideoError("post-status", response.status);
    }
    return { html: await boundedText(response, 4 * 1024 * 1024, signal), url: new URL(pageUrl) };
  }
  throw new SocialVideoError("post-redirect");
}

// Do not queue another recovered movie behind a slow consumer in this isolate.
let stagedReplies = 0;
export async function fetchSocialVideo(
  value: string,
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
  onStreamFailure?: (error: SocialVideoError) => void
): Promise<Response> {
  const source = socialVideoSource(value);
  if (!source) throw new SocialVideoError("source-url");
  const original = new URL(source.url);
  const requestedId = playerPostId(original, source.provider);
  if (source.provider === "youtube" && !requestedId) throw new SocialVideoError("source-url");
  const postId =
    requestedId ?? original.pathname.split("/").filter(Boolean).at(-1);
  const isInstagram = source.provider === "instagram";
  const firstUrl = isInstagram && postId
    ? original.origin + "/p/" + postId + "/embed/"
    : source.url;
  const page = await publicPostHtml(
    firstUrl,
    source.provider,
    signal,
    fetcher,
    requestedId
  );
  let verifiedWidget = false;
  let postHtml: string | undefined;
  let candidates = isInstagram && postId ? instagramWidgetCandidates(page.html, postId, () => {
    verifiedWidget = true;
  }) : socialMediaCandidates(
    page.html,
    source.provider,
    source.provider === "x" ? postId : requestedId ?? playerPostId(page.url, source.provider)
  );
  // Some public embeds omit the video while the public post publishes its
  // renditions specifically under if_not_gated_logged_out for that shortcode.
  if (isInstagram && !candidates.length && postId) {
    const post = await publicPostHtml(
      source.url,
      source.provider,
      signal,
      fetcher,
      postId
    );
    postHtml = post.html;
    candidates = socialMediaCandidates(post.html, source.provider, postId);
  }
  let failure = new SocialVideoError(
    "no-published-media",
    undefined,
    candidates.length
  );
  for (const candidate of candidates) {
    let mediaUrl = candidate;
    for (let redirects = 0; redirects <= 3; redirects++) {
      signal.throwIfAborted();
      if (!allowedSocialMediaUrl(mediaUrl, source.provider)) break;
      const response = await fetcher(mediaUrl, {
        redirect: "manual",
        signal,
      }).catch(() => {
        throw fetchFailure(
          signal,
          "media-request",
          undefined,
          candidates.length
        );
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        failure = new SocialVideoError(
          "media-redirect",
          response.status,
          candidates.length
        );
        await response.body?.cancel();
        if (!location || !URL.canParse(location, mediaUrl)) break;
        mediaUrl = new URL(location, mediaUrl).href;
        continue;
      }
      const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
      const unsuitable: FailureStage | undefined = !response.ok
        ? "media-status"
        : !response.body
          ? "media-body"
          : ![
                "video/mp4",
                "video/webm",
                "video/quicktime",
                "application/octet-stream",
              ].includes(type)
            ? "media-type"
            : Number(response.headers.get("content-length")) >
                PUBLIC_VIDEO_MAX_BYTES
              ? "media-size"
              : undefined;
      if (unsuitable || !response.body) {
        failure = new SocialVideoError(
          unsuitable ?? "media-body",
          response.status,
          candidates.length
        );
        await response.body?.cancel();
        if (response.status === 429 || response.status === 401 || response.status === 403)
          throw failure;
        break;
      }
      let bytes = 0;
      const reader = response.body.getReader();
      const staged = !stagedReplies && isInstagram && postId && redirects === 0 && (verifiedWidget || postHtml)
        ? await preferInstagramAudio(response, reader, signal, async optional => {
            const html = postHtml ?? (await publicPostHtml(
              source.url, source.provider, optional, fetcher, postId, 0
            )).html;
            const versions = instagramAlternatives(html, postId);
            if (!verifiedWidget && !versions.includes(candidate)) return [];
            return versions.filter(url => url !== candidate);
          }, fetcher)
        : [];
      let held = staged.length > 0;
      const release = () => {
        if (!held) return;
        held = false;
        stagedReplies--;
        staged.length = 0;
        signal.removeEventListener("abort", abandon);
      };
      const abandon = () => {
        release();
        void reader.cancel(signal.reason).catch(() => undefined);
      };
      if (held) {
        stagedReplies++;
        signal.addEventListener("abort", abandon, { once: true });
        if (signal.aborted) abandon();
      }
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            signal.throwIfAborted();
            const { done, value } = staged.length
              ? { done: false as const, value: staged.shift()! }
              : await reader.read();
            if (done) {
              controller.close();
              return;
            }
            bytes += value.byteLength;
            if (bytes > PUBLIC_VIDEO_MAX_BYTES)
              throw new SocialVideoError(
                "media-size",
                response.status,
                candidates.length
              );
            controller.enqueue(value);
            if (!staged.length) release();
          } catch (cause) {
            release();
            const error =
              cause instanceof SocialVideoError
                ? cause
                : fetchFailure(
                    signal,
                    "media-body",
                    response.status,
                    candidates.length
                  );
            onStreamFailure?.(error);
            controller.error(error);
            await reader.cancel().catch(() => undefined);
          }
        },
        cancel(reason) {
          release();
          return reader.cancel(reason);
        },
      });
      return new Response(body, {
        headers: {
          "Content-Type": type,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
  }
  throw failure;
}
