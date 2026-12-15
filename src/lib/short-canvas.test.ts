import { describe, expect, it, vi } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { canvasColorUi } from "./i18n/locales/ui-canvas-color";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { applyEditOperation, rippleRemove } from "@contracts/edit-timeline";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { normalizeVisual } from "@contracts/clip-visual";
import { createClippingProject } from "./clipping-project";
import { restoreEditorRevision } from "./editor-history";
import { buildRenderPlan } from "./render-plan";
import {
  shortCanvas,
  shortCanvasColor,
  shortSource,
  setShortCanvas,
} from "./short-canvas";
import {
  matchSamples,
  sampleShortCanvas,
  slateColor,
} from "./short-canvas-sampling";

const asset: Asset = {
  id: "interview",
  kind: "video",
  status: "ready",
  contentType: "video/mp4",
  name: "Interview",
  size: 54000,
  duration: 2000,
  width: 640,
  height: 360,
  url: "/library/video",
  createdAt: "2026-03-04",
};
const project = () =>
  createClippingProject({
    asset,
    title: "Short",
    projectId: "short",
    start: 5,
    end: 15,
    sourceSpeech: {
      assetId: asset.id,
      segments: [
        { id: "a", start: 5, end: 8, text: "Question?" },
        { id: "b", start: 10, end: 14, text: "Answer." },
      ],
    },
  });
const key = shortSource(asset)!;
const samples = Array.from({ length: 10 }, (_, i) => ({
  source: key,
  time: i + 5.5,
  rgb: [33, 45, 46],
}));
const match = matchSamples(key, "short", 5, 15, samples)!;
const base = (p: EditProject) => {
  const { args } = buildRenderPlan(p, [asset], new Set(), { videoOnly: true });
  return args[args.indexOf("-filter_complex") + 1].split(":s=")[0];
};

// Reproduce a prepared Short with an accepted full-shot grade and highlight.
// The measured border belongs to the encoded source, before its color grade.
const derivative = {
  ...asset,
  duration: 11.833333,
  parentAssetId: "parent",
  projectId: "project-auto-short-" + "a".repeat(40),
};
const pictureId = "clip-project-short-" + "b".repeat(32);
const grade = { brightness: 0.01, contrast: 1.14, saturation: 1.08 };
function preparedShort() {
  const p = createClippingProject({
    asset: derivative,
    projectId: derivative.projectId,
    title: "Short",
    start: 0,
    end: 11.738,
    sourceSpeech: {
      assetId: derivative.id,
      segments: [{ id: "speech", start: 0, end: 2, text: "Check" }],
    },
  });
  p.clips[0].id = pictureId;
  p.transcript[0].sourceClipId = pictureId;
  p.clips[0].canvasMatch = {
    projectId: p.id,
    source: shortSource(derivative)!,
    prepared: { clipId: pictureId, parentId: derivative.parentAssetId },
    from: 0,
    to: p.duration,
    color: "#202936",
    enabled: true,
  };
  return p;
}
function adjust(p: EditProject, change: Partial<EditOperation> = {}) {
  const op: EditOperation = {
    id: "grade",
    type: "style",
    start: 0,
    end: p.duration,
    targetClipIds: [pictureId],
    parameters: grade,
    status: "proposed",
    label: "Grade",
    reason: "",
    confidence: 1,
    intensity: "light",
    ...change,
  };
  return applyEditOperation(
    { ...p, proposedChanges: [...p.proposedChanges, op] },
    op
  );
}
const filter = (p: EditProject) => {
  const { args } = buildRenderPlan(p, [derivative], new Set(), {
    videoOnly: true,
  });
  return args[args.indexOf("-filter_complex") + 1];
};

describe("source-matched canvas", () => {
  it("keeps the measured border under the grade and a separate graphic after reopening", () => {
    const p = preparedShort();
    const graded = adjust(p);
    const highlight = {
      id: "outline",
      type: "graphic" as const,
      start: 8.05,
      end: 11.55,
      parameters: {
        graphic: normalizeGraphic({ kind: "highlight", text: "" })!,
      },
    };
    const reopened: EditProject = JSON.parse(
      JSON.stringify(adjust(graded, highlight))
    );
    for (const edit of [graded, adjust(p, highlight), reopened])
      expect(shortCanvasColor(edit, [derivative])).toBe("#202936");
    expect(filter(reopened)).toMatch(
      /:color=0x202936,setsar=1,.*colorchannelmixer=/
    );
    expect(reopened.clips[0].canvasMatch).toEqual(p.clips[0].canvasMatch);
    const black = setShortCanvas(
      reopened,
      [derivative],
      p.clips[0].canvasMatch!,
      false
    )!;
    expect(shortCanvasColor(black, [derivative])).toBeUndefined();
    expect(filter(black)).not.toContain("0x202936");
    expect(filter(black)).toContain("colorchannelmixer=");
    reopened.clips[0].locked = true;
    expect(
      setShortCanvas(reopened, [derivative], p.clips[0].canvasMatch!, false)
    ).toBeUndefined();
    reopened.trackSettings = [
      { kind: "graphics", number: 1, soloPicture: true },
    ];
    expect(shortCanvasColor(reopened, [derivative])).toBeUndefined();
  });

  it("grades only the requested interval without extending the grade to the rest of the canvas", () => {
    const p = adjust(preparedShort(), { start: 3, end: 7 });
    expect(shortCanvasColor(p, [derivative])).toBe("#202936");
    expect(filter(p).match(/:color=(0x202936|black@0)/g)).toEqual([
      ":color=black@0",
      ":color=0x202936",
      ":color=black@0",
    ]);
    expect(filter(p)).toMatch(/^color=c=0x202936:/);
    p.clips[1].id = "other";
    expect(shortCanvasColor(p, [derivative])).toBeUndefined();
  });

  it("still rejects a new picture layer, crop, malformed grade or missing source identity", () => {
    const p = adjust(preparedShort());
    const clip = p.clips[0];
    for (const delta of [
      { hidden: true },
      { fit: "cover" as const },
      { id: pictureId + "-fake-before" },
      { brightness: Infinity },
      { saturation: 10 },
    ])
      expect(
        shortCanvasColor({ ...p, clips: [{ ...clip, ...delta }] }, [derivative])
      ).toBeUndefined();
    p.clips.push({ ...clip, id: "extra", track: "overlay" });
    expect(shortCanvasColor(p, [derivative])).toBeUndefined();
  });

  it("preserves transparent padding for fades, freeform motion and transitions", () => {
    const p = adjust(preparedShort());
    const clip = p.clips[0];
    for (const delta of [
      { fadeIn: 0.25 },
      { visual: normalizeVisual({ opacity: 0.5, x: 15 }) },
      {
        visual: normalizeVisual({
          entrance: { kind: "wipe-left", duration: 1 },
        }),
      },
      { transitionHandle: true },
      {
        shotTransition: {
          outgoingId: pictureId,
          incomingId: "next",
          incomingEntrance: { kind: "none" as const, duration: 0.5 },
          outgoingExit: { kind: "none" as const, duration: 0.5 },
        },
      },
    ]) {
      const edited = { ...p, clips: [{ ...clip, ...delta }] };
      expect(shortCanvasColor(edited, [derivative])).toBeUndefined();
      expect(filter(edited)).toContain(":color=black@0");
    }
  });

  it.each(INTERFACE_LANGUAGE_CODES)(
    "provides canvas controls and save feedback in %s",
    code => {
      const labels = canvasColorUi[code];
      expect(Object.keys(labels)).toEqual([
        "Canvas color",
        "Use source color",
        "Black",
        "Changed canvas color",
        "Could not change canvas color.",
      ]);
      expect(
        Object.values(labels).every(label => label.trim().length > 0)
      ).toBe(true);
      expect(labels["Use source color"]).not.toBe(labels.Black);
    }
  );

  it("uses the same color in preview and export, carries a gap removal and restores manual black", () => {
    const p = project();
    expect(base(p)).toBe("color=c=black");
    p.clips[0].canvasMatch = match;
    const cut = rippleRemove(p, 4, 5);
    expect(shortCanvasColor(cut, [asset])).toBe("#212d2e");
    expect(base(cut)).toBe("color=c=0x212d2e");
    const black = setShortCanvas(cut, [asset], match, false)!;
    expect(base(black)).toBe("color=c=black");
    expect(shortCanvasColor(black, [asset])).toBeUndefined();
    expect(setShortCanvas(black, [asset], match, true)).toBeUndefined();
    const restored = restoreEditorRevision(
      {
        ...black,
        revisions: [
          {
            id: "r",
            createdAt: "",
            label: "Original",
            duration: cut.duration,
            clips: cut.clips,
            transcript: cut.transcript,
          },
        ],
      },
      0
    );
    expect(base(restored)).toBe("color=c=0x212d2e");
    expect(base(JSON.parse(JSON.stringify(black)))).toBe("color=c=black");
  });

  it("never paints another asset, crop, altered edit, stale project or malformed filter", () => {
    const p = project();
    const clip = p.clips[0];
    clip.canvasMatch = match;
    for (const delta of [
      { size: 1 },
      { id: "other" },
      { createdAt: "other" },
      { height: 700 },
    ])
      expect(shortCanvasColor(p, [{ ...asset, ...delta }])).toBeUndefined();
    expect(shortCanvasColor(p, [{ ...asset, url: "/refreshed" }])).toBe(
      match.color
    );
    for (const delta of [
      { id: "other" },
      { aspectRatio: "1:1" as const },
      { duration: 11 },
      { transcript: [] },
    ])
      expect(shortCanvas({ ...p, ...delta }, [asset])).toBeUndefined();
    for (const delta of [
      { id: "other" },
      { start: 1 },
      { hidden: true },
      { fit: "cover" as const },
      { outPoint: 17 },
      { exposure: 0.1 },
      {
        canvasMatch: {
          ...match,
          enabled: undefined,
        } as unknown as typeof match,
      },
    ])
      expect(
        shortCanvas({ ...p, clips: [{ ...clip, ...delta }] }, [asset])
      ).toBeUndefined();
    for (const color of [
      "#fff",
      "#ffffff",
      "#091855",
      "#212d2e:bad=1",
      "#212d2e\n",
    ]) {
      clip.canvasMatch = { ...match, color };
      expect(base(p)).toBe("color=c=black");
    }
    clip.canvasMatch = match;
    clip.locked = true;
    expect(setShortCanvas(p, [asset], match, false)).toBeUndefined();
  });

  it("rejects sparse, contradictory, untimed and unrelated frames", () => {
    for (const rows of [
      [],
      samples.slice(1),
      samples.slice(0, -1),
      samples.filter((_, i) => i !== 5),
      samples.map((s, i) => (i === 1 ? { ...s, time: NaN } : s)),
      samples.map((s, i) => (i === 4 ? { ...s, rgb: undefined } : s)),
      samples.map((s, i) => (i === 4 ? { ...s, rgb: [45, 45, 46] } : s)),
      samples.map((s, i) => (i === 4 ? { ...s, source: "other" } : s)),
    ])
      expect(matchSamples(key, "short", 5, 15, rows)).toBeUndefined();
  });

  it("needs a solid neutral border and visible foreground", () => {
    const data = new Uint8ClampedArray(128 * 72 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([30, 42, 49, 255], i);
    const frame = { data, width: 128, height: 72 } as ImageData;
    expect(slateColor(frame)).toBeUndefined();
    data.fill(255, 4 * (30 * 128 + 60), 4 * (30 * 128 + 76));
    expect(slateColor(frame)).toEqual([30, 42, 49]);
    data.fill(255, 0, 128 * 4);
    expect(slateColor(frame)).toBeUndefined();
  });

  it("leaves unobserved remote previews alone, without seeking, playing or fetching", async () => {
    const spy = vi.fn();
    const video = {
      currentSrc: asset.url,
      src: asset.url,
      getAttribute: () => asset.url,
      currentTime: 8,
      play: spy,
    } as unknown as HTMLVideoElement;
    const signal = new AbortController().signal;
    expect(
      await sampleShortCanvas(asset, video, [], "short", 5, 15, signal)
    ).toBeUndefined();
    expect(
      await sampleShortCanvas(asset, video, samples, "short", 5, 15, signal)
    ).toEqual(match);
    expect(spy).not.toHaveBeenCalled();
    expect(video.currentTime).toBe(8);
  });
});
