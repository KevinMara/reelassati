import { delegatesEditChoices } from "./automatic-direction";
import { captionReplySlots } from "./caption-replies";
import { normalizeVisual } from "./clip-visual";
import { editorFontMetrics, missingEditorFontCharacters } from "./editor-fonts";
import { captionLines, captionLineWidth, getCaptionPreset } from "./editor-presets";
import { CAPTION_BAND_NOTE } from "./editorial-repair-notes";
import { isPrimaryFootage } from "./timeline-layers";
import type { Asset, EditOperation, EditProject } from "./workspace";

// Width-relative type on the short canvas. Count authored breaks as well as
// automatic ones, and the extra row reserved for an overlapping reply.
function reservedEdge(project: EditProject) {
  const cues = project.transcript;
  if (!cues.length || cues.length > 200 || project.captionStyle !== "classic") return;
  const p = getCaptionPreset(project.captionStyle, project.captionAppearance);
  const font = editorFontMetrics(p.fontId);
  if (!font || p.wrap !== "phrase-v1" || p.animation !== "none" ||
      p.uppercase || p.background || p.motion) return;
  const replies = captionReplySlots(cues, p);
  const seen = new Set<string>();
  let high = 0;
  for (const [i, cue] of cues.entries()) {
    if (!cue.id || seen.has(cue.id) || !cue.sourceClipId || cue.emphasis ||
        cue.captionSide || cue.numberReveal || !cue.text.trim() || cue.text.length > 120 ||
        !(cue.start >= 0 && cue.end > cue.start && cue.end <= project.duration + 1e-6) ||
        (i > 0 && (cue.start < cues[i-1].start ||
          (cue.start < cues[i-1].end && !replies.get(cue.id)?.offset))) ||
        missingEditorFontCharacters(p.fontId, cue.text).length) return;
    seen.add(cue.id);
    const lines = captionLines(cue.text, p).split("\n");
    if (lines.some(line => captionLineWidth(line, p) + 2 * p.outline > 84)) return;
    high = Math.max(high, replies.get(cue.id)?.height ?? lines.length * font.height * p.size);
  }
  // Same 2.5% clearance as freshShortCaptionLayout. Preserve the band for
  // the whole cut, including gaps, so a change in wrapping cannot move it.
  return { edge: p.margin + (high + 2 * p.outline) * 9 / 16, side: p.position };
}

/** Before signing a delegated plan, keep a static close shot below (or
 * above) captions that already fit outside the original picture. Translate
 * only the proposed camera, never the text or the underlying source.
 * Do not crop the opposite edge to pay for the extra room. */
export function keepPortraitCaptionBand(
  project: EditProject, assets: Asset[], changes: EditOperation[], request: unknown
) {
  if (!delegatesEditChoices(request) || project.aspectRatio !== "9:16" ||
      project.editStyleTemplate || project.referenceStyleBrief?.trim() ||
      project.analyzerOptimization || project.storyBeats?.length || project.trackSettings?.length ||
      project.proposedChanges?.length || project.lastCommand?.trim() ||
      !changes.some(op => op.type === "style" && op.parameters?.visual) ||
      changes.some(op => op.status !== "proposed" || op.provenance || op.reviewedAt ||
        !["style", "audio", "sound"].includes(op.type) || op.parameters?.styleSource ||
        op.parameters?.graphic || op.parameters?.transition || op.parameters?.scaleMove)) return;
  const band = reservedEdge(project);
  if (!band || band.edge >= 47.5) return;
  // A second picture, an existing treatment or an overlay may already be
  // using the space. Never override an existing fill, transform or lock.
  const shots = [...project.clips].sort((a, b) => a.start - b.start);
  const targets = new Map<string, number>();
  let end = 0;
  for (const shot of shots) {
    if (!isPrimaryFootage(shot) || shot.track !== "video" || !shot.assetId ||
        targets.has(shot.id) || shot.hidden || shot.locked || shot.visual || shot.canvasMatch ||
        shot.graphic || shot.fit === "cover" || shot.groupId || shot.linkId ||
        shot.shotTransition || shot.transitionHandle || shot.visualStart != null ||
        shot.visualDuration != null || (shot.speed ?? 1) !== 1 ||
        !(Math.abs(shot.start - end) < 1e-6 && shot.inPoint >= 0 && shot.duration > 0 &&
          Math.abs(shot.outPoint - shot.inPoint - shot.duration) < 1e-6)) return;
    const matches = assets.filter(a => a.id === shot.assetId);
    const asset = matches[0];
    if (matches.length !== 1 || asset.status !== "ready" || asset.kind !== "video" ||
        asset.parentAssetId || asset.catalog || asset.stock || asset.timelineExport ||
        !asset.width || !asset.height || !Number.isSafeInteger(asset.width) ||
        !Number.isSafeInteger(asset.height) || asset.height < 1 || asset.width / asset.height < 1.6 ||
        !asset.duration || !Number.isFinite(asset.duration) || asset.duration < shot.outPoint - 1e-6) return;
    const half = 50 * (9 / 16) * asset.height / asset.width;
    if (50 - half < band.edge) return;
    targets.set(shot.id, half);
    end = shot.start + shot.duration;
  }
  if (Math.abs(project.duration - end) > 1e-6 || project.transcript.some(row =>
    !shots.some(c => c.id === row.sourceClipId && row.start >= c.start - 1e-6 &&
      row.end <= c.start + c.duration + 1e-6))) return;
  const styled = new Set<string>();
  const corrected = new Map<EditOperation, EditOperation>();
  const side = band.side === "top" ? 1 : -1;
  for (const op of changes) {
    if (op.type !== "style") continue;
    const id = op.targetClipIds[0], shot = shots.find(c => c.id === id);
    const half = targets.get(id);
    const params = op.parameters, patch = params?.visual;
    if (!shot || !half || op.targetClipIds.length !== 1 || styled.has(id) ||
        !(Math.abs(op.start - shot.start) < 1e-6 &&
          Math.abs(op.end - shot.start - shot.duration) < 1e-6) ||
        !patch || params?.fit === "cover") return;
    styled.add(id);
    const v = normalizeVisual(patch);
    if (v.mask !== "none" || v.flipX || v.flipY || v.rotation || v.opacity !== 1 ||
        v.keyframes.length || v.entrance.kind !== "none" || v.exit.kind !== "none" ||
        Object.values(v.crop).some(Boolean) || v.blendMode !== "normal" ||
        !(v.scale > 1 && v.scale === patch.scale) ||
        (patch.y != null && patch.y !== v.y) || (patch.x != null && patch.x !== v.x) ||
        Math.abs(v.x) > (v.scale - 1) * 50) return;
    const height = half * v.scale;
    const required = band.edge + 2.5 - (50 - height);
    if (side * v.y >= required) continue;
    const y = Math.ceil(required * 100) / 100;
    if (50 - height - y < 2.5) return;
    corrected.set(op, {
      ...op, reason: CAPTION_BAND_NOTE,
      parameters: { ...params, visual: { ...patch, y: y * side } },
    });
  }
  if (corrected.size) return changes.map(op => corrected.get(op) ?? op);
}
