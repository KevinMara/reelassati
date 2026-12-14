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
import type { EditOperation } from "../contracts/workspace";

/** Before signing, withhold only new decorative catalog cues placed on the
 * card itself. Leave authored audio, scoring, graphics and dialogue alone. */
export function guardEndingOffer(
  check: EndingOffer | undefined,
  request: unknown,
  plan: {
    changes: EditOperation[];
    summary: string;
    editorialNotes: EditorialNote[];
    qualityReview?: EditPlanQualityReview;
    editorialCoverage?: EditorialCoverageReview;
  }
) {
  if (!check || !delegatesEditChoices(request)) return plan;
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
  const ids = new Set(omitted.map(op => op.id));
  const changes = plan.changes.filter(op => !ids.has(op.id));
  const coverage = plan.editorialCoverage;
  return {
    changes,
    summary:
      check.language === "it"
        ? "Ho escluso l’enfasi sonora proposta sul cartello finale."
        : "The proposed sound accent on the end card was left out.",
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
