import type { EditProject, TimelineClip } from "./workspace";
import { effectiveTimelineClips } from "./timeline-mixer";
import { isPrimaryFootage } from "./timeline-layers";
import { edgeWindow, type ForegroundBox } from "./edge-passage";

export type FootageSelection = Pick<
  EditProject,
  "clips" | "trackSettings" | "sourceReviews"
>;
export interface PlannerStill {
  clipId: string;
  sourceTime: number;
  url: string;
  /** Local only. Encoded separately after all actual pictures fit. */
  plate?: { before: number; held: number; tokenHash: string };
  box?: ForegroundBox;
}
export const STILL_COUNT = 18;
export const STILL_MAX = 160000;
export const STILL_PACKET = 900000;

/** Leave room for the original edit request. Extra samples must never turn
 * a previously valid upload into a rejected 2 MB JSON body. */
export function encodeEditRequest<T extends {
  project?: Partial<EditProject>;
  sourceStills?: PlannerStill[];
  contactPeaks?: readonly unknown[];
  recordedRhythm?: import("./source-rhythm").RecordedRhythm;
  recordedDetails?: import("./source-rhythm").RecordedDetails;
  speechRestarts?: readonly unknown[];
  answerHold?: readonly unknown[];
  listeningPair?: import("./speech-listening").ListeningPair;
  stationaryHold?: import("./stationary-hold").StationaryHold;
}>(
  input: T,
  requestId: string
) {
  const { sourceStills, contactPeaks, speechRestarts, answerHold, stationaryHold, recordedRhythm, recordedDetails, listeningPair, ...rest } = input;
  let base = { ...rest, requestId };
  let body = JSON.stringify(base);
  const encoder = new TextEncoder();
  // Give the original request and actual sampled pictures first claim
  // on the packet. Optional measurements never displace either one.
  const withObservations = (base: string) => {
    let result = base;
    for (const [field, values] of [["speechRestarts", speechRestarts], ["contactPeaks", contactPeaks], ["answerHold", answerHold]] as const) {
      if (!values?.length) continue;
      const extra = result.slice(0, -1) + ',"' + field + '":' + JSON.stringify(values) + '}';
      if (encoder.encode(extra).length <= 2_000_000) result = extra;
    }
    return result;
  };
  // This optional comparison must never displace another measurement.
  const withRecording = (base: string) => {
    let result = base;
    const sound = recordedRhythm ? "recordedRhythm" : "recordedDetails";
    for (const [field, value] of [[sound, recordedRhythm ?? recordedDetails], ["listeningPair", listeningPair]] as const) {
      if (!value) continue;
      const extra = result.slice(0, -1) + ',"' + field + '":' + JSON.stringify(value) + '}';
      if (encoder.encode(extra).length <= 2_000_000) result = extra;
    }
    return result;
  };
  let remaining = 2_000_000 - encoder.encode(body).length - (sourceStills?.length ? 20 : 0);
  const frames: PlannerStill[] = [];
  let kept: PlannerStill[] = [];
  const plates = [];
  for (const { plate, ...f } of sourceStills ?? []) {
    // Keep all individual color measurements local. Only one corroborated
    // passage can be appended, after the complete packet has priority.
    delete f.box;
    if (plate) plates.push({
      clipId: f.clipId, sourceTime: f.sourceTime,
      before: plate.before, held: plate.held, tokenHash: plate.tokenHash,
    });
    const cost = encoder.encode(JSON.stringify(f)).length + 1;
    frames.push(f);
    if (cost <= remaining) {
      kept.push(f);
      remaining -= cost;
    }
  }
  // The planner reads the live edit and checks history for explicit framing.
  // Send only revision headers when history would block the request or cost
  // pictures. Retry only if every frame and measurement can fit together.
  const project = input.project;
  if (project?.revisions?.length && (remaining < 0 || kept.length < frames.length)) {
    const revisions = project.revisions.map(({ id, label, createdAt }) => ({
      id, label, createdAt, clips: [], transcript: [],
    }));
    const compact = { ...project, revisions };
    const full = JSON.stringify({
      ...input, project: compact, requestId, sourceStills: frames.length ? frames : undefined,
      sampledPlate: plates.length === 1 ? plates[0] : undefined,
      edgePassage: !plates.length && sourceStills ? edgeWindow(sourceStills) : undefined,
    });
    if (encoder.encode(full).length <= 2_000_000) {
      base = { ...base, project: compact };
      if (!frames.length) body = JSON.stringify(base);
      kept = frames;
    }
  }
  if (!sourceStills?.length) return withRecording(withObservations(body));
  let encoded = withObservations(kept.length
    ? JSON.stringify({ ...base, sourceStills: kept })
    : body);
  if (plates.length === 1 && kept.length === sourceStills.length) {
    const extra = encoded.slice(0, -1) + ',"sampledPlate":' + JSON.stringify(plates[0]) + '}';
    if (encoder.encode(extra).length <= 2_000_000) encoded = extra;
  }
  if (stationaryHold && kept.length === sourceStills.length &&
      new Set(kept.map(f => f.clipId)).size >= 3) {
    const extra = encoded.slice(0, -1) + ',"stationaryHold":' + JSON.stringify(stationaryHold) + '}';
    if (encoder.encode(extra).length <= 2_000_000) encoded = extra;
  }
  if (!plates.length && kept.length === sourceStills.length &&
      kept.every(f => f.clipId === kept[0].clipId)) {
    const edge = edgeWindow(sourceStills);
    if (edge) {
      const extra = encoded.slice(0, -1) + ',"edgePassage":' + JSON.stringify(edge) + '}';
      if (encoder.encode(extra).length <= 2_000_000) return withRecording(extra);
    }
  }
  return withRecording(encoded);
}

export function planningFootage(
  project: FootageSelection,
  selected: string[] = [],
  range?: { start: number; end: number }
) {
  const clips = effectiveTimelineClips(project as EditProject)
    .filter(
      c =>
        c.assetId &&
        !c.graphic &&
        !c.hidden &&
        !c.transitionHandle &&
        ["video", "overlay"].includes(c.track) &&
        c.duration > 0 &&
        (c.speed ?? 1) > 0 &&
        (!range || (c.start < range.end && c.start + c.duration > range.start))
    )
    .sort(
      (a, b) =>
        Number(selected.includes(b.id)) - Number(selected.includes(a.id)) ||
        Number(isPrimaryFootage(b)) - Number(isPrimaryFootage(a)) ||
        a.start - b.start
    );

  const byAsset = new Map<string, TimelineClip>();
  for (const c of clips)
    if (!byAsset.has(c.assetId!)) byAsset.set(c.assetId!, c);
  const ordered = [...byAsset.values()];
  // Preserve explicit scope and small projects. In longer sequences sample
  // different parts of the story before taking a fourth consecutive opening.
  if (selected.length || ordered.length <= 4) return { clips, ordered };
  const main = ordered.filter(isPrimaryFootage);
  if (main.length <= 4) return { clips, ordered };
  // A file can return for its demonstration after an unrelated first trim.
  // Rank the visible visit, then send the original file only once.
  const reviews = new Map<string, NonNullable<FootageSelection["sourceReviews"]>[number]>();
  for (const review of project.sourceReviews ?? []) {
    const previous = reviews.get(review.assetId);
    if (!previous || review.reviewedAt.localeCompare(previous.reviewedAt) > 0)
      reviews.set(review.assetId, review);
  }
  const middle = main[Math.floor(main.length / 2)];
  let proof: TimelineClip | undefined;
  for (let i = clips.length - 1; i >= 0; i--) {
    const c = clips[i];
    if (!isPrimaryFootage(c)) continue;
    const original = byAsset.get(c.assetId!);
    if (!original) continue;
    // A repeat of an already prioritized file need not displace another proof.
    if (original !== c &&
        (original === main[0] || original === main.at(-1) || original === middle))
      continue;
    const regions = reviews.get(c.assetId!)?.visualProtection?.regions;
    if (!regions?.length) continue;
    const speed = c.speed ?? 1;
    const from = c.inPoint + (range ? Math.max(0, range.start - c.start) * speed : 0);
    const span = range ? Math.min(c.duration, range.end - c.start) : c.duration;
    const to = Math.min(c.outPoint ?? Infinity, c.inPoint + span * speed);
    if (to > from && regions.some(r =>
      r.kind === "demonstration" && r.confidence >= 0.65 &&
      r.start < to && r.end > from
    )) {
      proof = original;
      break;
    }
  }
  const priority = new Set([
    main[0],
    main[main.length - 1],
    ...(proof ? [proof] : []),
    middle,
  ]);
  // Fill gaps by time rather than prioritizing the first clips at every tie.
  while (priority.size < 4) {
    const gap = (c: TimelineClip) =>
      Math.min(...[...priority].map(x => Math.abs(x.start - c.start)));
    priority.add(
      main.filter(c => !priority.has(c)).sort((a, b) => gap(b) - gap(a))[0]
    );
  }
  return { clips, ordered: [...new Set([...priority, ...ordered])] };
}
