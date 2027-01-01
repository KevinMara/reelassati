import type { Asset } from "./workspace";
import type { SavedAnalyzerReport } from "./analyzer-report";
import type { ShortClipPreset } from "./short-clips";
import type {
  VideoInsight,
  VideoEditorialRecommendation,
} from "./video-analysis";

/** A second opinion, not an edit operation or evidence of audience behaviour.
 * The two points locate beats to listen for, never splice boundaries. */
export type HighlightAdvice = {
  format: ShortClipPreset;
  opening: number;
  payoff: number;
  reason: string;
};
type Facts = {
  assetId: string;
  duration: number;
  bytes: number;
  contentType: string;
};
type Observed = Pick<VideoInsight, "start" | "end" | "confidence">;
type Advice = { id: string; note: string };
export type EditorialDirection = Facts & {
  version: "observed-v1";
  takeaway: string;
  caution: string;
  assessments: Advice[];
  highlights: HighlightAdvice[];
};

function row(input: unknown) {
  return typeof input === "object" && input && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : undefined;
}
function phrase(value: unknown) {
  return typeof value === "string" && value.trim() && value.length <= 480
    ? value.trim()
    : undefined;
}

/** Never mix a new diagnosis with stale clocks, or let a director manufacture
 * a recommendation, a new factual score, or a more precise speech interval. */
export function readEditorialDirection(
  value: unknown,
  facts: Facts,
  observations: readonly Observed[],
  recommendations: readonly Pick<VideoEditorialRecommendation, "id">[]
): EditorialDirection | undefined {
  const draft = row(value);
  const takeaway = phrase(draft?.takeaway),
    caution = phrase(draft?.caution);
  if (
    !draft ||
    !takeaway ||
    !caution ||
    !Array.isArray(draft.assessments) ||
    draft.assessments.length !== recommendations.length ||
    !Array.isArray(draft.highlights) ||
    draft.highlights.length > 6 ||
    !facts.assetId ||
    !(facts.duration > 0) ||
    !Number.isFinite(facts.duration) ||
    !Number.isSafeInteger(facts.bytes) ||
    facts.bytes <= 0 ||
    typeof facts.contentType !== "string" ||
    !facts.contentType.startsWith("video/")
  )
    return;
  const available = new Set(recommendations.map(r => r.id));
  const assessments: Advice[] = [];
  for (const raw of draft.assessments) {
    const item = row(raw);
    const note = phrase(item?.note);
    if (!note || typeof item?.id !== "string" || !available.delete(item.id))
      return;
    assessments.push({ id: item.id, note });
  }
  const highlights: HighlightAdvice[] = [];
  const observed = (at: number) =>
    observations.some(
      o =>
        o.start <= at &&
        at < o.end &&
        typeof o.confidence === "number" &&
        Number.isFinite(o.confidence) &&
        o.confidence > 0
    );
  for (const raw of draft.highlights) {
    const item = row(raw);
    const format = item?.format,
      opening = item?.opening,
      payoff = item?.payoff,
      reason = phrase(item?.reason);
    if (
      !reason ||
      (format !== "interview" && format !== "general") ||
      typeof opening !== "number" ||
      typeof payoff !== "number" ||
      !(opening >= 0 && opening < payoff && payoff < facts.duration) ||
      payoff - opening >= (format === "interview" ? 75 : 60) ||
      !observed(opening) ||
      !observed(payoff) ||
      highlights.some(
        h => h.format === format && h.opening === opening && h.payoff === payoff
      )
    )
      return;
    highlights.push({ format, opening, payoff, reason });
  }
  return {
    version: "observed-v1",
    assetId: facts.assetId,
    duration: facts.duration,
    contentType: facts.contentType,
    bytes: facts.bytes,
    takeaway,
    caution,
    assessments,
    highlights,
  };
}

export function savedEditorialDirection(
  input: unknown,
  assetId: string,
  duration: number,
  observations: readonly Observed[],
  recommendations: readonly Pick<VideoEditorialRecommendation, "id">[]
) {
  const saved = row(input);
  if (
    saved?.version !== "observed-v1" ||
    saved.assetId !== assetId ||
    saved.duration !== duration ||
    typeof saved.bytes !== "number" ||
    typeof saved.contentType !== "string"
  )
    return;
  return readEditorialDirection(
    saved,
    { assetId, duration, bytes: saved.bytes, contentType: saved.contentType },
    observations,
    recommendations
  );
}

type ShortSource = Pick<Asset, "id" | "size" | "contentType" | "duration">;
type DirectedReport = SavedAnalyzerReport & {
  platform: "tiktok" | "instagram" | "youtube";
};

export function matchesEditorialSource(
  direction: EditorialDirection | undefined,
  asset?: ShortSource
) {
  return Boolean(
    direction &&
    asset &&
    asset.duration &&
    Number.isFinite(asset.duration) &&
    asset.id === direction.assetId &&
    asset.size === direction.bytes &&
    asset.contentType === direction.contentType &&
    Math.abs(asset.duration - direction.duration) <= 0.001
  );
}

/** A link points to a specific paid review, not the most recent review of
 * this recording. In particular, a later reanalysis invalidates old links. */
export function shortlistReport(
  reports: readonly SavedAnalyzerReport[] | undefined,
  asset: ShortSource | undefined,
  record: string | null,
  platform: string | null
): DirectedReport | undefined {
  if (
    !asset?.duration ||
    !record?.trim() ||
    (platform !== "tiktok" &&
      platform !== "instagram" &&
      platform !== "youtube")
  )
    return;
  const found = reports?.filter(
    r => r.assetId === asset.id && r.platform === platform
  );
  if (found?.length !== 1) return;
  const [report] = found;
  if (
    report.result.provenance.recordId === record &&
    report.duration === report.result.editorialDirection?.duration &&
    matchesEditorialSource(report.result.editorialDirection, asset)
  )
    return report as DirectedReport;
}

/** Show advice only if a complete candidate still contains both beats.
 * Preserve the local order, independent speech checks and manual selections. */
export function adviceForShort(
  direction: EditorialDirection | undefined,
  asset: Pick<Asset, "id" | "size" | "contentType">,
  duration: number,
  preset: ShortClipPreset,
  range: {
    start: number;
    end: number;
    needsContext?: boolean;
    uncertain?: boolean;
  }
) {
  if (
    !direction ||
    !matchesEditorialSource(direction, { ...asset, duration }) ||
    range.needsContext ||
    range.uncertain ||
    !(range.start >= 0 && range.end <= duration && range.start < range.end)
  )
    return;
  return direction.highlights.find(
    h => h.format === preset && h.opening >= range.start && h.payoff < range.end
  );
}
