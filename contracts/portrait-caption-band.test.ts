import { expect, it } from "vitest";
import { projectFromEditBlueprint } from "./edit-template-blueprint";
import { CAPTION_BAND_NOTE } from "./editorial-repair-notes";
import { normalizeVisual } from "./clip-visual";
import { keepPortraitCaptionBand } from "./portrait-caption-band";
import type { Asset, EditOperation } from "./workspace";

function setup() {
  const asset = {
    id: "interview", status: "ready", kind: "video", duration: 96, width: 1920, height: 1080,
  } as Asset;
  const project = projectFromEditBlueprint({
    version: 1, aspectRatio: "9:16", duration: 10,
    clips: [{
      id: "reply", assetId: asset.id, label: "Answer", track: "video", fit: "contain",
      start: 0, duration: 10, inPoint: 64, outPoint: 74, locked: false, color: "#345678",
    }],
    transcript: [{
      id: "first", sourceClipId: "reply", start: .1, end: 3.2,
      text: "तो अब मैं ये नहीं कहती कि\nविकिपीडिया से ही करिए सब कुछ।",
    }],
  }, "short", "Test");
  project.captionStyle = "classic";
  project.captionAppearance = {
    fontId: "notosansdevanagari-semibold", size: 5.7, outline: .14,
    wrap: "phrase-v1", maxCharacters: 56, margin: 12, position: "top",
  };
  const proposal: EditOperation = {
    id: "camera", status: "proposed", type: "style", label: "Closer", reason: "Expression",
    confidence: .9, intensity: "balanced", targetClipIds: ["reply"], start: 0, end: 10,
    parameters: { fit: "contain", visual: { scale: 2, x: -49, y: 6 } },
  };
  return { asset, project, proposal };
}

it.each(["", "Fai tu!", "You decide", "आप तय करें"])("reserves the tallest existing rows only once for %j", request => {
  const scene = setup(), original = structuredClone(scene);
  const { project, asset, proposal } = scene;
  const corrected = keepPortraitCaptionBand(project, [asset], [proposal], request)!;
  expect(corrected).toEqual([{
    ...proposal, reason: CAPTION_BAND_NOTE,
    parameters: { fit: "contain", visual: { scale: 2, x: -49, y: 8.53 } },
  }]);
  expect(keepPortraitCaptionBand(project, [asset], corrected, request)).toBeUndefined();
  expect(scene).toEqual(original);
  project.captionAppearance!.position = "bottom";
  proposal.parameters!.visual!.y = -6;
  expect(keepPortraitCaptionBand(project, [asset], [proposal], request)?.[0].parameters?.visual?.y).toBe(-8.53);
});

it("reserves a reply row even while the speaker has not yet started", () => {
  const { project, asset, proposal } = setup();
  const [q] = project.transcript;
  q.text = "क्या हुआ?";
  expect(keepPortraitCaptionBand(project, [asset], [proposal], "")).toBeUndefined();
  project.transcript.push({ ...q, id: "response", start: 1.33, end: 1.71, text: "Yes." });
  const result = () => keepPortraitCaptionBand(project, [asset], [proposal], "");
  expect(result()?.[0].parameters?.visual?.y).toBe(8.53);
  project.transcript[1].text = "No.";
  expect(result()).toBeUndefined();
});

it("keeps the previous shot, the mix, the source clocks and the whole run of answers stable", () => {
  const { project, asset, proposal } = setup();
  const [c] = project.clips;
  project.clips.unshift({ ...c, id: "wide", inPoint: 12, outPoint: 15, duration: 3 });
  project.duration = 13;
  c.start = 3;
  project.transcript[0].start += 3;
  project.transcript[0].end += 3;
  proposal.start += 3 + 1e-12;
  proposal.end += 3;
  const mix: EditOperation = { ...proposal, id: "level", type: "audio", parameters: { volume: 1.2 } };
  const result = keepPortraitCaptionBand(project, [asset], [proposal, mix], "")!;
  expect(result[0].parameters?.visual?.y).toBe(8.53);
  expect(result[0].start).toBe(proposal.start);
  expect(result[1]).toBe(mix);
  expect(result[0].targetClipIds).toEqual(["reply"]);
  c.start += .01;
  expect(keepPortraitCaptionBand(project, [asset], [proposal, mix], "")).toBeUndefined();
});

it("respects intent, existing work, missing evidence, motion and geometry that cannot be safely repaired", () => {
  const omit = (edit: (source: ReturnType<typeof setup>) => void, request = "") => {
    const source = setup();
    edit(source);
    expect(keepPortraitCaptionBand(source.project, [source.asset], [source.proposal], request),
      edit.toString()).toBeUndefined();
  };
  for (const brief of ["Keep my crop", "Fai tu, ma non cambiare la camera", "Color only"])
    omit(() => {}, brief);
  omit(({ project }) => { project.clips[0].locked = true; });
  omit(({ project }) => { project.clips[0].visual = normalizeVisual({ y: 5 }); });
  omit(({ project }) => { project.clips[0].fit = "cover"; });
  omit(({ project }) => { project.clips.push({ ...project.clips[0], id: "layer" }); });
  omit(({ project }) => { project.transcript[0].sourceClipId = "other"; });
  omit(({ project }) => { project.transcript[0].captionSide = "right"; });
  omit(({ project }) => { project.transcript[0].text = "मुझे 🙂"; });
  omit(({ project }) => { project.captionAppearance!.margin = 32; });
  omit(({ project }) => { project.referenceStyleBrief = "Keep the composition"; });
  omit(({ project }) => { project.captionAppearance!.background = "#121212"; });
  omit(({ asset }) => { delete asset.duration; });
  omit(({ asset }) => { asset.duration = 70; });
  omit(({ asset }) => { asset.parentAssetId = "original"; });
  omit(({ asset }) => { asset.width = 1080; });
  omit(({ proposal }) => { proposal.parameters!.visual!.scale = 2.3; });
  omit(({ proposal }) => { proposal.parameters!.visual!.x = -52; });
  omit(({ proposal }) => { proposal.parameters!.visual!.rotation = 1; });
  omit(({ proposal }) => { proposal.parameters!.visual!.flipX = true; });
  omit(({ proposal }) => { proposal.parameters!.fit = "cover"; });
  omit(({ proposal }) => { proposal.parameters!.scaleMove = { from: 1, to: 2 }; });
  omit(({ proposal }) => { proposal.start = 1; });
  omit(({ proposal }) => { proposal.end = 9; });
  omit(({ proposal }) => { proposal.reviewedAt = "2026-12-01"; });
  omit(({ proposal }) => { proposal.provenance = {} as NonNullable<EditOperation["provenance"]>; });
});
