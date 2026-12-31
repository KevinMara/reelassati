import { it } from "vitest";
import assert from "node:assert/strict";
import { normalizeVisual } from "./clip-visual";
import { applyEditOperation } from "./edit-timeline";
import { assertGradeOnlyPlan, assertGradeOnlyProject, gradeOnlyTargets, parseGradeOnlyRequest } from "./grade-only";
import type { EditOperation, EditProject, TimelineClip } from "./workspace";

const picture = {
  id: "p", track: "video", assetId: "raw", start: 0, duration: 12, inPoint: 0, outPoint: 12,
  label: "Video", locked: false, color: "blue", volume: 0.8,
} satisfies TimelineClip;
const audio = { ...picture, id: "mic", track: "audio", assetId: "mic" } satisfies TimelineClip;
const project = (...clips: TimelineClip[]) =>
  ({ duration: 12, clips, transcript: [], proposedChanges: [] }) as unknown as EditProject;
const range = { start: 7, end: 10 };
const op = { ...range, type: "style", id: "g", status: "proposed", targetClipIds: ["p"],
  parameters: { exposure: 0.25 } } as EditOperation;
const check = (ops: EditOperation[], source = project(picture)) => assertGradeOnlyPlan(source, range, ops);

it("matches only standalone restrictive grade requests in English and Italian", () => {
  for (const text of [
    "only grade seconds 7–10", "Only grade 7–10 seconds.", "Grade only from 7 to 10 seconds",
    "Only grade from 7 to 10 seconds. Change nothing else.", "Only grade 7-10 and keep the rest intact.",
    "Color grade 7s–10s only", "Only grade between seconds 7 and 10. Preserve everything else.",
    "Please only color grade from second 7 through second 10 and leave everything else unchanged.",
    "Grade 00:07-00:10. Don't change anything else.", "Solo correzione colore 7–10 secondi",
    "Fai solo il color grading dal secondo 7 al secondo 10, lascia invariato il resto.",
    "Correggi solo il colore tra 7 e 10 secondi. Non toccare altro.",
  ]) assert.deepEqual(parseGradeOnlyRequest(text), range, text);
  for (const text of ["only grade 7.25s to 10.5s", "solo colore da 7,25 a 10,5 secondi"])
    assert.deepEqual(parseGradeOnlyRequest(text), { start: 7.25, end: 10.5 });
  for (const text of [undefined, "", "grade 7–10 seconds", "don't grade 7-10", "non fare solo colore 7-10",
    "only grade 7-10 and crop", "Only grade 7–10. Add music.", "solo colore 7–10 e taglia il finale",
    "do not only grade 7–10", "Only grade 7–10 but not the face"])
    assert.equal(parseGradeOnlyRequest(text), undefined);
  for (const text of ["only grade 10–7", "solo colore 7–7", "only grade 7–10 or 11–12", "only grade -7–10", "only grade 7 and 10"])
    assert.throws(() => parseGradeOnlyRequest(text));
});

it("requires a real numeric grade, strict bounds, one complete interval and exact identities", () => {
  check([op]);
  for (const parameters of [{}, { exposure: 0 }, { exposure: Infinity }, { tint: NaN }, { contrast: 3 },
    { brightness: 0.6 }, { exposure: 0.2, volume: 1 }, { exposure: 0.2, fit: "cover" },
    { exposure: 0.2, fadeIn: 1 }, { colorLut: null }, { exposure: 0.2, visual: { scale: 2 } }])
    assert.throws(() => check([{ ...op, parameters } as EditOperation]));
  for (const patch of [{ id: "" }, { type: "audio" }, { status: "accepted" }, { start: 0 }, { end: 11 },
    { end: 9 }, { start: NaN }, { end: "10" }, { targetClipIds: [] }, { targetClipIds: ["raw"] },
    { targetClipIds: ["p", "p"] }, { targetClipIds: ["p", "mic"] }])
    assert.throws(() => check([{ ...op, ...patch } as EditOperation], project(picture, audio)));
  assert.throws(() => check([]));
  assert.throws(() => check([op, op]));
  assert.throws(() => check([op, { ...op, id: "another", type: "caption" }]));
  const two = project({ ...picture, duration: 8, outPoint: 8 }, { ...picture, id: "b", start: 8, duration: 4, inPoint: 8 });
  assert.throws(() => check([op], two));
  check([{ ...op, targetClipIds: ["p", "b"] }], two);
  check([{ ...op, end: 8 }, { ...op, id: "g2", start: 8, targetClipIds: ["b"] }], two);
});

it("blocks ambiguous pictures, clock changes, locks and unavailable intervals", () => {
  for (const source of [project(), project(audio), project(picture, picture), project({ ...picture, start: 8 }),
    project({ ...picture, locked: true }), project({ ...picture, fadeOut: 3 }), project({ ...picture, hidden: true }),
    project({ ...picture, linkId: "orphan" }), project({ ...picture, transitionHandle: true }),
    project(picture, { ...picture, id: "b" }), { ...project(picture), duration: 9 },
    { ...project(picture), transcript: [{ id: "t", text: "keep me", start: 6, end: 8 }] }])
    assert.throws(() => assertGradeOnlyProject(source, range));
});

it("permits only the aligned split peer and keeps linked sound, gain and source clocks intact", () => {
  const linked = { ...audio, linkId: "av", volume: 0.6, audioMix: { pan: 0.2, gainKeys: [{ at: 1, gain: 0.9 }] } };
  const pair = project({ ...picture, linkId: "av" }, linked, { ...audio, id: "other", locked: true });
  const targets = gradeOnlyTargets(pair, range);
  assert.deepEqual(targets, ["p", "mic"]);
  const both = { ...op, targetClipIds: targets };
  check([both], pair);
  assert.throws(() => check([op], pair));
  assert.throws(() => check([both], project(pair.clips[0], { ...linked, locked: true })));
  assert.throws(() => check([both], project(pair.clips[0], { ...linked, start: 1 })));
  const next = applyEditOperation(pair, both);
  const pictures = next.clips.filter(c => c.assetId === "raw");
  assert.deepEqual(pictures.map(c => c.exposure), [undefined, 0.25, undefined]);
  assert.deepEqual(JSON.parse(JSON.stringify(next.clips.find(c => c.id === "other"))), pair.clips[2]);
  const peers = next.clips.filter(c => c.assetId === "mic" && c.id !== "other");
  assert.deepEqual(peers.map(c => [c.inPoint, c.outPoint]), [[0, 7], [7, 10], [10, 12]]);
  peers.forEach((c, i) => {
    assert.ok(c.linkId && c.linkId === pictures[i].linkId);
    assert.equal(c.exposure, undefined);
    assert.equal(c.volume, linked.volume);
    assert.deepEqual(c.audioMix, linked.audioMix);
  });
  assertGradeOnlyPlan(pair, { start: 0, end: 12 }, [{ ...op, start: 0, end: 12 }]);
});

it("requires a displayed frame in each graded picture, preserving valid subframe endpoints", () => {
  const valid = (start: number, end: number, frameRate: EditProject["frameRate"] = undefined) =>
    gradeOnlyTargets({ ...project(picture), frameRate }, { start, end });
  assert.throws(() => valid(8.155001, 8.156001));
  assert.deepEqual(valid(7, 7.001), ["p"]);
  assert.throws(() => valid(6.999, 7, 30)); // end exclusive
  assert.deepEqual(valid(8.157, 8.161, 25), ["p"]);
  assert.throws(() => valid(8.157, 8.161, 30));
  assert.deepEqual(valid(8.149, 8.151, 60), ["p"]);
  assert.throws(() => valid(8.149, 8.151, 30));
  const two = project(
    { ...picture, duration: 7.01, outPoint: 7.01 },
    { ...picture, id: "next", start: 7.01, inPoint: 7.01, duration: 4.99 }
  );
  assert.throws(() => gradeOnlyTargets(two, { start: 7.001, end: 9 }));
});

it("leaves unselected visual clocks byte-for-byte unchanged", () => {
  for (const locked of [false, true]) {
    const other: TimelineClip = { ...picture, id: "inset", track: "overlay",
      duration: 1, outPoint: 1, locked, lane: 2, visual: normalizeVisual({ mask: "circle" }) };
    const source = project(picture, other);
    check([op], source);
    const edited = applyEditOperation(source, op);
    const saved = edited.clips.find(c => c.id === other.id);
    assert.equal(JSON.stringify(saved), JSON.stringify(other));
    assert.equal(edited.clips.length, 4);
  }
});
