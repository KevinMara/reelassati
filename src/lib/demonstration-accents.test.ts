import { describe, expect, it } from "vitest";
import type { EditOperation, EditProject } from "@contracts/workspace";
import {
  demonstrationChanges,
  alignDemonstrationAccents,
} from "@contracts/demonstration-accents";
import { confirmedChange, replacementEdge } from "./measure-label-changes";

const align = (
  ops: EditOperation[],
  project: EditProject,
  evidence: unknown,
  raw: unknown
) => alignDemonstrationAccents(ops, project, evidence, raw, "");

function setup() {
  const box = { x: 0.1, y: 0.3, width: 0.5, height: 0.6 };
  const observations = ["Alpha", "Beta"].map((text, i) => ({
    id: "label" + i,
    regionId: "region" + i,
    text,
    confidence: 0.9,
    start: 2 + i * 2,
    end: 4 + i * 2,
  }));
  const regions = observations.map(t => ({
    id: t.regionId,
    start: t.start,
    end: t.end,
    kind: "demonstration" as const,
    confidence: 0.95,
    rect: { ...box },
  }));
  const evidence = {
    version: 1,
    sourceDuration: 7,
    coverage: "complete",
    reviewedRanges: [{ start: 0, end: 7 }],
    regions,
    observedText: observations,
  };
  const project = {
    duration: 7,
    clips: [
      {
        id: "main",
        assetId: "a",
        track: "video",
        inPoint: 0,
        outPoint: 7,
        start: 0,
        duration: 7,
        locked: false,
      },
    ],
    sourceReviews: [{ assetId: "a", visualProtection: evidence }],
  } as unknown as EditProject;
  const ops: EditOperation[] = observations.map((t, i) => {
    const start = t.start + (i ? 0.39 : 0);
    return {
      id: t.id,
      type: "sound",
      label: "Segnale «" + t.text + "»",
      reason: "Cambio",
      targetClipIds: ["main"],
      status: "proposed",
      intensity: "light",
      confidence: 0.9,
      parameters: { assetId: "catalog:zen-collapse", volume: 0.22 },
      start,
      end: start + 0.311,
    };
  });
  const point = { clipId: "main", textId: "label1", sourceTime: 4.04 };
  return { evidence, ops, project, point };
}

describe("measured replacement accents", () => {
  it("uses the attack at the observed cut, preserving its natural peak and length", () => {
    const { project, ops, point } = setup();
    expect(demonstrationChanges(project)).toHaveLength(1);
    const result = align(ops, project, [point], ops);
    expect(result[0]).toBe(ops[0]);
    expect(result[1]).toEqual({ ...ops[1], start: 4.04, end: 4.351 });
    expect(ops[1].start).toBe(4.39);
  });

  it("leaves missing, repeated, stale, uncertain or overlapping observations alone", () => {
    const { project, ops, point, evidence } = setup();
    for (const sample of [
      null,
      [],
      [point, point],
      [{ ...point, clipId: "other" }],
      [{ ...point, textId: "missing" }],
      [{ ...point, sourceTime: NaN }],
      [{ ...point, sourceTime: 3.71 }],
    ])
      expect(align(ops, project, sample, ops)[1]).toBe(ops[1]);
    for (const change of [
      { coverage: "partial" },
      { reviewedRanges: [] },
      { sourceDuration: 6.5 },
      { observedText: evidence.observedText.slice(1) },
      {
        observedText: [
          evidence.observedText[0],
          { ...evidence.observedText[1], confidence: 0.65 },
        ],
      },
      {
        observedText: [
          evidence.observedText[0],
          { ...evidence.observedText[1], text: "Alpha" },
        ],
      },
      {
        regions: [...evidence.regions, { ...evidence.regions[1], id: "other" }],
      },
      {
        regions: [
          evidence.regions[0],
          {
            ...evidence.regions[1],
            rect: { ...evidence.regions[1].rect, x: 0.3 },
          },
        ],
      },
    ]) {
      const bad = structuredClone(project);
      Object.assign(bad.sourceReviews![0].visualProtection!, change);
      expect(align(ops, bad, [point], ops)[1]).toBe(ops[1]);
    }
  });

  it("does not retime existing, manual, linked, cut, locked or layered edits", () => {
    const { project, ops, point } = setup();
    for (const request of [undefined, null, "automatic", "Chime at 4.39 s"])
      expect(
        alignDemonstrationAccents(ops, project, [point], ops, request)
      ).toBe(ops);
    for (const override of [
      { locked: true },
      { hidden: true },
      { muted: true },
      { groupId: "pair" },
      { linkId: "pair" },
      { inPoint: 1 },
      { start: 1 },
      { speed: 0.75 },
    ]) {
      const clips = [{ ...project.clips[0], ...override }];
      expect(align(ops, { ...project, clips }, [point], ops)[1]).toBe(ops[1]);
    }
    for (const override of [
      { proposedChanges: ops },
      { referenceStyleBrief: "Use my style" },
      { clips: [...project.clips, ...project.clips] },
    ])
      expect(align(ops, { ...project, ...override }, [point], ops)[1]).toBe(
        ops[1]
      );
    for (const parameters of [
      { syncGraphicLabel: "label" },
      { syncGraphicSourceTime: 0 },
      { sourceIn: 0 },
      { fadeIn: 0.1 },
      { assetId: "uploaded" },
    ]) {
      const pair = [
        ops[0],
        { ...ops[1], parameters: { ...ops[1].parameters, ...parameters } },
      ];
      expect(align(pair, project, [point], pair)[1]).toBe(pair[1]);
    }
    for (const cue of [
      { sceneId: "s", align: "peak" },
      { speechId: "a" },
      { wordIndex: 0 },
      { align: "start" },
    ])
      expect(
        align(ops, project, [point], [ops[0], { ...ops[1], cue }])[1]
      ).toBe(ops[1]);
    for (const edit of [
      { status: "accepted" as const },
      { targetClipIds: ["other"] },
      { reviewedAt: "today" },
      { label: "'Beta Plus'" },
      { label: "'Beta' and 'Alpha'" },
      { label: "Beta" },
      { end: 4.5 },
      { start: 4.08, end: 4.391 },
      { start: 4.8, end: 5.111 },
    ]) {
      const pair = [ops[0], { ...ops[1], ...edit }];
      expect(align(pair, project, [point], pair)[1]).toBe(pair[1]);
    }
    const extra = {
      ...ops[1],
      id: "intervening",
      label: "tick",
      start: 4,
      end: 4.2,
    };
    for (const pair of [
      [ops[1]],
      [...ops, extra],
      [...ops, { ...extra, type: "trim" as const }],
    ])
      expect(align(pair, project, [point], pair)).toEqual(pair);
    expect(align(ops, project, [point], null)).toBe(ops);
  });
});

const pixels = (v: number) => new Uint8ClampedArray([v, v, v, 255]);
function frame(time: number, scene: number, box: number) {
  return { time, pixels: pixels(scene), detail: { time, pixels: pixels(box) } };
}

it("requires an isolated cut and the same first changed PTS in the box", () => {
  const step = [0, 0, 0, 90, 90, 90];
  const frames = step.map((v, i) => frame(i * 0.1, v, v));
  const edge = replacementEdge(frames)!;
  expect(confirmedChange(edge, [frame(0.24, 0, 0), frame(0.28, 90, 90)])).toBe(
    0.28
  );
  expect(
    confirmedChange(edge, [frame(0.24, 0, 90), frame(0.28, 90, 90)])
  ).toBeUndefined();
  expect(confirmedChange(edge, [])).toBeUndefined();
  for (const bad of [
    [0, 0, 0, 0, 0, 0],
    [0, 0, 0, 3, 3, 3],
    [0, 0, 0, 90, 0, 0],
    [0, 30, 40, 60, 70, 90],
  ]) {
    expect(
      replacementEdge(step.map((v, i) => frame(i * 0.1, v, bad[i])))
    ).toBeUndefined();
    expect(
      replacementEdge(step.map((v, i) => frame(i * 0.1, bad[i], v)))
    ).toBeUndefined();
  }
});
