import { describe, it, expect } from "vitest";
import type { EditProject, EditOperation } from "./workspace";
import {
  protectTitleContrast,
  surfaceLevels,
  samePictureRatio,
} from "./title-surface";
import { normalizeGraphic } from "./motion-graphics";
import { solidColorContrast } from "./graphic-readability";

const project = {
  duration: 12,
  aspectRatio: "9:16",
  clips: [
    {
      id: "shot",
      assetId: "a",
      track: "video",
      start: 0,
      inPoint: 4,
      outPoint: 16,
      duration: 12,
    },
  ],
} as EditProject;
const proposed = {
  id: "tag",
  type: "graphic",
  start: 3,
  end: 6,
  parameters: {
    graphicMode: "create",
    graphic: normalizeGraphic({
      kind: "text",
      text: "The count",
      size: 5,
      color: "#FFFFFF",
      background: "#233047",
      x: 50,
      y: 15,
      animation: "none",
    }),
  },
} as EditOperation;
const data = (level = 222) => ({
  clipId: "shot",
  assetId: "a",
  aspectRatio: "9:16" as const,
  frames: Array.from({ length: 12 }, (_, i) => ({
    time: i + 4.5,
    levels: Array<number>(50).fill(level),
  })),
});
const tryIt = (proof: unknown, op = proposed, shot = project) =>
  protectTitleContrast(shot, [op], proof)?.[0];

describe("picture-aware text protection", () => {
  it("samples a wrapped title's lower line on the actual selected font", () => {
    const op = structuredClone(proposed);
    Object.assign(op.parameters!.graphic!, {
      text: "MAMMA MIA A MILANO",
      size: 8,
      y: 19,
      fontId: "montserrat-black",
    });
    const frame = data(0);
    for (const f of frame.frames) f.levels.fill(220, 10, 15);
    expect(tryIt(frame, op)?.parameters!.graphic).toMatchObject({
      kind: "callout",
      fontId: "montserrat-black",
    });
    op.parameters!.graphic!.fontId = "bebasneue-regular";
    expect(tryIt(frame, op)).toBeUndefined();
  });
  it("uses the actual decoded area and linear luminance, rejecting transparency and wrong shapes", () => {
    const pixels = new Uint8ClampedArray(
      Array.from({ length: 10 * 20 }, (_, i) =>
        i < 20 ? [255, 0, 0, 255] : [0, 0, 0, 255]
      ).flat()
    );
    const frame = { width: 10, height: 20, data: pixels };
    expect(surfaceLevels(frame)).toEqual([
      ...Array(5).fill(54),
      ...Array(45).fill(0),
    ]);
    pixels[7] = 40;
    expect(surfaceLevels(frame)).toBeUndefined();
    expect(surfaceLevels({ ...frame, width: 0 })).toBeUndefined();
    expect(samePictureRatio(135 / 240, "9:16")).toBe(true);
    expect(samePictureRatio(240 / 135, "9:16")).toBe(false);
  });
  it("maps trimmed source times and changes only the presentation, preferring the planned palette", () => {
    const e = data(0);
    e.frames[3].levels.fill(197, 5, 10);
    expect(tryIt(e)).toBeUndefined();
    e.frames[5].levels.fill(155, 5, 10);
    expect(tryIt(e)).toMatchObject({
      id: "tag",
      start: 3,
      end: 6,
      parameters: {
        graphic: {
          kind: "callout",
          text: "The count",
          background: "#233047",
          color: "#FFFFFF",
        },
      },
    });
    expect(proposed.parameters?.graphic?.kind).toBe("text");
    e.frames[3].levels.fill(0, 5, 10);
    e.frames[7].levels.fill(220);
    expect(tryIt(e)).toBeUndefined();
  });
  it("checks a second line separately and resolves opposing inks", () => {
    const op = structuredClone(proposed);
    Object.assign(op.parameters!.graphic!, {
      y: 19,
      secondaryText: "Steps",
      accent: "#000000",
    });
    const frame = data(0);
    for (const f of frame.frames) f.levels.fill(220, 10, 15);
    expect(tryIt(frame, op)).toBeUndefined();
    const g = tryIt(data(0), op)!.parameters!.graphic!;
    expect(g.kind).toBe("callout");
    for (const ink of [g.color, g.accent!])
      expect(solidColorContrast(ink, g.background)).toBeGreaterThanOrEqual(4.5);
    expect(g.secondaryText).toBe("Steps");
  });
  it("keeps clear text, fast transients, layout motion, templates, updates and independent saved choices", () => {
    expect(tryIt(data(0))).toBeUndefined();
    expect(tryIt(data(), { ...proposed, end: 3.3 })).toBeUndefined();
    const moved = structuredClone(proposed);
    moved.parameters!.graphic!.rotation = 22;
    expect(tryIt(data(), moved)).toBeUndefined();
    expect(
      tryIt(data(), {
        ...proposed,
        parameters: { ...proposed.parameters, graphicMode: "update" },
      })
    ).toBeUndefined();
    expect(
      tryIt(data(), {
        ...proposed,
        parameters: {
          ...proposed.parameters,
          styleSource: { exampleId: "e", layerId: "l" },
        },
      })
    ).toBeUndefined();
    expect(
      tryIt(data(), proposed, {
        ...project,
        clips: project.clips.map(c => ({ ...c, exposure: 0.4 })),
      })
    ).toBeUndefined();
    expect(
      protectTitleContrast(
        project,
        [proposed, { ...proposed, type: "trim" }],
        data()
      )
    ).toBeUndefined();
  });
  it("ignores stale, foreign and malformed measurements", () => {
    const valid = data();
    const broken = [
      null,
      {},
      [],
      { ...valid, assetId: "b" },
      { ...valid, clipId: "z" },
      { ...valid, aspectRatio: "1:1" },
      { ...valid, frames: valid.frames.slice(1) },
      ...[
        null,
        { time: 3.4, levels: valid.frames[0].levels },
        { time: 4.5, levels: [] },
        { time: 4.5, levels: Array(50).fill("1") },
      ].map(f => ({ ...valid, frames: [f, ...valid.frames.slice(1)] })),
    ];
    for (const value of broken) expect(tryIt(value)).toBeUndefined();
  });
});
