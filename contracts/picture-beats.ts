import type { EditOperation, EditProject } from "./workspace";
import {
  catalogSoundPeakSeconds,
  editorAudioCatalog,
  hasMeasuredSoundPeak,
} from "./editor-audio-catalog";
import type { SourceVisualEvidence } from "./source-visual-evidence";
import { effectiveTimelineClips } from "./timeline-mixer";

export type MeasuredLabelChange = {
  clipId: string;
  textId: string;
  sourceTime: number;
};
type Region = SourceVisualEvidence["regions"][number];
const key = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** A change between consecutive labels in a fixed region is observable. A
 * model's description of an action by itself isn't a measured frame. */
export function labelChanges(project: EditProject) {
  return effectiveTimelineClips(project).flatMap(clip => {
    if (
      !clip.assetId ||
      clip.hidden ||
      clip.locked ||
      clip.track !== "video" ||
      clip.transitionHandle ||
      clip.graphic ||
      (clip.speed ?? 1) <= 0
    )
      return [];
    const view = project.sourceReviews?.find(
      r => r.assetId === clip.assetId
    )?.visualProtection;
    if (view?.coverage !== "complete" || !view.observedText?.length) return [];
    return view.observedText.flatMap(text => {
      const region = view.regions.find(
        (r: Region) => r.kind === "text" && r.id === text.regionId
      );
      if (
        !region ||
        region.confidence < 0.8 ||
        text.confidence < 0.8 ||
        key(text.text).length < 4 ||
        text.start - 0.65 < Math.max(clip.inPoint, region.start) ||
        text.start + 0.65 > Math.min(clip.outPoint, text.end, region.end)
      )
        return [];
      const before = view.observedText.filter(
        t =>
          t.regionId === region.id &&
          Math.abs(t.end - text.start) < 0.001 &&
          t.start <= text.start - 0.65
      );
      if (
        before.length !== 1 ||
        before[0].confidence < 0.8 ||
        key(before[0].text) === key(text.text)
      )
        return [];
      return [{ clip, text, rect: region.rect }];
    });
  });
}

// Never consume arbitrary strings or coordinates from the optional measurement.
// Bind to this project's own reviewed label and visible source occurrence.
export function pictureBeats(project: EditProject, measurements: unknown) {
  if (
    !Array.isArray(measurements) ||
    !measurements.length ||
    measurements.length > 120
  )
    return [];
  const visible = effectiveTimelineClips(project).filter(
    c => !c.hidden && c.track !== "audio" && c.track !== "captions"
  );
  return labelChanges(project).flatMap(({ clip, text }) => {
    const matches = measurements.filter(
      m => m?.clipId === clip.id && m.textId === text.id
    );
    if (matches.length !== 1) return [];
    const t = matches[0].sourceTime;
    if (!Number.isFinite(t) || Math.abs(t - text.start) > 0.5) return [];
    const at = clip.start + (t - clip.inPoint) / (clip.speed ?? 1);
    if (
      !(at > clip.start && at < clip.start + clip.duration) ||
      visible.some(
        c => c.id !== clip.id && c.start <= at && c.start + c.duration > at
      )
    )
      return [];
    return [
      { clipId: clip.id, text: text.text, at: Math.round(at * 1e6) / 1e6 },
    ];
  });
}

type Beats = ReturnType<typeof pictureBeats>;

// A planner may round the full effect up to the next hundredth. Execution
// already stops at the source end. Do not extend the tolerance below it.
export function fullSoundSpan(span: number, duration: number) {
  const roundedUp = Math.ceil(duration * 100 - 1e-9) / 100;
  return (
    Math.abs(span - duration) <= 0.002 ||
    (span >= duration && Math.abs(span - roundedUp) <= 1e-6)
  );
}

/** Only during compilation of blank, full-timeline Build proposals, before
 * signing. A linked cue at the actual graphic edge belongs to the graphic.
 * Reconcile a sustained step card's interior source reveal separately. */
export function alignPictureBeats(
  changes: EditOperation[],
  beats: Beats,
  duration: number,
  raw: unknown
) {
  if (
    !beats.length ||
    !Array.isArray(raw) ||
    raw.length !== changes.length ||
    changes.some(
      c => !["graphic", "sound", "caption", "style", "audio"].includes(c.type)
    )
  )
    return changes;
  const adjusted = changes.map((op, i) => {
    const params = op.parameters;
    const cue = raw[i]?.cue;
    // An approximate scene boundary can stand for a pictured event. Keep
    // speech, word, graphic and explicit onset anchors exactly as requested.
    const scenePeak =
      typeof cue?.sceneId === "string" &&
      cue.sceneId.length > 0 &&
      cue.align === "peak" &&
      cue.speechId == null &&
      cue.wordIndex == null &&
      !params?.syncGraphicLabel;
    if (
      op.type !== "sound" ||
      !params?.assetId ||
      (cue != null && !scenePeak) ||
      params.sourceIn ||
      params.syncGraphicSourceTime != null ||
      !Number.isFinite(op.start) ||
      op.end <= op.start
    )
      return op;
    const sound = editorAudioCatalog.find(
      s => "catalog:" + s.id === params.assetId
    );
    if (
      !sound ||
      !hasMeasuredSoundPeak(sound) ||
      !fullSoundSpan(op.end - op.start, sound.duration)
    )
      return op;
    const words = " " + key(op.label + " " + op.reason) + " ";
    const peak = catalogSoundPeakSeconds(sound);
    const matches = beats.filter(
      b =>
        op.targetClipIds?.includes(b.clipId) &&
        Math.abs(b.at - (op.start + peak)) <= 0.5 &&
        words.includes(" " + key(b.text) + " ")
    );
    // A heading and a status can describe the very same frame.
    if (
      !matches.length ||
      matches.some(
        b => b.at !== matches[0].at || b.clipId !== matches[0].clipId
      )
    )
      return op;
    const at = matches[0].at;
    const start = Math.round((at - peak) * 1e6) / 1e6;
    const end = Math.round((start + op.end - op.start) * 1e6) / 1e6;
    if (
      start < 0 ||
      end > duration ||
      Math.abs(start - op.start) < 0.015 ||
      Math.abs(start - op.start) > 0.5 ||
      changes.some(
        c => c !== op && c.type === "sound" && c.start < end && c.end > start
      )
    )
      return op;
    if (params.syncGraphicLabel) {
      const parents = changes.filter(
        c =>
          c.type === "graphic" && key(c.label) === key(params.syncGraphicLabel!)
      );
      if (
        parents.length !== 1 ||
        Math.min(op.start, start) < parents[0].start + 0.2 ||
        Math.max(op.end, end) > parents[0].end - 0.2
      )
        return op;
    }
    // Keep the parent relationship so a withdrawn graphic still withdraws its sound.
    return {
      ...op,
      start,
      end,
      parameters: params.syncGraphicLabel
        ? { ...params, syncGraphicSourceTime: peak }
        : params,
    };
  });
  // Two previously separate sounds may move towards the same frame.
  return adjusted.map((op, i) =>
    op !== changes[i] &&
    adjusted.some(
      (c, j) =>
        i !== j && c.type === "sound" && c.start < op.end && c.end > op.start
    )
      ? changes[i]
      : op
  );
}
