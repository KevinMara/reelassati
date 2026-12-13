import { describe, expect, it } from "vitest";
import {
  captureEditBlueprint,
  normalizeEditBlueprint,
  blueprintDesign,
  resolveBlueprintOperations,
} from "./edit-template-blueprint";
import {
  captureEditStyle,
  normalizeEditStyleTemplate,
  editTemplateDirection,
  resolveEditStyleOperations,
  resolvedStyleLayerSource,
  styleExampleUse,
} from "./edit-style-template";
import { savedGraphicSources } from "./saved-graphic-sources";
import type { EditOperation, EditProject } from "./workspace";
import { normalizeVisual, visualFrame } from "./clip-visual";
import { executeAutonomousPlan } from "./autonomous-execution";
const project = {
  aspectRatio: "9:16",
  duration: 10,
  frameRate: 30,
  captionStyle: "clean",
  captionAppearance: { color: "#AACCEE", size: 7 },
  clips: [
    {
      id: "footage",
      assetId: "private-source",
      label: "Private name",
      track: "video",
      start: 0,
      duration: 10,
      inPoint: 3,
      outPoint: 13,
      locked: false,
      color: "#AA00BB",
      exposure: 0.23,
      visual: {
        x: 0,
        y: 0,
        scale: 1.2,
        rotation: 3,
        opacity: 0.9,
        keyframes: [{ at: 0.3, scale: 1.5 }],
        entrance: { kind: "wipe-left", duration: 0.45 },
      },
    },
    {
      id: "graphic",
      track: "overlay",
      label: "SOURCE CLAIM",
      start: 2,
      duration: 4,
      inPoint: 0,
      outPoint: 4,
      locked: false,
      color: "#123456",
      graphic: {
        kind: "callout",
        text: "SOURCE CLAIM",
        secondaryText: "PRIVATE 99",
        size: 6,
        x: 29,
        y: 43,
        color: "#FEDCBA",
        background: "#123456",
        accent: "#ABCDEF",
        animation: "slide",
        width: 34,
        cornerRadius: 1.2,
        motion: [{ at: 0.5, scale: 1.2, x: 30, y: 40, opacity: 0.8 }],
      },
    },
  ],
  transcript: [{ id: "s", start: 0, end: 2, text: "PRIVATE WORDS" }],
  trackSettings: [{ track: "video", lane: 1, volume: 0.8 }],
  storyBeats: [{ id: "hook", title: "PRIVATE TITLE", start: 0, end: 2 }],
} as unknown as EditProject;
describe("exact editing template archive", () => {
  it("round-trips every native edit detail independently of later project edits", () => {
    const blueprint = captureEditBlueprint(project);
    const template = normalizeEditStyleTemplate({
      id: "saved",
      name: "Exact design",
      source: "edit",
      profile: captureEditStyle(project),
      blueprint,
      referenceAssetId: "rendered-video",
    })!;
    expect(template.blueprint).toEqual(blueprint);
    expect(template.referenceAssetId).toBe("rendered-video");
    blueprint.clips[0].exposure = 1;
    expect(template.blueprint!.clips[0].exposure).toBe(0.23);
    expect(template.blueprint!.transcript).toEqual(project.transcript);
    expect(template.blueprint!.trackSettings).toEqual(project.trackSettings);
  });
  it("shares exact design with the planner without copying source words or assets", () => {
    const design = JSON.stringify(
      blueprintDesign(captureEditBlueprint(project))
    );
    for (const privateText of [
      "PRIVATE",
      "SOURCE CLAIM",
      "private-source",
      "Private name",
    ])
      expect(design).not.toContain(privateText);
    expect(design).toContain('"cornerRadius":1.2');
    expect(design).toContain('"templateClipId":"layer-1"');
    const direction = editTemplateDirection({
      id: "t",
      name: "t",
      source: "edit",
      profile: captureEditStyle(project),
      blueprint: captureEditBlueprint(project),
    });
    expect(direction).toContain("exact design values");
  });
  it.each(["hidden", "solo", "past-end"])(
    "keeps a %s graphic in the archive but out of design selection, copying and attribution",
    condition => {
      const source = structuredClone(project);
      const draft = source.clips[1];
      draft.graphic!.native = { id: "motion-8fe360f467f8", values: {}, enter: 0.25, exit: 0.25 };
      source.clips.push({ ...project.clips[1], id: "visible", lane: 2 });
      if (condition === "hidden") draft.hidden = true;
      if (condition === "past-end") draft.start = source.duration;
      if (condition === "solo") source.trackSettings = [
        { kind: "video", number: 1, soloPicture: true },
        { kind: "text", number: 2, soloPicture: true },
      ];
      const blueprint = captureEditBlueprint(source);
      const profile = captureEditStyle(source);
      const one = { id: "one", name: "One", source: "edit" as const, profile, blueprint };
      const other = { ...one, id: "two", blueprint: captureEditBlueprint(project) };
      const template = { ...one, id: "saved", examples: [one, other] };
      const pick = (index: number) => ({
        type: "graphic", parameters: {
          templateExampleId: one.id, templateClipId: "layer-" + index, graphic: { text: "New" },
        },
      });
      expect(profile.graphicsPerMinute).toBe(6);
      expect(blueprintDesign(blueprint).layers.map(l => l.templateClipId)).toEqual(["layer-0", "layer-2"]);
      expect(editTemplateDirection(template)).not.toContain(draft.graphic!.native.id);
      expect(savedGraphicSources(template).filter(c => c.exampleId === one.id).map(c => c.layerId))
        .toEqual(["layer-2"]);
      expect(() => resolveEditStyleOperations([pick(2), pick(1)], template))
        .toThrow(expect.objectContaining({ reason: "reference_unavailable", operationIndex: 1 }));
      expect(resolvedStyleLayerSource(pick(1), template)).toBeUndefined();
      expect(resolvedStyleLayerSource(pick(2), template)?.layerId).toBe("layer-2");
      expect(resolveEditStyleOperations([pick(2)], template)).toMatchObject([
        { parameters: { graphic: { text: "New", cornerRadius: 1.2 } } },
      ]);
      const reused = { type: "graphic", parameters: { graphic: draft.graphic } } as EditOperation;
      expect(styleExampleUse(template, [reused])?.map(e => e.operations.length)).toEqual([0, 0]);
      expect(blueprint).toEqual(captureEditBlueprint(source));
      expect(blueprint.clips[1].graphic?.native).toEqual(draft.graphic!.native);
    }
  );
  it("resolves graphic layers exactly while accepting only new content", () => {
    const result = resolveBlueprintOperations(
      [
        {
          type: "graphic",
          start: 7,
          end: 9,
          parameters: {
            templateClipId: "layer-1",
            graphic: {
              text: "NEW WORDS",
              secondaryText: "New evidence",
              color: "#000000",
              x: 77,
            },
          },
        },
      ],
      captureEditBlueprint(project)
    ) as Array<{
      start: number;
      parameters: { graphic: Record<string, unknown> };
    }>;
    expect(result[0].start).toBe(7);
    expect(result[0].parameters.graphic).toMatchObject({
      text: "NEW WORDS",
      secondaryText: "New evidence",
      color: "#FEDCBA",
      x: 29,
      cornerRadius: 1.2,
      motion: project.clips[1].graphic!.motion,
    });
    expect(JSON.stringify(result)).not.toContain("SOURCE CLAIM");
  });
  it("keeps the look and motion while allowing new-subject framing", () => {
    const result = resolveBlueprintOperations(
      [
        {
          type: "style",
          parameters: {
            templateClipId: "layer-0",
            exposure: 0.8,
            visual: { x: 8, scale: 1.4, rotation: 50 },
          },
        },
      ],
      captureEditBlueprint(project)
    ) as Array<{ parameters: Record<string, unknown> }>;
    expect(result[0].parameters).toMatchObject({
      exposure: 0.23,
      visual: {
        x: 8,
        scale: 1.4,
        rotation: 3,
        keyframes: project.clips[0].visual!.keyframes,
      },
    });
  });
  it.each([1, 2])(
    "reanchors a saved source transition at 20 seconds to the target 0..6 range at speed %s",
    speed => {
      const archived = captureEditBlueprint({
        ...project,
        duration: 6,
        clips: [
          {
            ...project.clips[0],
            duration: 6,
            inPoint: 20,
            outPoint: 26,
            visual: normalizeVisual({
              entrance: {
                kind: "dissolve",
                duration: 1,
                at: 20,
                sourceDuration: 6,
              },
              exit: {
                kind: "dissolve",
                duration: 1,
                at: 26,
                sourceDuration: 6,
              },
              keyframes: [
                { at: 0, scale: 1 },
                { at: 1, scale: 1.1 },
              ],
            }),
          },
        ],
      });
      const original = structuredClone(archived);
      const target: EditProject = {
        ...project,
        duration: 6,
        clips: [
          {
            ...project.clips[0],
            id: "target",
            assetId: "target-source",
            duration: 6,
            inPoint: 0,
            outPoint: 6 * speed,
            speed,
            visual: undefined,
          },
        ],
        transcript: [],
        proposedChanges: [],
      };
      const operations = resolveBlueprintOperations(
        [
          {
            id: "template-look",
            type: "style",
            label: "Saved design",
            reason: "Apply the chosen template",
            start: 0,
            end: 6,
            confidence: 1,
            intensity: "balanced",
            targetClipIds: ["target"],
            status: "proposed",
            parameters: { templateClipId: "layer-0" },
          },
        ],
        archived
      ) as EditOperation[];
      const after = executeAutonomousPlan(target, operations, []);
      const clip = after.clips[0];
      expect(visualFrame(clip, 0.5).opacity).toBeCloseTo(0.5);
      expect(visualFrame(clip, 3).opacity).toBe(1);
      expect(visualFrame(clip, 5.5).opacity).toBeCloseTo(0.5);
      expect(clip.visual?.entrance.at).toBe(0);
      expect(clip.visual?.exit.at).toBe(6 * speed);
      expect(clip.visual?.entrance.sourceDuration).toBe(6 * speed);
      expect(clip.visual?.keyframes).toEqual(
        archived.clips[0].visual?.keyframes
      );
      const design = blueprintDesign(archived).layers[0].visual!;
      expect(design.entrance).toEqual({ kind: "dissolve", duration: 1 });
      expect(design.exit).toEqual({ kind: "dissolve", duration: 1 });
      expect(archived).toEqual(original);
    }
  );
  it("rejects malformed archives instead of silently claiming a full save", () => {
    expect(
      normalizeEditBlueprint({
        ...captureEditBlueprint(project),
        frameRate: "30",
      })
    ).toBeUndefined();
    expect(
      normalizeEditBlueprint({
        ...captureEditBlueprint(project),
        captionStyle: { unexpected: true },
      })
    ).toBeUndefined();
    expect(
      normalizeEditBlueprint({
        ...captureEditBlueprint(project),
        duration: Infinity,
      })
    ).toBeUndefined();
    expect(
      normalizeEditStyleTemplate({
        id: "bad",
        name: "bad",
        source: "edit",
        profile: captureEditStyle(project),
        blueprint: { version: 99 },
      })
    ).toBeUndefined();
  });
});
