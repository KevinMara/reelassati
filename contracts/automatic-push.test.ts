import { describe, expect, it } from "vitest";
import { settleAutomaticPush } from "./automatic-push";
import { normalizeVisual, visualFrame } from "./clip-visual";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "./autonomous-execution";
import { assertExecutableEditPlan } from "./edit-planning-context";
import { compileDeclaredScaleMotion } from "./edit-effect-evidence";
import { visualRenderFilter } from "../src/lib/visual-rendering";
import type { Asset, EditOperation, EditProject } from "./workspace";

const duration = 28.351;
const project = {
  id: "p",
  duration,
  aspectRatio: "9:16",
  frameRate: 30,
  playhead: 0,
  clips: [
    {
      id: "camera",
      track: "video",
      assetId: "take",
      start: 0,
      inPoint: 0,
      duration,
      outPoint: duration,
      volume: 1,
      locked: false,
      label: "Presenter",
    },
  ],
  transcript: [],
  proposedChanges: [],
  revisions: [],
  qualitySignals: [],
} as unknown as EditProject;
const assets = [
  {
    id: "take",
    name: "Footage",
    kind: "video",
    width: 720,
    height: 1280,
    duration,
    status: "ready",
  },
] as Asset[];
const push = compileDeclaredScaleMotion(
  {
    type: "style",
    id: "hook",
    start: 0,
    end: 4.3,
    label: "Gentle push-in",
    reason: "Emphasize the opening words",
    targetClipIds: ["camera"],
    intensity: "light",
    confidence: 0.9,
    status: "proposed",
    parameters: { scaleMove: { from: 1, to: 1.05 } },
  },
  project.clips
);
const grade: EditOperation = {
  ...push,
  id: "color",
  label: "Full grade",
  end: duration,
  parameters: { contrast: 1.02 },
};
const run = (ops: EditOperation[]) => {
  assertExecutableEditPlan(ops);
  const review = preflightAutonomousPlan(project, ops, assets, undefined, {
    request: "",
  });
  expect(review.omitted).toEqual([]);
  return executeAutonomousPlan(project, review.changes, assets).clips.sort(
    (a, b) => a.start - b.start
  );
};

describe("automatic emphasis within a continuous shot", () => {
  it("preserves the peak and original clock while easing back before untreated footage", () => {
    const original = [grade, push];
    const [before] = run(original);
    expect(visualFrame(before, 128 / 30).scale).toBeGreaterThan(1.049);
    const settled = settleAutomaticPush(project, original, "")!;
    expect(settled[0]).toBe(grade);
    expect(settled[1].id).toBe(push.id);
    expect(settled[1].parameters?.scaleMove).toBeUndefined();
    expect(push.parameters?.scaleMove).toEqual({ from: 1, to: 1.05 });
    expect(settleAutomaticPush(project, settled, "")).toBeUndefined();
    const clips = run(JSON.parse(JSON.stringify(settled)));
    expect(clips).toHaveLength(2);
    const [first, tail] = clips;
    expect(first.contrast).toBe(1.02);
    expect(tail.contrast).toBe(1.02);
    expect(first.outPoint).toBeCloseTo(4.3);
    expect(tail.inPoint).toBeCloseTo(first.outPoint);
    expect(visualFrame(first, 3.1).scale).toBeCloseTo(1.05, 6);
    expect(visualFrame(first, 4.3).scale).toBe(visualFrame(tail, 4.3).scale);
    expect(visualRenderFilter(first, { width: 720, height: 1280 })).toContain(
      "eval=frame"
    );
    for (const rate of [24, 25, 30, 50, 60]) {
      const t = (Math.ceil(rate * 4.3) - 1) / rate;
      expect(Math.abs(visualFrame(first, t).scale - 1)).toBeLessThan(0.0002);
    }
  });

  it("also handles an unnamed scale path and a later start", () => {
    const op = {
      ...push,
      start: 1,
      label: "Enfasi",
      parameters: { visual: push.parameters!.visual },
    };
    const next = settleAutomaticPush(project, [op], "fai tu")!;
    expect(next[0]).toMatchObject({ start: 1, end: 4.3 });
    const clips = run(next);
    expect(clips).toHaveLength(3);
    expect(visualFrame(clips[1], 1).scale).toBe(1);
    expect(visualFrame(clips[1], 4.3).scale).toBe(1);
  });

  it("respects directed edits, saved styles, signed moves and true cut boundaries", () => {
    for (const request of [undefined, "hold the closer framing", "solo zoom"]) {
      expect(settleAutomaticPush(project, [push], request)).toBeUndefined();
    }
    expect(
      settleAutomaticPush(
        { ...project, editStyleTemplate: {} as never },
        [push],
        ""
      )
    ).toBeUndefined();
    for (const patch of [
      { end: duration },
      { end: 0.2 },
      { label: "Snap zoom" },
      { provenance: {} as never },
      { status: "accepted" as const },
    ])
      expect(
        settleAutomaticPush(
          project,
          [{ ...push, ...patch } as EditOperation],
          ""
        )
      ).toBeUndefined();
    const cut = {
      ...project,
      clips: [{ ...project.clips[0], duration: 4.3, outPoint: 4.3 }],
    };
    expect(settleAutomaticPush(cut, [push], "")).toBeUndefined();
    expect(
      settleAutomaticPush(project, [push, { ...grade, type: "trim" }], "")
    ).toBeUndefined();
  });

  it("leaves an existing camera path, hold, pan or conflicting pose alone", () => {
    const visual = normalizeVisual(push.parameters?.visual);
    const camera = { ...project.clips[0], visual };
    expect(
      settleAutomaticPush({ ...project, clips: [camera] }, [push], "")
    ).toBeUndefined();
    const [a, b] = visual.keyframes;
    for (const keys of [
      [a, { ...b, x: 1 }],
      [{ ...a, easing: "hold" }, b],
      [a, { ...b, at: 0.7 }, b],
    ]) {
      const op = {
        ...push,
        parameters: { visual: normalizeVisual({ keyframes: keys }) },
      };
      expect(settleAutomaticPush(project, [op], "")).toBeUndefined();
    }
    expect(
      settleAutomaticPush(
        project,
        [push, { ...grade, parameters: { visual } }],
        ""
      )
    ).toBeUndefined();
  });
});
