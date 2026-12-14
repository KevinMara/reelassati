type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : undefined;
}

function readJson(text: string): JsonObject | undefined {
  try {
    return object(JSON.parse(text));
  } catch {
    return undefined;
  }
}

// Read the single literal object, even when unrelated statements follow it.
function inlinePlayer(script: string): JsonObject | undefined {
  const match =
    /^\s*(?:(?:var|let|const)\s+ytInitialPlayerResponse|ytInitialPlayerResponse|window(?:\.ytInitialPlayerResponse|\[["']ytInitialPlayerResponse["']\]))\s*=\s*(?=\{)/.exec(
      script
    );
  if (!match) return;
  const start = match[0].length;
  let depth = 0;
  let quoted = false;
  for (let i = start; i < script.length; i++) {
    const char = script[i];
    if (quoted && char === "\\") {
      i++;
      continue;
    }
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "{") depth++;
    if (char === "}") depth--;
    if (depth === 0) {
      if (!/^\s*(?:;|$)/.test(script.slice(i + 1))) return;
      return readJson(script.slice(start, i + 1));
    }
  }
}

function youtubeUrls(player: JsonObject, id: string): unknown[] | undefined {
  if (object(player.videoDetails)?.videoId !== id) return;
  if (object(player.playabilityStatus)?.status !== "OK") return [];
  const formats = object(player.streamingData)?.formats;
  if (!Array.isArray(formats)) return [];
  // Prefer a complete MP4. Some players publish only a complete WebM, which
  // Library also accepts. Never join adaptive tracks or evaluate a cipher.
  const mp4: string[] = [];
  const webm: string[] = [];
  for (const value of formats) {
    const format = object(value);
    if (
      !format ||
      typeof format.mimeType !== "string" ||
      typeof format.url !== "string" ||
      !format.audioQuality ||
      format.cipher ||
      format.signatureCipher
    )
      continue;
    if (/^video\/mp4(?:;|$)/i.test(format.mimeType)) mp4.push(format.url);
    if (/^video\/webm(?:;|$)/i.test(format.mimeType)) webm.push(format.url);
  }
  return [...mp4, ...webm];
}

function tiktokUrls(data: JsonObject, id: string): unknown[] | undefined {
  const detail =
    object(object(data.__DEFAULT_SCOPE__)?.["webapp.video-detail"]) ??
    (data.itemInfo ? data : undefined);
  if (
    detail &&
    detail.statusCode !== undefined &&
    String(detail.statusCode) !== "0"
  )
    return [];
  const item =
    object(object(detail?.itemInfo)?.itemStruct) ??
    object(object(data.ItemModule)?.[id]) ??
    (data.id === id ? data : undefined);
  if (!item || item.id !== id) return;
  if (item.privateItem || item.secret || item.forFriend) return [];
  const video = object(item.video);
  return [video?.playAddr, video?.downloadAddr].flatMap(field => {
    if (typeof field === "string") return [field];
    const address = object(field);
    const values = address?.UrlList ?? address?.urlList;
    return Array.isArray(values) ? values : [];
  });
}

/** Read the first-party player entry for the requested ID. Recommendations and
 * adaptive-only, unavailable or protected entries have no importable media. */
export function publicPlayerUrls(
  html: string,
  provider: "youtube" | "tiktok",
  id?: string
): unknown[] {
  if (!id) return [];
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = script[1].trim();
    const data = body.startsWith("{")
      ? readJson(body)
      : provider === "youtube"
        ? inlinePlayer(body)
        : undefined;
    if (!data) continue;
    const urls =
      provider === "youtube" ? youtubeUrls(data, id) : tiktokUrls(data, id);
    if (urls !== undefined) return urls;
  }
  return [];
}
