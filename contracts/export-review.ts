import type { EditProject } from "./workspace";
import { projectDisplayCaptions } from "./speech-cut-boundaries";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

export const EXPORT_REVIEW_VERSION = "movie-review-v1";
export const EXPORT_CHECK_HEADER_MAX = 4096;
export const exportChecks = [
  "speech",
  "captions",
  "framing",
  "continuity",
  "graphics",
  "mix",
  "opening",
  "ending",
  "instructions",
  "playback",
] as const;
export type CheckArea = (typeof exportChecks)[number];
export type MovieIssue = {
  area: CheckArea;
  start: number;
  end: number;
  observation: string;
  next: string;
};
export type MovieReview = {
  version: typeof EXPORT_REVIEW_VERSION;
  deliveredSha256: string;
  reviewedSha256: string;
  mode: "direct" | "copy";
  duration: number;
  sampled: true;
  summary: string;
  unresolved: CheckArea[];
  issues: MovieIssue[];
  /** Bounded movie-clock intervals for checking omitted mix intent or uncertain sound. */
  manualMixChecks?: [number, number][];
  /** Movie positions where the reviewer did not receive complete caption notes. */
  manualCaptionChecks?: [number, number][];
  replay?: true;
};
export type ExportReviewHeader = {
  version: typeof EXPORT_REVIEW_VERSION;
  projectId: string;
  revision: string;
  planId: string;
  deliveredSha256: string;
  reviewedSha256: string;
  mode: MovieReview["mode"];
  /** The browser decoded the complete delivered file and measured only
   * digital zero. Missing does not imply the presence of sound. */
  decodedSilence?: true;
  language: string;
  consent: true;
};

export type ExportReviewOffer =
  | { eligible: false }
  | {
      eligible: true;
      planId: string;
      credits: 0;
      closed?: true;
      previous?: MovieReview[];
      superseded?: string[];
    };

const textWithin = (s: unknown, n = 450) =>
  typeof s === "string" && s.trim().length > 0 && s.length <= n;
const validArea = (s: unknown) =>
  typeof s === "string" && (exportChecks as readonly string[]).includes(s);
const validHash = (s: unknown) =>
  typeof s === "string" && /^[a-f0-9]{64}$/.test(s);

function acceptsWindows(
  report: MovieReview,
  area: "captions" | "mix",
  windows?: [number, number][]
) {
  return (
    windows === undefined ||
    (Array.isArray(windows) &&
      windows.length > 0 &&
      windows.length <= 8 &&
      report.unresolved.includes(area) &&
      windows.every(
        (w, i, all) =>
          Array.isArray(w) &&
          w.length === 2 &&
          Number.isFinite(w[0]) &&
          Number.isFinite(w[1]) &&
          w[0] >= 0 &&
          w[0] < w[1] &&
          w[1] <= report.duration &&
          (!i || all[i - 1][1] < w[0])
      ))
  );
}

/** Transport and persisted results may come from different app revisions.
 * A damaged check must never interfere with downloading the movie. */
export function validMovieReview(value: unknown): value is MovieReview {
  if (!value || typeof value !== "object") return false;
  const r = value as MovieReview;
  return (
    r.version === EXPORT_REVIEW_VERSION &&
    r.sampled === true &&
    validHash(r.deliveredSha256) &&
    validHash(r.reviewedSha256) &&
    (r.mode === "direct" || r.mode === "copy") &&
    (r.mode === "direct") === (r.deliveredSha256 === r.reviewedSha256) &&
    Number.isFinite(r.duration) &&
    r.duration > 0 &&
    textWithin(r.summary, 650) &&
    Array.isArray(r.unresolved) &&
    r.unresolved.length <= exportChecks.length &&
    r.unresolved.every(validArea) &&
    (r.mode !== "copy" || r.unresolved.includes("playback")) &&
    acceptsWindows(r, "mix", r.manualMixChecks) &&
    acceptsWindows(r, "captions", r.manualCaptionChecks) &&
    Array.isArray(r.issues) &&
    r.issues.length <= 12 &&
    r.issues.every(
      i =>
        i &&
        validArea(i.area) &&
        Number.isFinite(i.start) &&
        Number.isFinite(i.end) &&
        i.start >= 0 &&
        i.start < i.end &&
        i.end <= r.duration &&
        textWithin(i.observation) &&
        textWithin(i.next)
    )
  );
}

export function matchingReview(offer: ExportReviewOffer, sha: string) {
  if (!offer?.eligible || !Array.isArray(offer.previous)) return;
  return offer.previous.find(
    item => validMovieReview(item) && item.deliveredSha256 === sha
  );
}

export const unverifiedExportSummary =
  "AI can miss details. Check the original.";
export const silentExportSummary =
  "The exported audio is silent or very quiet.";

/** Reconcile the current delivery with an older report without editing
 * the original receipt. Its free-form summary may claim to hear something
 * even when none of the individually timed issues mention sound. */
export function pictureOnlyReview(report: MovieReview): MovieReview {
  const issues = report.issues.filter(
    issue => issue.area !== "mix" && issue.area !== "speech"
  );
  const unresolved = new Set(report.unresolved);
  unresolved.add("speech");
  unresolved.add("mix");
  // An old answer consisting only of sound complaints provides no evidence
  // of a successful picture review. Keep all other checks open in that case.
  if (!issues.length && report.issues.length)
    for (const area of exportChecks) unresolved.add(area);
  return {
    ...report,
    issues,
    unresolved: [...unresolved],
    summary: issues[0]?.observation ?? silentExportSummary,
  };
}

/** Exclude a changing URL, activity log, playhead and approval history. A
 * changed clip, subtitle or gain must never be compared to an older export. */
export function exportRevision(project: EditProject) {
  const snapshot = {
    project: project.id,
    platform: project.platform,
    clips: project.clips,
    transcript: projectDisplayCaptions(project),
    captionStyle: project.captionStyle,
    captionAppearance: project.captionAppearance,
    trackSettings: project.trackSettings,
    aspectRatio: project.aspectRatio,
    frameRate: project.frameRate,
    duration: project.duration,
    brief: project.lastCommand,
    style: project.editStyleTemplate,
    reference: project.referenceStyleBrief,
    optimization: project.analyzerOptimization,
  };
  const ordered = JSON.stringify(snapshot, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(key => [key, v[key]])
        )
      : v
  );
  return bytesToHex(sha256(utf8ToBytes(ordered)));
}

/** A small, bounded header followed by the raw MP4. No public media URL or
 * base64 movie in the request JSON. Enforce the bound again on the worker. */
export function packExportReview(header: ExportReviewHeader, file: Blob) {
  const data = utf8ToBytes(JSON.stringify(header));
  if (data.length > EXPORT_CHECK_HEADER_MAX)
    throw new Error("Export information is too long.");
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, data.length);
  return new Blob([length, new Uint8Array(data), file], {
    type: "application/octet-stream",
  });
}

export function acceptsExportReview(
  result: unknown,
  header: ExportReviewHeader
): result is MovieReview {
  return (
    validMovieReview(result) &&
    result.version === header.version &&
    result.deliveredSha256 === header.deliveredSha256 &&
    result.reviewedSha256 === header.reviewedSha256 &&
    result.mode === header.mode &&
    result.sampled === true
  );
}
