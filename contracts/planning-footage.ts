import type { EditProject, TimelineClip } from "./workspace";
import { effectiveTimelineClips } from "./timeline-mixer";
import { delegatesEditChoices } from "./automatic-direction";
import { isPrimaryFootage } from "./timeline-layers";
import { edgeWindow, type ForegroundBox } from "./edge-passage";

export type FootageSelection = Pick<
  EditProject,
  "clips" | "trackSettings" | "sourceReviews"
>;
type Picture = { sourceTime: number; url: string };
type CardSequence = [card: number, setup: number, intermediate: number, changed: number, held: number, tail: number];
export type ReplaySamples = {
  earlier: [card: number, setup: number, changed: number, held: number];
  later: CardSequence;
} | {
  // A middle passage may lack a sampled lead-in. Its two changed views
  // are separate from the preceding pair, on opposite sides of a card.
  earlier: [firstCard: number, opening: number, end: number, secondCard: number, changed: number, held: number];
  later: CardSequence;
} | {
  // A marking changes over the picture. The brief shift in the earlier
  // passage can have an ambiguous match. Direction is unobserved.
  earlier: [setup: number, brief: number];
  resembles: number | null;
  later: [setup: number, intermediate: number, changed: number, held: number, returning: number, tail: number];
};
export interface PlannerStill {
  clipId: string;
  sourceTime: number;
  url: string;
  /** Local only. Encoded separately after all actual pictures fit. */
  plate?: { before: number; held: number; tokenHash: string };
  box?: ForegroundBox;
  /** Optional closing pictures, admitted together after the ordinary packet. */
  neighbors?: [Picture, Picture];
  /** Opening and closing pairs from a verified local analysis copy. */
  boundaryFrames?: Picture[];
  /** Client comparison only. Send its clocks after every supporting JPEG fits. */
  replay?: ReplaySamples;
}
export const STILL_COUNT = 18;
export const STILL_MAX = 160000;
export const STILL_PACKET = 900000;

/** Leave room for the original edit request. Extra samples must never turn
 * a previously valid upload into a rejected 2 MB JSON body. */
export function encodeEditRequest<T extends {
  project?: Partial<EditProject>;
  sourceStills?: PlannerStill[];
  sourceMode?: string;
  graphicRequest?: string;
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
    delete f.neighbors;
    delete f.boundaryFrames;
    delete f.replay;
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
  const complete = withRecording(encoded);
  const comparison = sourceStills.at(-1);
  const ends = comparison?.boundaryFrames;
  if (comparison && ends?.length === 4 && sourceStills.length === 3 && kept.length === 3 &&
      !input.sourceMode && delegatesEditChoices(input.graphicRequest) &&
      kept.every(f => f.clipId === comparison.clipId)) {
    // Both comparisons are optional. Admitting them must not compact the
    // history, replace any original sample or displace audio evidence.
    const pictures = [ends[0], ends[1], ...kept, ends[2], ends[3]];
    if (pictures.every((p, i) => Number.isFinite(p.sourceTime) && p.sourceTime >= 0 &&
      (!i || pictures[i - 1].sourceTime < p.sourceTime) && p.url.length > 0 && p.url.length <= STILL_MAX) &&
      pictures.reduce((total, p) => total + p.url.length, 0) <= STILL_PACKET) {
      const request = JSON.parse(complete);
      request.sourceStills = pictures.map(({ sourceTime, url }) => ({ clipId: comparison.clipId, sourceTime, url }));
      const extra = JSON.stringify(request);
      if (encoder.encode(extra).length <= 2_000_000) return extra;
    }
  }
  if (comparison?.replay && input.sourceMode === "timed-frames" && delegatesEditChoices(input.graphicRequest) &&
      !plates.length && sourceStills.length === STILL_COUNT &&
      kept.length === sourceStills.length && kept.every(f => f.clipId === comparison.clipId)) {
    const { earlier, later } = comparison.replay;
    const resembles = "resembles" in comparison.replay ? comparison.replay.resembles : undefined;
    const clocks = JSON.stringify({ clipId: comparison.clipId, earlier, later, resembles });
    const extra = complete.slice(0, -1) + ',"sampledReplay":' + clocks + '}';
    if (encoder.encode(extra).length <= 2_000_000) return extra;
  }
  const last = sourceStills.find(f => f.neighbors);
  if (last?.neighbors?.length !== 2 || kept.length !== sourceStills.length ||
      kept.length + 2 > STILL_COUNT) return complete;
  // A pair is useful only together. Never sacrifice an earlier picture,
  // observation, audio measurement or undo detail to admit either one.
  const [before, after] = last.neighbors;
  if (!(before.sourceTime < after.sourceTime && after.sourceTime < last.sourceTime) ||
      after.sourceTime - before.sourceTime > 0.05 ||
      !kept.some(f => f.clipId === last.clipId && f.sourceTime < before.sourceTime) ||
      kept.some(f => f.clipId === last.clipId &&
        (f.sourceTime === before.sourceTime || f.sourceTime === after.sourceTime)) ||
      before.url.length > STILL_MAX || after.url.length > STILL_MAX ||
      kept.reduce((n, f) => n + f.url.length, before.url.length + after.url.length) > STILL_PACKET)
    return complete;
  const packet = JSON.parse(complete) as { sourceStills: PlannerStill[] };
  for (const { sourceTime, url } of last.neighbors)
    packet.sourceStills.push({ clipId: last.clipId, sourceTime, url });
  const enriched = JSON.stringify(packet);
  return encoder.encode(enriched).length <= 2_000_000 ? enriched : complete;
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
