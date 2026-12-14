import { expect, it } from "vitest";
import { auditAutomatedEdit } from "./automated-edit-audit";
import type { Asset, EditProject, TimelineClip } from "./workspace";

const assets = [
  { id: "p", kind: "video" },
  { id: "s", kind: "audio" },
] as Asset[];
function picture(id: string, start: number, duration: number) {
  return {
    id,
    label: id,
    assetId: "p",
    track: "video",
    start,
    duration,
    inPoint: 0,
    outPoint: duration,
  } as TimelineClip;
}
function timeline(...clips: TimelineClip[]) {
  return { clips, duration: 5, frameRate: 30 } as EditProject;
}
const original = timeline(picture("source", 0, 5));
const split = [picture("a", 0, 2), picture("b", 2.5, 2.5)];
const broken = timeline(...split, {
  ...picture("music", 0, 5),
  assetId: "s",
  track: "audio",
});
function errors(after: EditProject, before = original) {
  const issues: string[] = [];
  auditAutomatedEdit(
    before,
    after,
    assets,
    reason => issues.push(reason),
    [],
    true
  );
  return issues;
}
it("rejects a hole in a continuous automatic edit even with sound or a hidden cutaway", () => {
  expect(errors(broken)).toEqual(["audit_picture_gap"]);
  expect(
    errors(timeline(...split, { ...picture("alt", 1, 3), hidden: true }))
  ).toEqual(["audit_picture_gap"]);
  expect(errors(timeline(...split, picture("alt", 1, 3)))).toEqual([]);
});
it("respects manual instructions, existing gaps, contiguous trims and frame rounding", () => {
  expect(auditAutomatedEdit(original, broken, assets)).toEqual([]);
  expect(errors(broken, broken)).toEqual([]);
  expect(errors(timeline(split[0], picture("b", 2, 3)))).toEqual([]);
  const rounded = timeline(split[0], picture("b", 2.02, 2.98));
  expect(errors(rounded)).toEqual([]);
  expect(errors({ ...rounded, frameRate: 60 })).toEqual(["audit_picture_gap"]);
});
