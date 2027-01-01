import {
  EDIT_REFERENCE_ASPECTS, encodeReferenceBrief, referenceAudioMeasurement,
  type ReferenceAudioMeasurement,
} from "@contracts/reference-brief";
import { AUTO_EDIT_DETAIL_LIMIT } from "@contracts/editor-chat";
import { normalizeReferenceEditStyle, type EditStyleProfile } from "@contracts/edit-style-template";
import type { ReferenceAudio } from "./reference-audio";
export { EDIT_REFERENCE_ASPECTS };

// Keep this outside the encoded envelope. Earlier projects and the timing
// checks in the planner depend on the exact saved string.
export const REFERENCE_REVIEW_LIMITS =
  "Reference reviews may mix descriptions with editorial judgments. Use only observed source details for the selected aspects. Ignore score bands, suggestions and attention or retention predictions. They provide no measured audience response or target timing.";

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
  observationSource?: "insights";
  sampledFrom?: number;
  pacingGuidance?: {
    shotSeconds: NonNullable<EditStyleProfile["shotSeconds"]>;
    basis: "review-estimate";
  };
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
const noteLength = 1500, encodedLength = 1800;
const escapedLength = (text: string) => JSON.stringify(text).length - 2;
function note(value: unknown, fallback = "", limit = noteLength, encoded = encodedLength) {
  if (typeof value !== "string") return fallback;
  const text = value.trim();
  // Keep the escaped field within budget too. Raw controls can occupy six
  // characters in JSON. Never split a surrogate pair or cut encoded JSON.
  if (text.length <= limit && escapedLength(text) <= encoded) return text;
  let out = "", size = 0;
  for (const point of text) {
    size += escapedLength(point);
    if (out.length + point.length >= limit || size >= encoded) break;
    out += point;
  }
  return out.trimEnd() + "…";
}

/** Split both budgets when a selected channel would crowd out the other.
 * The separator is one text unit and two escaped JSON units. */
function observationNote(picture: unknown, sound: unknown) {
  const visual = typeof picture === "string" ? picture.trim() : "";
  const audio = typeof sound === "string" ? sound.trim() : "";
  if (!visual || !audio) return note(visual || audio);
  const units = noteLength - 1, encoded = encodedLength - 2;
  const first = note(visual, "",
    units - Math.min(Math.floor(units/2), audio.length),
    encoded - Math.min(Math.floor(encoded/2), escapedLength(audio)));
  const second = note(audio, "", units-first.length, encoded-escapedLength(first));
  return first + "\n" + second;
}

// A structured edit review can contain up to 120 source intervals.
// Short cues between longer shots can disappear in a fixed sample.
export function referenceMomentLimit(evidence: ReferenceEvidence) {
  return evidence.observationSource === "insights" &&
    EDIT_REFERENCE_ASPECTS.some(key => evidence.selectedAspects.includes(key))
    ? 120 : 20;
}

/** Sample whole observations across the source when the generated analysis
 * exceeds the display or planning limit. Keep both ends and exact clocks.
 * User instructions and previously saved references are never rewritten. */
function fitReference(evidence: ReferenceEvidence): ReferenceEvidence {
  const rows = evidence.observations;
  const limit = referenceMomentLimit(evidence);
  const timeline = [...rows].sort((a, b) => a.start - b.start || a.end - b.end);
  if (rows.length <= limit && encodeReferenceBrief(evidence).length <= AUTO_EDIT_DETAIL_LIMIT)
    return rows.length <= 20 ? evidence : { ...evidence, observations: timeline };
  // Count escaped JSON once per row. The empty array already includes its
  // brackets, so only the commas between complete rows cost extra.
  const base = { ...evidence, sampledFrom: rows.length, observations: [] };
  const available = AUTO_EDIT_DETAIL_LIMIT - encodeReferenceBrief(base).length;
  const sizes = timeline.map(row => JSON.stringify(row).length);
  // Keep the original distributed sample intact. Increasing its size and
  // resampling can remove an observation that previously reached the edit.
  for (let count = Math.min(20, timeline.length); count >= 0; count--) {
    const indexes = Array.from({ length: count }, (_, i) =>
      Math.round(i * (timeline.length - 1) / Math.max(1, count - 1)));
    const used = indexes.reduce((sum, i) => sum + sizes[i], Math.max(count - 1, 0));
    if (used > available) continue;
    const kept = new Set(indexes);
    if (limit > 20) {
      let room = available - used;
      const byDuration = timeline.map((row, i) => ({ i, span: row.end - row.start }))
        .sort((a, b) => a.span - b.span);
      for (const { i } of byDuration) {
        if (kept.size >= limit) break;
        const cost = sizes[i] + (kept.size ? 1 : 0);
        if (kept.has(i) || cost > room) continue;
        kept.add(i);
        room -= cost;
      }
    }
    return { ...base, observations: timeline.filter((_, i) => kept.has(i)) };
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
  // The v2 compatibility retention[].note is a score rationale. Never
  // substitute it for missing, invalid or unselected source evidence.
  const structured = "insights" in response || response.schemaVersion === "video-analysis-v2";
  const rows = structured ? response.insights : response.retention;
  const picture = purpose === "script" || aspects.some(a => a !== "Music mood and sound placement");
  const sound = purpose === "script" || audioSelected;
  const observations: ReferenceEvidence["observations"] = [];
  for (const raw of Array.isArray(rows) ? rows.slice(0, 180) : []) {
    const row = record(raw);
    const text = structured
      ? observationNote(picture && row.visualEvidence, sound && row.audioEvidence)
      : note(row.note);
    if (
      typeof row.start !== "number" ||
      typeof row.end !== "number" ||
      !Number.isFinite(row.start) ||
      !Number.isFinite(row.end) ||
      row.start < 0 ||
      row.end <= row.start ||
      row.end > source.duration ||
      !text ||
      (typeof row.assetId === "string" && row.assetId !== source.assetId) ||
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
    ...(structured ? { observationSource: "insights" as const } : {}),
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
  // Review intervals group events. Only the shot profile describes the cuts.
  // Leave the selected source facts and local sound measurements intact even
  // if there is no space left for this optional guidance.
  function finish(data: ReferenceEvidence) {
    const fitted = fitReference(data);
    if (purpose !== "edit" || !aspects.includes("Cut pacing") ||
        !structured || !fitted.observations.length) return fitted;
    const shotSeconds = normalizeReferenceEditStyle(response.editingStyle)?.shotSeconds;
    if (!shotSeconds || shotSeconds.long > source.duration) return fitted;
    const guided: ReferenceEvidence = {
      ...fitted,
      pacingGuidance: { shotSeconds, basis: "review-estimate" },
    };
    return encodeReferenceBrief(guided).length <= AUTO_EDIT_DETAIL_LIMIT ? guided : fitted;
  }
  const local = source.localAudio;
  if (!audioSelected || purpose !== "edit" || local?.assetId !== source.assetId ||
      local.sourceDuration !== source.duration) return finish(evidence);
  const measured = referenceAudioMeasurement(local.measured, source.duration);
  if (!measured) return finish(evidence);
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
  // Preserve the established audio decision. For more than 20 moments the
  // measurement was already included in the sampling budget.
  if (observations.length <= 20 && encodeReferenceBrief(withAudio).length > AUTO_EDIT_DETAIL_LIMIT &&
      encodeReferenceBrief(evidence).length <= AUTO_EDIT_DETAIL_LIMIT) {
    // Dropping measurement detail cannot reinstate a contradicted claim.
    if (reviewPresence !== "unknown" && withAudio.audio.presence === "unknown")
      return finish({ ...evidence, audio: { ...evidence.audio, presence: "unknown", note: "" } });
    return finish(evidence);
  }
  return finish(withAudio);
}

export function referenceEvidenceBrief(evidence: ReferenceEvidence): string {
  return encodeReferenceBrief(evidence);
}
