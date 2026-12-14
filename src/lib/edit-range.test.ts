import { it, expect } from "vitest";
import { applyEditOperation } from "./edit-timeline";
import type { EditOperation, EditProject } from "@contracts/workspace";
const project = {
  duration: 12,
  clips: [
    {
      id: "clip",
      start: 0,
      duration: 10,
      inPoint: 20,
      outPoint: 40,
      speed: 2,
      volume: 1,
      locked: false,
    },
  ],
  transcript: [],
  proposedChanges: [],
} as unknown as EditProject;
const operation = {
  id: "adjust",
  type: "audio",
  start: 3,
  end: 5,
  targetClipIds: ["clip"],
  parameters: { volume: 0.2 },
} as EditOperation;
it("isolates a local audio change and retains exact source offsets", () => {
  const next = applyEditOperation(project, operation);
  expect(
    next.clips.map(c => [c.start, c.duration, c.inPoint, c.outPoint, c.volume])
  ).toEqual([
    [0, 3, 20, 26, 1],
    [3, 2, 26, 30, 0.2],
    [5, 5, 30, 40, 1],
  ]);
  expect(next.duration).toBe(12);
  expect(project.clips).toHaveLength(1);
});
it("does not adjust an unrelated interval", () => {
  const original = structuredClone(project);
  // An empty adjustment must not be reported or billed as a successful edit.
  expect(() =>
    applyEditOperation(project, { ...operation, start: 11, end: 12 })
  ).toThrow("No changes made");
  expect(project).toStrictEqual(original);
});
it("grades only seconds seven through ten and keeps adjacent material and audio unchanged", () => {
  const before = {
    ...project,
    clips: [
      {
        ...project.clips[0],
        track: "video" as const,
        assetId: "raw",
        duration: 12,
        outPoint: 44,
      },
      { ...project.clips[0], track: "audio" as const, assetId: "mic", id: "a" },
    ],
  };
  const next = applyEditOperation(before, {
    ...operation,
    type: "style",
    start: 7,
    end: 10,
    parameters: { exposure: 0.25 },
  });
  expect(
    next.clips
      .filter(c => c.track === "video")
      .map(c => [
        c.start,
        c.duration,
        c.inPoint,
        c.outPoint,
        c.exposure,
        c.volume,
      ])
  ).toEqual([
    [0, 7, 20, 34, undefined, 1],
    [7, 3, 34, 40, 0.25, 1],
    [10, 2, 40, 44, undefined, 1],
  ]);
  // Absent optional group and link keys serialize identically to undefined.
  const saved = JSON.parse(JSON.stringify(next)) as EditProject;
  expect(saved.clips.find(c => c.id === "a")).toStrictEqual(before.clips[1]);
  expect(next.duration).toBe(before.duration);
});
it("preserves locked clips", () => {
  expect(() =>
    applyEditOperation(
      { ...project, clips: project.clips.map(c => ({ ...c, locked: true })) },
      operation
    )
  ).toThrow("unlocked");
});
