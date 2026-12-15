import { expect, it } from "vitest";
import type { Asset, EditProject, EditOperation } from "./workspace";
import { edgeRelease, edgeWindow, easeEdgePush } from "./edge-passage";
import { normalizeVisual, visualPose } from "./clip-visual";
import { encodeEditRequest } from "./planning-footage";

const project: EditProject = {
  id: "p",
  title: "Moving subject",
  status: "editing",
  template: "blank",
  platform: "instagram",
  aspectRatio: "16:9",
  duration: 16,
  createdAt: "",
  updatedAt: "",
  playhead: 0,
  proposedChanges: [],
  revisions: [],
  qualitySignals: [],
  transcript: [],
  clips: [
    {
      id: "clip",
      assetId: "a",
      label: "shot",
      color: "#222",
      track: "video",
      start: 0,
      duration: 16,
      inPoint: 0,
      outPoint: 16,
      locked: false,
    },
  ],
};
const asset = { id: "a", kind: "video", status: "ready", width: 1920, height: 1080, duration: 16 } as Asset;
const samples = Array.from({ length: 16 }, (_, i) => {
  const range = [
    [0.44, 0.82, 0.055],
    [0.31, 0.79, 0.07],
    [0.13, 0.72, 0.1],
    [0.05, 0.63, 0.11],
    [0.01, 0.4, 0.09],
  ][i - 9];
  return {
    clipId: "clip",
    sourceTime: i + 0.5,
    url: "data:image/jpeg;base64,/9j/AA",
    ...(range
      ? {
          box: { left: range[0], right: range[1], mass: range[2], top: 0.34, bottom: 0.71, band: 2 },
        }
      : {}),
  };
});
const packet = [{ assetId: "a", input: "stills" as const, times: samples.map(s => s.sourceTime) }];
const seen = edgeWindow(samples)!;
const keys = [1, 1.1].map((scale, at) => ({
  scale,
  at,
  x: 0,
  y: 0,
  rotation: 0,
  opacity: 1,
  easing: "linear" as const,
}));
const push: EditOperation = {
  id: "zoom",
  label: "Slow push-in",
  reason: "Follow the foreground approach",
  type: "style",
  status: "proposed",
  targetClipIds: ["clip"],
  start: 0,
  end: 16,
  confidence: 0.85,
  intensity: "light",
  parameters: { scaleMove: { from: 1, to: 1.1 }, visual: { keyframes: keys } },
};
const score: EditOperation = {
  ...push,
  type: "sound",
  parameters: { assetId: "catalog:score", volume: 0.32 },
};
const grade: EditOperation = { ...push, id: "grade", parameters: { temperature: 0.04 } };
const plan = [grade, push, score];
const release = edgeRelease(project, [asset], packet, seen)!;

it("binds a continuing approach to consecutive accepted timestamps of one unmodified same-aspect shot", () => {
  expect(release).toBe(10.5);
  for (const wrong of [
    undefined,
    [],
    [null, ...seen.slice(1)],
    seen.slice(0, 4),
    seen.map((p, i) => (i === 1 ? { ...p, sourceTime: 10.45 } : p)),
    seen.map((p, i) => (i === 3 ? { ...p, box: { ...p.box, band: 4 } } : p)),
    seen.map((p, i) => (i === 1 ? { ...p, box: { ...p.box, left: NaN } } : p)),
  ])
    expect(edgeRelease(project, [asset], packet, wrong)).toBeUndefined();
  expect(edgeRelease(project, [asset], [{ ...packet[0], input: "original" }], seen)).toBeUndefined();
  expect(edgeRelease(project, [{ ...asset, width: 1080, height: 1920 }], packet, seen)).toBeUndefined();
  for (const patch of [
    { locked: true },
    { hidden: true },
    { visual: normalizeVisual({ scale: 1.1 }) },
    { speed: 2 },
    { inPoint: 2 },
    { linkId: "x" },
  ])
    expect(
      edgeRelease({ ...project, clips: [{ ...project.clips[0], ...patch }] }, [asset], packet, seen)
    ).toBeUndefined();
  for (const patch of [
    { referenceStyleBrief: "Finish tight" },
    { proposedChanges: [push] },
    { clips: [...project.clips, ...project.clips] },
  ])
    expect(edgeRelease({ ...project, ...patch }, [asset], packet, seen)).toBeUndefined();
});
it("never spends a required picture slot or the last packet bytes on a motion hint", () => {
  const plain = samples.map(({ clipId, sourceTime, url }) => ({ clipId, sourceTime, url }));
  const request = {
    sourceStills: samples,
    speechRestarts: [1],
    answerHold: [2],
    contactPeaks: [3],
    padding: "",
  };
  const encoded = JSON.parse(encodeEditRequest(request, "id"));
  expect(encoded.edgePassage).toEqual(seen);
  expect(encoded.sourceStills).toEqual(plain);
  const base = { ...request, sourceStills: plain };
  const padding = "x".repeat(1_999_994 - encodeEditRequest(base, "id").length);
  expect(encodeEditRequest({ ...request, padding }, "id")).toBe(
    encodeEditRequest({ ...base, padding }, "id")
  );
  expect(
    JSON.parse(
      encodeEditRequest(
        { ...request, sourceStills: samples.map((s, i) => (i ? s : { ...s, clipId: "other" })) },
        "id"
      )
    ).edgePassage
  ).toBeUndefined();
});
it("keeps a smaller continuous move, reaches the original framing before the edge and preserves score and grade", () => {
  const next = easeEdgePush(project, plan, "do your best", release)!;
  expect(next[0]).toBe(grade);
  expect(next[2]).toBe(score);
  expect(next[1].parameters?.scaleMove).toBeUndefined();
  const before = normalizeVisual(push.parameters?.visual);
  const after = normalizeVisual(next[1].parameters?.visual);
  expect(visualPose(after, 0.32).scale).toBeGreaterThan(1.015);
  let previous = 1;
  for (let f = 0; f <= 480; f++) {
    const k = visualPose(after, f / 480).scale;
    expect(k).toBeGreaterThanOrEqual(1);
    expect(k).toBeLessThanOrEqual(visualPose(before, f / 480).scale + 1e-8);
    expect(Math.abs(k - previous)).toBeLessThanOrEqual(0.1 / 480 + 1e-8);
    if (f >= release * 30) expect(k).toBe(1);
    previous = k;
  }
  expect(easeEdgePush(project, next, "", release)).toBeUndefined();
});
it("leaves intentional, signed, multiple, subtle, displaced and competing moves alone", () => {
  for (const intent of [
    "Hold the tighter finish",
    "Punch in",
    "Solo colore",
    "Center the subject",
    undefined,
  ])
    expect(easeEdgePush(project, plan, intent, release)).toBeUndefined();
  for (const patch of [
    { label: "Deliberate close-up" },
    { reviewedAt: "today" },
    { status: "accepted" as const },
    { end: 14 },
    { start: 0.1 },
    { targetClipIds: ["other"] },
  ])
    expect(easeEdgePush(project, [{ ...push, ...patch }], "", release)).toBeUndefined();
  for (const changed of [
    { ...push.parameters, fit: "cover" as const },
    { ...push.parameters, visual: { keyframes: keys.map(k => ({ ...k, x: 12 })) } },
    { ...push.parameters, visual: { keyframes: keys.map(k => ({ ...k, easing: "hold" as const })) } },
    { scaleMove: { from: 1, to: 1.02 }, visual: { keyframes: [keys[0], { ...keys[1], scale: 1.02 }] } },
  ])
    expect(easeEdgePush(project, [{ ...push, parameters: changed }], "", release)).toBeUndefined();
  for (const type of ["graphic", "silence", "trim", "broll", "style"] as const)
    expect(easeEdgePush(project, [...plan, { ...push, type }], "", release)).toBeUndefined();
});
