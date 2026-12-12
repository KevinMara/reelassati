import { describe, expect, it } from "vitest";
import type { EditOperation, EditProject } from "@contracts/workspace";
import { alignPictureBeats, pictureBeats } from "@contracts/picture-beats";
import { isolatedChange, firstChangedFrame } from "./measure-label-changes";

const video = {
  id: "main",
  assetId: "a",
  track: "video",
  start: 1,
  duration: 4,
  inPoint: 1,
  outPoint: 9,
  speed: 2,
};
const project = {
  clips: [video],
  sourceReviews: [
    {
      assetId: "a",
      visualProtection: {
        coverage: "complete",
        regions: [
          { kind: "text", id: "region", confidence: 0.9, start: 0, end: 10 },
        ],
        observedText: [
          {
            id: "old",
            text: "Please wait",
            confidence: 0.95,
            start: 0,
            end: 5,
            regionId: "region",
          },
          {
            id: "new",
            text: "Upload saved",
            confidence: 0.95,
            start: 5,
            end: 9,
            regionId: "region",
          },
        ],
      },
    },
  ],
} as unknown as EditProject;
const evidence = { clipId: "main", textId: "new", sourceTime: 5.25 };
const beats = pictureBeats(project, [evidence]);
const op = {
  id: "effect",
  type: "sound",
  label: "Signal",
  reason: "The “Upload saved” confirmation appears.",
  targetClipIds: ["main"],
  parameters: { assetId: "catalog:zen-complete" },
  start: 3,
  end: 3.637,
} as EditOperation;
const graphic = {
  id: "a",
  type: "graphic",
  label: "Progress bar",
  start: 1,
  end: 5,
} as EditOperation;
const linked = {
  ...op,
  parameters: { ...op.parameters, syncGraphicLabel: graphic.label },
};
const run = (ops: EditOperation[], raw: unknown = ops) =>
  alignPictureBeats(ops, beats, 5, raw);
function frames(values: number[], start = 0, step = 0.1) {
  return values.map((v, i) => ({
    time: start + i * step,
    pixels: new Uint8ClampedArray([v, v, v, 255]),
  }));
}
describe("isolated visual events", () => {
  it("takes the first stable replacement from actual presentation times", () => {
    const edge = isolatedChange(frames([1, 1, 1, 20, 20, 20]))!;
    expect(
      firstChangedFrame(edge, frames([1, 1, 20, 20], 0.21, 0.025))
    ).toBeCloseTo(0.26);
    expect(
      firstChangedFrame(edge, frames([1, 10, 20, 20], 0.21, 0.025))
    ).toBeUndefined();
    expect(firstChangedFrame(edge, [])).toBeUndefined();
  });
  for (const test of [
    [1, 1, 1, 1, 1, 1],
    [1, 1, 20, 1, 1, 1],
    [1, 1, 20, 20, 50, 50],
    [1, 4, 7, 10, 13, 16],
  ]) {
    it("ignores ambiguous event " + test.join(","), () =>
      expect(isolatedChange(frames(test))).toBeUndefined()
    );
  }
  it("maps a trimmed sped-up occurrence to timeline seconds", () => {
    expect(beats).toEqual([
      { clipId: "main", text: "Upload saved", at: 3.125 },
    ]);
    expect(pictureBeats(project, [evidence, evidence])).toEqual([]);
    expect(pictureBeats(project, [{ ...evidence, sourceTime: 6 }])).toEqual([]);
    expect(
      pictureBeats(
        {
          ...project,
          clips: [...project.clips, { ...project.clips[0], id: "second" }],
        },
        [evidence]
      )
    ).toEqual([]);
  });
  it("aligns a numeric cue to a measured action before signing without mutating its draft", () => {
    const [, adjusted] = run([graphic, linked]);
    expect(adjusted.start).toBeCloseTo(3.125 - 16808 / 48000, 5);
    expect(adjusted.end - adjusted.start).toBeCloseTo(0.637);
    expect(adjusted.parameters?.syncGraphicLabel).toBe(graphic.label);
    expect(adjusted.parameters?.syncGraphicSourceTime).toBeCloseTo(
      16808 / 48000,
      5
    );
    expect(linked.start).toBe(3);
  });
  it("keeps scene and speech references and explicit alignment intact", () => {
    expect(run([op], [{ ...op, cue: { sceneId: "x" } }])[0]).toBe(op);
    const paired = {
      ...op,
      parameters: { ...op.parameters, syncGraphicSourceTime: 0.1 },
    };
    expect(run([paired])[0]).toBe(paired);
  });
  it("leaves graphic entrances, competing sounds, structural edits and weak matches alone", () => {
    expect(run([{ ...graphic, start: 3 }, linked])[1]).toBe(linked);
    expect(run([op, { ...op, start: 2.5, end: 2.99 }])[0]).toBe(op);
    expect(run([op, { ...op, type: "trim" }])[0]).toBe(op);
    const mismatch = { ...op, reason: "Upload is still running" };
    expect(run([mismatch])[0]).toBe(mismatch);
    const partial = { ...op, end: 3.2 };
    expect(run([partial])[0]).toBe(partial);
  });
});
