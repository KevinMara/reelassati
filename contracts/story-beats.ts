import type { EditProject } from "./workspace";
import { sourceReviewFacts } from "./source-review";
import { retainedObservation } from "./retained-observation";
import { effectiveTimelineClips, timelineTrackGain } from "./timeline-mixer";

export const STORY_BEAT_KINDS = [
  "hook",
  "body",
  "proof",
  "payoff",
  "cta",
  "custom",
] as const;
export type StoryBeatKind = (typeof STORY_BEAT_KINDS)[number];

export interface StoryBeatEvidence {
  id: string;
  kind: "transcript" | "source";
  /** Measured positions in the CURRENT timeline, never source-media timestamps. */
  start: number;
  end: number;
  text: string;
  clipId?: string;
  assetId?: string;
  /** Context only. The event described for the full source may have been cut. */
  partial?: true;
}

export interface StoryBeat {
  id: string;
  kind: StoryBeatKind;
  label: string;
  start: number;
  end: number;
  evidenceIds: string[];
  /** A change detector, not a security or provenance signature. */
  evidenceKey: string;
  origin: "ai" | "manual";
  reelOriginal?: {
    label: string;
    kind: StoryBeatKind;
    start: number;
    end: number;
  };
}

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const labelFor = (kind: StoryBeatKind) =>
  ({
    hook: "Hook",
    body: "Body",
    proof: "Proof",
    payoff: "Payoff",
    cta: "Call to action",
    custom: "Section",
  })[kind];

/** Source observations are intersected with the actual trim and mapped through speed. */
export function buildStoryBeatEvidence(
  project: Pick<
    EditProject,
    "transcript" | "sourceReviews" | "clips" | "duration" | "trackSettings"
  >
): StoryBeatEvidence[] {
  if (!finite(project.duration) || project.duration <= 0) return [];
  const evidence: StoryBeatEvidence[] = [];
  const reviews = project.sourceReviews?.map(sourceReviewFacts);
  for (const segment of project.transcript) {
    const text = segment.text.trim();
    if (!text || !finite(segment.start) || !finite(segment.end)) continue;
    const start = Math.max(0, segment.start);
    const end = Math.min(project.duration, segment.end);
    if (start >= end) continue;
    evidence.push({
      id: `transcript:${segment.id}`,
      kind: "transcript",
      start,
      end,
      text: text.slice(0, 1500),
    });
  }
  for (const clip of effectiveTimelineClips(project)) {
    if (clip.transitionHandle || clip.graphic) continue;
    if (
      !clip.assetId ||
      (clip.track !== "video" &&
        clip.track !== "audio" &&
        clip.track !== "overlay")
    )
      continue;
    if (
      ![clip.start, clip.duration, clip.inPoint].every(finite) ||
      clip.duration <= 0 ||
      clip.inPoint < 0
    )
      continue;
    const speed = clip.speed ?? 1;
    if (!finite(speed) || speed <= 0) continue;
    const review = reviews
      ?.filter(item => item.assetId === clip.assetId)
      .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
    if (!review) continue;
    const retain = retainedObservation(
      clip, project.duration, timelineTrackGain(project, clip)
    );
    review.observations?.forEach((observation, index) => {
      const window = retain(observation);
      if (!window || window.end <= window.start) return;
      // Preserve complete facts independently. A muted or clipped sound must
      // not downgrade or duplicate the observation of a fully visible action.
      for (const type of ["full", "partial"] as const) {
        const text = [
          window.picture === type && observation.visualEvidence &&
            `Observed picture: ${observation.visualEvidence}`,
          window.audio === type && observation.audioEvidence &&
            `Observed audio: ${observation.audioEvidence}`,
        ].filter(Boolean).join("\n");
        if (!text) continue;
        const partial = type === "partial";
        evidence.push({
          id: `source:${clip.id}:${review.reviewedAt}:${index}${partial ? ":partial" : ""}`,
          kind: "source",
          start: window.start,
          end: window.end,
          text: ((partial
            ? "Partial source interval. Check what remains before using the following context. "
            : "") + text).slice(0, 1500),
          clipId: clip.id,
          assetId: clip.assetId,
          ...(partial ? { partial: true } : {}),
        });
      }
    });
  }
  const seen = new Set<string>();
  return evidence
    .sort(
      (a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id)
    )
    .filter(item => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

function keyFor(entries: StoryBeatEvidence[]): string {
  const value = JSON.stringify(
    entries
      .map(({ id, kind, start, end, text, clipId, assetId }) => ({
        id,
        kind,
        start,
        end,
        text,
        clipId,
        assetId,
      }))
      .sort((a, b) => a.id.localeCompare(b.id))
  );
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++)
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(36);
}

/**
 * The model assigns editorial roles to known evidence IDs. It does not invent
 * timestamps. Missing/stale references and overlapping sections are discarded.
 * A missing result remains missing; we never manufacture a standard 3s hook.
 */
export function normalizeStoryBeats(
  value: unknown,
  evidence: StoryBeatEvidence[],
  duration: number
): StoryBeat[] {
  if (!finite(duration) || duration <= 0) return [];
  const rows = Array.isArray(value) ? value : record(value)?.beats;
  if (!Array.isArray(rows)) return [];
  const byId = new Map(
    evidence
      .filter(
        item =>
          finite(item.start) &&
          finite(item.end) &&
          item.start >= 0 &&
          item.end <= duration &&
          item.start < item.end &&
          item.text.trim()
      )
      .map(item => [item.id, item])
  );
  const candidates: StoryBeat[] = [];
  for (const item of rows.slice(0, 32)) {
    const row = record(item);
    if (
      !row ||
      !STORY_BEAT_KINDS.includes(row.kind as StoryBeatKind) ||
      !Array.isArray(row.evidenceIds)
    )
      continue;
    const supplied = [
      ...new Set(
        row.evidenceIds.filter((id): id is string => typeof id === "string")
      ),
    ];
    if (!supplied.length || supplied.some(id => !byId.has(id))) continue;
    // A clipped observation can help locate context, but cannot extend or
    // independently justify a promise. Keep precise complete IDs in the set.
    const ids =
      row.kind === "hook" || row.kind === "proof" || row.kind === "payoff"
        ? supplied.filter(id => !byId.get(id)!.partial)
        : supplied;
    if (!ids.length) continue;
    const entries = ids.map(id => byId.get(id)!);
    const start = Math.min(...entries.map(entry => entry.start));
    const end = Math.max(...entries.map(entry => entry.end));
    const kind = row.kind as StoryBeatKind;
    const evidenceKey = keyFor(entries);
    candidates.push({
      id: `beat-${kind}-${evidenceKey}`,
      kind,
      label:
        typeof row.label === "string" && row.label.trim()
          ? row.label.trim().slice(0, 80)
          : labelFor(kind),
      start,
      end,
      evidenceIds: ids,
      evidenceKey,
      origin: "ai",
    });
  }
  const result: StoryBeat[] = [];
  for (const candidate of candidates.sort(
    (a, b) => a.start - b.start || a.end - b.end
  )) {
    const previous = result.at(-1);
    if (!previous || candidate.start >= previous.end) result.push(candidate);
  }
  return result;
}

export function storyBeatsAreCurrent(
  beats: StoryBeat[],
  evidence: StoryBeatEvidence[]
): boolean {
  const byId = new Map(evidence.map(item => [item.id, item]));
  return beats.every(
    beat =>
      beat.evidenceIds.length > 0 &&
      beat.evidenceIds.every(id => byId.has(id)) &&
      beat.evidenceKey === keyFor(beat.evidenceIds.map(id => byId.get(id)!))
  );
}

/** Manual timing changes are explicit edits, not inferred boundaries. Null means invalid. */
export function updateStoryBeat(
  beats: StoryBeat[],
  id: string,
  patch: Pick<StoryBeat, "label" | "kind" | "start" | "end">,
  duration: number
): StoryBeat[] | null {
  const original = beats.find(beat => beat.id === id);
  if (
    !original ||
    !finite(duration) ||
    !finite(patch.start) ||
    !finite(patch.end) ||
    patch.start < 0 ||
    patch.end > duration ||
    patch.start >= patch.end ||
    !patch.label.trim() ||
    !STORY_BEAT_KINDS.includes(patch.kind) ||
    beats.some(
      beat => beat.id !== id && patch.start < beat.end && patch.end > beat.start
    )
  )
    return null;
  return beats
    .map(beat =>
      beat.id === id
        ? {
            ...beat,
            reelOriginal:
              beat.reelOriginal ??
              (beat.origin === "ai"
                ? {
                    label: beat.label,
                    kind: beat.kind,
                    start: beat.start,
                    end: beat.end,
                  }
                : undefined),
            ...patch,
            label: patch.label.trim().slice(0, 80),
            origin: "manual" as const,
          }
        : beat
    )
    .sort((a, b) => a.start - b.start);
}

/** Adjacent sections share one interval; gaps remain outside the selection. */
export function mergeStoryRanges(rows: { start: number; end: number }[]) {
  const result: { start: number; end: number }[] = [];
  for (const r of [...rows].sort((a, b) => a.start - b.start)) {
    if (
      !Number.isFinite(r.start) ||
      !Number.isFinite(r.end) ||
      r.start < 0 ||
      r.end <= r.start
    )
      continue;
    const previous = result.at(-1);
    if (previous && r.start <= previous.end + 0.000001)
      previous.end = Math.max(previous.end, r.end);
    else result.push({ start: r.start, end: r.end });
  }
  return result;
}
export function storySectionShortName(beat: Pick<StoryBeat, "label" | "kind">) {
  const prefix = beat.label.split(":")[0].trim();
  return prefix.length <= 24
    ? prefix
    : beat.kind === "cta"
      ? "CTA"
      : labelFor(beat.kind);
}
