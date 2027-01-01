import { describe, expect, it } from "vitest";
import { GRAPHIC_PRESETS } from "../contracts/editor-presets";
import {
  normalizeGraphic,
  type MotionGraphic,
} from "../contracts/motion-graphics";
import { nativeGraphicTextProblems } from "../contracts/native-graphics";
import {
  createEmptyWorkspace,
  type EditOperation,
  type EditProject,
} from "../contracts/workspace";
import { phoneTitleCandidate } from "./automatic-native-title";

const workspace = createEmptyWorkspace("");
const project: EditProject = {
  id: "p",
  title: "Test",
  template: "blank",
  status: "editing",
  platform: "youtube",
  aspectRatio: "16:9",
  duration: 10,
  playhead: 0,
  createdAt: "",
  updatedAt: "",
  clips: [],
  transcript: [],
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
};
const preset = GRAPHIC_PRESETS.find(
  p => p.name === "Blue lower thirds · side crop"
)!;
const sibling = GRAPHIC_PRESETS.find(
  p => p.name === "Blue lower thirds · opposing slide"
)!;
const words = { text: "Marta", secondaryText: "Torino" };
const graphic = normalizeGraphic({ ...preset.graphic, ...words })!;
const title: EditOperation = {
  id: "title",
  label: "Introduction",
  reason: "Speaker and origin",
  type: "graphic",
  status: "proposed",
  start: 1.1,
  end: 5.1,
  targetClipIds: ["clip"],
  confidence: 0.9,
  intensity: "balanced",
  parameters: { graphicMode: "create", graphic },
};
const cue: EditOperation = {
  ...title,
  id: "entry",
  type: "sound",
  end: 1.52,
  parameters: { assetId: "cue", syncGraphicLabel: title.label },
};

describe("phone width for an automatic lower third", () => {
  it("proposes the unique same-slot alternative only when the original cannot scale to fit", () => {
    const operations = [title, cue],
      before = structuredClone(operations);
    expect(nativeGraphicTextProblems(graphic, "16:9")).toEqual([]);
    expect(
      nativeGraphicTextProblems({ ...graphic, size: 10 }, "1:1")
    ).not.toEqual([]);
    const offered = phoneTitleCandidate(project, operations, workspace);
    const larger = normalizeGraphic({ ...sibling.graphic, ...words })!;
    expect(nativeGraphicTextProblems(larger, "1:1")).toEqual([]);
    expect(offered).toEqual({
      ...title,
      parameters: { ...title.parameters, graphic: larger },
    });
    expect(operations).toEqual(before);
    expect(phoneTitleCandidate(project, [offered!], workspace)).toBeUndefined();
  });

  it("leaves all manual geometry, timing, design, palette and unsupported copy unchanged", () => {
    const variations: Partial<MotionGraphic>[] = [
      { size: 8.4 },
      { x: 49.9 },
      { y: 80 },
      { rotation: 1 },
      { accent: "#1476EC" },
      { color: "#EEEEEE" },
      { native: { ...graphic.native!, enter: 0.35 } },
      { secondaryText: "" },
      { text: "漢字" },
      { text: "W".repeat(48) },
      { native: undefined },
    ];
    for (const change of variations) {
      const op = {
        ...title,
        parameters: { ...title.parameters, graphic: { ...graphic, ...change } },
      };
      const before = structuredClone(op);
      expect(
        phoneTitleCandidate(project, [op], workspace),
        JSON.stringify(change)
      ).toBeUndefined();
      expect(op).toEqual(before);
    }
  });

  it("preserves explicit, historical, styled, short and companion operations", () => {
    const variations: EditOperation[][] = [
      [{ ...title, status: "accepted" }],
      [{ ...title, reviewedAt: "2026-10-10" }],
      [
        {
          ...title,
          provenance: {} as NonNullable<EditOperation["provenance"]>,
        },
      ],
      [{ ...title, label: preset.name }],
      [{ ...title, label: preset.id }],
      [{ ...title, end: 4 }],
      [{ ...title, parameters: { graphicMode: "update", graphic } }],
      [
        {
          ...title,
          parameters: {
            ...title.parameters,
            styleSource: { exampleId: "s", layerId: "g" },
          },
        },
      ],
      [title, { ...title, id: "second" }],
      [title, { ...cue, start: 1.2 }],
      [title, { ...cue, status: "accepted" }],
      [title, cue, { ...cue, id: "another" }],
      [title, { ...cue, parameters: { syncGraphicLabel: "Independent" } }],
      [title, { ...cue, type: "style" }],
    ];
    for (const operations of variations) {
      const before = structuredClone(operations);
      expect(
        phoneTitleCandidate(project, operations, workspace)
      ).toBeUndefined();
      expect(operations).toEqual(before);
    }
  });

  it("preserves non-landscape, previously edited, referenced and custom brand choices", () => {
    const cases: Partial<EditProject>[] = [
      { aspectRatio: "9:16" },
      { aspectRatio: "1:1" },
      { referenceStyleBrief: "Match this style" },
      {
        editStyleTemplate: {} as NonNullable<EditProject["editStyleTemplate"]>,
      },
      {
        analyzerOptimization: {} as NonNullable<
          EditProject["analyzerOptimization"]
        >,
      },
      { proposedChanges: [title] },
      {
        clips: [
          {
            id: "other",
            label: "Old",
            track: "overlay",
            hidden: true,
            start: 0,
            duration: 1,
            inPoint: 0,
            outPoint: 1,
            locked: false,
            color: "#000000",
            graphic,
          },
        ],
      },
    ];
    for (const patch of cases)
      expect(
        phoneTitleCandidate({ ...project, ...patch }, [title], workspace)
      ).toBeUndefined();
    expect(
      phoneTitleCandidate(project, [title], {
        brandKit: { ...workspace.brandKit, font: "Custom" },
      })
    ).toBeUndefined();
    expect(
      phoneTitleCandidate(project, [title], {
        ...workspace,
        editorStyles: [
          {
            id: "saved",
            name: "Brand",
            type: "graphic",
            graphic,
            graphicDuration: 4,
          },
        ],
      })
    ).toBeUndefined();
  });
});
