import {
  EDIT_REFERENCE_ASPECTS, encodeReferenceBrief, referenceAudioMeasurement,
  type ReferenceAudioMeasurement,
} from "@contracts/reference-brief";
import { AUTO_EDIT_DETAIL_LIMIT } from "@contracts/editor-chat";
import type { ReferenceAudio } from "./reference-audio";
export { EDIT_REFERENCE_ASPECTS };

export const SCRIPT_REFERENCE_ASPECTS = [
  "Hook structure",
  "Story beats",
  "Sentence pacing",
  "Proof and payoff",
  "Call to action",
] as const;

type Presence = "present" | "absent" | "unknown";
export interface ReferenceEvidence {
  version: 1;
  source: { assetId: string; duration: number; clock: "source" };
  selectedAspects: string[];
  sampledFrom?: number;
  summary: string;
  observations: Array<{
    sourceAssetId: string;
    start: number;
    end: number;
    note: string;
  }>;
  captions: {
    presence: Presence;
    note: string;
    technicalParameters: "unknown";
  };
  audio: {
    presence: Presence; note: string; technicalParameters: "unknown";
    reviewPresence?: Presence;
    measured?: ReferenceAudioMeasurement;
    measurementNote?: string;
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function note(value: unknown, fallback = "") {
  if (typeof value !== "string") return fallback;
  const text = value.trim();
  // Keep the escaped field within budget too. Raw controls can occupy six
  // characters in JSON. Never split a surrogate pair or cut encoded JSON.
  if (text.length <= 1500 && JSON.stringify(text).length <= 1802) return text;
  let out = "", size = 0;
  for (const point of text) {
    size += JSON.stringify(point).length - 2;
    if (out.length + point.length >= 1500 || size >= 1800) break;
    out += point;
  }
  return out.trimEnd() + "…";
}

/** Sample whole observations across the source when the generated analysis
 * exceeds the display or planning limit. Keep both ends and exact clocks.
 * User instructions and previously saved references are never rewritten. */
function fitReference(evidence: ReferenceEvidence): ReferenceEvidence {
  const rows = evidence.observations;
  if (rows.length <= 20 && encodeReferenceBrief(evidence).length <= AUTO_EDIT_DETAIL_LIMIT)
    return evidence;
  const timeline = [...rows].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let count = Math.min(20, timeline.length); count >= 0; count--) {
    const observations = Array.from({ length: count }, (_, i) =>
      timeline[Math.round(i * (timeline.length - 1) / Math.max(1, count - 1))]);
    const result = { ...evidence, sampledFrom: rows.length, observations };
    if (encodeReferenceBrief(result).length <= AUTO_EDIT_DETAIL_LIMIT) return result;
  }
  throw new Error("Measure an owned reference video before building its evidence.");
}
const presence = (value: unknown): Presence =>
  value === "present" || value === "absent" ? value : "unknown";

/** Drop invalid evidence rather than clamping or manufacturing timestamps. */
export function buildReferenceEvidence(
  source: { assetId: string; duration: number; localAudio?: ReferenceAudio },
  analysis: unknown,
  selectedAspects: readonly string[],
  purpose: "edit" | "script" = "edit"
): ReferenceEvidence {
  if (
    !source.assetId.trim() ||
    !Number.isFinite(source.duration) ||
    source.duration <= 0
  )
    throw new Error(
      "Measure an owned reference video before building its evidence."
    );
  const allowed = new Set<string>(
    purpose === "script" ? SCRIPT_REFERENCE_ASPECTS : EDIT_REFERENCE_ASPECTS
  );
  const aspects = [...new Set(selectedAspects)].filter(aspect =>
    allowed.has(aspect)
  );
  if (!aspects.length) throw new Error("Select at least one reference aspect.");
  const response = record(analysis);
  const review = record(response.review);
  if (
    (typeof response.assetId === "string" &&
      response.assetId !== source.assetId) ||
    (typeof review.assetId === "string" && review.assetId !== source.assetId)
  )
    throw new Error("The observations belong to a different reference video.");
  const seen = new Set<string>();
  const captionsSelected = aspects.includes("Caption treatment");
  const audioSelected = aspects.includes("Music mood and sound placement");
  const observations: ReferenceEvidence["observations"] = [];
  for (const raw of Array.isArray(response.retention)
    ? response.retention.slice(0, 100)
    : []) {
    const row = record(raw);
    const text = note(row.note);
    if (
      typeof row.start !== "number" ||
      typeof row.end !== "number" ||
      !Number.isFinite(row.start) ||
      !Number.isFinite(row.end) ||
      row.start < 0 ||
      row.end <= row.start ||
      row.end > source.duration ||
      !text ||
      (typeof row.sourceAssetId === "string" &&
        row.sourceAssetId !== source.assetId)
    )
      continue;
    const key = JSON.stringify([row.start, row.end, text]);
    if (seen.has(key)) continue;
    seen.add(key);
    observations.push({
      sourceAssetId: source.assetId,
      start: row.start,
      end: row.end,
      note: text,
    });
  }
  const evidence: ReferenceEvidence = {
    version: 1,
    source: { assetId: source.assetId, duration: source.duration, clock: "source" },
    selectedAspects: aspects,
    summary: note(response.summary, "No reference summary was established."),
    observations,
    captions: {
      presence: captionsSelected ? presence(review.captions) : "unknown",
      note: captionsSelected
        ? note(review.captionNote, "Caption visibility was not established.")
        : "Caption treatment was not selected for this reference.",
      technicalParameters: "unknown",
    },
    audio: {
      presence: audioSelected ? presence(review.audio) : "unknown",
      note: audioSelected
        ? note(review.audioNote, "Audio was not assessed.")
        : "Music mood and sound placement were not selected for this reference.",
      technicalParameters: "unknown",
    },
  };
  const local = source.localAudio;
  if (!audioSelected || purpose !== "edit" || local?.assetId !== source.assetId ||
      local.sourceDuration !== source.duration) return fitReference(evidence);
  const measured = referenceAudioMeasurement(local.measured, source.duration);
  if (!measured) return fitReference(evidence);
  const reviewPresence = evidence.audio.presence;
  const signal = measured.peakDbfs === null ? "absent" : measured.peakDbfs >= -60 ? "present" : "unknown";
  const withAudio: ReferenceEvidence = {
    ...evidence,
    audio: {
      ...evidence.audio, reviewPresence, measured,
      presence: signal === "unknown" ? reviewPresence :
        reviewPresence === "unknown" || signal === reviewPresence ? signal : "unknown",
      measurementNote: "Local mixed audio, source seconds only. Quiet ranges are level drops. Accents are sharp rises after quiet and may be words. No track, sound identity, effect or target timing is inferred.",
    },
  };
  // Keep every formerly usable observation in a borderline brief. If a
  // sample is necessary anyway, include the measurements in its budget.
  if (observations.length <= 20 && encodeReferenceBrief(withAudio).length > AUTO_EDIT_DETAIL_LIMIT &&
      encodeReferenceBrief(evidence).length <= AUTO_EDIT_DETAIL_LIMIT) return evidence;
  return fitReference(withAudio);
}

export function referenceEvidenceBrief(evidence: ReferenceEvidence): string {
  return encodeReferenceBrief(evidence);
}
