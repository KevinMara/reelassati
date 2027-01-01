import type { Asset, EditProject } from "./workspace";

/** An Optimize handoff stays bound to its own review. Older broad handoffs
 * have no reliable report identity and continue to use stills only. */
export function planningReviewMatchesHandoff(
  project: Pick<EditProject, "analyzerOptimization" | "platform">,
  asset: Pick<Asset, "id" | "duration">,
  recordId: string
): boolean {
  const request = project.analyzerOptimization;
  if (!request) return true;
  const bound = request.selection ?? request.experiment;
  return Boolean(
    request.version === 1 &&
    request.assetId === asset.id &&
    request.sourceDuration === asset.duration &&
    typeof request.brief === "string" && request.brief.trim() &&
    !(request.selection && request.experiment) &&
    recordId && (request.reportRecordId ?? bound?.recordId) === recordId &&
    (!bound || (bound.platform === project.platform && bound.recordId === recordId))
  );
}

/** The same short-lived MP4 used for full-source analysis can travel in
 * the planning request. This is separate from edit JSON and export assets.
 * Nothing here makes a browser-supplied movie authoritative. */
export const PLAN_REVIEW = "source-review-copy-v1";
export const PLANNING_REVIEW_CHANGED =
  "The video or analysis copy changed. Refresh your Library and try again.";
export const REVIEW_REQUEST_TYPE = "application/octet-stream";
const META_MAX = 1024;
const JSON_MAX = 2_000_000;
const COPY_MAX = 20 * 1024 * 1024;
export const PLAN_REVIEW_MAX = 8 + META_MAX + JSON_MAX + COPY_MAX;
export type PlanningReview = { assetId: string; recordId: string; file: Blob };
export type SubmittedReview = Pick<PlanningReview, "assetId" | "recordId"> & {
  bytes: Uint8Array<ArrayBuffer>;
};
export type PlanningReviewFact = {
  clocks: "server" | "browser";
  fps: number;
  audio: boolean;
};

const id = (v: unknown): v is string =>
  typeof v === "string" && /^[a-z0-9._:-]{1,160}$/i.test(v);
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

export function encodePlanReview(json: string, review: PlanningReview) {
  const { assetId, recordId, file } = review;
  const encoder = new TextEncoder();
  const head = encoder.encode(
    JSON.stringify({ version: PLAN_REVIEW, assetId, recordId })
  );
  const request = encoder.encode(json);
  if (
    !id(assetId) ||
    !id(recordId) ||
    file.type !== "video/mp4" ||
    file.size < 16 ||
    file.size > COPY_MAX ||
    head.length > META_MAX ||
    !request.length ||
    request.length > JSON_MAX
  )
    return;
  const lengths = new DataView(new ArrayBuffer(8));
  lengths.setUint32(0, head.length);
  lengths.setUint32(4, request.length);
  return new Blob([lengths, head, request, file], {
    type: REVIEW_REQUEST_TYPE,
  });
}

export function readPlanReview<T>(
  body: Uint8Array<ArrayBuffer>
): { input: T; copy: SubmittedReview } | undefined {
  if (body.byteLength < 26 || body.byteLength > PLAN_REVIEW_MAX) return;
  const lengths = new DataView(body.buffer, body.byteOffset, 8);
  const a = lengths.getUint32(0),
    b = lengths.getUint32(4);
  const offset = 8 + a + b,
    n = body.byteLength - offset;
  if (!a || a > META_MAX || !b || b > JSON_MAX || n < 16 || n > COPY_MAX)
    return;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const h: unknown = JSON.parse(decoder.decode(body.subarray(8, 8 + a)));
    if (
      !object(h) ||
      h.version !== PLAN_REVIEW ||
      !id(h.assetId) ||
      !id(h.recordId)
    )
      return;
    const input: unknown = JSON.parse(
      decoder.decode(body.subarray(8 + a, offset))
    );
    if (!object(input)) return;
    return {
      input: input as T,
      copy: {
        assetId: h.assetId,
        recordId: h.recordId,
        bytes: body.subarray(offset),
      },
    };
  } catch {
    return;
  }
}
