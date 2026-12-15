import { describe, expect, it } from "vitest";
import { demonstrationFocus } from "./demonstration-focus";
import {
  preflightAutonomousPlan,
  executeAutonomousPlan,
} from "./autonomous-execution";
import { alignPictureBeats, labelChanges, pictureBeats } from "./picture-beats";
import type { Asset, EditProject, EditOperation } from "./workspace";
import type { SourceVisualEvidence } from "./source-visual-evidence";

function fixture() {
  const end = 11.833333;
  const asset = {
    id: "v",
    width: 640,
    height: 360,
    duration: end,
    status: "ready",
    kind: "video",
    name: "Tutorial",
  } as Asset;
  const view: SourceVisualEvidence = {
    version: 1,
    sourceDuration: end,
    coverage: "complete",
    reviewedRanges: [{ start: 0, end }],
    regions: [
      {
        kind: "text",
        id: "heading",
        confidence: 0.95,
        start: 0,
        end,
        rect: { x: 0.07, y: 0.19, width: 0.22, height: 0.07 },
      },
      {
        kind: "text",
        id: "a",
        confidence: 0.95,
        start: 0,
        end: 4.666,
        rect: { x: 0.07, y: 0.33, width: 0.45, height: 0.1 },
      },
      {
        kind: "text",
        id: "b",
        confidence: 0.95,
        start: 4.666,
        end,
        rect: { x: 0.07, y: 0.33, width: 0.5, height: 0.1 },
      },
      {
        kind: "demonstration",
        id: "meter",
        confidence: 0.9,
        start: 0,
        end,
        rect: { x: 0.06, y: 0.64, width: 0.83, height: 0.08 },
      },
    ],
    observedText: [
      {
        id: "old",
        regionId: "a",
        start: 0,
        end: 4.666,
        confidence: 0.98,
        text: "Checking the input",
      },
      {
        id: "new",
        regionId: "b",
        start: 4.666,
        end,
        confidence: 0.98,
        text: "Input level confirmed",
      },
    ],
  };
  const project = {
    aspectRatio: "9:16",
    duration: 11.738,
    revisions: [],
    proposedChanges: [],
    transcript: [],
    clips: [
      {
        id: "main",
        assetId: asset.id,
        track: "video",
        fit: "contain",
        start: 0,
        inPoint: 0,
        outPoint: 11.738,
        duration: 11.738,
        locked: false,
        muted: false,
      },
    ],
    sourceReviews: [
      { assetId: asset.id, captions: "absent", visualProtection: view },
    ],
  } as unknown as EditProject;
  const focus = {
    id: "focus",
    type: "graphic",
    status: "proposed",
    label: "Focus on the meter",
    reason: "Show the meter",
    start: 8.05,
    end: 11.55,
    targetClipIds: ["main"],
    parameters: {
      graphicMode: "create",
      graphic: {
        kind: "highlight",
        text: "",
        background: "#6F5AD8",
        color: "#7AF5CF",
        size: 8,
        animation: "fade",
        rotation: 0,
        x: 47.5,
        y: 68,
        width: 84,
        height: 10,
      },
    },
  } as EditOperation;
  const check = {
    id: "sound",
    type: "sound",
    status: "proposed",
    label: "Soft check tone",
    reason: "At 4.666s the title switches to 'Input level confirmed'.",
    targetClipIds: ["main"],
    parameters: { assetId: "catalog:zen-check", volume: 0.15 },
    start: 4.608187,
    end: 4.870477,
  } as EditOperation;
  const grade = {
    id: "legibility",
    type: "style",
    label: "Legibility",
    status: "proposed",
    start: 0,
    end: 11.738,
    targetClipIds: ["main"],
    parameters: { brightness: 0.01, contrast: 1.14, saturation: 1.08 },
  } as EditOperation;
  return { project, asset, grade, view, focus, check };
}

describe("a landscape control in a portrait edit", () => {
  it("keeps the outline outside the fitted meter through preflight and execution", () => {
    const { project, asset, grade, focus } = fixture();
    const result = demonstrationFocus(project, [grade, focus], [asset])!;
    expect(result[0]).toBe(grade);
    const box = result[1].parameters!.graphic!;
    expect(box.x).toBeCloseTo(47.5);
    expect(box.y).toBeCloseTo(55.6953125, 5);
    expect(box.width).toBe(84);
    expect(box.height).toBe(10);
    const approved = preflightAutonomousPlan(
      project,
      result,
      [asset],
      undefined,
      { request: "" },
      [],
      true
    );
    expect(approved.omitted).toEqual([]);
    expect(approved.changes.map(c => c.id)).toEqual(["legibility", "focus"]);
    const output = executeAutonomousPlan(project, approved.changes, [asset]);
    expect(output.clips.find(c => c.graphic)?.graphic?.y).toBeCloseTo(box.y, 2);
    expect(focus.parameters!.graphic!.y).toBe(68);
    expect(demonstrationFocus(project, result, [asset])).toBeUndefined();
  });
  it("requires a unique, stable, full-interval match in an untouched proposal", () => {
    const { project, asset, focus, view } = fixture();
    const run = () => demonstrationFocus(project, [focus], [asset]);
    const rect = focus.parameters!.graphic!;
    const detail = view.regions[3];
    expect(run()).toBeDefined();
    for (const [object, patch] of [
      [project, { referenceStyleBrief: "Use my example" }],
      [project, { editStyleTemplate: {} }],
      [project, { analyzerOptimization: {} }],
      [project.clips[0], { locked: true }],
      [project.clips[0], { fit: "cover" }],
      [project.clips[0], { visual: {} }],
      [focus, { status: "accepted" }],
      [focus, { reviewedAt: "2026" }],
      [focus, { provenance: {} }],
      [focus.parameters!, { graphicMode: "update" }],
      [rect, { text: "Open" }],
      [rect, { width: 48 }],
      [rect, { rotation: 15 }],
      [rect, { animation: "slide" }],
      [rect, { x: 46 }],
      [rect, { y: 69 }],
      [view, { coverage: "partial" }],
      [view, { regions: [...view.regions, { ...detail, id: "second" }] }],
      [detail, { confidence: 0.79 }],
      [detail, { end: 11.4 }],
      [detail, { start: 8.2 }],
    ] as const) {
      const descriptors = Object.getOwnPropertyDescriptors(object);
      Object.assign(object, patch);
      expect(run(), JSON.stringify(patch)).toBeUndefined();
      for (const key of Object.keys(patch)) Reflect.deleteProperty(object, key);
      Object.defineProperties(object, descriptors);
    }
    expect(run()).toBeDefined();
  });
  it("samples the union and anchors the first tap without changing explicit anchors", () => {
    const { project, check } = fixture();
    const [target] = labelChanges(project);
    expect(target.rect.width).toBeCloseTo(0.5);
    const measurement = { clipId: "main", textId: "new", sourceTime: 5 };
    const beats = pictureBeats(project, [measurement]);
    expect(beats).toEqual([
      {
        clipId: "main",
        text: "Input level confirmed",
        at: 5,
        replacement: true,
      },
    ]);
    const run = (cue?: unknown) =>
      alignPictureBeats([check], beats, project.duration, [{ cue }])[0];
    expect(run().start).toBeCloseTo(5 - 18 / 48000, 6);
    expect(run().reason).not.toContain("4.666");
    expect(run({ sceneId: "s", align: "peak" }).start).toBeCloseTo(
      5 - 2775 / 48000,
      5
    );
    expect(run({ speechId: "x", align: "peak" })).toBe(check);
    expect(
      pictureBeats(project, [{ ...measurement, sourceTime: 5.25 }])
    ).toEqual([]);
    expect(pictureBeats(project, [measurement, measurement])).toEqual([]);
  });
  it("rejects ambiguous lines, different fields, short or discontinuous states and unchanged text", () => {
    for (const alter of [
      (v: SourceVisualEvidence) =>
        v.regions.push({ ...v.regions[1], id: "other" }),
      (v: SourceVisualEvidence) => (v.regions[1].rect.y += 0.05),
      (v: SourceVisualEvidence) => (v.regions[1].rect.x += 0.12),
      (v: SourceVisualEvidence) => (v.regions[1].end -= 0.03),
      (v: SourceVisualEvidence) => (v.observedText[0].start = 4.2),
      (v: SourceVisualEvidence) => (v.observedText[0].confidence = 0.6),
      (v: SourceVisualEvidence) =>
        (v.observedText[0].text = "input level confirmed!"),
    ]) {
      const { project, view } = fixture();
      alter(view);
      expect(labelChanges(project)).toEqual([]);
    }
  });
});
