import { describe, expect, it, vi } from "vitest";
import { placeFreshAutomaticCaptions } from "./automatic-caption-placement";
import { normalizeVisual } from "./clip-visual";
import { normalizeGraphic } from "./motion-graphics";
import type { SourceVisualEvidence } from "./source-visual-evidence";
import type { Asset, EditProject, TimelineClip } from "./workspace";

const media = { id: "demo", width: 360, height: 640, duration: 8, kind: "video" } as Asset;
const source: TimelineClip = {
  id: "footage", assetId: media.id, label: "Lesson", track: "video", color: "#222222",
  inPoint: 0, outPoint: 8, start: 0, duration: 8, locked: false,
};
function example() {
  const visualProtection: SourceVisualEvidence = {
    version: 1, sourceDuration: 8, coverage: "complete", reviewedRanges: [{ start: 0, end: 8 }],
    observedText: [], regions: [{
      id: "slider", kind: "demonstration", start: 0, end: 8, confidence: 0.9,
      rect: { x: 0.1, y: 0.76, width: 0.8, height: 0.1 },
    }],
  };
  const draft = {
    duration: 8, aspectRatio: "1:1", frameRate: 30, clips: [{ ...source }],
    transcript: [{ id: "a", start: 0, end: 1, text: "Drag the pin",
      words: [{ text: "Drag", start: 0, end: 0.3 }, { text: "the", start: 0.3, end: 0.5 },
        { text: "pin", start: 0.5, end: 1 }] }],
    captionStyle: "kinetic",
    captionAppearance: { size: 5, margin: 22, outline: 0.45, position: "bottom", animation: "active-word" },
    sourceReviews: [{ assetId: media.id, captions: "absent", visualProtection }],
  } as EditProject;
  const original: EditProject = { ...draft, transcript: [], captionStyle: undefined, captionAppearance: undefined };
  const apply = (request = "") => placeFreshAutomaticCaptions(original, draft, [media], request);
  return { draft, original, apply, evidence: visualProtection, region: visualProtection.regions[0] };
}

describe("source-aware automatic caption placement", () => {
  it("uses one nearby editable margin and retains words, timing, style and clip transforms", () => {
    const { draft, original, apply } = example();
    draft.referenceStyleBrief = "Follow the example's rhythm and color";
    draft.clips[0].visual = normalizeVisual({ keyframes: [
      { at: 0, scale: 1 }, { at: 1, scale: 1.05 },
    ] });
    const moved = apply("Fai tu");
    expect(moved).toEqual({ ...draft, captionAppearance: { ...draft.captionAppearance, margin: 26 } });
    expect(draft.captionAppearance?.margin).toBe(22);
    expect(placeFreshAutomaticCaptions(original, moved, [media], "")).toBe(moved);
  });

  it("keeps a clear compact treatment and ignores horizontally distant content", () => {
    const { draft, apply, region } = example();
    const settings = draft.captionAppearance;
    draft.captionAppearance = { position: "bottom", size: 3.7, outline: 0.2, margin: 10 };
    expect(apply()).toBe(draft);
    draft.captionAppearance = settings;
    region.rect = { x: 0, width: 0.04, y: 0.76, height: 0.08 };
    expect(apply()).toBe(draft);
  });

  it("maps an isolated obstruction on the final delivery frame through trim and speed", () => {
    const { draft, apply, region } = example();
    Object.assign(draft.clips[0], { inPoint: 2, outPoint: 4, speed: 2, duration: 1 });
    region.start = 2 + 2 * (29 / 30);
    region.end = 4;
    expect(apply()).not.toBe(draft);
    region.start = 4;
    region.end = 4.5;
    expect(apply()).toBe(draft);
  });

  it("uses the top anchor and respects a cropped, translated or hidden source", () => {
    const { draft, region, apply } = example();
    draft.captionAppearance!.position = "top";
    region.kind = "face";
    region.rect.y = 0.14;
    expect(apply().captionAppearance?.margin).toBeGreaterThan(22);
    draft.clips[0].visual = normalizeVisual({ crop: { top: 28 } });
    expect(apply()).toBe(draft);
    draft.clips[0].visual = normalizeVisual({ y: 30 });
    expect(apply()).toBe(draft);
    draft.clips[0] = { ...source, hidden: true };
    expect(apply()).toBe(draft);
  });

  it("checks a second cue and an existing title before choosing a shared position", () => {
    const { draft, apply, evidence } = example();
    draft.transcript.push({ id: "b", text: "Adesso qui", start: 2, end: 3 });
    evidence.regions[0].end = 1;
    const preferred = apply().captionAppearance?.margin;
    draft.clips.push({
      ...source, id: "card", assetId: undefined, track: "overlay", start: 2,
      duration: 1, outPoint: 1, graphic: normalizeGraphic({
        kind: "callout", text: "Guide", size: 4, x: 50, y: 70, animation: "none",
        color: "#FFFFFF", background: "#111111",
      }),
    });
    const moved = apply();
    expect(moved.captionAppearance?.margin).not.toBe(preferred);
    expect(moved).not.toBe(draft);
    draft.clips[1].hidden = true;
    expect(apply().captionAppearance?.margin).toBe(preferred);
  });

  it("keeps the original when no common margin can clear the protected areas", () => {
    const { draft, apply, region } = example();
    region.rect = { x: 0, y: 0, width: 1, height: 1 };
    expect(apply()).toBe(draft);
  });

  it("preserves directed work, selected templates and existing captions or appearance", () => {
    const { draft, original, apply } = example();
    expect(apply("Place subtitles at the bottom with margin 22")).toBe(draft);
    draft.editStyleTemplate = {} as EditProject["editStyleTemplate"];
    expect(apply()).toBe(draft);
    delete draft.editStyleTemplate;
    expect(placeFreshAutomaticCaptions(draft, draft, [media], "")).toBe(draft);
    original.captionAppearance = { position: "bottom" };
    expect(apply()).toBe(draft);
  });

  it("does not claim clearance from unknown footage, partial reviews or simultaneous text", () => {
    const { original, draft, apply, evidence } = example();
    expect(placeFreshAutomaticCaptions(original, draft, [], "")).toBe(draft);
    evidence.coverage = "partial";
    expect(apply()).toBe(draft);
    evidence.coverage = "complete";
    draft.sourceReviews![0].captions = "present";
    expect(apply()).toBe(draft);
    draft.sourceReviews![0].captions = "absent";
    draft.transcript.push({ id: "b", text: "Also", start: 0.9, end: 2 });
    expect(apply()).toBe(draft);
  });

  it("protects animated letters and preserves an explicit centered motion anchor", () => {
    const { draft, apply } = example();
    draft.captionAppearance = { ...draft.captionAppearance, animation: "motion", motion: { recipe: "rise" } };
    expect(apply()).not.toBe(draft);
    draft.captionAppearance.motion = { verticalAnchor: "center" };
    expect(apply()).toBe(draft);
  });

  it("checks wrapped lines and the actual canvas fit", () => {
    const { draft, original, apply, region } = example();
    draft.transcript[0].text = "Prima riga\nSeconda riga";
    draft.captionAppearance!.animation = "none";
    region.rect.y = 0.69;
    region.rect.height = 0.02;
    expect(apply()).not.toBe(draft);
    const wide = { ...media, width: 1920, height: 1080 };
    draft.aspectRatio = "9:16";
    expect(placeFreshAutomaticCaptions(original, draft, [wide], "")).toBe(draft);
  });

  it("honors cancellation without publishing a partial margin", () => {
    const { original, draft } = example();
    const stop = vi.fn(() => { throw new Error("cancel"); });
    expect(() => placeFreshAutomaticCaptions(original, draft, [media], "", stop)).toThrow("cancel");
    expect(draft.captionAppearance?.margin).toBe(22);
  });
});
