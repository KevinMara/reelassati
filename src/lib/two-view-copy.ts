import type { Asset, EditProject, WorkspaceDocument } from "@contracts/workspace";
import type { SourceReview } from "@contracts/source-review";
import { normalizeVisual } from "@contracts/clip-visual";
import { captionLineWidth, captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { editorFontMetrics, missingEditorFontCharacters } from "@contracts/editor-fonts";
import { shortSource } from "./short-canvas";
import { audioEnvelopeAt, normalizeAudioMix } from "@contracts/audio-mix";
import { twoViewMask } from "./two-view-panel";
import { captionReplySlots } from "@contracts/caption-replies";

export type UpperSide = "left" | "right";
export type TwoViewRequest = { side: UpperSide; expected: string; label: string };

type Review = Pick<SourceReview, "captions" | "visualProtection" | "audio">;
type ReviewIndex = Map<string, { duration?: number; review: Review }[]>;

/** Reuse only stored evidence, including reports that have not been opened
 * in this project. A matching issue bars this layout, never an ordinary copy. */
export function twoViewReviews(workspace: Pick<WorkspaceDocument, "projects" | "analyzerReports">) {
  const index: ReviewIndex = new Map();
  function add(id: string, review: Review, duration?: number) {
    const records = index.get(id) ?? [];
    records.push({ duration, review });
    index.set(id, records);
  }
  for (const project of workspace.projects)
    for (const review of project.sourceReviews ?? []) add(review.assetId, review);
  for (const report of workspace.analyzerReports ?? []) {
    const review = report.result?.review;
    if (review) add(report.assetId, review, report.duration);
  }
  return index;
}

// One continuous wide shot. Neither a filename nor a language identifies the
// subject. The user must inspect the two halves and choose their order.
export function twoViewSource(p: EditProject, assets: Asset[], reviews?: ReviewIndex) {
  if (
    p.aspectRatio !== "9:16" || p.clips.length !== 1 || p.trackSettings?.length ||
    p.editStyleTemplate || !Number.isFinite(p.duration) || p.duration <= 0 ||
    p.transcript.length > 200
  ) return;
  const [v] = p.clips;
  if (
    !v.id || !v.assetId || v.track !== "video" || (v.lane ?? 1) !== 1 ||
    v.fit !== "contain" || v.hidden || v.muted || v.locked || v.graphic ||
    v.visual || v.canvasMatch || v.transitionHandle || v.shotTransition ||
    v.linkId || v.groupId || v.replacementLink || v.primaryFootage || v.answerPictureId ||
    v.fadeIn || v.fadeOut || v.colorLut || (v.speed ?? 1) !== 1 ||
    !Number.isFinite(v.volume ?? 1) || (v.volume ?? 1) <= 0 ||
    ![v.inPoint, v.outPoint, v.duration].every(Number.isFinite) ||
    v.start !== 0 || v.inPoint < 0 || v.duration !== p.duration ||
    Math.abs(v.outPoint - v.inPoint - v.duration) > 1e-6
  ) return;
  if (v.audioMix) {
    // The entire retained source window may be silent despite positive volume.
    const mix = normalizeAudioMix(v.audioMix);
    if (!audioEnvelopeAt(mix, v.inPoint) && !audioEnvelopeAt(mix, v.outPoint) &&
      !mix.gainKeys.some(k => k.gain > 0 && k.at > v.inPoint && k.at < v.outPoint)) return;
  }
  const matches = assets.filter(a => a.id === v.assetId);
  const a = matches[0];
  if (
    matches.length !== 1 || !a || a.catalog || a.stock || !shortSource(a) ||
    !a.width || !a.height || !Number.isSafeInteger(a.width) || !Number.isSafeInteger(a.height) ||
    a.width < 1280 || a.height < 720 || a.width / a.height > 2.4 ||
    !a.duration || v.outPoint > a.duration + 1e-6
  ) return;
  const records = (reviews ?? twoViewReviews({ projects: [p] })).get(a.id);
  const duration = a.duration;
  if (records?.some(entry => {
    const { captions, visualProtection: view } = entry.review;
    if ([entry.duration, view?.sourceDuration].some(t =>
      t != null && (!Number.isFinite(t) || Math.abs(t - duration) > .001))) return false;
    return entry.review.audio === "absent" || captions === "present" || view?.regions.some(r =>
      r.confidence > 0 && r.start < v.outPoint && r.end > v.inPoint &&
      r.rect.x < .5 && r.rect.x + r.rect.width > .5
    );
  })) return;
  if (!p.transcript.length) return a;

  // Only whole phrases can use the existing center anchor without changing
  // animated words. The original owner, breaks and measured times survive.
  const preset = getCaptionPreset(p.captionStyle, p.captionAppearance);
  const metrics = editorFontMetrics(preset.fontId);
  if (!metrics || p.captionStyle !== "classic" || preset.animation !== "none" ||
    preset.background || preset.wrap !== "phrase-v1" || preset.uppercase ||
    preset.motion || preset.position !== "top") return;
  const replies = captionReplySlots(p.transcript, preset);
  if (p.transcript.some((cue, i) => {
    if (cue.sourceClipId !== v.id || cue.words || cue.emphasis || cue.captionSide ||
      cue.numberReveal || !cue.text.trim() || cue.text.length > 120 ||
      !(cue.start >= 0 && cue.end > cue.start && cue.end <= p.duration) ||
      (i > 0 && p.transcript[i - 1].end > cue.start && !replies.get(cue.id)?.offset) ||
      missingEditorFontCharacters(preset.fontId, cue.text).length) return true;
    const lines = captionLines(cue.text, preset).split("\n");
    // Reserve room on every edge of the center band at all output sizes.
    return lines.length * metrics.height * preset.size + 2 * preset.outline > 31.5 ||
      lines.some(line => captionLineWidth(line, preset) > 84);
  })) return;
  return a;
}

// The editor fits first and masks second. Include a sliver of transparent
// letterbox padding so odd fitted heights retain every source row. 500 of
// 1280 leaves a six-pixel tolerance for rounding each 40%-high panel.
export function twoViewLayout(p: EditProject, a: Asset, side: UpperSide, id: string) {
  const [v] = p.clips;
  function mask(upper: boolean) {
    return normalizeVisual(twoViewMask(a.width!, a.height!, (side === "left") === upper, upper));
  }
  return {
    ...p,
    clips: [
      { ...v, visual: mask(true) },
      { ...v, id, lane: 2, muted: true, volume: 0, audioMix: undefined, visual: mask(false) },
    ],
    ...(p.transcript.length ? {
      captionAppearance: {
        ...p.captionAppearance, animation: "motion" as const,
        motion: { unit: "line" as const, anchor: "center" as const,
          verticalAnchor: "center" as const, amount: 0, glow: 0, blur: 0 },
      },
    } : {}),
  };
}

// A regenerated signed media link must not invalidate an unchanged preview.
export function twoViewKey(p: EditProject, a: Asset) {
  return JSON.stringify([p.id, p.updatedAt, p.title, p.frameRate, p.duration, p.aspectRatio,
    shortSource(a), p.clips, p.transcript, p.captionStyle, p.captionAppearance]);
}
