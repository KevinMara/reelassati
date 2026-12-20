import { expect, it } from "vitest";
import type { Asset, EditOperation } from "./workspace";
import { projectFromEditBlueprint } from "./edit-template-blueprint";
import { normalizeVisual } from "./clip-visual";
import type { SourceEvidence } from "./edit-decision-evidence";
import { creativeDirection } from "./creative-direction";
import { assertExecutableEditPlan, buildEditPlanningContext } from "./edit-planning-context";
import { assertPlannedAutonomousComposition } from "./autonomous-operation-order";
import { executeAutonomousPlan, preflightAutonomousPlan } from "./autonomous-execution";

function scene() {
  const asset = {
    id: "source", status: "ready", kind: "video", duration: 30, width: 1920, height: 1080,
  } as Asset;
  const project = projectFromEditBlueprint({
    version: 1, aspectRatio: "9:16", duration: 10,
    clips: [{
      id: "take", assetId: asset.id, label: "Shot", track: "video", fit: "contain",
      start: 0, duration: 10, inPoint: 8, outPoint: 18, locked: false, color: "#345678",
    }],
    transcript: [
      { id: "a", sourceClipId: "take", start: 1, end: 3, text: "One thought." },
      { id: "b", sourceClipId: "take", start: 7, end: 9, text: "And the ending." },
    ],
  }, "short", "Test");
  const packet: SourceEvidence[] = [{ assetId: asset.id, input: "original" }];
  return { project, asset, packet };
}

function direction({ project, asset, packet }: ReturnType<typeof scene>) {
  const context = buildEditPlanningContext(project, [asset], [], [], {}, [], undefined, true);
  return creativeDirection(project, undefined, context.speechEvidence, [], undefined, undefined,
    false, { assets: [asset], packet });
}

it("compares steady phone framing only as a conditional, evidence-limited choice", () => {
  const source = scene(), before = structuredClone(source);
  const original = direction({ ...source, packet: [] });
  const result = direction(source);
  const { phoneFraming, ...rest } = result.continuity;
  expect(phoneFraming).toMatchObject({ clipId: "take", fittedHeightPercent: 31.6 });
  expect(phoneFraming?.compare).toMatch(/steady/i);
  expect(phoneFraming?.compare).toMatch(/hands/i);
  expect(phoneFraming?.compare).toMatch(/caption/i);
  expect(phoneFraming?.compare).toContain("tallest wrapped caption");
  expect(phoneFraming?.compare).toContain("only when caption changes are allowed");
  expect(phoneFraming?.compare).toContain("preserve the captions and widen");
  expect(phoneFraming?.compare).toMatch(/uncertain/i);
  expect({ ...result, continuity: rest }).toEqual(original);
  expect(source).toEqual(before);
  source.asset.width = 1440;
  expect(direction(source).continuity.phoneFraming?.fittedHeightPercent).toBe(42.2);
  source.project.revisions.push({
    id: "history", label: "Edit", clips: [], transcript: [], createdAt: "",
  });
  expect(direction(source).continuity).not.toHaveProperty("phoneFraming");
  delete source.project.clips[0].fit;
  expect(direction(source).continuity.phoneFraming?.fittedHeightPercent).toBe(42.2);
});

it("never infers clearance from filenames, stills, speech alone or user-made layouts", () => {
  const omit = (edit: (source: ReturnType<typeof scene>) => void) => {
    const source = scene();
    edit(source);
    expect(direction(source).continuity).not.toHaveProperty("phoneFraming");
  };
  omit(({ packet }) => { packet[0].input = "stills"; packet[0].times = [8, 12, 17]; });
  omit(({ packet }) => { packet[0].input = "indirect"; });
  omit(({ packet }) => { packet[0].assetId = "other"; });
  omit(({ asset }) => { asset.height = 0; });
  omit(({ asset }) => { asset.width = 1080; });
  omit(({ asset }) => { asset.duration = 17; });
  omit(({ asset }) => { asset.parentAssetId = "previous"; });
  omit(({ project }) => { project.aspectRatio = "16:9"; });
  omit(({ project }) => { project.referenceStyleBrief = "Keep this framing"; });
  omit(({ project }) => { project.clips[0].fit = "cover"; });
  omit(({ project }) => { project.clips[0].locked = true; });
  omit(({ project }) => { project.clips[0].hidden = true; });
  omit(({ project }) => { project.clips[0].visualStart = 0; });
  omit(({ project }) => { project.clips[0].visual = normalizeVisual({ x: 2 }); });
  omit(({ project }) => { project.clips[0].exposure = 0.1; });
  omit(({ project }) => { project.clips.push({ ...project.clips[0], id: "second" }); });
  omit(({ project }) => { project.clips[0].label = "Wide interview"; project.transcript = []; });
  omit(({ project }) => { project.transcript[0].speaker = "A"; project.transcript[1].speaker = "B"; });
});

it.each([false, true])("supports a static style on the source clock, with a ripple cut = %s", cut => {
  const { project, asset } = scene();
  // Synthetic transform for exercising the executor. The planner supplies no coordinates.
  const style: EditOperation = {
    id: "frame", type: "style", label: "Framing", reason: "Test a fixed composition.",
    start: 0, end: 10, targetClipIds: ["take"], intensity: "balanced",
    confidence: 1, status: "proposed", parameters: { fit: "contain", visual: { x: 6, y: -3, scale: 1.2 } },
  };
  const ops: EditOperation[] = [style];
  if (cut) ops.push({ ...style, id: "gap", type: "silence", start: 4, end: 6, parameters: {} });
  assertExecutableEditPlan(ops);
  assertPlannedAutonomousComposition(project, ops);
  const accepted = preflightAutonomousPlan(project, ops, [asset], undefined, { request: "" }, [], true);
  expect(accepted.changes.map(op => op.id)).toEqual(ops.map(op => op.id));
  const result = executeAutonomousPlan(project, accepted.changes, [asset]);
  expect(result.clips.map(c => [c.inPoint, c.outPoint])).toEqual(cut ? [[8, 12], [14, 18]] : [[8, 18]]);
  for (const clip of result.clips)
    expect(clip).toMatchObject({ fit: "contain", visual: { x: 6, y: -3, scale: 1.2, keyframes: [] } });
  expect(result.transcript.map(c => c.start)).toEqual(cut ? [1, 5] : [1, 7]);
});
