import { describe, expect, it, vi } from "vitest";
import { fitTransferredCaptionLayout } from "./automatic-caption-placement";
import { captureEditStyle } from "./edit-style-template";
import type { Asset, EditProject } from "./workspace";
import type { SourceVisualEvidence } from "./source-visual-evidence";

const asset = { id: "interview", kind: "video", duration: 26, width: 1920, height: 1080 } as Asset;
function example() {
  const visual: SourceVisualEvidence = {
    version: 1, sourceDuration: 26, coverage: "complete", reviewedRanges: [{ start: 0, end: 26 }], observedText: [],
    regions: [{ id: "movement", start: 7.5, end: 8, confidence: 0.9, kind: "face",
      rect: { x: 0.42, y: 0.05, width: 0.18, height: 0.40 } }],
  };
  const draft = {
    duration: 8, aspectRatio: "16:9", frameRate: 30,
    clips: [{ id: "speech", assetId: asset.id, label: "Interview", track: "video", color: "#222222",
      start: 0, duration: 8, inPoint: 4, outPoint: 20, speed: 2, locked: false, temperature: 0.14, volume: 0.87 }],
    transcript: [{ id: "one", start: 0, end: 2, text: "One thought." },
      { id: "two", start: 3, end: 5, text: "A second thought." }],
    captionStyle: "classic", captionAppearance: { size: 6, margin: 6, position: "top", maxCharacters: 19,
      color: "#FFE583", background: "#183251", uppercase: true, bold: true, animation: "none" },
    sourceReviews: [{ assetId: asset.id, captions: "absent", visualProtection: visual }],
  } as EditProject;
  draft.editStyleTemplate = { id: "style", name: "Portrait", source: "edit", profile: captureEditStyle(draft) };
  const original: EditProject = { ...draft, captionAppearance: {
    size: 3.6, margin: 12, maxCharacters: 49, position: "bottom", color: "#FFFFFF", animation: "none",
  } };
  const apply = (direction = "", assets = [asset]) =>
    fitTransferredCaptionLayout(original, draft, assets, direction);
  return { draft, original, visual, apply };
}

describe("newly transferred caption placement", () => {
  it("uses the existing edge only for a measured conflict, with the original grade, words and saved look intact", () => {
    const { apply, draft, original, visual } = example();
    const before = structuredClone(draft);
    const fitted = apply("Fai tu");
    expect(fitted).toEqual({ ...draft, captionAppearance: { ...draft.captionAppearance, position: "bottom", margin: 12 } });
    expect(fitted.clips).toBe(draft.clips);
    expect(fitted.transcript).toBe(draft.transcript);
    expect(fitted.editStyleTemplate).toBe(draft.editStyleTemplate);
    expect(draft).toEqual(before);
    expect(fitTransferredCaptionLayout(original, fitted, [asset], "")).toBe(fitted);
    visual.regions[0].start = 8;
    visual.regions[0].end = 8.5;
    expect(apply()).toBe(draft);
    visual.regions[0].start = 4 + 2 * 59 / 30;
    expect(apply()).not.toBe(draft);
  });

  it("uses the destination size and wrapping only if moving the full lettering would still cover a face", () => {
    const { apply, draft, visual, original } = example();
    draft.transcript[1].text = "We were talking about a family trip.";
    visual.regions.push({ ...visual.regions[0], id: "bow", start: 10, end: 14,
      rect: { x: 0.32, y: 0.09, width: 0.32, height: 0.55 } });
    expect(apply().captionAppearance).toEqual({ ...draft.captionAppearance, position: "bottom",
      margin: 12, size: original.captionAppearance!.size, maxCharacters: 49 });
    // This short, late obstruction invalidates the track-wide move.
    visual.regions.push({ ...visual.regions[1], kind: "demonstration", id: "gesture", start: 13.9, end: 14,
      rect: { x: 0.34, y: 0.79, width: 0.32, height: 0.10 } });
    expect(apply()).toBe(draft);
  });

  it("preserves directed work, tracks with explicit sides, manual positions and locked clips", () => {
    const { apply, draft, original } = example();
    expect(apply("Use the saved captions at the top.")).toBe(draft);
    expect(apply("Fai tu, ma mantieni i sottotitoli in alto.")).toBe(draft);
    original.captionAppearance!.position = "top";
    expect(apply()).toBe(draft);
    original.captionAppearance!.position = "bottom";
    draft.transcript[0].captionSide = "left";
    expect(apply()).toBe(draft);
    delete draft.transcript[0].captionSide;
    draft.clips[0].locked = true;
    expect(apply()).toBe(draft);
    draft.clips[0].locked = false;
    original.referenceStyleBrief = "Use the direct example.";
    expect(apply()).toBe(draft);
  });

  it("declines partial, obsolete, unsupported, ambiguous and unverified layouts", () => {
    const { apply, draft, visual } = example();
    expect(apply("", [])).toBe(draft);
    expect(apply("", [{ ...asset, duration: 25 }])).toBe(draft);
    visual.coverage = "partial";
    expect(apply()).toBe(draft);
    visual.coverage = "complete";
    visual.regions[0].confidence = 0.1;
    expect(apply()).toBe(draft);
    visual.regions[0].confidence = 0.9;
    draft.sourceReviews![0].captions = "unknown";
    expect(apply()).toBe(draft);
    draft.sourceReviews![0].captions = "absent";
    draft.clips.push({ ...draft.clips[0], id: "cutaway" });
    expect(apply()).toBe(draft);
    draft.clips.pop();
    draft.captionAppearance!.animation = "word-pop";
    expect(apply()).toBe(draft);
  });

  it("honors cancellation while checking the actual frame grid", () => {
    const { original, draft } = example();
    const checkpoint = vi.fn(() => { throw new Error("cancel"); });
    expect(() => fitTransferredCaptionLayout(original, draft, [asset], "", checkpoint)).toThrow("cancel");
    expect(checkpoint).toHaveBeenCalledOnce();
  });

  it("checks a collision on the very first frame despite floating point drift", () => {
    const { apply, draft, visual } = example();
    draft.transcript[0].start = 31 / 30;
    visual.regions[0].start = 4 + 2 * (31 / 30);
    visual.regions[0].end = 4 + 2 * (32 / 30);
    expect(apply()).not.toBe(draft);
    visual.regions[0].end = visual.regions[0].start;
    visual.regions[0].start -= 1 / 30;
    expect(apply()).toBe(draft);
  });

  it("does not overwrite later manual styling or a different selection after preparation", () => {
    const { draft, apply } = example();
    const selected = draft.editStyleTemplate;
    draft.editStyleTemplate = undefined;
    expect(apply()).toBe(draft);
    draft.editStyleTemplate = selected;
    draft.captionAppearance = { ...draft.captionAppearance, margin: 14 };
    expect(apply()).toBe(draft);
  });
});
