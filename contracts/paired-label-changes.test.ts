import { expect, it } from "vitest";
import { creativeDirection } from "./creative-direction";
import { labelChanges, pictureBeats } from "./picture-beats";
import { pairedLabelChanges, type PairedLabelInput } from "./paired-label-changes";
import type { SourceVisualEvidence } from "./source-visual-evidence";
import type { EditProject } from "./workspace";

function fixture(action?: string) {
  const edges = action ? [0, 3, 6, 9] : [0, 3, 9];
  const view: SourceVisualEvidence = {
    version: 1, sourceDuration: 9, coverage: "complete", reviewedRanges: [{ start: 0, end: 9 }],
    regions: ["heading", "field", "state"].map((id, i) => ({
      id, start: 0, end: 9, kind: "text", confidence: .96,
      rect: { x: .1, y: .1 + .2 * i, width: .3, height: .09 },
    })),
    observedText: [
      { id: "h", regionId: "heading", text: "Guide", start: 0, end: 9, confidence: .95 },
      ...edges.slice(1).flatMap((end, i) => ["field", "state"].map(regionId => ({
        id: regionId + i, regionId, start: edges[i], end, text: regionId + " value " + i, confidence: .96,
      }))),
    ],
  };
  if (action) view.regions.push({
    id: "tool", kind: "demonstration", confidence: .92, start: 0, end: 9,
    rect: { x: .1, y: .7, width: .8, height: .2 },
  });
  return {
    duration: 9, transcript: [], clips: [
      { id: "shot", assetId: "a", start: 0, duration: 9, inPoint: 0, outPoint: 9,
        speed: 1, track: "video", lane: 1 },
    ],
    sourceReviews: [{
      assetId: "a", reviewedAt: "2026-03-09", captions: action ? "present" : "absent",
      visualProtection: view, moments: [],
      observations: [
        { start: 0, end: 3, visualEvidence: "Il playhead avanza.", audioEvidence: "", confidence: .85 },
        { start: 3, end: 6, visualEvidence: action ?? "La linea attraversa un campo.",
          audioEvidence: "", confidence: .9 },
      ],
    }],
  } as unknown as EditProject;
}

function measured(p: EditProject, direction = ""): PairedLabelInput {
  const rows = labelChanges(p).map(({ clip, text }) => ({
    clipId: clip.id, textId: text.id, sourceTime: text.start + .125,
  }));
  return { direction, packet: [{ assetId: "a", input: "original" }], beats: pictureBeats(p, rows) };
}

const cursor = "Il cursore afferra il bordo e lo trascina a sinistra.";

it("compares changed fields while retaining movement and the clean alternative", () => {
  const p = fixture();
  const baseline = creativeDirection(p);
  const input = measured(p, "Fai tu!");
  const picked = creativeDirection(p, undefined, undefined, [], input);
  expect(picked.options.map(o => o.form)).toEqual(["contrast", ...baseline.options.map(o => o.form)]);
  expect(picked.options[0].anchors).toEqual([
    expect.objectContaining({ clipId: "shot", at: 3.125, until: 9 }),
  ]);
  expect(JSON.stringify(picked)).not.toContain("field value");
});

it("ranks the visible operation and result, with one candidate per treatment", () => {
  for (const action of [cursor, "The cursor drags the edge.", "A cursor moves. A cursor grabs the handle."]) {
    const p = fixture(action);
    const picked = creativeDirection(p, undefined, undefined, [], measured(p));
    expect(picked.options[0].form).toBe("demonstration");
    expect(picked.options.filter(o => o.form === "demonstration")).toHaveLength(1);
    expect(picked.options[0].anchors.map(a => a.at)).toEqual(expect.arrayContaining([3.125, 6.125]));
    expect(picked.options.at(-1)?.form).toBe("preserve");
  }
});

it("ignores instructions, quotes, uncertain evidence and language outside the supported observations", () => {
  for (const action of [
    "A cursor does not grab the edge.", "Il cursore non trascina il bordo.",
    "The cursor might drag the edge.", "La scritta dice «Il cursore afferra il bordo».",
    "The caption reads 'A cursor drags the edge'.", "スクリーンに表示", "A cursor is visible.",
  ]) {
    const p = fixture(action);
    expect(pairedLabelChanges(p, measured(p)), action).toEqual([]);
  }
});

it("requires both measured fields and both sides of each represented state", () => {
  const p = fixture(cursor);
  const input = measured(p);
  const sample = (times: number[]) => pairedLabelChanges(p, {
    ...input, packet: [{ assetId: "a", input: "stills", times }],
  });
  expect(sample([1, 4, 7])).toHaveLength(2);
  expect(sample([1, 7])).toEqual([]);
  expect(pairedLabelChanges(p, { ...input, packet: [{ assetId: "a", input: "indirect" }] })).toEqual([]);
  expect(pairedLabelChanges(p, { ...input, packet: [{ assetId: "other", input: "original" }] })).toEqual([]);
  input.beats[0].at += .05;
  expect(pairedLabelChanges(p, input)).toEqual([]);
});

it("does not override explicit directions, protected edits or ambiguous geometry", () => {
  const p = fixture();
  const input = measured(p);
  expect(pairedLabelChanges(p, measured(p, "Fai tu, ma non cambiare il ritmo"))).toEqual([]);
  expect(pairedLabelChanges({ ...p, referenceStyleBrief: "match this" }, input)).toEqual([]);
  expect(pairedLabelChanges({ ...p, editStyleTemplate: {} } as EditProject, input)).toEqual([]);
  expect(pairedLabelChanges({ ...p, analyzerOptimization: {} } as EditProject, input)).toEqual([]);
  expect(pairedLabelChanges(p, { ...input, beats: [input.beats[0], input.beats[0]] })).toEqual([]);
  for (const change of [{ locked: true }, { hidden: true }, { fit: "cover" as const }]) {
    const q = structuredClone(p);
    Object.assign(q.clips[0], change);
    expect(pairedLabelChanges(q, input)).toEqual([]);
  }
  for (const change of ["heading", "overlap", "coverage", "confidence", "face"]) {
    const q = structuredClone(p);
    const v = q.sourceReviews![0].visualProtection!;
    if (change === "heading") v.observedText.shift();
    if (change === "overlap") v.regions[1].rect = v.regions[2].rect;
    if (change === "coverage") v.coverage = "partial";
    if (change === "confidence") v.observedText[1].confidence = .7;
    if (change === "face") v.regions.push({ ...v.regions[1], kind: "face", id: "face" });
    expect(pairedLabelChanges(q, input), change).toEqual([]);
  }
});

it("projects multiple placements independently and vetoes an overlapping picture only there", () => {
  const p = fixture(cursor);
  p.clips.push({ ...p.clips[0], start: 9, id: "later", inPoint: 1, duration: 4, speed: 2 });
  p.duration = 13;
  const input = measured(p);
  const changes = pairedLabelChanges(p, input);
  expect(changes.map(c => [c.clipId, c.at])).toEqual([
    ["shot", 3.125], ["shot", 6.125], ["later", 10.0625], ["later", 11.5625],
  ]);
  p.clips.push({ ...p.clips[0], lane: 2, id: "cover", start: 10.75, duration: .6, outPoint: .6 });
  expect(pairedLabelChanges(p, input)).toEqual(changes.slice(0, 2));
});
