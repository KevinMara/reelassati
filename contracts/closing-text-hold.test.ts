import { describe, expect, it } from "vitest";
import { holdClosingText, CLOSING_TEXT_NOTE } from "./closing-text-hold";
import { normalizeVisual, visualFrame } from "./clip-visual";
import { applyEditOperation } from "./edit-timeline";
import { assertExecutableEditPlan } from "./edit-planning-context";
import type { EditOperation, EditProject } from "./workspace";

function fixture() {
  const end = 12.44;
  const interval = { start: 9.92, end, confidence: 0.95 };
  const picture = {
    version: 1 as const, sourceDuration: end, coverage: "complete" as const,
    reviewedRanges: [{ start: 0, end }],
    regions: [{ ...interval, id: "final", kind: "text" as const,
      rect: { x: 0.1, y: 0.7, width: 0.8, height: 0.1 } }],
    observedText: [{ ...interval, id: "line", text: "The last condition applies.", regionId: "final" }],
  };
  const project = {
    duration: end, frameRate: 25, aspectRatio: "9:16", playhead: 0,
    clips: [{ id: "shot", assetId: "source", track: "video", start: 0,
      inPoint: 0, outPoint: end, duration: end, speed: 1, locked: false, volume: 1 }],
    sourceReviews: [{ assetId: "source", reviewedAt: "2026-01-03T11:00:00Z",
      visualProtection: picture,
      ending: { time: end, completed: true, confidence: 0.9, trailingContent: "meaningful", note: "Final text." } }],
    proposedChanges: [], revisions: [], qualitySignals: [], transcript: [],
  } as unknown as EditProject;
  const op: EditOperation = {
    id: "grade", type: "style", label: "Grade and dissolve", reason: "Fade the closing shot.",
    status: "proposed", intensity: "light", confidence: 0.9,
    targetClipIds: ["shot"], start: 0, end,
    parameters: { contrast: 1.04, visual: { exit: { kind: "dissolve", duration: 1.2 } } },
  };
  return { op, project, picture };
}

describe("protecting a late line of recorded text before signing", () => {
  it("preserves the grade and all other operations through the last rendered frame", () => {
    const { project, op } = fixture();
    const untouched = structuredClone(op);
    const sound: EditOperation = { ...op, id: "sound", type: "sound", parameters: { fadeOut: 1 } };
    const [fixed, other] = holdClosingText(project, [op, sound], "")!;
    expect(other).toBe(sound);
    expect(op).toEqual(untouched);
    expect(fixed.parameters).toEqual({ contrast: 1.04 });
    expect(fixed.reason).toBe(CLOSING_TEXT_NOTE);
    expect(fixed.id).toBe(op.id);
    assertExecutableEditPlan([fixed]);
    const original = applyEditOperation(project, op).clips[0];
    const held = applyEditOperation(project, fixed).clips[0];
    expect(held.contrast).toBe(original.contrast);
    expect(visualFrame(original, 12.4).opacity).toBeCloseTo(1 / 30);
    expect(visualFrame(held, 12.4).opacity).toBe(1);
    expect(holdClosingText(project, [fixed], "")).toBeUndefined();
  });

  it("requires a real grade change, including desaturation and resets", () => {
    const { project, op } = fixture();
    const visual = op.parameters!.visual;
    op.parameters = { contrast: 1, saturation: 1, brightness: 0, visual };
    expect(holdClosingText(project, [op], "")).toBeUndefined();
    op.parameters = { saturation: 0, visual };
    expect(holdClosingText(project, [op], "")?.[0].parameters).toEqual({ saturation: 0 });
    project.clips[0].saturation = 0;
    expect(holdClosingText(project, [op], "")).toBeUndefined();
    op.parameters = { saturation: 1, visual };
    expect(holdClosingText(project, [op], "")?.[0].parameters).toEqual({ saturation: 1 });
  });

  it("uses the source clock and preserves independent entrance settings", () => {
    const { project, op } = fixture();
    Object.assign(project.clips[0], { inPoint: 2, speed: 2, duration: 5.22 });
    op.end = project.duration = 5.22;
    const entrance = { kind: "dissolve" as const, duration: 0.4 };
    op.parameters!.visual!.entrance = entrance;
    expect(holdClosingText(project, [op], "do your best")?.[0].parameters)
      .toEqual({ contrast: 1.04, visual: { entrance } });
    Object.assign(project.clips[0], { inPoint: 2, speed: 0.5, duration: 20.88 });
    op.end = project.duration = 20.88;
    expect(holdClosingText(project, [op], "")).toBeUndefined();
  });

  it.each(["Fade out", "Do your best but fade to black", "Grade only", undefined])(
    "does not replace a scoped direction %j", request => {
      const { project, op } = fixture();
      expect(holdClosingText(project, [op], request)).toBeUndefined();
    }
  );

  const negatives: Record<string, (row: ReturnType<typeof fixture>) => void> = {
    "no evidence": x => { x.project.sourceReviews = []; },
    "unconfirmed ending": x => { x.project.sourceReviews![0].ending!.completed = false; },
    "earlier ending": x => { x.project.sourceReviews![0].ending!.time = 3; },
    "partial coverage": x => { x.project.sourceReviews![0].visualProtection!.coverage = "partial"; },
    "unbound text": x => { x.picture.observedText[0].regionId = "unknown"; },
    "weak region": x => { x.picture.regions[0].confidence = 0.7; },
    "weak text": x => { x.picture.observedText[0].confidence = 0.7; },
    "region arrives late": x => { x.picture.regions[0].start = 11; },
    "region ends early": x => { x.picture.regions[0].end = 12; },
    "text ends early": x => { x.picture.observedText[0].end = 11.5; },
    "persistent heading": x => { x.picture.regions[0].start = x.picture.observedText[0].start = 0; },
    "explicit style": x => { x.project.editStyleTemplate = {} as EditProject["editStyleTemplate"]; },
    "reference": x => { x.project.referenceStyleBrief = "reference"; },
    "existing picture": x => { x.project.clips[0].visual = normalizeVisual({ exit: { kind: "dissolve", duration: 1 } }); },
    "existing fade": x => { x.project.clips[0].fadeOut = 1; },
    "locked clip": x => { x.project.clips[0].locked = true; },
    "earlier trim": x => { x.project.clips[0].outPoint -= 1; },
    "saved choice": x => { x.op.status = "accepted"; },
    "reviewed proposal": x => { x.op.reviewedAt = "2026-01-03T12:00:00Z"; },
    "style source": x => { x.op.parameters!.styleSource = { exampleId: "example", layerId: "layer" }; },
    "standalone dissolve": x => { delete x.op.parameters!.contrast; },
    "short tail": x => { x.op.parameters!.visual!.exit!.duration = 0.2; },
    "audio fade": x => { x.op.parameters!.fadeOut = 1; },
    "anchored exit": x => { x.op.parameters!.visual!.exit!.at = 11; },
    "different transition": x => { x.op.parameters!.visual!.exit!.kind = "zoom"; },
    "partial grade": x => { x.op.start = 2; },
  };
  it.each(Object.keys(negatives))("leaves %s intact", name => {
    const row = fixture();
    negatives[name](row);
    expect(holdClosingText(row.project, [row.op], "")).toBeUndefined();
  });
});
