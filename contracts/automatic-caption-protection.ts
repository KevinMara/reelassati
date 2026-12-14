import type { EditProject } from "./workspace";
import { clipLaneKind } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";

/** A source review describes the picture. Mute and sound solo do not hide
 * burned-in text. Repeated placements and transition handles can expose it
 * at different times, including over speech from another recording. */
export function automaticCaptionProtection(
  project: EditProject,
  // Sampled retries can lack a layout review. Protect only the affected
  // placements without persisting an invented burned-in caption observation.
  unverifiedPictures: readonly string[] = []
) {
  const burned = new Set(
    project.sourceReviews
      ?.filter(review => review.captions === "present")
      .map(review => review.assetId)
  );
  for (const id of unverifiedPictures) burned.add(id);
  // A legacy review without a source ID cannot be scoped safely.
  const unbound = [...burned].some(id => !id);
  const ranges: { start: number; end: number }[] = [];
  if (burned.size) {
    const pictures = effectiveTimelineClips(project)
      .filter(c => !c.hidden && !c.graphic && clipLaneKind(c) === "video" &&
        c.assetId && burned.has(c.assetId) && c.duration > 0)
      .sort((a, b) => a.start - b.start);
    for (const clip of pictures) {
      const start = Math.max(0, clip.start);
      const end = Math.min(clip.start + clip.duration, project.duration ?? Infinity);
      if (!(end > start)) continue;
      const previous = ranges.at(-1);
      if (previous && start <= previous.end) previous.end = Math.max(previous.end, end);
      else ranges.push({ start, end });
    }
  }
  // Transcript clocks and edit proposals are in timeline seconds. An end
  // touching the next shot's start does not put any text on that shot.
  function firstAfter(start: number) {
    let low = 0, high = ranges.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ranges[middle].end <= start) low = middle + 1;
      else high = middle;
    }
    return ranges[low];
  }
  return {
    active: unbound || ranges.length > 0,
    overlaps({start,end}: {start: number; end: number}) {
      const range = firstAfter(start);
      return unbound || Boolean(range && range.start < end);
    },
    covers(start: number, end: number) {
      const range = firstAfter(start);
      return unbound || Boolean(range && range.start <= start && range.end >= end);
    },
  };
}
