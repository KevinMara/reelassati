import { delegatesEditChoices } from "../contracts/automatic-direction";
import { isGraphicLinkedSound } from "../contracts/edit-effect-evidence";
import type { EditPlanQualityReview } from "../contracts/edit-plan-quality";
import { editorAudioCatalog } from "../contracts/editor-audio-catalog";
import {
  reconcileEditorialCoverage,
  type EditorialCoverageReview,
} from "../contracts/editorial-coverage";
import {
  normalizeEditorialNotes,
  type EditorialNote,
} from "../contracts/editorial-notes";
import { endingNote, type EndingOffer } from "../contracts/ending-offer";
import { sourceReviewFacts } from "../contracts/source-review";
import { claimAccents } from "./claim-accents";
import type { EditOperation, EditProject } from "../contracts/workspace";

type AccentPlan = {
  changes: EditOperation[];
  summary: string;
  editorialNotes: EditorialNote[];
  qualityReview?: EditPlanQualityReview;
  editorialCoverage?: EditorialCoverageReview;
};

// The mapper expands a scaleMove into pose keyframes. Do not remove a
// reframe, blended grade or zoom-out that might be restoring clearance.
function centerZoom(p: NonNullable<EditOperation["parameters"]>) {
  const visual = p.visual;
  if (Object.keys(p).some(k => k !== "visual" && k !== "scaleMove") ||
      Object.keys(visual ?? {}).some(k =>
        !["scale", "x", "y", "rotation", "opacity", "keyframes"].includes(k)))
    return false;
  const poses = [visual, ...(visual?.keyframes ?? [])];
  if (poses.some(v => v?.x || v?.y || v?.rotation || (v?.opacity ?? 1) !== 1))
    return false;
  const scales = poses.map(v => v?.scale ?? 1);
  if (p.scaleMove) scales.push(p.scaleMove.from, p.scaleMove.to);
  return scales.every(s => s >= 1) && scales.some(s => s > 1);
}

// A pointer may enter with the card, before its second line is readable.
// Only extend to a separately observed card onset with no competing subject.
// Do not change the planner’s text clock or the independent sound check.
function cardEntry(project: EditProject, check: EndingOffer, clip: EditProject["clips"][number]) {
  const rows = project.sourceReviews?.filter(r => r.assetId === clip.assetId);
  if (rows?.length !== 1) return check.at;
  const { ending, visualProtection: picture } = sourceReviewFacts(rows[0]);
  const line = picture?.observedText.find(t => t.id === check.headlineTextId);
  const region = picture?.regions.find(r => r.id === line?.regionId);
  if (!picture || !ending || !region) return check.at;
  const start = Math.max(clip.inPoint, ending.time, region.start);
  const speed = clip.speed ?? 1;
  const end = clip.inPoint + (check.at - clip.start) * speed;
  const at = clip.start + (start - clip.inPoint) / speed;
  if (at >= check.at ||
      picture.regions.some(r => r !== region && r.start < end && r.end > start) ||
      project.clips.some(c => c !== clip && !c.hidden && c.track !== "audio" &&
        c.start < check.at && c.start + c.duration > at) ||
      project.sourceSpeech?.some(s => s.assetId === clip.assetId &&
        s.segments.some(t => t.start < end && t.end > start))) return check.at;
  return at;
}

// Keep the recorded card and its animation. A bare pointer, mock control or
// zoom would add emphasis without resolving which offer is actually available.
// Other tracks, structural edits and intentional or linked work need ownership.
function pictureAccents(project: EditProject, check: EndingOffer, changes: EditOperation[]) {
  const clip = project.clips.find(c => c.id === check.clipId);
  if (!clip || clip.visual || clip.locked || clip.hidden || project.editStyleTemplate ||
      project.referenceStyleBrief?.trim() || project.analyzerOptimization ||
      changes.some(op => !["style", "audio", "sound", "graphic", "caption"].includes(op.type)))
    return [];
  const entry = cardEntry(project, check, clip);
  return changes.filter(op => {
    const p = op.parameters;
    if (!p || op.status !== "proposed" || op.provenance || op.reviewedAt ||
        p.styleSource || op.start < entry || op.end > check.until ||
        (op.start < check.at && op.end < check.until) ||
        op.targetClipIds.some(id => id !== clip.id))
      return false;
    if (op.type === "style")
      return op.targetClipIds.length === 1 && centerZoom(p);
    // Shape kinds do not paint their editable text field.
    const g = p.graphic;
    return op.type === "graphic" && p.graphicMode !== "update" && g && !g.native &&
      ["arrow", "highlight", "rectangle", "ellipse", "star", "line"].includes(g.kind) &&
      !changes.some(c => isGraphicLinkedSound(c) && c.start < op.end && c.end > op.start);
  });
}

/** Before signing an automatic plan only. Preserve authored sound. */
export function guardEndingOffer(
  check: EndingOffer | undefined,
  request: unknown,
  plan: AccentPlan,
  automaticProject?: EditProject
) {
  if (!delegatesEditChoices(request)) return plan;
  const claim =
    automaticProject && claimAccents(automaticProject, plan.changes);
  if (claim)
    plan = withoutAccents(
      plan,
      claim.omitted,
      { kind: "limitation", text: claim.text },
      claim.text
    );
  if (!check) return plan;
  const note = endingNote(check);
  const pictures = automaticProject ? pictureAccents(automaticProject, check, plan.changes) : [];
  const sounds = plan.changes.filter(
    op =>
      op.type === "sound" &&
      op.status === "proposed" &&
      !op.provenance &&
      op.start >= check.at - 0.001 &&
      op.end <= check.until + 0.001 &&
      !op.parameters?.styleSource &&
      !isGraphicLinkedSound(op) &&
      editorAudioCatalog.some(
        asset =>
          asset.type === "sfx" &&
          "catalog:" + asset.id === op.parameters?.assetId
      )
  );
  if (!pictures.length && !sounds.length)
    return {
      ...plan,
      editorialNotes: normalizeEditorialNotes([note, ...plan.editorialNotes]),
    };
  return withoutAccents(
    plan,
    [...sounds, ...pictures],
    note,
    pictures.length
      ? check.language === "it"
        ? "Ho escluso l’enfasi aggiuntiva proposta sul cartello finale."
        : "The proposed extra emphasis on the end card was left out."
      : check.language === "it"
        ? "Ho escluso l’enfasi sonora proposta sul cartello finale."
        : "The proposed sound accent on the end card was left out."
  );
}

function withoutAccents(
  plan: AccentPlan,
  omitted: EditOperation[],
  note: EditorialNote,
  summary: string
): AccentPlan {
  const ids = new Set(omitted.map(op => op.id));
  const changes = plan.changes.filter(op => !ids.has(op.id));
  const coverage = plan.editorialCoverage;
  return {
    changes,
    summary,
    editorialNotes: normalizeEditorialNotes([
      note,
      ...plan.editorialNotes.filter(n => n.kind === "limitation"),
    ]),
    qualityReview: {
      ...plan.qualityReview,
      repairedOperationIds: (
        plan.qualityReview?.repairedOperationIds ?? []
      ).filter(id => !ids.has(id)),
      withdrawn: plan.qualityReview?.withdrawn ?? [],
      omittedSounds: [
        ...(plan.qualityReview?.omittedSounds ?? []),
        ...omitted.filter(op => op.type === "sound").map(op => ({
          operationId: op.id,
          label: op.label,
          reason: note.text,
        })),
      ],
    },
    editorialCoverage:
      coverage &&
      reconcileEditorialCoverage(
        {
          ...coverage,
          scenes: coverage.scenes.map(s =>
            s.operationIds.some(id => ids.has(id))
              ? { ...s, reason: note.text }
              : s
          ),
        },
        changes
      ),
  };
}
