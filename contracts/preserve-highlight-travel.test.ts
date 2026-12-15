import { expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { measureSubjectTravel } from "./subject-travel";
import { highlightTravel, preserveHighlightTravel } from "./preserve-highlight-travel";

function frames(step = 1, compete = false) {
  const width = 240, height = 135;
  return Array.from({ length: 12 }, (_, i) => {
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const disc = Math.hypot(x - (25 + i * step), y - 51) <= 4 ||
        (compete && Math.hypot(x - 180, y - 46) <= 4);
      const l = disc ? 248 : 55 + (((x * 3 + y * 7) ^ (x * y)) & 63);
      const j = (y * width + x) * 4;
      pixels[j] = pixels[j + 1] = pixels[j + 2] = l;
      pixels[j + 3] = 255;
    }
    return { time: 4.5 + i, pixels, width, height };
  });
}
function scene() {
  const clip = { id: "shot", assetId: "film", track: "video", inPoint: 4, outPoint: 16, start: 0, duration: 12 };
  const project = { clips: [clip], aspectRatio: "16:9", duration: 12, transcript: [] } as unknown as EditProject;
  const assets = [{ id: "film", kind: "video", width: 1920, height: 1080, duration: 20 }] as Asset[];
  const samples = frames();
  const evidence = {
    clipId: clip.id, assetId: clip.assetId, aspectRatio: project.aspectRatio,
    frames: samples.map(({time}) => ({ time, levels: Array(50).fill(18) })),
    highlight: measureSubjectTravel(samples)!.points,
  };
  const get = (request = "", input: "original" | "stills" = "original") =>
    highlightTravel(project, assets, [{ assetId: "film", input }], request, evidence);
  const keys = [0, 1].map(at => ({
    at, scale: 1 + .045 * at, x: 0, y: 0, rotation: 0, opacity: 1, easing: "ease-in-out",
  }));
  const move = {
    id: "move", type: "style", start: 0, end: 12, targetClipIds: ["shot"], status: "proposed",
    parameters: { contrast: 1.04, scaleMove: {from: 1, to: 1.045}, visual: {
      keyframes: keys, exit: {kind: "dissolve", duration: .6},
    } },
  } as EditOperation;
  return { get, project, move, evidence };
}

it("reuses the existing twelve images and abstains when a single moving detail is unproved", () => {
  expect(measureSubjectTravel(frames())?.points[0]).toEqual({ time: 4.5, x: 25.5/240, y: 51.5/135 });
  expect(measureSubjectTravel(frames(0))).toBeUndefined();
  expect(measureSubjectTravel(frames(1, true))).toBeUndefined();
  const jump = frames();
  jump[6] = { ...jump[11], time: jump[6].time };
  expect(measureSubjectTravel(jump)).toBeUndefined();
});
it("reduces only an opposing push, respecting the trim, grade, fade and sound", () => {
  const { get, move } = scene();
  const track = get("auto")!;
  expect(track.points[0].time).toBe(.5);
  const sound = { type: "sound", status: "proposed" } as EditOperation;
  const before = structuredClone(move);
  const [changed, untouched] = preserveHighlightTravel(track, [move, sound])!;
  const after = changed.parameters!;
  expect(after.scaleMove!.to).toBeGreaterThan(1);
  expect(after.scaleMove!.to).toBeLessThan(1.03);
  expect(after.visual!.keyframes![1].scale).toBe(after.scaleMove!.to);
  expect(after.visual!.exit).toEqual(move.parameters!.visual!.exit);
  expect(after.contrast).toBe(1.04);
  expect(move).toEqual(before);
  expect(untouched).toBe(sound);
  const outward = { ...track, points: track.points.map(p => ({ ...p, x: p.x + .6 })) };
  expect(preserveHighlightTravel(outward, [move])).toBeUndefined();
  expect(preserveHighlightTravel(track, [{ ...move, end: 8 }])).toBeUndefined();
  expect(preserveHighlightTravel(track, [{ ...move, status:"accepted" } as EditOperation])).toBeUndefined();
  expect(preserveHighlightTravel(track, [move, {...move, type:"graphic"}])).toBeUndefined();
});
it("ignores manual scope, stale ids, bad clocks, unverified media and conflicting evidence", () => {
  const { get, evidence, project } = scene();
  expect(get("Zoom into the sky")).toBeUndefined();
  expect(get("", "stills")).toBeUndefined();
  const frozen = structuredClone(evidence);
  for (const patch of [
    {clipId:"wrong"}, {assetId:"wrong"}, {aspectRatio:"9:16"},
    {highlight: frozen.highlight.slice(1)}, {highlight: [...frozen.highlight].reverse()},
    {highlight: frozen.highlight.map(p => ({...p, y: NaN}))},
    {highlight: frozen.highlight.map(p => ({...p, x:.3}))},
  ]) {
    Object.assign(evidence, frozen, patch);
    expect(get()).toBeUndefined();
  }
  Object.assign(evidence, frozen);
  expect(get()).toBeDefined();
  project.clips[0].locked = true;
  expect(get()).toBeUndefined();
});
