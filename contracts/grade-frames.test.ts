import { describe, expect, it } from "vitest";
import { automaticPlanningEffort } from "./edit-model";
import { gradePictures, needsGradeFrames } from "./grade-frames";
import { MAX_AI_MEDIA_BYTES } from "./uploads";
import type { TimelineClip, EditProject, Asset } from "./workspace";

const shot = {
  id: "one",
  track: "video",
  assetId: "a",
  start: 0,
  duration: 20,
  inPoint: 1,
  outPoint: 21,
} as TimelineClip;
const edit = {
  clips: [shot],
  duration: 20,
  transcript: [],
  trackSettings: [],
} as unknown as EditProject;
const fresh = {
  id: "a",
  size: MAX_AI_MEDIA_BYTES,
  status: "ready",
  kind: "video",
} as Asset;
const range = { start: 5, end: 20 };
describe("a narrowly scoped color pass", () => {
  it("uses the routine effort only on a short isolated untreated shot in the new route", () => {
    const options = { specialist: true, grade: { range, targets: ["one"] } };
    expect(automaticPlanningEffort(edit, options)).toBe("balanced");
    for (const flags of [
      { specialist: false },
      { retry: true },
      { grade: undefined },
      { grade: null },
      { grade: { range, targets: ["one", "two"] } },
      { grade: { range: { start: 4.999, end: 20 }, targets: ["one"] } },
      { grade: { range: { start: 6, end: 20.01 }, targets: ["one"] } },
    ])
      expect(automaticPlanningEffort(edit, { ...options, ...flags })).toBe(
        "max"
      );
    for (const flags of [
      { locked: true },
      { hidden: true },
      { speed: 2 },
      { contrast: 1.04 },
      { saturation: 0.9 },
      { exposure: 0.1 },
      { groupId: "one" },
      { linkId: "mic" },
      { id: "two" },
      { assetId: undefined },
      { visual: { fit: "cover" } },
      { track: "audio" },
      { colorLut: "c" },
    ])
      expect(
        automaticPlanningEffort(
          { ...edit, clips: [{ ...shot, ...flags } as TimelineClip] },
          options
        )
      ).toBe("max");
    for (const key of [
      "analyzerOptimization",
      "editStyleTemplate",
      "referenceStyleBrief",
    ])
      expect(
        automaticPlanningEffort({ ...edit, [key]: { id: "saved" } }, options)
      ).toBe("max");
  });
  it("counts unique originals once and ignores audio, hidden takes, outside clips and unavailable records", () => {
    const project = {
      ...edit,
      duration: 40,
      clips: [
        shot,
        { ...shot, id: "two", start: 20 },
        { ...shot, id: "out", start: 39, assetId: "b" },
        { ...shot, id: "hidden", hidden: true, assetId: "b" },
        { ...shot, id: "mic", track: "audio" as const, assetId: "b" },
      ],
    };
    const assets = [fresh, { ...fresh, id: "b" }],
      span = { start: 5, end: 39 };
    expect(needsGradeFrames(project, span, assets)).toBe(false);
    expect(
      needsGradeFrames(project, span, [{ ...fresh, size: fresh.size + 1 }])
    ).toBe(true);
    expect(needsGradeFrames(project, span, [])).toBe(false);
    expect(needsGradeFrames(project, span, [{ ...fresh, size: 0 }])).toBe(
      false
    );
    expect(
      needsGradeFrames(
        {
          ...edit,
          clips: Array.from({ length: 5 }, (_, i) => ({
            ...shot,
            id: String(i),
            assetId: String(i),
          })),
        },
        span,
        Array.from({ length: 5 }, (_, i) => ({
          ...fresh,
          id: String(i),
          size: 1024,
        }))
      )
    ).toBe(true);
  });
  it("remaps each visit by speed, retains absolute placement clocks and never edits the saved document", () => {
    const project = {
      ...edit,
      clips: [
        { ...shot, speed: 1.25, duration: 8, inPoint: 4, outPoint: 14 },
        {
          ...shot,
          id: "second",
          start: 8,
          duration: 10,
          speed: 0.5,
          inPoint: 1,
          outPoint: 6,
        },
        { ...shot, id: "outside", start: 14 },
        { ...shot, id: "mic", track: "audio" as const },
      ],
    };
    const before = structuredClone(project);
    expect(gradePictures(project, { start: 5, end: 14 }).clips).toMatchObject([
      { id: "one", start: 5, duration: 3, inPoint: 10.25, outPoint: 14 },
      { id: "second", start: 8, duration: 6, inPoint: 1, outPoint: 4 },
    ]);
    expect(project).toEqual(before);
  });
});
