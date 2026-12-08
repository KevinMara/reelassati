import { describe, expect, it } from "vitest";
import { normalizeGraphic } from "./motion-graphics";
import {
  requestsSavedGraphicDesign,
  savedGraphicSources,
  unboundGraphicDecisions,
  verifiedGraphicSource,
} from "./saved-graphic-sources";
import type { EditStyleTemplate } from "./edit-style-template";
import type { EditOperation } from "./workspace";

const graphic = normalizeGraphic({
  kind: "callout",
  text: "Target copy",
  color: "#FFE3AA",
  background: "#114477",
})!;
const sources = [
  { exampleId: "kept", layerId: "layer-1", palette: ["#FFE3AA", "#114477"] },
];
const inspiration = {
  exampleId: "kept",
  layerId: "layer-1",
  palette: ["#FFE3AA", "#114477"],
};
const op = {
  id: "g",
  label: "Cue",
  type: "graphic",
  parameters: { graphic, graphicMode: "create" },
} as EditOperation;

describe("grounding new graphics in a requested saved design", () => {
  it("uses the original human direction and leaves unrelated or negative directions alone", () => {
    expect(
      requestsSavedGraphicDesign(
        "Let the selected examples guide their design. Keep the original voice. Do not copy any example names."
      )
    ).toBe(true);
    expect(
      requestsSavedGraphicDesign("Usa gli esempi selezionati per la grafica.")
    ).toBe(true);
    expect(
      requestsSavedGraphicDesign(
        "Let the reference examples guide the design without copying names."
      )
    ).toBe(true);
    expect(
      requestsSavedGraphicDesign(
        "Create original callouts. Do not use the examples for graphic design."
      )
    ).toBe(false);
    expect(
      requestsSavedGraphicDesign(
        "Let the examples guide their design. Instead ignore the examples for the visual treatment."
      )
    ).toBe(false);
    expect(
      requestsSavedGraphicDesign(
        "Do not copy the example names. Keep the source voice."
      )
    ).toBe(false);
    expect(
      requestsSavedGraphicDesign(
        "Keep the full voice.",
        "Use the examples to guide the design"
      )
    ).toBe(false);
    expect(
      requestsSavedGraphicDesign(
        "参考例を使って見出しをデザインする。",
        "参考例を使って見出しをデザインする"
      )
    ).toBe(true);
    expect(
      requestsSavedGraphicDesign("Keep the full voice.", "Keep the full voice.")
    ).toBe(false);
  });

  it("requires a real eligible layer and a palette the output actually paints", () => {
    expect(
      verifiedGraphicSource({ styleInspiration: inspiration }, graphic, sources)
    ).toEqual(inspiration);
    for (const invalid of [
      { ...inspiration, exampleId: "excluded" },
      { ...inspiration, layerId: "layer-0" },
      { ...inspiration, palette: ["#FFE3AA"] },
      { ...inspiration, palette: ["#FFE3AA", "#FF00CC"] },
      { reason: "I used the sample's design" },
    ])
      expect(
        verifiedGraphicSource({ styleInspiration: invalid }, graphic, sources)
      ).toBeUndefined();
    expect(
      verifiedGraphicSource(
        { styleInspiration: inspiration },
        { ...graphic, kind: "text" },
        sources
      )
    ).toBeUndefined();
    expect(
      verifiedGraphicSource(
        { templateExampleId: "unknown", templateClipId: "layer-1" },
        graphic,
        sources
      )
    ).toBeUndefined();
    expect(
      verifiedGraphicSource(
        { templateExampleId: "kept", templateClipId: "layer-999" },
        graphic,
        sources
      )
    ).toBeUndefined();
    expect(
      savedGraphicSources({
        id: "untouched",
        examples: [
          {
            id: "not-used",
            feedback: "exclude",
            blueprint: { clips: [{ graphic }] },
          },
        ],
      } as unknown as EditStyleTemplate)
    ).toEqual([]);
  });

  it("holds only new ungrounded graphics, without per-example quotas or changes to saved edits", () => {
    const bound = {
      ...op,
      parameters: { ...op.parameters, styleSource: inspiration },
    };
    const updated = {
      ...op,
      parameters: { ...op.parameters, graphicMode: "update" as const },
    };
    expect(
      unboundGraphicDecisions(
        [op, updated, bound, { ...bound, id: "again" }],
        [...sources, { ...sources[0], exampleId: "another" }]
      ).map(x => x.operationId)
    ).toEqual(["g"]);
    expect(unboundGraphicDecisions([op], [])).toEqual([]);
    expect(unboundGraphicDecisions([{ ...op, type: "trim" }], sources)).toEqual(
      []
    );
  });
});
