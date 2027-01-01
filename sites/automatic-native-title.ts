import { GRAPHIC_PRESETS } from "../contracts/editor-presets";
import { solidColorContrast } from "../contracts/graphic-readability";
import {
  normalizeGraphic,
  type MotionGraphic,
} from "../contracts/motion-graphics";
import {
  nativeGraphicTemplate,
  nativeGraphicTextProblems,
} from "../contracts/native-graphics";
import {
  createEmptyWorkspace,
  type EditOperation,
  type EditProject,
  type WorkspaceDocument,
} from "../contracts/workspace";

const defaults = createEmptyWorkspace("").brandKit;

// Only compare authored two-field layouts with the same slot meanings, case,
// exact fonts and duration. Badges, portraits and independent controls differ.
function labelPair(graphic: MotionGraphic) {
  const template = nativeGraphicTemplate(graphic.native?.id);
  if (
    !template ||
    template.category !== "title" ||
    template.presentation !== "lower-third" ||
    template.roleBadge ||
    template.portrait ||
    template.controls.some(c => c.type === "number")
  )
    return;
  const fields = template.controls
    .filter(c => c.type === "text")
    .sort((a, b) => (a.textSlot ?? 0) - (b.textSlot ?? 0));
  if (
    fields.length !== 2 ||
    fields.some(
      (c, i) =>
        c.textSlot !== i ||
        !c.font ||
        !c.fontSize ||
        !c.default ||
        c.linkedCopy ||
        c.part
    )
  )
    return;
  return JSON.stringify([
    template.duration,
    fields.map(c => [c.font, c.default, c.allCaps]),
  ]);
}

/** A landscape player on a narrow phone can be only 360 px WIDE. Use
 * the existing mobile type floor on that width, in addition to the usual
 * short-edge check. Suggest one unambiguous sibling for a fresh proposal.
 * Its actual placement must still pass the complete composition review. */
export function phoneTitleCandidate(
  project: EditProject,
  operations: EditOperation[],
  workspace: Pick<WorkspaceDocument, "brandKit" | "editorStyles">
) {
  if (
    project.aspectRatio !== "16:9" ||
    project.analyzerOptimization ||
    project.editStyleTemplate ||
    project.referenceStyleBrief?.trim() ||
    project.clips.some(c => c.graphic) ||
    project.proposedChanges?.some(saved => saved.type === "graphic")
  )
    return;
  const titles = operations.filter(op => op.type === "graphic");
  if (
    titles.length !== 1 ||
    operations.length > 2 ||
    operations.some(
      c => c.status !== "proposed" || c.provenance || c.reviewedAt
    )
  )
    return;
  const [op] = titles,
    params = op.parameters;
  // Do not change the visual context of a cut, grade, saved treatment or
  // independent action. The one optional companion is the existing entry cue.
  if (
    operations.some(
      c =>
        c !== op &&
        (c.type !== "sound" ||
          c.parameters?.syncGraphicLabel !== op.label ||
          c.start !== op.start)
    ) ||
    params?.graphicMode !== "create" ||
    params.styleSource ||
    params.visual ||
    !params.graphic?.native
  )
    return;
  const g = normalizeGraphic(params.graphic);
  if (!g?.native || !g.text.trim() || !g.secondaryText?.trim()) return;
  const template = nativeGraphicTemplate(g.native.id);
  if (!template || op.end - op.start + 1e-6 < template.duration) return;
  const brand = workspace.brandKit;
  if (
    brand.font !== defaults.font ||
    brand.primaryColor !== defaults.primaryColor ||
    brand.accentColor !== defaults.accentColor ||
    brand.safeZone !== defaults.safeZone ||
    brand.captionPreset !== defaults.captionPreset ||
    brand.scenePresets?.length ||
    workspace.editorStyles?.some(
      s => s.type === "graphic" && s.graphic?.native?.id === g.native?.id
    )
  )
    return;
  const preset = GRAPHIC_PRESETS.find(p => p.id === g.native?.id);
  const fields = { text: g.text, secondaryText: g.secondaryText };
  // Preserve all overrides, even a small change to scale, position or palette.
  if (
    !preset ||
    op.label.toLowerCase().includes(preset.name.toLowerCase()) ||
    op.label.includes(preset.id) ||
    JSON.stringify(normalizeGraphic({ ...preset.graphic, ...fields })) !==
      JSON.stringify(g) ||
    nativeGraphicTextProblems(g, project.aspectRatio).length ||
    !nativeGraphicTextProblems({ ...g, size: 10 }, "1:1").length
  )
    return;
  const pair = labelPair(g);
  if (!pair) return;
  const siblings = GRAPHIC_PRESETS.filter(
    p => p.id !== preset.id && p.graphic.native && labelPair(p.graphic) === pair
  );
  if (siblings.length !== 1) return;
  const [sibling] = siblings;
  const graphic = normalizeGraphic({ ...sibling.graphic, ...fields });
  if (!graphic?.native || nativeGraphicTextProblems(graphic, "1:1").length)
    return;
  const plates = nativeGraphicTemplate(graphic.native.id)!.controls.filter(
    c => c.type === "color" && c.colorSlot && c.colorSlot > 0
  );
  if (
    !plates.length ||
    plates.some(c => {
      const color = c.colorSlot === 1 ? graphic.accent : c.default;
      return (
        typeof color !== "string" ||
        solidColorContrast(graphic.color, color) < 4.5
      );
    })
  )
    return;
  // The operation label can be a sound binding. The receipt already records
  // the actual design name separately after placement succeeds.
  return { ...op, parameters: { ...params, graphic } };
}
