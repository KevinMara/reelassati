import { exactTimelineInterval, isolateDirection } from "./exact-timeline-interval";

export type MuteRange = { start: number; end: number };
export const MUTE_RANGE_ERROR = "Choose one valid sound interval on unlocked clips.";
export const MUTE_PREVIEW = "Mute {{start}}–{{end}} s only · 0 credits";
export const MUTE_SAVED = "Muted {{start}}–{{end}} s. The picture and timing are unchanged.";
export const MUTE_REOPEN = "Reopen the editor to mute this interval without using AI credits.";

export const rejectMute = (): never => { throw new Error(MUTE_RANGE_ERROR); };

/** Undefined keeps the regular controls. Null blocks a malformed interval. */
export function timedMuteIntent(value: unknown, duration?: number) {
  try {
    const interval = parseTimedMute(value);
    if (interval && duration !== undefined &&
      (!Number.isFinite(duration) || interval.end > duration + 1e-10)) return null;
    return interval;
  }
  catch { return null; }
}

/** A single unambiguous imperative. Never extract a mute from a quotation,
 * a negative, a request to cut time or a compound editing direction. */
export function parseTimedMute(value: unknown): MuteRange | undefined {
  if (typeof value !== "string") return;
  const text = isolateDirection(value.toLowerCase().trim().replace(/’/g, "'").replace(/\s+/g, " ")
    .replace(/^(?:please|per favore)[, ]+/, "").replace(/[.! ]+$/, ""));
  const verb = /^(?:(?:only|just|solo|soltanto) )?(?:(?:mute|silenzia)(?: (?:the audio|the sound|l'audio|il suono))?|(?:turn off (?:the )?(?:audio|sound)|togli (?:l'audio|il suono)|metti in muto))\b[ :]+/;
  if (!verb.test(text)) return;
  const times = text.replace(verb, "").replace(/^(?:only|just|solo|soltanto) /, "")
    .replace(/ (?:only|solo|soltanto)$/, "");
  if (!/\d/.test(times)) return;
  return exactTimelineInterval(times, rejectMute);
}
