import { expect, it } from "vitest";
import { automaticGraphicProblems } from "./automatic-graphic-protection";
import { normalizeGraphic } from "./motion-graphics";
import { nativeSlidePaint } from "./native-slide-paint";
import type { Asset, EditProject, TimelineClip } from "./workspace";

function fixture(x = 72) {
  const graphic = normalizeGraphic({
    native: { id: "motion-8fe360f467f8", values: {}, enter: 2 / 3, exit: 0.5 },
    kind: "text",
    text: "Room 12",
    color: "#FFFFFF",
    accent: "#005DD2",
    x,
    y: 56,
    size: 4.8,
    animation: "none",
    rotation: 0,
  })!;
  const source = {
    id: "source",
    assetId: "movie",
    track: "video",
    label: "Board",
    start: 0,
    duration: 2,
    inPoint: 0,
    outPoint: 2,
    speed: 1,
  };
  const title = {
    id: "card",
    track: "overlay",
    graphic,
    label: "Room",
    start: 0,
    duration: 49 / 30,
    graphicDuration: 49 / 30,
    inPoint: 0,
    outPoint: 49 / 30,
    speed: 1,
  } as TimelineClip;
  const region = {
    id: "small",
    start: 0.1,
    end: 0.31,
    kind: "text",
    confidence: 0.96,
    rect: { x: 0.415, y: 0.52, width: 0.02, height: 0.02 },
  };
  const project = {
    aspectRatio: "1:1",
    duration: 2,
    frameRate: 30,
    transcript: [],
    clips: [source, title],
    sourceReviews: [
      {
        assetId: "movie",
        visualProtection: {
          version: 1,
          sourceDuration: 2,
          coverage: "complete",
          reviewedRanges: [{ start: 0, end: 2 }],
          observedText: [],
          regions: [region],
        },
      },
    ],
  } as unknown as EditProject;
  const asset = { id: "movie", duration: 2, width: 720, height: 720 } as Asset;
  const check = () =>
    automaticGraphicProblems(project, title, [asset], "requested").map(
      i => i.reason
    );
  return { check, asset, title, region, graphic, project };
}

it("detects contact from either graphic and permits the same placement after the slide", () => {
  const { project, title, asset, check } = fixture();
  const label = {
    ...title,
    id: "label",
    start: 0.1,
    duration: 0.18,
    inPoint: 0,
    outPoint: 0.18,
    graphicDuration: 0.18,
    graphic: normalizeGraphic({
      kind: "rectangle",
      x: 41,
      y: 53,
      size: 2,
      width: 3,
      height: 3,
      color: "#FFFFFF",
      animation: "none",
    })!,
  };
  project.clips.push(label);
  const other = () =>
    automaticGraphicProblems(project, label, [asset], "requested").map(i => i.reason);
  expect(check()).toContain("competing-text");
  expect(other()).toContain("competing-text");
  label.start = 0.8;
  expect(check()).not.toContain("competing-text");
  expect(other()).not.toContain("competing-text");
});

it("protects the opposite rows as a crossing title enters and exits", () => {
  const { check, region, title } = fixture();
  const original = structuredClone(title);
  expect(check()).toContain("source-overlap");
  region.rect.y = 0.58;
  expect(check()).not.toContain("source-overlap");
  region.start = 1.33;
  region.end = 1.47;
  expect(check()).toContain("source-overlap");
  region.rect.y = 0.52;
  expect(check()).not.toContain("source-overlap");
  expect(title).toEqual(original);
});

it("respects the retained source clock and a motionless hold", () => {
  const { check, region, title, graphic } = fixture();
  region.start = 0.75;
  region.end = 1.05;
  expect(check()).not.toContain("source-overlap");
  region.start = 0.1;
  region.end = 0.31;
  Object.assign(title, { inPoint: 0.5, outPoint: 1, duration: 1, speed: 0.5 });
  expect(check()).not.toContain("source-overlap");
  expect(
    nativeSlidePaint(graphic, 0.85, 49 / 30, { width: 720, height: 720 })
  ).toEqual([]);
});

it("checks an entrance from outside a narrow source in a square canvas", () => {
  const { check, region, asset } = fixture(87.5);
  asset.width = 180;
  region.rect.x = 0.84;
  expect(check()).toContain("source-overlap");
});

it("uses the actual plate path with rotation and leaves other designs alone", () => {
  const { graphic } = fixture();
  const canvas = { width: 720, height: 720 };
  const boxes = nativeSlidePaint(graphic, 0.2, 49 / 30, canvas);
  expect(
    boxes.some(
      b => b.x < 290 && b.y < 365 && b.x + b.width > 390 && b.y + b.height > 400
    )
  ).toBe(true);
  const turned = nativeSlidePaint(
    { ...graphic, rotation: 90 },
    0.2,
    49 / 30,
    canvas
  );
  expect(turned.some(b => b.height > 100 && b.width < 50)).toBe(true);
  const badge = normalizeGraphic({
    ...graphic,
    native: { ...graphic.native!, id: "motion-13753b973019" },
  })!;
  expect(nativeSlidePaint(badge, 0.2, 49 / 30, canvas)).toEqual([]);
});
