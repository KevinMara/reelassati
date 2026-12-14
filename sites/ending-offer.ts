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
import { claimAccents } from "./claim-accents";
import type { EditOperation, EditProject } from "../contracts/workspace";

type AccentPlan = {
  changes: EditOperation[];
  summary: string;
  editorialNotes: EditorialNote[];
  qualityReview?: EditPlanQualityReview;
  editorialCoverage?: EditorialCoverageReview;
};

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
  const omitted = plan.changes.filter(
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
  if (!omitted.length)
    return {
      ...plan,
      editorialNotes: normalizeEditorialNotes([note, ...plan.editorialNotes]),
    };
  return withoutAccents(
    plan,
    omitted,
    note,
    check.language === "it"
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
        ...omitted.map(op => ({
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
