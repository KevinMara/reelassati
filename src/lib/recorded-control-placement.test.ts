import { describe, expect, it } from "vitest";
import { demonstrationInset } from "@contracts/demonstration-inset";
import {
  preflightAutonomousPlan,
  executeAutonomousPlan,
} from "@contracts/autonomous-execution";
import { projectFromEditBlueprint } from "@contracts/edit-template-blueprint";
import { normalizeVisual } from "@contracts/clip-visual";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { sourcePointToCanvas } from "@contracts/source-canvas-point";
import type { Asset, EditOperation } from "@contracts/workspace";
import type { SourceVisualEvidence } from "@contracts/source-visual-evidence";

function example() {
  const asset: Asset = {
    id: "capture",
    name: "Screen",
    kind: "video",
    status: "ready",
    width: 1280,
    height: 1024,
    duration: 80,
    size: 6000,
    url: "blob:local",
    contentType: "video/webm",
    createdAt: "first",
  };
  const project = projectFromEditBlueprint(
    {
      version: 1,
      duration: 13,
      aspectRatio: "9:16",
      transcript: [],
      clips: [
        {
          id: "lesson",
          assetId: asset.id,
          track: "video",
          label: "Screen",
          color: "#222222",
          fit: "contain",
          start: 0,
          inPoint: 30,
          outPoint: 43,
          duration: 13,
          locked: false,
        },
      ],
    },
    "example",
    "Lesson"
  );
  const span = { start: 34.1, end: 36.8, confidence: 0.97 };
  const panel = {
    kind: "demonstration" as const,
    id: "panel",
    start: 30,
    end: 43,
    confidence: 0.95,
    rect: { x: 0.03, y: 0.03, width: 0.94, height: 0.94 },
  };
  const control = {
    kind: "demonstration" as const,
    id: "button",
    ...span,
    rect: { x: 0.836, y: 0.841, width: 0.101, height: 0.07 },
  };
  const label = {
    kind: "text" as const,
    id: "label",
    ...span,
    rect: { x: 0.858, y: 0.859, width: 0.057, height: 0.034 },
  };
  const word = { id: "name", regionId: label.id, text: "Apply", ...span };
  const view: SourceVisualEvidence = {
    version: 1,
    sourceDuration: 80,
    coverage: "partial",
    reviewedRanges: [{ start: 30, end: 43 }],
    regions: [panel, control, label],
    observedText: [word],
  };
  project.sourceReviews = [
    {
      assetId: asset.id,
      reviewedAt: "today",
      summary: "Screen",
      visualProtection: view,
      captions: "absent",
      captionNote: "",
      audio: "present",
      audioNote: "Narration",
      moments: [],
    },
  ];
  const style: EditOperation = {
    id: "grade",
    type: "style",
    label: "Style",
    reason: "Contrast",
    targetClipIds: ["lesson"],
    start: 0,
    end: 13,
    confidence: 0.94,
    intensity: "light",
    status: "proposed",
    parameters: { contrast: 1.02 },
  };
  const graphic = normalizeGraphic({
    kind: "highlight",
    text: "",
    animation: "none",
    color: "#00FFFF",
    x: 88.65,
    y: 87.6,
    width: 10.1,
    height: 7,
    strokeWidth: 0.45,
  })!;
  const focus: EditOperation = {
    id: "active",
    type: "graphic",
    label: "Apply",
    reason: "Follow the Apply control",
    targetClipIds: ["lesson"],
    status: "proposed",
    start: 4.1,
    end: 6.8,
    confidence: 0.94,
    intensity: "light",
    parameters: { graphicMode: "create", graphic },
  };
  const assets = [asset];
  const check = () => demonstrationInset(project, [style], assets, [], focus);
  return {
    asset,
    assets,
    project,
    clip: project.clips[0],
    style,
    focus,
    graphic,
    view,
    word,
    label,
    panel,
    control,
    check,
  };
}

describe("a recorded control on a fitted screen", () => {
  it.each([
    [1280, 1024, true],
    [1280, 960, false],
    [1024, 768, true],
  ])(
    "keeps the original and its clock, copying a visible control at %i by %i",
    (width, height, mirror) => {
      const { project, asset, style, focus, graphic, control, label, check } =
        example();
      Object.assign(asset, { width, height });
      if (mirror) {
        for (const { rect } of [control, label]) {
          rect.x = 1 - rect.x - rect.width;
          rect.y = 1 - rect.y - rect.height;
        }
        graphic.x = 100 - graphic.x;
        graphic.y = 100 - graphic.y;
        project.captionAppearance = { position: "top" };
      }
      const before = structuredClone({ project, style, focus });
      const detail = check()!;
      expect({ project, style, focus }).toEqual(before);
      expect(detail).toMatchObject({
        id: focus.id,
        type: "broll",
        start: 4.1,
        end: 6.8,
        parameters: {
          assetId: asset.id,
          fit: "contain",
          sourceIn: 34.1,
          visual: { mask: "polygon" },
        },
      });
      const checked = preflightAutonomousPlan(
        project,
        [style, detail],
        [asset],
        undefined,
        { request: "" },
        [],
        true
      );
      expect(checked.omitted).toEqual([]);
      const applied = executeAutonomousPlan(project, checked.changes, [asset]);
      expect(applied.clips[0]).toMatchObject({
        inPoint: 30,
        outPoint: 43,
        start: 0,
        duration: 13,
        contrast: 1.02,
      });
      const insert = applied.clips.find(c => c.id === focus.id)!;
      expect(insert).toMatchObject({
        muted: true,
        inPoint: 34.1,
        outPoint: 36.8,
        start: 4.1,
      });
      const scale = insert.visual!.scale;
      expect(scale).toBeGreaterThanOrEqual(2);
      expect(scale * 360).toBeLessThanOrEqual(width);
      const full = ((9 / 16) * height) / width;
      for (const point of insert.visual!.polygon!) {
        const pos = sourcePointToCanvas(
          insert,
          5,
          {
            x: point.x / 100,
            y: 0.5 + (point.y / 100 - 0.5) / full,
          },
          { width, height },
          { width: 360, height: 640 }
        );
        const edge = mirror ? 100 - pos.y : pos.y;
        expect(edge).toBeGreaterThanOrEqual(9.999);
        expect(edge).toBeLessThanOrEqual(50 * (1 - full) - 1.999);
        expect(pos.x).toBeGreaterThanOrEqual(5.999);
        expect(pos.x).toBeLessThanOrEqual(94.001);
      }
    }
  );

  it("requires a single legible, correctly identified control throughout the cue", () => {
    const changes: ((s: ReturnType<typeof example>) => void)[] = [
      s => {
        s.focus.label = "Continue";
      },
      s => {
        s.focus.confidence = 0.4;
      },
      s => {
        s.focus.start = 4.09;
      },
      s => {
        s.focus.end = 6.81;
      },
      s => {
        s.focus.start = NaN;
      },
      s => {
        s.word.text = "Do something else";
      },
      s => {
        s.word.confidence = 0.89;
      },
      s => {
        s.word.end -= 0.05;
      },
      s => {
        s.control.confidence = 0.89;
      },
      s => {
        s.control.start += 0.01;
      },
      s => {
        s.control.rect.x += 0.03;
      },
      s => {
        s.label.rect.height = 0.024;
      },
      s => {
        s.panel.rect.width = 0.5;
      },
      s => {
        s.graphic.x += 1;
      },
      s => {
        s.graphic.y = 51;
      },
      s => {
        s.graphic.x = NaN;
      },
      s => {
        s.graphic.width = 3;
      },
      s => {
        s.view.coverage = "unknown";
      },
      s => {
        s.view.reviewedRanges[0].end = 40;
      },
      s => {
        s.view.sourceDuration = 81;
      },
      s => {
        s.view.observedText.push({
          ...s.word,
          id: "unplaced",
          regionId: undefined,
        });
      },
      s => {
        s.view.observedText.push({
          ...s.word,
          id: "second",
          text: "Submitted",
        });
      },
      s => {
        s.view.regions.push({ ...s.control, id: "other" });
      },
      s => {
        s.view.regions.push({ ...s.panel, id: "other" });
      },
      s => {
        s.view.regions.push({ ...s.control, id: "face", kind: "face" });
      },
      s => {
        s.view.regions.push({
          ...s.label,
          id: "overlap",
          rect: { ...s.label.rect, x: 0.941 },
        });
      },
      s => {
        s.project.sourceReviews!.push(s.project.sourceReviews![0]);
      },
      s => {
        s.assets.push(s.asset);
      },
    ];
    for (const change of changes) {
      const state = example();
      change(state);
      expect(state.check(), String(change)).toBeUndefined();
    }
  });

  it("does not mistake an earlier use of the same word for a simultaneous obstruction", () => {
    const { check, label, word, view } = example();
    view.regions.push({ ...label, id: "prior", start: 31, end: 34.1 });
    view.observedText.push({
      ...word,
      id: "prior-word",
      regionId: "prior",
      start: 31,
      end: 34.1,
    });
    expect(check()?.type).toBe("broll");
    view.regions.at(-1)!.end = 34.11;
    expect(check()).toBeUndefined();
  });

  it("keeps anchors, approved edits, mixed operations and user placements ineligible", () => {
    const changes: ((s: ReturnType<typeof example>) => void)[] = [
      s => {
        s.clip.locked = true;
      },
      s => {
        s.clip.hidden = true;
      },
      s => {
        s.clip.speed = 0.8;
      },
      s => {
        s.clip.fit = "cover";
      },
      s => {
        s.clip.visual = normalizeVisual({ scale: 1.2 });
      },
      s => {
        s.clip.inPoint += 1;
      },
      s => {
        s.clip.groupId = "group";
      },
      s => {
        s.asset.width = 700;
      },
      s => {
        s.asset.width = s.asset.height;
      },
      s => {
        s.asset.duration = NaN;
      },
      s => {
        s.asset.parentAssetId = "original";
      },
      s => {
        s.project.lastCommand = "Use the original shot";
      },
      s => {
        s.project.referenceStyleBrief = "Keep the exact order";
      },
      s => {
        s.project.transcript = [
          { id: "captions", start: 0, end: 10, text: "Here" },
        ];
      },
      s => {
        s.project.proposedChanges = [s.style];
      },
      s => {
        s.project.sourceReviews![0].captions = "present";
      },
      s => {
        s.style.parameters!.speed = 0.9;
      },
      s => {
        s.style.parameters!.syncGraphicLabel = "Apply";
      },
      s => {
        s.focus.status = "accepted";
      },
      s => {
        s.focus.reviewedAt = "2026-03-26";
      },
      s => {
        s.graphic.text = "Click here";
      },
    ];
    for (const change of changes) {
      const state = example();
      change(state);
      expect(state.check(), String(change)).toBeUndefined();
    }
    const { project, style, assets } = example();
    expect(demonstrationInset(project, [style], assets, [])).toBeUndefined();
  });
});
