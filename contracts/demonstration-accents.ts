import type { EditOperation, EditProject } from "./workspace";
import {
  catalogSoundPeakSeconds,
  editorAudioCatalog,
  hasMeasuredSoundPeak,
} from "./editor-audio-catalog";
import { normalizeSourceVisualEvidence } from "./source-visual-evidence";

const key = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‐‑‒–—−]/g, "-")
    .toLowerCase()
    .trim();

/** A different physical label in the same box. Neither a model timestamp
 * nor the region alone is a cut. Ask the client for a measured replacement. */
export function demonstrationChanges(project: EditProject) {
  const [clip] = project.clips;
  if (
    project.clips.length !== 1 ||
    clip.track !== "video" ||
    !clip.assetId ||
    clip.groupId ||
    clip.linkId ||
    clip.locked ||
    clip.hidden ||
    clip.muted ||
    clip.graphic ||
    clip.transitionHandle ||
    clip.shotTransition ||
    clip.graphicCue ||
    clip.start !== 0 ||
    clip.inPoint !== 0 ||
    (clip.speed ?? 1) !== 1 ||
    clip.duration !== project.duration ||
    clip.outPoint !== project.duration ||
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    project.analyzerOptimization ||
    project.proposedChanges?.length
  )
    return [];
  const sources = project.sourceReviews?.filter(
    r => r.assetId === clip.assetId
  );
  if (sources?.length !== 1) return [];
  const view = normalizeSourceVisualEvidence(
    sources[0].visualProtection,
    clip.duration
  );
  if (view.coverage !== "complete") return [];

  const boxes = view.regions.filter(r => r.kind === "demonstration");
  const distinct = boxes.flatMap(r => {
    const labels = view.observedText.filter(t => t.regionId === r.id);
    const [text] = labels;
    if (
      r.confidence < 0.85 ||
      labels.length !== 1 ||
      text.confidence < 0.85 ||
      text.start < r.start ||
      text.end > r.end ||
      text.end - text.start < 1 ||
      key(text.text).length < 3 ||
      key(text.text).length > 64 ||
      view.observedText.some(t => t !== text && key(t.text) === key(text.text))
    )
      return [];
    return [{ region: r, text }];
  });
  return distinct.flatMap(({ region, text }) => {
    const rect = region.rect;
    const at = text.start;
    if (
      at !== region.start ||
      rect.width * rect.height > 0.5 ||
      boxes.filter(b => b.start < at + 0.65 && b.end > at - 0.65).length !== 2
    )
      return [];
    const previous = distinct.find(
      ({ region: r, text: t }) =>
        r.end === at &&
        t.end === at &&
        r.rect.x === rect.x &&
        r.rect.y === rect.y &&
        r.rect.width === rect.width &&
        r.rect.height === rect.height
    );
    return previous
      ? [
          {
            clip,
            text,
            rect,
            previous: previous.text,
            demonstration: true as const,
          },
        ]
      : [];
  });
}

/** Only an independent new short sound with a quoted exact label. Raw cue
 * references have been consumed during compilation, so check both inputs. */
function independent(
  op: EditOperation,
  row: Partial<EditOperation> & {
    cue?: unknown;
    mediaExcerptId?: unknown;
    presetId?: unknown;
  },
  clipId: string,
  text: string
) {
  if (
    op.type !== "sound" ||
    op.status !== "proposed" ||
    op.provenance ||
    op.reviewedAt ||
    op.targetClipIds?.length !== 1 ||
    op.targetClipIds[0] !== clipId ||
    row?.type !== "sound" ||
    row.cue != null ||
    row.mediaExcerptId != null ||
    row.provenance ||
    row.reviewedAt ||
    (row.status != null && row.status !== "proposed") ||
    row.start !== op.start ||
    row.end !== op.end ||
    row.presetId != null ||
    !Array.isArray(row.targetClipIds) ||
    row.targetClipIds.length !== 1 ||
    !op.parameters?.assetId ||
    row.parameters?.assetId !== op.parameters.assetId ||
    [op.parameters, row.parameters].some(p =>
      Object.entries(p).some(
        ([k, v]) => v != null && k !== "assetId" && k !== "volume"
      )
    )
  )
    return false;
  const quotes = [
    ...op.label.matchAll(/"([^"]+)"|'([^']+)'|“([^”]+)”|‘([^’]+)’|«([^»]+)»/gu),
  ];
  return (
    quotes.length === 1 && key(quotes[0].slice(1).find(Boolean)!) === key(text)
  );
}

/** Blank, full auto-edit proposals only. Never move a saved sound. Treat the
 * measured cut as the attack point, leaving the short peak after the cut. */
export function alignDemonstrationAccents(
  changes: EditOperation[],
  project: EditProject,
  measurements: unknown,
  raw: unknown,
  request: unknown
) {
  if (
    request !== "" ||
    !Array.isArray(measurements) ||
    !measurements.length ||
    measurements.length > 120 ||
    !Array.isArray(raw) ||
    raw.length !== changes.length ||
    changes.some(c => !["style", "caption", "sound"].includes(c.type))
  )
    return changes;
  const targets = demonstrationChanges(project);
  if (!targets.length) return changes;
  return changes.map((op, i) => {
    if (op.type !== "sound") return op;
    const matches = targets.filter(t =>
      independent(op, raw[i], t.clip.id, t.text.text)
    );
    if (matches.length !== 1) return op;
    const [{ clip, text, previous }] = matches;
    const frames = measurements.filter(
      m => m?.clipId === clip.id && m.textId === text.id
    );
    if (frames.length !== 1) return op;
    const at = frames[0].sourceTime;
    const span = op.end - op.start;
    const sound = editorAudioCatalog.find(
      s => "catalog:" + s.id === op.parameters?.assetId
    );
    if (
      !Number.isFinite(at) ||
      Math.abs(at - text.start) > 0.22 ||
      !(op.start - at >= 0.18 && op.start - at <= 0.5) ||
      op.end > text.end ||
      !sound ||
      !hasMeasuredSoundPeak(sound) ||
      catalogSoundPeakSeconds(sound) > 0.15 ||
      sound.duration > 0.6 ||
      !(Math.abs(span - sound.duration) <= 0.002)
    )
      return op;
    const peers = changes.filter(
      (c, j) =>
        independent(c, raw[j], clip.id, previous.text) &&
        c.parameters?.assetId === op.parameters?.assetId &&
        c.parameters?.volume === op.parameters?.volume &&
        Math.abs(c.start - previous.start) <= 0.15 &&
        Math.abs(c.end - c.start - span) <= 0.002
    );
    if (
      peers.length !== 1 ||
      changes.some(
        (c, j) =>
          i !== j &&
          c.type === "sound" &&
          (independent(c, raw[j], clip.id, text.text) ||
            (c.start < op.end && c.end > at))
      )
    )
      return op;
    return { ...op, start: at, end: Math.round((at + span) * 1e6) / 1e6 };
  });
}
