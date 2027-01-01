import type { Asset, EditOperation, EditProject } from "./workspace";
import { assertDeclaredScaleMotion } from "./edit-effect-evidence";
import type { CatalogSoundPlanningObservation } from "./catalog-evidence";
import type { TransitionPreset } from "./transition-presets";
import {
  AUTONOMOUS_TRANSITION_GUIDANCE,
  autonomousTransitionTargets,
  buildAutonomousTransitionContext,
  normalizeAutonomousTransition,
} from "./autonomous-transition";
import {
  catalogColorLutCandidates,
  resolveCatalogColorLut,
  CATALOG_COLOR_LUT_GUIDANCE,
} from "./catalog-color-lut";
import {
  sharedCatalogPlanningAssets,
  type SharedMediaCatalogItem,
} from "./shared-media-catalog";
import { buildEditorialSpeechEvidence } from "./editorial-evidence";
import { planningCues, planningSpeech } from "./planning-speech";
import { editPlanningMedia } from "./edit-planning-media";
import { insertsStyleAsset, styleOnlyAssets } from "./style-media-scope";
import { referenceOnlyVideo } from "./reference-brief";
import { effectiveTimelineClips } from "./timeline-mixer";
import {
  graphicPlanningSpace,
  GRAPHIC_PLANNING_SPACE_DIRECTION,
} from "./graphic-planning-space";
import { normalizeClipGroups } from "./clip-groups";
import {
  EditPlanValidationError,
  type EditPlanValidationReason,
} from "./edit-plan-validation";
import {
  editorAudioCatalog,
  catalogSoundPeaks,
  soundCuePeak,
} from "./editor-audio-catalog";

const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const round = (value: number) => Math.round(value * 1e6) / 1e6;

export { catalogSoundPeakSeconds } from "./editor-audio-catalog";

// Direct listening to the first 16 seconds of these shipped masters only.
// These approximate observations do not set cue times or extend source ranges.
const musicOpenings = new Map([
  ["335ecc8bbbc5bc0a95ba505500ff7bd66d025be190ff4e2fb0cf974b7ffe1d7f", "Sparse taps open into a sustained chord around 3.3 s, then a soft repeating beat."],
  ["c5217fa77b612d3d627a5400e28133df7a90aed4a479faf3d4240e02e4908219", "Quiet piano chords alternate with short high phrases. No strong drum entrance in this opening."],
  ["efbd5f34c988e69e516d2af0769c795134f710cae8f035a80ddb565e505e6690", "Exposed plucked bass, audible rests and a brief flurry of notes around 3 s. The pattern returns."],
  ["9662c96676cf1c392644264f2ec12929b94c320b92eaec7a25e2be61d76367da", "A swell leads to syncopated bass and bright tones. A drum fill opens into a fuller groove near 10 s."],
  ["5ce9df7becca8d7707a407090ea3124f2c7a6de4cb85b4ecd57124bcb19e9000", "A soft swell under rounded, repeating high notes. The rolling pulse continues without a sharp break."],
]);

/** All clocks here are explicit. Scenes partition actual footage/observation
 * boundaries; they are not generated story claims or a fixed shot-duration grid.
 * A speech ID names one timeline occurrence, including its trim and speed. */
export function buildEditPlanningContext(
  project: EditProject,
  assets: Asset[],
  projects: Pick<EditProject, "sourceReviews">[] = [],
  sharedCatalog: SharedMediaCatalogItem[] = [],
  soundObservations: Readonly<
    Record<string, CatalogSoundPlanningObservation>
  > = {},
  personalTransitions: TransitionPreset[] = [],
  speechRestarts?: unknown,
  automaticCues = false
) {
  const { speechEvidence, reviewFacts, caution, reviewClips } = planningCues(
    project,
    planningSpeech(project, buildEditorialSpeechEvidence(project, assets), speechRestarts),
    automaticCues
  );
  const byAsset = new Map(assets.map(asset => [asset.id, asset]));
  const footage = effectiveTimelineClips(project).filter(
    clip =>
      !clip.hidden &&
      !clip.graphic &&
      !clip.transitionHandle &&
      clip.track !== "audio" &&
      clip.track !== "captions" &&
      clip.assetId &&
      ["video", "image", "export"].includes(
        byAsset.get(clip.assetId)?.kind ?? ""
      ) &&
      [clip.start, clip.duration, clip.inPoint, clip.outPoint].every(finite) &&
      clip.duration > 0 &&
      finite(clip.speed ?? 1) &&
      (clip.speed ?? 1) > 0
  );
  const observations = footage.flatMap(clip => {
    const review = project.sourceReviews
      ?.filter(review => review.assetId === clip.assetId)
      .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
    const speed = clip.speed ?? 1;
    return (
      review ? (reviewFacts(review).observations ?? []) : []
    ).flatMap(observation => {
      const sourceStart = Math.max(clip.inPoint, observation.start);
      const sourceEnd = Math.min(
        clip.outPoint,
        clip.inPoint + clip.duration * speed,
        observation.end
      );
      const start = Math.max(
        0,
        clip.start + (sourceStart - clip.inPoint) / speed
      );
      const end = Math.min(
        project.duration,
        clip.start + (sourceEnd - clip.inPoint) / speed
      );
      return start < end && sourceStart < sourceEnd
        ? [
            {
              ...observation,
              clipId: clip.id,
              sourceStart,
              sourceEnd,
              start,
              end,
            },
          ]
        : [];
    });
  });
  const boundaries = [
    ...new Set(
      [
        0,
        project.duration,
        ...footage.flatMap(clip => [clip.start, clip.start + clip.duration]),
        ...observations.flatMap(row => [row.start, row.end]),
      ].filter(time => finite(time) && time >= 0 && time <= project.duration)
    ),
  ].sort((a, b) => a - b);
  const scenes = boundaries.slice(0, -1).flatMap((start, index) => {
    const end = boundaries[index + 1];
    if (end - start < 0.000001) return [];
    const visible = footage.filter(
      clip => clip.start < end && clip.start + clip.duration > start
    );
    return [
      {
        id: `scene:${index}`,
        start,
        end,
        // This is presence of a picture track, not proof it is unobstructed.
        pictureAvailable: visible.length > 0,
        sources: visible.map(clip => ({
          clipId: clip.id,
          assetId: clip.assetId!,
          locked: clip.locked,
          sourceStart: round(
            clip.inPoint + (start - clip.start) * (clip.speed ?? 1)
          ),
          sourceEnd: round(
            clip.inPoint + (end - clip.start) * (clip.speed ?? 1)
          ),
          speed: clip.speed ?? 1,
        })),
        speechIds: speechEvidence
          .filter(speech => speech.start < end && speech.end > start)
          .map(speech => speech.id),
        observations: observations.filter(
          row => row.start < end && row.end > start
        ),
      },
    ];
  });
  const referenceOnlyId = referenceOnlyVideo(project, assets);
  const styleOnly = styleOnlyAssets(project);
  const libraryMedia = editPlanningMedia(
    [
      ...assets.filter(asset => asset.id !== referenceOnlyId &&
        !styleOnly.has(asset.id)),
      ...sharedCatalogPlanningAssets(sharedCatalog),
    ],
    [...projects, project]
  );
  if (caution) for (const media of libraryMedia)
    if (media.evidence) media.evidence = reviewFacts(media.evidence);
  const mediaExcerpts = libraryMedia.flatMap(asset => {
    if (!["video", "export"].includes(asset.kind) || !finite(asset.duration))
      return [];
    return (asset.evidence?.observations ?? []).flatMap(
      (observation, index) => {
        const sourceIn = Math.max(0, observation.start);
        const sourceOut = Math.min(asset.duration!, observation.end);
        return sourceOut > sourceIn && observation.visualEvidence
          ? [
              {
                id: `excerpt:${asset.assetId}:${index}`,
                assetId: asset.assetId,
                sourceIn,
                sourceOut,
                duration: round(sourceOut - sourceIn),
                visualEvidence: observation.visualEvidence,
                confidence: observation.confidence,
              },
            ]
          : [];
      }
    );
  });
  return {
    clock: "current-timeline-seconds" as const,
    ...buildAutonomousTransitionContext(project, assets, personalTransitions),
    clipTargets: effectiveTimelineClips(normalizeClipGroups(project)).map(
      (clip, index) => ({
        id: clip.id,
        clipRef: `clip:${index}`,
        assetId: clip.assetId,
        catalogAssetId: byAsset
          .get(clip.assetId ?? "")
          ?.variantGroupId?.startsWith("builtin-audio:")
          ? `catalog:${byAsset.get(clip.assetId ?? "")!.variantGroupId!.slice("builtin-audio:".length)}`
          : undefined,
        track: clip.track,
        linkId: clip.linkId,
        locked: clip.locked,
        start: clip.start,
        end: clip.start + clip.duration,
        colorLut: clip.colorLut,
        picture:
          clip.track !== "audio" &&
          clip.track !== "captions" &&
          !clip.hidden &&
          !clip.graphic &&
          !clip.transitionHandle,
      })
    ),
    speechEvidence,
    ...(caution ? { speechCaution: caution } : {}),
    ...(reviewClips.length ? { multilingualClips: reviewClips } : {}),
    scenes,
    graphicLayout: graphicPlanningSpace(project, assets, scenes),
    ...(referenceOnlyId ? { referenceOnlyId } : {}),
    ...(styleOnly.size ? { styleOnly } : {}),
    libraryMedia,
    mediaExcerpts,
    catalogColorLooks: catalogColorLutCandidates(sharedCatalog),
    sharedCatalog: sharedCatalog
      .filter(item => item.kind !== "lut")
      .map(
        ({
          id,
          name,
          kind,
          group,
          variant,
          tags,
          duration,
          width,
          height,
          blendMode,
        }) => ({
          assetId: `shared:${id}`,
          name,
          kind,
          group,
          variant,
          tags,
          duration,
          width,
          height,
          blendMode,
        })
      ),
    freeSounds: [
      ...editorAudioCatalog.map(entry => ({
        assetId: `catalog:${entry.id}`,
        name: entry.name,
        category: entry.category,
        duration: entry.duration,
        tags: entry.tags,
        type: entry.type,
        ...catalogSoundPeaks(entry),
        ...(entry.type === "music" && musicOpenings.has(entry.sha256)
          ? { openingReview: { endSeconds: 16, heard: musicOpenings.get(entry.sha256) } }
          : {}),
        sourceRanges: [{ start: 0, end: entry.duration }],
      })),
      ...sharedCatalog
        .filter(item => item.kind === "audio")
        .map(item => ({
          assetId: `shared:${item.id}`,
          name: item.name,
          category: item.group,
          duration: item.duration,
          tags: item.tags,
          // Only a source-bound listening review can establish this role.
          // In particular, music must not inherit one-shot peak alignment.
          type:
            soundObservations[item.id]?.mediaSha256 === item.media.sha256 &&
            soundObservations[item.id].confidence >= 0.6
              ? soundObservations[item.id].role === "effect"
                ? "sfx"
                : soundObservations[item.id].role
              : "unclear",
          containsSpeech: soundObservations[item.id]?.containsSpeech,
          sourceRanges:
            soundObservations[item.id]?.mediaSha256 === item.media.sha256 &&
            soundObservations[item.id].confidence >= 0.6
              ? soundObservations[item.id].sourceRanges
              : [],
          peakSeconds: item.waveform
            ? round(
                (item.waveform.indexOf(Math.max(...item.waveform)) / 63) *
                  item.duration
              )
            : 0,
        })),
    ],
  };
}

export type EditPlanningContext = ReturnType<typeof buildEditPlanningContext>;

const operationTypes = new Set([
  "trim",
  "split",
  "move",
  "delete",
  "caption",
  "silence",
  "pacing",
  "broll",
  "audio",
  "style",
  "transition",
  "graphic",
  "sound",
]);
const cueTypes = new Set(["graphic", "style", "sound", "broll"]);

/** Resolve model-selected evidence references into ordinary editable operations
 * BEFORE provenance is signed. No model retry, invented speech, replacement
 * media or source-clock mutation is involved. Legacy numeric plans still work. */
export function resolveEditPlanningReferences(
  value: unknown,
  context: EditPlanningContext,
  duration: number,
  selectedClipIds: string[] = []
): unknown[] {
  if (!Array.isArray(value))
    throw new EditPlanValidationError(
      "changes_not_array",
      "The edit plan did not contain an executable changes list."
    );
  return value.map((candidate, index) => {
    const original = record(candidate);
    if (!original || !operationTypes.has(String(original.type)))
      throw new EditPlanValidationError(
        "unsupported_operation",
        `Edit ${index + 1} uses an unsupported operation.`,
        index
      );
    const operation = { ...original };
    const invalid: (
      reason: EditPlanValidationReason,
      message: string
    ) => never = (reason, message) => {
      throw new EditPlanValidationError(
        reason,
        message,
        index,
        operation.type as EditOperation["type"]
      );
    };
    // K3's JSON-only response has no required non-null optional annotations.
    // Null means no annotation; non-null malformed references still reject.
    for (const key of ["cue", "mediaExcerptId", "targetClipIds"])
      if (operation[key] === null) delete operation[key];
    const parameters = Object.fromEntries(
      Object.entries(record(operation.parameters) ?? {}).filter(
        ([key, value]) => value !== null || key === "colorLut"
      )
    );
    // The brief can still identify a reference even though it is absent
    // from libraryMedia. Check the same ID the operation mapper would sign.
    if (context.referenceOnlyId && typeof parameters.assetId === "string" &&
        parameters.assetId.slice(0, 160) === context.referenceOnlyId &&
        ["broll", "sound", "audio"].includes(String(operation.type)))
      invalid("reference_conflict", "A reference video cannot be inserted as supporting media.");
    if (insertsStyleAsset(context.styleOnly, operation.type, parameters))
      invalid("reference_conflict", "A saved Style example cannot be inserted as supporting media.");
    // Only the compiler may supply the measured graphic-sync point.
    delete parameters.syncGraphicSourceTime;
    delete parameters.replacementCue;
    delete parameters.replacementLink;
    delete parameters.answerCue;
    delete parameters.answerPictureId;
    delete parameters.numberReveal;
    if (operation.type !== "transition" && operation.targetClipIds !== undefined) {
      const supplied = typeof operation.targetClipIds === "string"
        ? [operation.targetClipIds] : operation.targetClipIds;
      if (Array.isArray(supplied)) {
        operation.targetClipIds = supplied.map(id =>
          context.clipTargets.find(t => t.id === id)?.id ??
          context.clipTargets.find(t => t.clipRef === id)?.id ?? id
        );
      }
    }
    if (operation.type === "transition") {
      const transition = normalizeAutonomousTransition(
        parameters.transition,
        context.transitionPresets
      );
      if (
        !transition ||
        Object.keys(parameters).some(key => key !== "transition")
      )
        invalid(
          "missing_control",
          `Edit ${index + 1} needs a supported adjacent-shot transition and explicit cut time.`
        );
      const targets = autonomousTransitionTargets(transition);
      const existing =
        transition.kind === "none"
          ? context.existingTransitions.find(
              pair =>
                pair.outgoingId === transition.outgoingId &&
                pair.incomingId === transition.incomingId &&
                Math.abs(pair.cutTime - transition.cutTime) <= 0.000001
            )
          : undefined;
      if (
        transition.kind === "none"
          ? !existing || existing.locked
          : targets.some(
              id =>
                !context.transitionSources.some(
                  source => source.clipId === id && !source.locked
                )
            )
      )
        invalid(
          "reference_unavailable",
          `Edit ${index + 1} needs unlocked video sources with measured durations.`
        );
      if (
        operation.targetClipIds !== undefined &&
        (!Array.isArray(operation.targetClipIds) ||
          operation.targetClipIds.length !== targets.length ||
          targets.some(
            id => !(operation.targetClipIds as unknown[]).includes(id)
          ))
      )
        invalid(
          "target_invalid",
          `Edit ${index + 1} must target its exact transition sources.`
        );
      const start =
        existing?.start ?? transition.cutTime - transition.duration / 2;
      const end = existing?.end ?? transition.cutTime + transition.duration / 2;
      if (start < 0 || end > duration)
        invalid(
          "range_invalid",
          `Edit ${index + 1} has transition handles outside the edit.`
        );
      if (
        (operation.start !== undefined &&
          (!finite(operation.start) ||
            Math.abs(operation.start - start) > 0.000001)) ||
        (operation.end !== undefined &&
          (!finite(operation.end) || Math.abs(operation.end - end) > 0.000001))
      )
        invalid(
          "timing_conflict",
          `Edit ${index + 1} must surround its original transition cut.`
        );
      operation.start = round(start);
      operation.end = round(end);
      operation.targetClipIds = targets;
      parameters.transition = transition;
    }
    if (Object.hasOwn(parameters, "colorLut")) {
      if (operation.type !== "style")
        invalid(
          "reference_conflict",
          `Edit ${index + 1} applies a color look outside a style operation.`
        );
      try {
        parameters.colorLut = resolveCatalogColorLut(
          parameters.colorLut,
          context.catalogColorLooks
        );
      } catch {
        invalid(
          "reference_unavailable",
          `Edit ${index + 1} selects an unavailable color look or invalid intensity.`
        );
      }
    }
    if (
      typeof parameters.assetId === "string" &&
      parameters.assetId.startsWith("shared:")
    ) {
      const item = context.sharedCatalog.find(
        item => item.assetId === parameters.assetId
      );
      if (
        !item ||
        item.kind === "lut" ||
        !["sound", "audio", "broll"].includes(String(operation.type))
      )
        invalid(
          "reference_unavailable",
          `Edit ${index + 1} selects unavailable shared media.`
        );
      if (
        (item.kind === "audio" && operation.type === "broll") ||
        (item.kind !== "audio" && operation.type !== "broll")
      )
        invalid(
          "reference_conflict",
          `Edit ${index + 1} uses the wrong shared media kind.`
        );
      if (item.kind !== "audio") {
        parameters.visual = {
          ...record(parameters.visual),
          blendMode: item.blendMode,
        };
        parameters.fit = "contain";
        parameters.mediaKind = item.kind;
      }
    }
    if (operation.type === "audio" && parameters.assetId !== undefined) {
      // Existing-clip mixing and insertion are different executor operations.
      // An explicit new audio source must never be ignored while ducking voice.
      const sound =
        context.freeSounds.find(row => row.assetId === parameters.assetId) ??
        context.libraryMedia.find(
          row => row.assetId === parameters.assetId && row.kind === "audio"
        );
      if (!sound)
        invalid(
          "reference_unavailable",
          `Edit ${index + 1} selects an unavailable audio asset.`
        );
      const mixTargets =
        Array.isArray(operation.targetClipIds) && operation.targetClipIds.length
          ? operation.targetClipIds
          : selectedClipIds;
      if (
        context.clipTargets.some(
          clip =>
            mixTargets.includes(clip.id) &&
            (clip.assetId === parameters.assetId ||
              clip.catalogAssetId === parameters.assetId)
        )
      )
        invalid(
          "reference_conflict",
          `Edit ${index + 1} must distinguish an existing audio mix from a new sound insertion.`
        );
      if (!finite(sound.duration) || sound.duration <= 0)
        invalid(
          "duration_invalid",
          `Edit ${index + 1} needs a measured audio source duration.`
        );
      if (
        parameters.sourceIn !== undefined &&
        (!finite(parameters.sourceIn) ||
          parameters.sourceIn < 0 ||
          parameters.sourceIn >= sound.duration)
      )
        invalid(
          "source_offset_conflict",
          `Edit ${index + 1} starts outside the selected audio source.`
        );
      operation.type = "sound";
    }
    // Reject malformed references before cue resolution could replace them.
    if (operation.targetClipIds !== undefined &&
        (!Array.isArray(operation.targetClipIds) ||
         operation.targetClipIds.some(id => typeof id !== "string" || !id.trim())))
      invalid("target_invalid", `Edit ${index + 1} needs timeline clip references.`);
    const excerptId = operation.mediaExcerptId;
    if (excerptId !== undefined) {
      const excerpt = context.mediaExcerpts.find(row => row.id === excerptId);
      if (operation.type !== "broll" || !excerpt)
        invalid(
          "reference_unavailable",
          `Edit ${index + 1} references an unavailable media excerpt.`
        );
      if (
        (parameters.assetId !== undefined &&
          parameters.assetId !== excerpt.assetId) ||
        (parameters.sourceIn !== undefined &&
          parameters.sourceIn !== excerpt.sourceIn) ||
        parameters.prompt !== undefined
      )
        invalid(
          "reference_conflict",
          `Edit ${index + 1} conflicts with its selected media excerpt.`
        );
      parameters.assetId = excerpt.assetId;
      parameters.sourceIn = excerpt.sourceIn;
      delete operation.mediaExcerptId;
    }
    if (operation.cue !== undefined) {
      const rawCue = record(operation.cue);
      const cue = rawCue
        ? Object.fromEntries(
            Object.entries(rawCue).filter(([, value]) => value !== null)
          )
        : null;
      if (!cue || !cueTypes.has(String(operation.type)))
        invalid(
          "cue_unsupported",
          `Edit ${index + 1} cannot use an evidence cue.`
        );
      if (
        Number(typeof cue.speechId === "string") +
          Number(typeof cue.sceneId === "string") !==
          1 ||
        (cue.edge !== undefined && cue.edge !== "start" && cue.edge !== "end")
      )
        invalid(
          "cue_invalid",
          `Edit ${index + 1} needs one valid speech or scene cue.`
        );
      const speech = context.speechEvidence.find(
        row => row.id === cue.speechId
      );
      const scene = context.scenes.find(row => row.id === cue.sceneId);
      const word =
        speech && cue.wordIndex !== undefined && Number.isInteger(cue.wordIndex)
          ? (speech.cueWords ?? speech.words)[Number(cue.wordIndex)]
          : undefined;
      if (
        (!speech && !scene) ||
        (cue.wordIndex !== undefined && !word) ||
        (speech?.partial && !word)
      )
        invalid(
          "cue_timing_unavailable",
          `Edit ${index + 1} references missing or incomplete timing evidence.`
        );
      const anchor = word ?? speech ?? scene!;
      const time = cue.edge === "end" ? anchor.end : anchor.start;
      let start = time;
      let end: number;
      if (operation.type === "sound") {
        const sound = context.freeSounds.find(
          row => row.assetId === parameters.assetId
        );
        if (
          !sound ||
          (cue.align === "peak" && sound.type !== "sfx") ||
          (cue.align !== undefined &&
            cue.align !== "start" &&
            cue.align !== "peak")
        )
          invalid(
            "sound_cue_invalid",
            `Edit ${index + 1} needs an available catalog cue and sound alignment.`
          );
        if (parameters.sourceIn !== undefined && parameters.sourceIn !== 0)
          invalid(
            "source_offset_conflict",
            `Edit ${index + 1} cannot combine a sound cue with a source offset.`
          );
        if (cue.align === "peak") {
          const peak = soundCuePeak(sound, time);
          start = time - peak.seconds;
          if (typeof parameters.syncGraphicLabel === "string" && parameters.syncGraphicLabel.trim())
            parameters.syncGraphicSourceTime = peak.seconds;
          if (peak.nearPeak) {
            const receipt = `${sound.name} · ≥99% max @ ${peak.seconds} s`;
            operation.reason = typeof operation.reason === "string" && operation.reason.trim()
              ? `${receipt} · ${operation.reason}`
              : receipt;
          }
        }
        // Crop the unavailable lead-in at the opening, retaining peak alignment.
        parameters.sourceIn = round(Math.max(0, -start));
        end = Math.min(duration, start + sound.duration);
        start = Math.max(0, start);
      } else {
        if (cue.align !== undefined)
          invalid(
            "cue_invalid",
            `Edit ${index + 1}: waveform alignment is only supported for sound.`
          );
        if (!finite(cue.duration) || cue.duration <= 0)
          invalid(
            "duration_invalid",
            `Edit ${index + 1} needs a positive cue duration.`
          );
        end = start + cue.duration;
      }
      if (
        !finite(start) ||
        !finite(end) ||
        start < 0 ||
        end > duration + 0.000001 ||
        end <= start
      )
        invalid("range_invalid", `Edit ${index + 1} extends outside the edit.`);
      if (operation.type === "style" && scene && end > scene.end + 0.000001)
        invalid(
          "range_invalid",
          `Edit ${index + 1} extends beyond its observed scene.`
        );
      if (
        (finite(operation.start) &&
          Math.abs(operation.start - start) > 0.000001) ||
        (finite(operation.end) && Math.abs(operation.end - end) > 0.000001)
      )
        invalid(
          "timing_conflict",
          `Edit ${index + 1} conflicts with its selected timing cue.`
        );
      operation.start = round(start);
      operation.end = round(end);
      if (
        !Array.isArray(operation.targetClipIds) ||
        !operation.targetClipIds.length
      ) {
        if (
          operation.type === "style" &&
          speech &&
          !context.clipTargets.some(
            clip => clip.id === speech.clipId && clip.picture && !clip.locked
          )
        )
          invalid(
            "target_not_visual",
            `Edit ${index + 1} needs a visible footage target for its speech cue.`
          );
        operation.targetClipIds = speech
          ? [speech.clipId]
          : scene!.sources
              .filter(source => !source.locked || operation.type === "sound")
              .map(source => source.clipId);
      }
      delete operation.cue;
    }
    if (!finite(operation.start) || !finite(operation.end))
      invalid(
        "missing_timing",
        `Edit ${index + 1} has no measured timeline interval.`
      );
    if (Array.isArray(operation.targetClipIds)) {
      const supplied: string[] = operation.targetClipIds;
      let targets = supplied;
      // Creating an overlay does not mutate its underlying shot. A planner
      // sometimes puts the new layer or preset in targetClipIds. Anchor it to
      // measured footage only when there is one unambiguous picture for the
      // whole interval. Updates, locks and explicit selections stay strict.
      if (operation.type === "graphic" &&
          (parameters.graphicMode === undefined || parameters.graphicMode === "create") &&
          supplied.length === 1 && !context.clipTargets.some(t => t.id === supplied[0])) {
        const pictures = context.clipTargets.filter(t => t.picture &&
          t.start < (operation.end as number) && t.end > (operation.start as number));
        const picture = pictures.length === 1 ? pictures[0] : undefined;
        const knownAsset = context.clipTargets.some(t => t.assetId === supplied[0]);
        if (picture && !picture.locked && picture.start <= (operation.start as number) &&
            picture.end >= (operation.end as number) && (!knownAsset || picture.assetId === supplied[0]) &&
            (!selectedClipIds.length || selectedClipIds.includes(picture.id)))
          targets = [picture.id];
      }
      if (targets.some(id => !context.clipTargets.some(t =>
        t.id === id && (!t.locked || operation.type === "sound"))))
        invalid("target_invalid", `Edit ${index + 1} references an unavailable or locked target.`);
      operation.targetClipIds = targets;
    }
    // Make the executor's existing defaults explicit in the signed proposal.
    if (operation.type === "move" && parameters.destination === undefined)
      parameters.destination = operation.start;
    if (operation.type === "audio" && parameters.volume === undefined)
      parameters.volume = 0.25;
    if (
      operation.type === "sound" &&
      typeof parameters.assetId === "string" &&
      parameters.assetId.startsWith("shared:")
    ) {
      const sound = context.freeSounds.find(
        row => row.assetId === parameters.assetId
      );
      const sourceIn = parameters.sourceIn ?? 0;
      const sourceEnd = Math.min(
        sound?.duration ?? 0,
        Number(sourceIn) +
          (operation.end as number) -
          (operation.start as number)
      );
      // A track's sampled review cannot authorize playback of the unheard gaps.
      // Keep the proposed timing unchanged; ask for a valid plan instead of
      // silently substituting another excerpt or extending sparse observations.
      if (
        !sound ||
        !finite(sourceIn) ||
        sourceEnd <= sourceIn ||
        !sound.sourceRanges.some(
          range =>
            sourceIn >= range.start - 0.000001 &&
            sourceEnd <= range.end + 0.000001
        )
      )
        invalid(
          "sound_cue_invalid",
          `Edit ${index + 1} needs a sound interval inside a supplied heard source range.`
        );
    }
    if (
      operation.type === "sound" &&
      context.freeSounds.some(
        sound =>
          sound.assetId === parameters.assetId &&
          (sound.type === "music" || sound.type === "ambience")
      )
    ) {
      // A music bed can end midway through its source phrase. The executor's
      // click-prevention fades suit one-shot SFX, not that musical ending.
      // Sign these defaults into the proposal, preserving explicit zero fades.
      const halfDuration = Math.max(
        0,
        ((operation.end as number) - (operation.start as number)) / 2
      );
      parameters.fadeIn ??= Math.min(0.25, halfDuration);
      parameters.fadeOut ??= Math.min(0.75, halfDuration);
    }
    let targets = Array.isArray(operation.targetClipIds)
      ? (operation.targetClipIds as string[])
      : [];
    if (
      targets.some(
        id => selectedClipIds.length && !selectedClipIds.includes(id)
      )
    )
      invalid(
        "selection_conflict",
        `Edit ${index + 1} conflicts with the selected clips.`
      );
    if (operation.type === "style") {
      if (!targets.length) {
        // An empty scene target must not later expand to hidden/audio/locked
        // layers in the generic operation mapper.
        if (original.cue != null)
          invalid(
            "target_not_visual",
            `Edit ${index + 1} has no visible footage target.`
          );
        targets = context.clipTargets
          .filter(
            clip =>
              clip.picture &&
              !clip.locked &&
              clip.start < (operation.end as number) &&
              clip.end > (operation.start as number) &&
              (!selectedClipIds.length || selectedClipIds.includes(clip.id))
          )
          .map(clip => clip.id);
      }
      const pictures = context.clipTargets.filter(
        clip => targets.includes(clip.id) && clip.picture && !clip.locked
      );
      if (
        !pictures.length ||
        targets.some(
          id =>
            !context.clipTargets.some(
              clip =>
                clip.id === id &&
                !clip.locked &&
                (clip.picture ||
                  (clip.track === "audio" &&
                    clip.linkId &&
                    pictures.some(picture => picture.linkId === clip.linkId)))
            )
        )
      )
        invalid(
          "target_not_visual",
          `Edit ${index + 1} needs visible footage targets for its visual controls.`
        );
      operation.targetClipIds = targets;
    }
    if (excerptId !== undefined) {
      const excerpt = context.mediaExcerpts.find(row => row.id === excerptId)!;
      if (
        !finite(operation.start) ||
        !finite(operation.end) ||
        operation.end <= operation.start ||
        operation.end - operation.start > excerpt.duration + 0.000001
      )
        invalid(
          "range_invalid",
          `Edit ${index + 1} extends beyond the observed media excerpt.`
        );
    }
    operation.parameters = parameters;
    return operation;
  });
}

/** Normalization must not turn an unsupported effect into a paid no-op. This
 * checks actual executable controls, never an artificial operation quota. */
export function assertExecutableEditPlan(operations: EditOperation[]) {
  const styleNumbers = [
    "fadeIn",
    "fadeOut",
    "exposure",
    "temperature",
    "tint",
    "highlights",
    "shadows",
    "whites",
    "blacks",
    "brightness",
    "contrast",
    "saturation",
  ] as const;
  for (const [index, operation] of operations.entries()) {
    assertDeclaredScaleMotion(operation, index);
    const parameters = operation.parameters ?? {};
    const fail = (
      detail: string,
      reason: EditPlanValidationReason = "missing_control"
    ): never => {
      throw new EditPlanValidationError(reason, detail, index, operation.type);
    };
    if (operation.type === "transition") {
      const transition = normalizeAutonomousTransition(parameters.transition);
      if (
        !transition ||
        Object.keys(parameters).some(key => key !== "transition")
      )
        return fail(
          "the proposed shot transition has no supported cut and source handles."
        );
      const targets = autonomousTransitionTargets(transition);
      if (
        operation.targetClipIds.length !== targets.length ||
        targets.some(id => !operation.targetClipIds.includes(id))
      )
        fail(
          "the shot transition must target its exact source pair.",
          "target_invalid"
        );
      if (
        !finite(operation.start) ||
        !finite(operation.end) ||
        operation.start < 0 ||
        operation.end <= operation.start ||
        (transition.kind === "none"
          ? operation.start >= transition.cutTime ||
            operation.end <= transition.cutTime
          : Math.abs(
              operation.start - (transition.cutTime - transition.duration / 2)
            ) > 0.001 ||
            Math.abs(
              operation.end - (transition.cutTime + transition.duration / 2)
            ) > 0.001)
      )
        fail(
          "the shot transition interval conflicts with its original cut.",
          "timing_conflict"
        );
    }
    if (operation.type === "audio" && parameters.assetId != null)
      fail(
        "an audio asset requires a sound insertion, not an existing-clip volume adjustment.",
        "reference_conflict"
      );
    if (
      operation.type === "style" &&
      !(
        styleNumbers.some(key => finite(parameters[key])) ||
        parameters.fit ||
        parameters.colorLut !== undefined ||
        (parameters.visual && Object.keys(parameters.visual).length)
      )
    )
      fail("the proposed style has no supported visual control.");
    if (operation.type === "audio" && !finite(parameters.volume))
      fail("the proposed audio adjustment has no volume.");
    if (operation.type === "pacing" && !finite(parameters.speed))
      fail("the proposed pacing change has no playback speed.");
    if (operation.type === "move" && !finite(parameters.destination))
      fail("the proposed move has no destination.");
    if (operation.type === "caption" && !parameters.text?.trim())
      fail("the proposed caption has no supplied words.");
    if (operation.type === "graphic" && !parameters.graphic)
      fail("the proposed graphic has no supported editable design.");
    if (operation.type === "sound" && !parameters.assetId)
      fail(
        "the proposed sound has no available audio selection.",
        "missing_media"
      );
    if (
      operation.type === "broll" &&
      !(
        parameters.assetId ||
        (parameters.prompt?.trim() &&
          ["image", "video"].includes(parameters.mediaKind ?? ""))
      )
    )
      fail(
        "the proposed supporting media has no source or generation specification.",
        "missing_media"
      );
    if (
      !["caption", "graphic", "broll", "sound", "silence"].includes(
        operation.type
      ) &&
      !operation.targetClipIds.length
    )
      fail("the proposed change has no available target.", "missing_target");
  }
}

/** Keep this aligned with applyEditOperation, not the larger interactive chat
 * action vocabulary. Unsupported actions must not silently disappear. */
export const EDIT_PLANNING_CAPABILITIES = `
${GRAPHIC_PLANNING_SPACE_DIRECTION}
${CATALOG_COLOR_LUT_GUIDANCE}
${AUTONOMOUS_TRANSITION_GUIDANCE}
The scene map partitions actual timeline footage and observed events. Its sourceStart/
sourceEnd values are source-media seconds; scene start/end and all operation intervals
are current timeline seconds. Scenes describe evidence, not a required number of edits.
For a sound specifically synchronized to an authored graphic, set parameters.syncGraphicLabel
to the exact label of that graphic. Omit this field for independent cues, source events
and accents aligned to fades. For any progressive camera push or pull in any language, declare
parameters.scaleMove:{from,to} (scale factors 0.1..4) and matching visual scale keyframes.
Omit scaleMove for a static crop or movement observed in the source.
Choose a purpose per relevant beat, keep the demonstrated action visible, and use the
available source speech, picture, compositions and sound together. Unknown picture
coverage is not a claim that an overlay is safe. Do not add a cue just to fill a scene.

Use supported footage motion through type=style, parameters.visual:{x/y:-100..100
(percent offset from canvas center),scale:0.1..4,rotation:-720..720,opacity:0..1,
flipX/flipY:boolean,crop:{top/right/bottom/left:0..45},blendMode:normal|multiply|screen|
overlay|darken|lighten|difference,mask:none|ellipse|rounded|polygon,
polygon:[{x/y:0..100}] (3..12 points),radius:0..50,
keyframes:[{at:0..1,x,y,scale,rotation,opacity,easing:linear|ease-in|ease-out|ease-in-out|hold}],
entrance/exit:{kind:none|dissolve|wipe-left|wipe-right|wipe-up|wipe-down|slide-left|
slide-right|zoom,duration:0.05..5}}. A local style operation isolates its actual range;
keyframe at is normalized progress, not seconds: on a 4.2-second local style,
at:0 is its start, at:0.5 is 2.1 seconds into it, and at:1 is its end.
preserve existing animation when not changing it. A subtle emphasis needs a settled
hold, not constant oscillation. Reframe only when known source detail remains visible.
An entrance/exit affects one clip's picture and leaves speech intact; it is not a
cross-dissolve between adjacent shots. Use the distinct transition operation above for
that purpose. Arbitrary plugins, tracking, time remapping and procedural 3D files are unsupported.
Do not emit unsupported operations or disguise them as a style change.

For precisely timed local style, graphic, broll or sound operations, you may replace
start/end with cue:{speechId,wordIndex,edge:start|end,duration} or
cue:{sceneId,edge:start|end,duration}. IDs come from speechEvidence/scenes; wordIndex is
zero-based in that speech row's measured words. Omit wordIndex only for a complete
phrase. duration is timeline seconds and is required except for sound. These references
compile to normal editable operations, never alter speech speed and never invent a
word boundary. For a style anchored to separate audio, supply exact visible footage
targetClipIds; arbitrary audio is not a picture target. For a partial-range style on
explicitly linked video/audio, also include every exact linked peer ID so the source
pieces and speech remain synchronized. A local scene style must fit that
scene. Keep explicit numeric timing
for structural cuts/moves and when no suitable evidence cue exists.
Retained trims can accompany local treatments when the kept source samples stay at
their original timeline positions and each specifically timed treatment fits the
retained range. A whole-clip grade or mix follows the retained source. Moving a trim,
moving a clip or changing its playback speed cannot be combined with dependent cues
on the old clock: that needs a new plan after the structural edit. For ordinary
evidenced gap removal use silence ripple cuts; inserted pictures, graphics and sound
are projected through those cuts together with the source.
Audio mixing and audio insertion are distinct: type=audio changes only the volume
of existing targetClipIds and must not include assetId. To ADD music or an SFX use
type=sound with parameters.assetId and targetClipIds:[], even for a full-length
music bed. Keep any requested track, level, offset or exclusion. For an open
choice compare the original mix or silence with contrasting eligible tracks.
Match musical changes to this footage. List order and titles do not establish fit.
When present, openingReview describes only the start through endSeconds on the
file clock. Do not infer the rest. Preserve speech volume. To duck existing music,
target its actual audio clip with type=audio; never target the speaking video merely
because the new bed should be quiet. sourceIn selects the audio-file offset in seconds.
Music beds default to a 0.25-second entrance and a 0.75-second ending fade (shortened
for very short clips). Set fadeIn/fadeOut explicitly for a deliberate hard start,
musical resolution or other authored envelope; SFX retain their short natural tails.
For a catalog sound cue, use cue:{speechId,wordIndex,edge:start,align:peak|start} or
cue:{sceneId,edge:start,align:peak|start}; omit duration/start/end and sourceIn. The
compiler aligns peakSeconds or file onset and preserves natural source length.
If the peak would cut off the opening, nearPeakSeconds (when supplied) aligns
an earlier attack at >=99% of maximum amplitude. Peak is amplitude evidence, not beat
detection; align:peak is only for SFX, while music uses align:start. Shared sounds
include sourceRanges actually heard in their review. Select sourceIn and duration
inside one of those ranges; never cross an unheard gap. Use explicit start/end and
sourceIn for sampled excerpts instead of a full-file cue. A music/ambience bed keeps
its gentler fades. Choose the heard character for the actual action, keep volume quiet,
and omit sounds when they compete with existing music or meaningful source audio.
For reviewed supporting video, mediaExcerptId selects one supplied mediaExcerpts entry
and compiles its real assetId/sourceIn; keep the insertion within that excerpt's
duration. Select it by its visualEvidence, not its name. This is original library
footage, not generated or licensed stock. Ordinary assetId/sourceIn also remain valid.
Optional planning annotations may be omitted or null. A numeric operation needs no
cue or mediaExcerptId. For a scene cue, omit speechId/wordIndex; for a speech cue, omit
sceneId. Non-null references must identify the supplied evidence exactly.
Measured speechEvidence is supplied source audio evidence even when no separate
audio attachment is present. Do not say audio or dialogue was absent when measured
source speech is available; unassessed music/noise remain unknown. Automatic graphic
copy must be an exact contiguous phrase of timed speech/captions or observedText
supporting its interval. Include every word's measured span in that interval; do not
borrow a phrase from another beat, extend a claim, or merely promise it in summary.
`.trim();
