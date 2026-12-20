import { expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { measureSubjectTravel } from "./subject-travel";
import { highlightTravel, preserveHighlightTravel, preserveGroundedHighlightTravel, TRAVEL_NOTE } from "./preserve-highlight-travel";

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

it("preserves a separate numeric grade in either position when easing one opposing move", () => {
  const { get, move } = scene();
  const grade: EditOperation = { ...move, id: "color", parameters: {
    temperature: .08, highlights: -.1, shadows: .05, contrast: 1.05, saturation: 1.06,
  } };
  const sound = { ...move, type: "sound", id: "bed", parameters: { volume: .9 } } as EditOperation;
  const track = get("auto");
  const expected = preserveHighlightTravel(track, [move])![0];
  const snapshot = structuredClone([move, grade, sound]);
  for (const plan of [[move, grade, sound], [grade, sound, move]]) {
    const result = preserveHighlightTravel(track, plan)!;
    expect(result[plan.indexOf(move)]).toEqual(expected);
    expect(result[plan.indexOf(grade)]).toBe(grade);
    expect(result[plan.indexOf(sound)]).toBe(sound);
  }
  expect([move, grade, sound]).toEqual(snapshot);
});

it("keeps conflicting, partial, unrelated and reviewed operations out of the exception", () => {
  const { get, move } = scene();
  const color: EditOperation = { ...move, id: "color", parameters: { contrast: 1.04 } };
  const patches: Partial<EditOperation>[] = [
    { start: 1 }, { end: 9 }, { id: move.id }, { status: "accepted" }, { reviewedAt: "saved" },
    { targetClipIds: ["elsewhere"] }, { targetClipIds: ["shot", "second"] },
    { parameters: {} }, { parameters: { contrast: NaN } }, { parameters: { ...move.parameters } },
    { parameters: { contrast: 3 } }, { parameters: { temperature: -1.1 } },
    { parameters: { contrast: 1, fit: "cover" } }, { parameters: { contrast: 1, visual: {} } },
    { parameters: { contrast: 1, colorLut: null } }, { parameters: { contrast: 1, speed: 1 } },
    { parameters: { styleSource: { exampleId: "one", layerId: "two" } } },
  ];
  for (const patch of patches) {
    expect(preserveHighlightTravel(get(), [move, { ...color, ...patch }])).toBeUndefined();
  }
  expect(preserveHighlightTravel(get(), [move, color, { ...color, id: "another" }])).toBeUndefined();
  expect(preserveHighlightTravel(get(), [color])).toBeUndefined();
});

function groundedShot() {
  const { get, move } = scene();
  const track = get("auto")!;
  const keys = structuredClone(move.parameters!.visual!.keyframes!);
  keys[1].scale = 1.08;
  keys[1].y = -1;
  const push: EditOperation = { ...move, parameters: { visual: { keyframes: keys } } };
  const colorLut = { id: "stock-" + "a".repeat(24), sha256: "a".repeat(64), name: "Look", amount: .55 };
  const grade: EditOperation = { ...move, id: "grade", parameters: { colorLut } };
  const music = { ...move, id: "bed", type: "sound", parameters: { volume: .14 } } as EditOperation;
  return { track, push, grade, music, keys, colorLut, get, move };
}

it("keeps the existing first pass separate and scales a grounded offset with the allowed approach", () => {
  const { track, push, grade, music, move } = groundedShot();
  expect(preserveHighlightTravel(track, [push, grade, music])).toBeUndefined();
  expect(preserveGroundedHighlightTravel(track, [move])).toBeUndefined();
  const original = structuredClone([push, grade, music]);
  for (const changes of [[push, grade, music], [grade, music, push]]) {
    const next = preserveGroundedHighlightTravel(track, changes)!;
    const repaired = next[changes.indexOf(push)];
    expect(repaired.reason).toBe(TRAVEL_NOTE);
    expect(repaired.parameters).not.toHaveProperty("scaleMove");
    const [a, b] = repaired.parameters!.visual!.keyframes!;
    expect(a).toEqual(push.parameters!.visual!.keyframes![0]);
    expect(b.scale).toBeGreaterThan(1);
    expect(b.scale).toBeLessThan(1.08);
    expect(b.y).toBeCloseTo(-(b.scale - 1) / .08, 10);
    expect(next[changes.indexOf(grade)]).toBe(grade);
    expect(next[changes.indexOf(music)]).toBe(music);
    expect(preserveGroundedHighlightTravel(track, next)).toBeUndefined();
  }
  expect([push, grade, music]).toEqual(original);
});

it("preserves a combined look and dissolve, and keeps any declared move consistent", () => {
  const { track, push, colorLut, keys, grade } = groundedShot();
  const exit = { kind: "dissolve" as const, duration: 1.2 };
  const centered = { ...push, parameters: { colorLut, visual: { exit,
    keyframes: [keys[0], { ...keys[1], y: 0 }] } } };
  const [changed] = preserveGroundedHighlightTravel(track, [centered])!;
  expect(changed.parameters?.colorLut).toBe(colorLut);
  expect(changed.parameters?.visual?.exit).toBe(exit);
  expect(changed.parameters?.visual?.keyframes?.[1].y).toBe(0);
  expect(changed.parameters).not.toHaveProperty("scaleMove");
  const declared = { ...push, parameters: { ...push.parameters, scaleMove: { from: 1, to: 1.08 } } };
  const [adjusted] = preserveGroundedHighlightTravel(track, [declared, grade])!;
  expect(adjusted.parameters!.scaleMove!.to).toBe(adjusted.parameters!.visual!.keyframes![1].scale);
  const alternate = { ...grade, parameters: { contrast: 1.03, saturation: 1.05 } };
  expect(preserveGroundedHighlightTravel(track, [push, alternate])?.[1]).toBe(alternate);
});

it("includes vertical displacement in the projected loss and covers intermediate poses", () => {
  const { track, push, keys } = groundedShot();
  const descending = { ...track, points: track.points.map((p, i) => ({ ...p, x: .5, y: .25 + i * .004 })) };
  const upward = preserveGroundedHighlightTravel(descending, [push])![0];
  const centered = { ...push, parameters: { visual: { keyframes: [keys[0], { ...keys[1], y: 0 }] } } };
  const straight = preserveGroundedHighlightTravel(descending, [centered])![0];
  expect(upward.parameters!.visual!.keyframes![1].scale).toBeLessThan(straight.parameters!.visual!.keyframes![1].scale);
  const end = upward.parameters!.visual!.keyframes![1];
  for (let i = 0; i <= 100; i++) {
    const f = i / 100, p = f * f * (3 - 2 * f);
    expect(Math.abs(end.y * p) / 100).toBeLessThanOrEqual((end.scale - 1) * p / 2);
  }
  const movingAway = { ...track, points: track.points.map(p => ({ ...p, x: p.x + .60 })) };
  expect(preserveGroundedHighlightTravel(movingAway, [push])).toBeUndefined();
});

it("leaves manual or signed work, second moves, edited opacity, authored paths and conflicts alone", () => {
  const { track, push, keys, grade, colorLut, get } = groundedShot();
  expect(preserveGroundedHighlightTravel(get("Pan up"), [push])).toBeUndefined();
  const visual = push.parameters!.visual!;
  for (const which of [0, 1]) {
    for (const patch of [{ x: .25 }, { opacity: .8 }, { rotation: 1 }, { easing: "hold" as const }]) {
      const keyframes = keys.map((k, i) => i === which ? { ...k, ...patch } : k);
      expect(preserveGroundedHighlightTravel(track, [{ ...push, parameters: { visual: { keyframes } } }])).toBeUndefined();
    }
  }
  for (const patch of [
    { keyframes: [{ ...keys[0], y: .5 }, keys[1]] },
    { keyframes: [keys[0], { ...keys[1], y: -2 }] },
    { keyframes: [keys[0], { ...keys[1], scale: 1.01, y: 1 }] },
    { keyframes: [...keys, keys[1]] }, { opacity: .5 }, { scale: 1.4 },
    { entrance: { kind: "zoom" as const, duration: .3 } }, { exit: { kind: "dissolve" as const, at: 4, duration: .2 } },
  ]) expect(preserveGroundedHighlightTravel(track,
    [{ ...push, parameters: { visual: { ...visual, ...patch } } }])).toBeUndefined();
  for (const extra of [
    { ...push, id: "again" }, { ...grade, reviewedAt: "saved" }, { ...grade, end: 9 },
    { ...grade, parameters: { colorLut: null } }, { ...grade, parameters: { colorLut: { ...colorLut, amount: 2 } } },
    { ...grade, parameters: { colorLut, visual: {} } }, { ...grade, targetClipIds: ["elsewhere"] },
    { ...grade, id: push.id }, { ...grade, status: "accepted" as const },
  ]) expect(preserveGroundedHighlightTravel(track, [push, extra])).toBeUndefined();
  expect(preserveGroundedHighlightTravel(track, [push, grade, { ...grade, id: "other" }])).toBeUndefined();
  expect(preserveGroundedHighlightTravel(track, [{ ...push, parameters: {
    visual, scaleMove: { from: 1, to: 1.06 },
  } }])).toBeUndefined();
});
