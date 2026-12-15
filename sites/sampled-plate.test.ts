import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import type { EditOperation, EditProject } from "../contracts/workspace";
import {
  alignPlateSound,
  matchPlateSound,
  sampledPlate,
} from "./sampled-plate";

const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const hash = async (s: string) => digest(s);
const source = {
  clipId: "result",
  sourceTime: 2.5,
  before: 2.458333,
  held: 2.625,
  tokenHash: digest("DONE"),
};
const project: EditProject = {
  id: "p",
  title: "Status",
  template: "blank",
  status: "editing",
  platform: "instagram",
  aspectRatio: "16:9",
  playhead: 0,
  createdAt: "",
  updatedAt: "",
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
  duration: 14,
  transcript: [],
  clips: Array.from({ length: 5 }, (_, i) => ({
    id: i === 4 ? "result" : String(i),
    assetId: "a" + i,
    label: "Shot",
    color: "#999",
    locked: false,
    start: i * 2.5,
    duration: i === 4 ? 4 : 2.5,
    track: "video",
    inPoint: 0,
    outPoint: i === 4 ? 4 : 2.5,
    speed: 1,
  })),
};
const evidence = {
  assetId: "a4",
  input: "stills" as const,
  times: [0.04, 1, 1.96, 2.5, 3.83],
};
const receipt = [{ clipIndex: 4, sourceStart: 0, sourceEnd: 4 }];
const observed = sampledPlate(project, source, [evidence], receipt)!;
const bed = {
  id: "bed",
  status: "proposed",
  type: "sound",
  label: "Music",
  reason: "Steady background",
  start: 0,
  end: 14,
  targetClipIds: project.clips.map(c => c.id),
  parameters: { assetId: "catalog:subtle-bass", volume: 0.18, fadeOut: 0.75 },
} as EditOperation;
const push = {
  id: "push",
  status: "proposed",
  type: "style",
  start: 10,
  end: 14,
  label: "Gentle move",
  reason: "Frame the action",
  targetClipIds: ["result"],
  parameters: { scaleMove: { from: 1, to: 1.05 } },
} as EditOperation;
const effect = {
  id: "fx",
  status: "proposed",
  type: "sound",
  label: "DONE badge",
  reason:
    "The measured peak lands on the DONE badge's first appearance around 12.3s.",
  start: 11.74,
  end: 12.65,
  targetClipIds: ["result"],
  parameters: {
    assetId: "catalog:zen-achievement",
    volume: 0.22,
    fadeIn: 0,
    fadeOut: 0,
  },
} as EditOperation;
const raw = [bed, push, effect].map(c => ({ ...c, status: undefined }));
const actual = [bed, push, effect];

it("requires one visible occurrence with the same accepted timestamp and registered source silence", () => {
  expect(observed.at).toBe(12.5);
  for (const partial of [
    { held: 2.52 },
    { held: 4 },
    { clipId: "other" },
    { before: 2.35 },
    { before: "2.46" },
    { tokenHash: "DONE" },
    { sourceTime: NaN },
  ])
    expect(
      sampledPlate(project, { ...source, ...partial }, [evidence], receipt)
    ).toBeUndefined();
  for (const times of [
    [0.04, 1, 1.96, 2.875, 3.83],
    [0.04, 1, 1.96, 2.5],
    [0.04, 1, 2.5, 2.5, 3.83],
  ])
    expect(
      sampledPlate(project, source, [{ ...evidence, times }], receipt)
    ).toBeUndefined();
  expect(sampledPlate(project, source, [evidence], [])).toBeUndefined();
  expect(
    sampledPlate(project, source, [{ ...evidence, input: "original" }], receipt)
  ).toBeUndefined();
  for (const patch of [
    { locked: true },
    { hidden: true },
    { speed: 2 },
    { inPoint: 1 },
    { start: 9 },
  ])
    expect(
      sampledPlate(
        {
          ...project,
          clips: project.clips.map(c =>
            c.id === "result" ? { ...c, ...patch } : c
          ),
        },
        source,
        [evidence],
        receipt
      )
    ).toBeUndefined();
});
it("binds only the independently named status and the declared anchor before signing", async () => {
  const peak = await matchPlateSound(observed, raw, hash);
  const moved = alignPlateSound(project, actual, raw, peak!);
  expect(moved).toEqual([
    bed,
    push,
    {
      ...effect,
      start: 11.940542,
      end: 12.850542,
      reason: effect.reason.replace("around 12.3s", "at 12.5s"),
    },
  ]);
  const start = [
    raw[0],
    raw[1],
    { ...raw[2], reason: "Confirm DONE once it appears.", plateAlign: "start" },
  ];
  const attack = await matchPlateSound(observed, start, hash);
  expect(alignPlateSound(project, actual, start, attack!)[2]).toMatchObject({
    start: 12.5,
    end: 13.41,
  });
  expect(alignPlateSound(project, actual, structuredClone(raw), peak!)).toBe(
    actual
  );
  for (const conflict of [
    { label: "READY" },
    { reason: "The measured peak follows after the first appearance of DONE." },
    { reason: "Align the peak with DONE.", plateAlign: "start" },
    { targetClipIds: ["1"] },
    { plateAlign: "start" },
    { plateAlign: "later" },
    { reason: "DONE is shown." },
    { reason: "Do not change the measured peak on DONE first appearance." },
    { reason: "The measured peak hits DONE or WAIT at first appearance." },
    { cue: { align: "start" } },
    { cue: { wordIndex: 7 } },
    { cue: { speechId: "x" } },
    { cue: { sceneId: "x", align: "peak" } },
    { status: "accepted" },
    { provenance: {} },
    { parameters: { ...effect.parameters, sourceIn: 0.1 } },
  ])
    expect(
      await matchPlateSound(
        observed,
        [raw[0], raw[1], { ...raw[2], ...conflict }],
        hash
      )
    ).toBeUndefined();
});
it("keeps a named hit on the picture through a grade and the measured preceding ripple only", async () => {
  const grade = { ...bed, id: "color", type: "style", parameters: { contrast: 1.04 } } as EditOperation;
  const cut = { ...bed, id: "hold", type: "silence", start: 7.6, end: 10,
    targetClipIds: ["3"], parameters: {} } as EditOperation;
  const rows = [...raw, grade, cut];
  const match = (await matchPlateSound(observed, rows, hash))!;
  const ops = [...actual, grade, cut];
  expect(alignPlateSound(project, ops, rows, match)).toBe(ops);
  const aligned = alignPlateSound(project, ops, rows, match, cut);
  expect(aligned[2].start).toBe(11.940542);
  expect(aligned.filter(c => c.id !== "fx")).toEqual([bed, push, grade, cut]);
  for (const patch of [{ end: 9.9 }, { start: 7.4 }, { targetClipIds: ["1"] }])
    expect(alignPlateSound(project, ops, rows, match, { ...cut, ...patch })).toBe(ops);
  const crop = [...actual, { ...grade, parameters: { scale: 1.1 } }, cut];
  expect(alignPlateSound(project, crop, rows, match, cut)).toBe(crop);
});
it("preserves competing sounds, fades through the hit, signed work and other timeline decisions", async () => {
  const match = (await matchPlateSound(observed, raw, hash))!;
  for (const c of [
    { ...effect, status: "accepted" as const },
    { ...effect, reviewedAt: "today" },
    { ...effect, provenance: {} },
    { ...effect, end: 12 },
    { ...effect, start: 11, end: 11.91 },
    { ...effect, parameters: { ...effect.parameters, fadeIn: 0.25 } },
    {
      ...effect,
      parameters: { ...effect.parameters, syncGraphicLabel: "DONE" },
    },
  ]) {
    const ops = [bed, push, c] as EditOperation[];
    expect(alignPlateSound(project, ops, raw, match)).toBe(ops);
  }
  for (const first of [
    { ...bed, type: "trim" as const },
    { ...bed, end: 13 },
    { ...bed, parameters: { ...bed.parameters, fadeOut: 1.6 } },
    { ...bed, parameters: { ...bed.parameters, volume: 0.8 } },
    { ...bed, parameters: { ...bed.parameters, assetId: "shared:unknown" } },
    { ...bed, parameters: { ...bed.parameters, assetId: "catalog:zen-check" } },
  ]) {
    const ops = [first, push, effect];
    expect(alignPlateSound(project, ops, raw, match)).toBe(ops);
  }
});
