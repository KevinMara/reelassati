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
  it("accepts a held picture only when its decoded successor is the next MP4 presentation", () => {
    const [before, after] = frames([1, 20], 4.833333, 0.166667);
    const edge = { before, after };
    const probes = Array.from({ length: 6 }, () => before);
    const clock = Float64Array.from([4.5, 28 / 6, 29 / 6, 5, 31 / 6]);
    expect(firstChangedFrame(edge, probes)).toBeUndefined();
    expect(firstChangedFrame(edge, probes, clock)).toBe(5);
    expect(firstChangedFrame(edge, [], clock)).toBeUndefined();
    expect(firstChangedFrame(edge, frames([1], 4.7), clock)).toBeUndefined();
    for (const times of [
      [29 / 6, 4.9, 5], // missed a picture
      [4.833, 5], // rounded seek time
      [29 / 6, 5.001], // shifted source clock
      [29 / 6], // truncated table
    ]) {
      expect(firstChangedFrame(edge, probes, Float64Array.from(times))).toBeUndefined();
    }
  });
  it("checks each intervening low-rate picture and rejects a dissolve", () => {
    const [before, middle, after] = frames([1, 20, 20], 0, 1 / 12);
    const edge = { before, after };
    const clock = Float64Array.from([0, 1 / 12, 2 / 12]);
    expect(firstChangedFrame(edge, [before, middle], clock)).toBe(middle.time);
    expect(firstChangedFrame(edge, [before], clock)).toBeUndefined();
    expect(firstChangedFrame(edge, frames([10], middle.time), clock)).toBeUndefined();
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
  it("recognizes the full effect rounded up to a hundredth without moving other decisions", () => {
    const reveal = { clipId: "main", text: "Trim complete", at: 8.416667 };
    const check = {
      ...op,
      label: "Soft cue at 'Trim complete' state",
      reason:
        "A gentle accent marks the interface switching to the completed state.",
      parameters: { assetId: "catalog:zen-check", volume: 0.12 },
      start: 8.5,
      end: 8.77,
    };
    const earlier = { ...op, id: "marker", start: 6.9, end: 7.54 };
    const grade = { ...graphic, type: "style" as const, start: 0, end: 12 };
    const decisions = [grade, earlier, check];
    const measured = [
      reveal,
      { ...reveal, text: "Play back the trimmed ending" },
    ];
    const result = alignPictureBeats(decisions, measured, 12, decisions);
    expect(result[0]).toBe(grade);
    expect(result[1]).toBe(earlier);
    expect(Math.abs(result[2].start + 2775 / 48000 - reveal.at)).toBeLessThan(
      1e-6
    );
    expect(result[2].end - result[2].start).toBeCloseTo(0.27, 6);
    expect(result[2].parameters).toEqual(check.parameters);
    expect(check.start).toBe(8.5);
    const unchanged = (
      candidate: EditOperation,
      extra: EditOperation[] = []
    ) => {
      const ops = [candidate, ...extra];
      expect(alignPictureBeats(ops, measured, 12, ops)[0]).toBe(candidate);
    };
    unchanged({ ...check, end: 8.76 }); // a shorter 260 ms cue
    unchanged({ ...check, end: 8.768 }); // not a centisecond rounding
    unchanged({ ...check, end: 8.78 });
    unchanged({ ...check, targetClipIds: ["another"] });
    unchanged({
      ...check,
      parameters: { ...check.parameters, sourceIn: 0.01 },
    });
    unchanged({
      ...check,
      parameters: { ...check.parameters, syncGraphicSourceTime: 0 },
    });
    unchanged({ ...check, parameters: { assetId: "voiceover" } });
    unchanged(check, [{ ...earlier, start: 8.3, end: 8.45 }]);
    unchanged(check, [{ ...grade, type: "trim" }]);
    expect(
      alignPictureBeats([check], measured, 12, [{ cue: { sceneId: "s" } }])[0]
    ).toBe(check);
  });
  it("allows other full cues rounded upwards while preserving their measured peaks", () => {
    const rounded = { ...op, end: 3.64 };
    expect(run([rounded])[0].start + 16808 / 48000).toBeCloseTo(3.125, 6);
    const trimmed = { ...op, end: 3.63 };
    expect(run([trimmed])[0]).toBe(trimmed);
  });
  it("uses the audible peak for a measured label even when the scene starts early", () => {
    const sound = { ...op, start: 7.649833, end: 8.286817 };
    const reveal = { clipId: "main", text: "Upload saved", at: 8.416667 };
    const align = (cue?: unknown) =>
      alignPictureBeats([sound], [reveal], 12, [{ cue }])[0];
    expect(align().start).toBeCloseTo(8.416667 - 16808 / 48000, 6);
    expect(align({ sceneId: "s3", align: "peak" }).start).toBe(align().start);
    expect(align({ speechId: "phrase", align: "peak" })).toBe(sound);
    expect(align({ sceneId: "s3", align: "start" })).toBe(sound);
    expect(
      align({ sceneId: "s3", align: "peak", edge: "end", wordIndex: 1 })
    ).toBe(sound);
    const far = { ...sound, start: 7.5, end: 8.136984 };
    expect(alignPictureBeats([far], [reveal], 12, [far])[0]).toBe(far);
  });
  it("groups labels on the same frame and keeps genuinely conflicting matches separate", () => {
    const sound = { ...op, reason: "Upload saved and Ready to share" };
    const other = { ...beats[0], text: "Ready to share" };
    const align = (extra: typeof other) =>
      alignPictureBeats([sound], [...beats, extra], 5, [sound])[0];
    expect(align(other).start).toBeCloseTo(3.125 - 16808 / 48000, 6);
    expect(align({ ...other, at: 3.18 })).toBe(sound);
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
