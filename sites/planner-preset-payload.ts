import type { editorPresetCatalog } from "../contracts/editor-preset-catalog";

type GraphicDesign = ReturnType<
  typeof editorPresetCatalog
>["graphics"][number]["design"];
type Template = NonNullable<GraphicDesign["template"]>;

const sizeUnit = "size × 10% of canvas width";
const poseColumns = ["progress", "x", "y", "scale", "rotation", "opacity"];

/** Compact only the planner's JSON. The resolver and renderer keep the original
 * catalog, including every preset, control and authored motion sample. */
export function plannerPresetPayload(
  catalog: ReturnType<typeof editorPresetCatalog>
) {
  const counts = new Map<string, number>();
  for (const graphic of catalog.graphics) {
    const avoid = graphic.design.template?.design?.avoid;
    if (avoid && avoid.length >= 80)
      counts.set(avoid, (counts.get(avoid) ?? 0) + 1);
  }
  const rules = new Map<string, string>();
  for (const [text, count] of counts)
    if (count > 1) rules.set(text, "A" + (rules.size + 1));

  function compactTemplate(template: Template, parentId: string) {
    const {
      id,
      sizeUnit: unit,
      values,
      displayedNumbers,
      textFields,
      design,
      ...rest
    } = template;
    // Unknown templates have no control metadata. Do not infer empty controls.
    if (!textFields || !displayedNumbers) return template;
    const avoidRule = design && rules.get(design.avoid);
    return {
      ...rest,
      ...(id !== parentId ? { id } : {}),
      ...(unit !== sizeUnit ? { sizeUnit: unit } : {}),
      ...(Object.keys(values).length ? { values } : {}),
      ...(displayedNumbers.length ? { displayedNumbers } : {}),
      textFields: textFields.map(({ binding, ...field }) =>
        binding ===
        `parameters.graphic.native.values[${JSON.stringify(field.key)}]`
          ? field
          : { ...field, binding }
      ),
      design: avoidRule ? { ...design, avoid: undefined, avoidRule } : design,
    };
  }

  function compactDesign(
    { motion, template, ...design }: GraphicDesign,
    parentId: string
  ) {
    const columns = motion?.poseColumns;
    const shared =
      columns?.length === poseColumns.length &&
      columns.every((column, i) => column === poseColumns[i]);
    return {
      ...design,
      ...(template ? { template: compactTemplate(template, parentId) } : {}),
      ...(motion
        ? { motion: shared ? { ...motion, poseColumns: undefined } : motion }
        : {}),
    };
  }

  return {
    graphicDefaults: {
      usage:
        "Apply these defaults only to omitted fields in graphic, personal and motion kit layer designs. Explicit fields override defaults. Each avoidRule names a restriction in avoidRules that applies to that design.",
      template: {
        id: "Parent preset id (presetId for a kit layer)",
        sizeUnit,
        values: {},
        displayedNumbers: [],
        textFieldBinding:
          'parameters.graphic.native.values[key] using the literal textFields key, e.g. parameters.graphic.native.values["text-1"]',
      },
      poseColumns,
      avoidRules: Object.fromEntries(
        [...rules].map(([text, id]) => [id, text])
      ),
    },
    ...catalog,
    graphics: catalog.graphics.map(preset => ({
      ...preset,
      design: compactDesign(preset.design, preset.id),
    })),
    personal: catalog.personal.map(preset =>
      preset.design
        ? { ...preset, design: compactDesign(preset.design, preset.id) }
        : preset
    ),
    motionKits: catalog.motionKits.map(kit => ({
      ...kit,
      layers: kit.layers.map(layer => ({
        ...layer,
        design: compactDesign(layer.design, layer.presetId),
      })),
    })),
  };
}
