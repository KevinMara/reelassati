import { describe, expect, it } from "vitest";
import { editorPresetCatalog } from "../contracts/editor-preset-catalog";
import { GRAPHIC_PRESETS } from "../contracts/editor-presets";
import { plannerPresetPayload } from "./planner-preset-payload";

type Payload = ReturnType<typeof plannerPresetPayload>;

function wire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

// Decode only the serialized payload. No access to preset definitions or the
// original catalog is needed to reconstruct the evidence shown to the model.
function expand({ graphicDefaults, ...catalog }: Payload) {
  const { template: defaults, poseColumns, avoidRules } = graphicDefaults;
  for (const preset of [
    ...catalog.graphics,
    ...catalog.personal,
    ...catalog.motionKits.flatMap(kit => kit.layers),
  ]) {
    const design = preset.design;
    if (!design) continue;
    if (design.motion && !design.motion.poseColumns)
      Object.assign(design.motion, { poseColumns });
    const t = design.template;
    if (!t?.textFields) continue;
    const hints = t.design;
    if (hints && "avoidRule" in hints) {
      const { avoidRule, ...rest } = hints;
      Object.assign(t, { design: { ...rest, avoid: avoidRules[avoidRule] } });
    }
    Object.assign(t, {
      id: t.id ?? ("presetId" in preset ? preset.presetId : preset.id),
      sizeUnit: t.sizeUnit ?? defaults.sizeUnit,
      values: t.values ?? defaults.values,
      displayedNumbers: t.displayedNumbers ?? defaults.displayedNumbers,
      textFields: t.textFields.map(field => ({
        binding: `parameters.graphic.native.values[${JSON.stringify(field.key)}]`,
        ...field,
      })),
    });
  }
  return catalog;
}

describe("planner preset payload", () => {
  it.each([undefined, "", "Instagram and Phone alert · 06"])(
    "preserves the complete catalog and reduces serialized size for %s",
    direction => {
      const original = editorPresetCatalog([], [], direction);
      const before = JSON.stringify(original);
      const payload = plannerPresetPayload(original);
      expect(JSON.stringify(original)).toBe(before);
      expect(payload.captions).toBe(original.captions);
      expect(payload.transitions).toBe(original.transitions);
      expect(payload.personalTransitions).toBe(original.personalTransitions);
      expect(payload.graphicDefaults.template.textFieldBinding).toContain(
        'parameters.graphic.native.values["text-1"]'
      );
      expect(JSON.stringify(payload).length).toBeLessThan(before.length * 0.88);
      expect(expand(wire(payload))).toStrictEqual(JSON.parse(before));
    }
  );

  it("keeps literal field keys, numeric bindings, named variants and personal IDs", () => {
    const alert = GRAPHIC_PRESETS.find(p => p.name === "Phone alert · 06")!;
    const original = editorPresetCatalog(
      [
        {
          type: "graphic",
          id: "my-alert",
          name: "À bientôt · 你好",
          graphic: alert.graphic,
          graphicDuration: alert.duration,
        },
        {
          type: "captions",
          id: "my-captions",
          name: "字幕",
          captionStyle: "classic",
          captionAppearance: { size: 6 },
        },
      ],
      [{ id: "my-cut", name: "Dissolvenza", kind: "dissolve", duration: 0.37 }],
      "Phone alert · 06"
    );
    const payload = wire(plannerPresetPayload(original));
    expect(payload.personal).toHaveLength(2);
    expect(payload.personal[0]).toMatchObject({
      id: "my-alert",
      name: "À bientôt · 你好",
      design: { template: { id: alert.id } },
    });
    expect(payload.personalTransitions[0]?.id).toBe("my-cut");
    const fields = payload.graphics.find(g => g.id === alert.id)!.design
      .template!.textFields!;
    expect(fields).toHaveLength(4);
    expect(fields[0]).toEqual({ key: "text-1", label: "Alert title", slot: 0 });
    const numeric = payload.graphics.filter(
      g => g.design.template?.displayedNumbers?.length
    );
    expect(numeric.length).toBeGreaterThan(0);
    expect(expand(payload)).toStrictEqual(wire(original));
  });

  it("retains explicit exceptions to each default", () => {
    const catalog = structuredClone(editorPresetCatalog([], [], ""));
    const template = catalog.graphics.find(
      g => g.design.template?.textFields?.length
    )!.design.template!;
    template.id = "different-native-design";
    template.sizeUnit = "canvas pixels";
    template.values = { opacity: 0, accent: "#AD1F67" };
    template.textFields![0] = {
      key: '标题 "A"',
      label: "Titolo • 題名",
      slot: 2,
      binding: 'parameters.graphic.native.values["custom"]',
    };
    const motion = catalog.graphics.find(g => g.design.motion)!.design.motion!;
    motion.poseColumns = ["progress", "y", "x", "scale", "rotation", "opacity"];
    expect(expand(wire(plannerPresetPayload(catalog)))).toStrictEqual(
      wire(catalog)
    );
  });
});
