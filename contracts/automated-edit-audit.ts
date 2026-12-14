import type { Asset, EditProject } from "./workspace";
import { effectiveTimelineClips } from "./timeline-mixer";
import { normalizeGraphic } from "./motion-graphics";
import { graphicReadabilityProblems, roleBadgeAuditKey, roleBadgeContrastWarning } from "./graphic-readability";
import type { EditPlanValidationReason } from "./edit-plan-validation";

// Use the union of visible intervals. Ignore a late start and a trailing
// audio tail here. Opening loss has its own check below.
function interiorGap(clips: EditProject["clips"], frameRate: number) {
  let through: number | undefined;
  for (const clip of [...clips].sort((a, b) => a.start - b.start)) {
    if (through !== undefined && clip.start - through > 1 / frameRate + 1e-6)
      return { from: through, to: clip.start };
    through = Math.max(through ?? 0, clip.start + clip.duration);
  }
}

/** Deterministic checks before an automated edit may replace the user's timeline. */
export function auditAutomatedEdit(
  before: EditProject,
  after: EditProject,
  assets: Asset[],
  onProblem?: (reason: EditPlanValidationReason) => void,
  preservedRoleBadges?: readonly string[],
  protectContinuity = false
): string[] {
  const problems: string[] = [];
  const report = (reason: EditPlanValidationReason, ...messages: string[]) => {
    problems.push(...messages);
    if (messages.length) onProblem?.(reason);
  };
  if (before.clips.length && !after.clips.length)
    report("audit_empty_edit", "The edit removed every clip");
  const sourceKinds = new Map(assets.map(asset => [asset.id, asset.kind]));
  // Match renderer eligibility, including hidden/solo tracks. Audio must not
  // disguise complete picture loss; replacement media or graphics still count.
  const pictureClips = (project: EditProject) =>
    effectiveTimelineClips(project).filter(clip => {
      if (
        clip.hidden ||
        clip.duration <= 0 ||
        clip.start + clip.duration <= 0 ||
        clip.start >= (project.duration ?? Infinity)
      )
        return false;
      if (normalizeGraphic(clip.graphic)) return true;
      return (
        clip.track !== "audio" &&
        clip.track !== "captions" &&
        ["video", "image", "export"].includes(
          sourceKinds.get(clip.assetId ?? "") ?? ""
        )
      );
    });
  const beforePicture = pictureClips(before);
  const afterPicture = pictureClips(after);
  if (beforePicture.length && !afterPicture.length)
    report("audit_picture_removed", "The edit removed all visible picture content");
  if (
    beforePicture.some(clip => clip.start <= 0.001) &&
    afterPicture.length &&
    !afterPicture.some(clip => clip.start <= 0.001)
  )
    report("audit_blank_opening", "The edit introduced a blank opening");
  if (protectContinuity && beforePicture.length) {
    const fps = after.frameRate ?? before.frameRate ?? 30;
    const gap = interiorGap(afterPicture, fps);
    if (gap && !interiorGap(beforePicture, fps)) {
      report("audit_picture_gap",
        `The edit leaves no picture from ${gap.from.toFixed(3)}s to ${gap.to.toFixed(3)}s. Close the gap or retain the underlying footage.`);
    }
  }
  for (const locked of before.clips.filter(c => c.locked)) {
    if (
      JSON.stringify(after.clips.find(c => c.id === locked.id)) !==
      JSON.stringify(locked)
    )
      report("audit_locked_changed", `Locked clip changed: ${locked.label}`);
  }
  for (const clip of after.clips) {
    const speed = clip.speed ?? 1;
    if (
      ![clip.start, clip.duration, clip.inPoint, clip.outPoint, speed].every(
        Number.isFinite
      ) ||
      clip.start < 0 ||
      clip.duration <= 0 ||
      clip.inPoint < 0 ||
      clip.outPoint <= clip.inPoint ||
      speed < 0.25 ||
      speed > 4
    )
      report("audit_timing_invalid", `Invalid timing: ${clip.label}`);
    const asset = assets.find(a => a.id === clip.assetId);
    if (clip.assetId && !asset) report("audit_missing_media", `Missing media: ${clip.label}`);
    if (
      asset &&
      (asset.kind === "video" || asset.kind === "audio") &&
      asset.duration &&
      (clip.outPoint > asset.duration + 0.05 ||
        clip.inPoint + clip.duration * speed > asset.duration + 0.05)
    )
      report("audit_source_overrun", `Clip extends beyond its source: ${clip.label}`);
    const originalGraphic = before.clips.find(c => c.id === clip.id);
    if (
      clip.graphic &&
      (!originalGraphic ||
        originalGraphic.duration !== clip.duration ||
        JSON.stringify(originalGraphic.graphic) !==
          JSON.stringify(clip.graphic))
    )
      report("audit_graphic_readability", ...graphicReadabilityProblems(clip, after.aspectRatio)
        .filter(issue => issue !== roleBadgeContrastWarning || !preservedRoleBadges?.includes(roleBadgeAuditKey(clip))));
    const originalSource = before.clips.filter(c => c.assetId === clip.assetId);
    const words =
      after.sourceSpeech
        ?.find(s => s.assetId === clip.assetId)
        ?.segments.flatMap(s => s.words ?? []) ?? [];
    if (!clip.muted && !clip.graphic && originalSource.length && words.length) {
      for (const side of ["inPoint", "outPoint"] as const) {
        const boundary = clip[side];
        if (originalSource.some(c => Math.abs(c[side] - boundary) < 0.001))
          continue;
        const continuous = after.clips.some(
          peer =>
            peer.id !== clip.id &&
            peer.assetId === clip.assetId &&
            !peer.muted &&
            (side === "inPoint"
              ? Math.abs(peer.start + peer.duration - clip.start) < 0.001 &&
                Math.abs(peer.outPoint - boundary) < 0.001
              : Math.abs(clip.start + clip.duration - peer.start) < 0.001 &&
                Math.abs(peer.inPoint - boundary) < 0.001)
        );
        if (
          !continuous &&
          words.some(
            word => boundary > word.start + 0.035 && boundary < word.end - 0.035
          )
        )
          report("audit_spoken_word_cut", `Cut crosses a spoken word: ${clip.label}`);
      }
    }
  }
  return problems;
}
