import { applyEditOperation, rippleRemove } from "./edit-timeline";
import { readReplacementCue, replacementExportClips, verifiedReplacementLinks } from "./replacement-cues";
import { exportFrameRates } from "./export-settings";
import { buildRenderPlan } from "../src/lib/render-plan";
import { moveClipGroup, deleteClipGroup, replaceTimelineClip, pasteClipGroup, splitClipGroup } from "../src/lib/editor-manual";
import { appendEditorRevisions, restoreEditorRevision } from "../src/lib/editor-history";
import { expect, it } from "vitest";
import type { Asset, EditOperation, EditProject, EditRevision, TimelineClip } from "./workspace";
import { alignReplacementConfirmation, selectedStrike, strikeOption, strikeTargets } from "./strike-option";
import { catalogSoundPeakSeconds, editorAudioCatalog } from "./editor-audio-catalog";
import { preflightAutonomousPlan, draftAutonomousPlan, executeAutonomousPlan } from "./autonomous-execution";
import { editPlanQualityAssets } from "./edit-plan-quality";
import { buildEditPlanningContext, resolveEditPlanningReferences } from "./edit-planning-context";

function fixture() {
  const box = { x: .23, y: .32, width: .30, height: .16 };
  const labels = [
    { id: "previous", start: 0, end: 6, regionId: "a", confidence: .95, text: "19" },
    { id: "current", start: 6, end: 9, regionId: "z", confidence: .95, text: "125" },
  ];
  const regions = labels.map(({ regionId, start, end }) =>
    ({ id: regionId, start, end, kind: "text", rect: { ...box }, confidence: .92 }));
  const view = { regions, coverage: "complete", sourceDuration: 9,
    observedText: labels, reviewedRanges: [{ start: 0, end: 9 }] };
  const review = { assetId: "board", reviewedAt: "first", visualProtection: view,
    observations: [
      { start: 3, end: 6, confidence: .9, visualEvidence: "Red line below 19." },
      { start: 6, end: 9, confidence: .9, visualEvidence: "125 appears." },
    ] };
  const project = {
    id: "lesson", duration: 7, frameRate: 30, aspectRatio: "16:9", proposedChanges: [],
    editStyleTemplate: { source: "edit", blueprint: { clips: [] } }, sourceReviews: [review],
    transcript: [{ id: "spoken", text: "Try again", start: 3.04, end: 4.2, sourceClipId: "take" }],
    clips: [{ id: "take", assetId: "board", track: "video", inPoint: 1, outPoint: 8,
      start: 0, duration: 7, label: "Board", locked: false, color: "red" }],
  } as unknown as EditProject;
  const fact = { clipId: "take", assetId: "board", crossedInk: true, reviewedAt: "first" };
  const measurements = [
    { ...fact, state: "strike", textId: "previous", sourceTime: 3.11, quietUntil: 3.54 },
    { ...fact, state: "replace", textId: "current", sourceTime: 6.04, quietUntil: undefined },
  ];
  const source = [{ assetId: "board", input: "original" as const }];
  const option = (request = "") => strikeOption(project, measurements, request, source);
  const choice = { eventId: option()?.eventId, assetId: "catalog:zen-collapse", volume: .12 };
  return { project, option, choice, measurements, labels, regions, view, review };
}

it.each([[25, 2.12], [30, 2.133333], [60, 2.116667]] as const)(
  "uses first presented frame after a trim at %i fps", (fps, expected) => {
    const { project, option } = fixture();
    project.frameRate = fps;
    const event = option("Automatic")!;
    expect(event.start).toBe(expected);
    expect(event.replacement).toBe("125");
    const displayed = Math.ceil(5.04 * fps);
    expect(event.replacementVisible).toEqual({sourceTime:6.04, frame:displayed,
      start:Number((displayed/fps).toFixed(6))});
    expect(event.options.map(o => o.assetId).sort()).toEqual(["catalog:zen-close","catalog:zen-collapse"]);
    expect(event.options.every(o => o.attackSeconds < .01 && o.end + .06 <= event.quietUntil)).toBe(true);
  });

it("preserves the independent confirmation and grade through execution", () => {
  const { project, option, choice } = fixture();
  const assets = editPlanQualityAssets([{ id: "board", kind: "video", status: "ready", duration: 9,
    name: "Board", contentType: "video/mp4", size: 4000, width: 640, height: 360,
    url: "", createdAt: "" }], []);
  const ops = [
    { type: "style", start: 0, end: 7, parameters: { contrast: 1.07 } },
    { type: "sound", start: 5.04, end: 5.302, parameters: { assetId: "catalog:zen-check",volume:.14 } },
  ].map((op,i) => ({...op, id: "op"+i, targetClipIds: ["take"], label: "Edit "+i, reason: "Board" })) as EditOperation[];
  const original = structuredClone(ops);
  const selection = selectedStrike(option(),choice,ops);
  const context = buildEditPlanningContext(project,assets);
  const [sound] = resolveEditPlanningReferences([selection],context,7) as EditOperation[];
  const review = preflightAutonomousPlan(project,[...ops,{...sound,id:"cue"}],assets,undefined,{request:""},[],true);
  expect(review.omittedSounds).toBeUndefined();
  const result = draftAutonomousPlan(project, review.changes, assets);
  const audio = result.draft.clips.filter(c => c.track === "audio").sort((a,b) => a.start-b.start);
  expect(audio.map(c => [c.start,c.volume])).toEqual([[2.133333,.12],[5.04,.14]]);
  expect(audio[0].duration).toBeCloseTo(.310998,6);
  expect(ops).toEqual(original);
});

it("requires both independent clocks, complete coverage and a unique occurrence", () => {
  const changes: ((f: ReturnType<typeof fixture>) => void)[] = [
    f => f.labels[0].confidence = .71,
    f => f.labels[1].start -= .2,
    f => f.labels.push({...f.labels[0],id:"extra",text:"8"}),
    f => f.regions[1].rect.y += .02,
    f => f.view.coverage = "partial",
    f => f.review.observations[0].visualEvidence = "A counter tracks 19 seconds.",
    f => f.review.observations[1].visualEvidence = "The event ends.",
    f => f.project.clips.push({...f.project.clips[0],id:"duplicate"}),
    f => f.project.clips[0].locked = true,
    f => f.project.clips[0].speed = .9,
    f => f.project.clips[0].hidden = true,
    f => f.project.clips[0].muted = true,
    f => f.project.clips[0].linkId = "speech",
    f => f.project.clips[0].fit = "cover",
    f => f.project.referenceStyleBrief = "Follow the reference",
    f => f.project.editStyleTemplate!.source = "reference",
    f => f.measurements.pop(),
    f => f.measurements[0].reviewedAt = "different",
    f => f.measurements[0].assetId = "other",
    f => f.measurements[1].crossedInk = false,
    f => f.measurements[0].sourceTime = NaN,
    f => f.measurements[0].quietUntil = Infinity,
    f => f.measurements[0].quietUntil = 3.49,
    f => f.project.transcript[0].start = 2.45,
  ];
  for (const change of changes) {
    const f = fixture();
    change(f);
    expect(f.option(),String(change)).toBeUndefined();
  }
  const {project, measurements} = fixture();
  expect(strikeOption(project,measurements,"",[{assetId:"board",input:"stills"}])).toBeUndefined();
  expect(strikeTargets(project)).toHaveLength(2);
});

it("requires a fresh bound choice and leaves existing sound and timing alone", () => {
  const { option,choice } = fixture();
  for (const request of ["Use a swipe", "Align on the word", "Only grade", "Automatic, but leave audio alone"])
    expect(option(request)).toBeUndefined();
  const event = option();
  for (const change of [
    { eventId: "wrong" }, { start: 2 }, { syncGraphicLabel:"title" }, { sourceIn:0 },
    { speechId:"line" }, { wordIndex:0 }, { offset:.2 }, { volume:.7 },
    { assetId:"catalog:paint-swipe-01" }, { assetId:"catalog:zen-check" }, { assetId:"catalog:zen-complete" },
  ]) expect(selectedStrike(event,{...choice,...change},[])).toBeUndefined();
  expect(selectedStrike(event,undefined,[])).toBeUndefined();
  for (const op of [
    {type:"sound",parameters:{assetId:"catalog:zen-close",syncGraphicLabel:"button"}},
    {type:"sound",parameters:{assetId:"catalog:chill-lofi"}},
    {type:"style",parameters:{scaleMove:{from:1,to:1.04}}},
    {type:"style",parameters:{saturation:0}},
    {type:"silence"}, {type:"graphic"}, {type:"trim"}, {type:"pacing"}, {type:"audio"},
  ]) expect(selectedStrike(event,choice,[{...op,start:1,end:3} as EditOperation])).toBeUndefined();
});


it("permits clean delegated target clocks with and without a separate sound reference", async () => {
  const { buildReferenceEvidence, referenceEvidenceBrief } = await import("../src/lib/reference-evidence");
  const { project, option, choice, measurements } = fixture();
  const brief = (audio = "present", aspect = "Music mood and sound placement", assetId = "other") =>
    referenceEvidenceBrief(buildReferenceEvidence({ assetId, duration: 12 },
      { review: { audio }, retention: [{ start: .1, end: .35, note: "First cue." }] }, [aspect]));
  const saved = option();
  project.referenceStyleBrief = brief();
  expect(option()).toBeUndefined();
  project.editStyleTemplate = undefined;
  expect(option()).toEqual(saved);
  expect(option("Start the sound at 2")).toBeUndefined();
  expect(selectedStrike(option(),choice,[])).toMatchObject({ start: 2.133333 });
  const measured = {
    basis: "local-decoded-channels-v1" as const, duration: 12, channels: 2,
    peakDbfs: -9, rmsDbfs: -27, quiet: [[4, 5]] as [number, number][], accents: [5],
  };
  const local = (accents: number[]) => referenceEvidenceBrief(buildReferenceEvidence({
    assetId: "other", duration: 12,
    localAudio: { assetId: "other", sourceDuration: 12, measured: { ...measured, accents } },
  }, { review: { audio: "unknown" } }, ["Music mood and sound placement"]));
  project.referenceStyleBrief = local([5]);
  expect(option()).toEqual(saved);
  expect(selectedStrike(option(),choice,[])).toMatchObject({ start: 2.133333 });
  project.referenceStyleBrief = local([]);
  expect(option()).toBeUndefined();
  for (const other of [brief("absent"),brief("unknown"),brief("present","Cut pacing"),
    brief("present","Music mood and sound placement","board"),brief()+" Use the same clock.",
    "Use the reference cue at 2 seconds.",brief().replace('"version":1','"version":2')]) {
    project.referenceStyleBrief = other;
    expect(option()).toBeUndefined();
  }
  project.referenceStyleBrief = undefined;
  expect(option("Fai tu")).toEqual(saved);
  measurements[0].quietUntil = 3.48;
  expect(option()).toBeUndefined();
});

it("keeps the existing same-region unstyled correction on its original path", () => {
  const { project, labels, regions, review, option } = fixture();
  project.editStyleTemplate = undefined;
  project.transcript = [];
  labels[1].regionId = labels[0].regionId;
  regions[0].end = regions[1].end;
  regions.pop();
  review.observations[0].visualEvidence = "19 is crossed out.";
  expect(strikeTargets(project)).toEqual([]);
  expect(option()).toBeUndefined();
});

function confirmation(id = "zen-complete", cut = .2) {
  const { project, measurements } = fixture();
  const sound = editorAudioCatalog.find(s => s.id === id)!;
  const at = 5.04;
  const start = at - catalogSoundPeakSeconds(sound);
  const rows = measurements.map(m => m.state === "replace" ? { ...m, quietUntil: 6.96 } : m);
  const ops = [
    { type: "sound", start, end: start + sound.duration, label: "Confirmation on 125",
      parameters: { assetId: "catalog:" + id, sourceIn: 0, volume: .12 } },
    { type: "silence", start: 4.52, end: 4.52 + cut },
    { type: "sound", start: 0, end: 7,
      parameters: { assetId: "catalog:chill-lofi", volume: .1 } },
  ].map((o,i) => ({ ...o, id: "op"+i, targetClipIds: ["take"], status: "proposed" })) as EditOperation[];
  const cue = { sceneId: "chapter", edge: "start", align: "peak" };
  const run = (raw: unknown = { cue }, request = "", input: "original" | "stills" = "original") =>
    alignReplacementConfirmation(ops,project,rows,request,[{ assetId: "board",input }],[raw,{},{}]);
  return { project, rows, ops, cue, run };
}

it.each(["zen-complete","zen-checkpoint"])("keeps all of %s on a distinct quiet replacement after a non-frame cut", id => {
  const { ops, run, project } = confirmation(id, .237);
  // The strike overlaps this speech. The independently quiet answer remains eligible.
  project.transcript[0].start = 2;
  const copy = structuredClone(ops);
  const result = run();
  expect(result[0].start - .237).toBeCloseTo(145/30,6);
  expect(result[0].end-result[0].start).toBeCloseTo(ops[0].end-ops[0].start,6);
  expect(result[0].parameters).toEqual({ ...ops[0].parameters, replacementCue: {
    projectId: "lesson", operationId: "op0", sourceClipId: "take",
    sourceAssetId: "board", sourceTime: 6.04,
    delay: result[0].start - 5.04, reviewedAt: "first", textId: "current",
  } });
  expect(result.slice(1)).toEqual(ops.slice(1));
  expect(ops).toEqual(copy);
});

it("keeps ambiguous confirmations and cuts hiding the rejection untouched", () => {
  for (const label of ["Do not confirm 125", "Confirm 19 not 125", "Confirmation on 0125",
    "Confirmation on 125 or 19", "Confirmation on 125.5", "Non dare conferma su 125"]) {
    const f = confirmation();
    f.ops[0].label = label;
    expect(f.run(), label).toBe(f.ops);
  }
  for (const reason of ["Don't confirm 125", "Confirm 19 instead", "Evita il suono", "No confirmar 125"]) {
    const f = confirmation();
    f.ops[0].reason = reason;
    expect(f.run(), reason).toBe(f.ops);
  }
  const f = confirmation();
  Object.assign(f.ops[1], { start: 2, end: 2.5 });
  expect(f.run()).toBe(f.ops);
});

it("aligns the attack with the first presented answer even just past a delivery frame", () => {
  for (const label of ["Confirmation chime on the 125 reveal", "Soft confirmation on the 125 swap", "Conferma su 125"]) {
    const f = confirmation("zen-complete", .24);
    f.rows[1].sourceTime += 1e-9;
    f.ops[0].label = label;
    expect(f.run()[0].start - .24).toBeCloseTo(145/30, 6);
  }
});

it("preserves explicit or linked cues, requests, signed changes and competing accents", () => {
  const {ops,cue,run} = confirmation();
  for (const raw of [null, { cue, start: ops[0].start }, { cue, end: ops[0].end },
    { cue: { ...cue, align: "start" } }, { cue: { ...cue, wordIndex: 2 } },
    { cue: { ...cue, speechId: "word" } }, { cue, parameters: { syncGraphicLabel: "arrow" } },
    { cue, status: "accepted" }]) expect(run(raw)).toBe(ops);
  expect(run({cue},"Use my exact peak")).toBe(ops);
  expect(run({cue},"","stills")).toBe(ops);
  ops[0].status = "accepted";
  expect(run()).toBe(ops);
  ops[0].status = "proposed";
  ops[0].parameters!.syncGraphicSourceTime = 0;
  expect(run()).toBe(ops);
  delete ops[0].parameters!.syncGraphicSourceTime;
  ops[2].parameters!.assetId = "catalog:zen-close";
  expect(run()).toBe(ops);
});

it("requires both clocks and an intact quiet tail, with no second trim across the sound", () => {
  for (const key of ["speech","clock","cut","quiet","stale","name","offset","bed","swipe"]) {
    const {rows,ops,run,project} = confirmation();
    if (key === "speech") project.transcript[0].end = 5.2;
    if (key === "clock") rows[1].sourceTime += .08;
    if (key === "cut") ops[1].end = 5.1;
    if (key === "quiet") rows[1].quietUntil = 6.5;
    if (key === "stale") rows[0].reviewedAt = "previous";
    if (key === "name") ops[0].label = "Confirmation on 19";
    if (key === "offset") ops[0].parameters!.sourceIn = .01;
    if (key === "bed") ops[2].parameters!.volume = .5;
    if (key === "swipe") ops[0].parameters!.assetId = "catalog:paint-swipe-01";
    expect(run(), key).toBe(ops);
  }
});

const at = (p: EditProject, id: string) => p.clips.find(c => c.id === id)!;
const hit = (p: EditProject) => at(p, "op0");
function linkedConfirmation(imported = false) {
  const { project, run } = confirmation("zen-complete", .237);
  const assets = editPlanQualityAssets([{
    id: "board", kind: "video", status: "ready", duration: 9, width: 640, height: 360,
  } as Asset], []);
  const ops = run();
  project.proposedChanges = structuredClone(ops);
  project.revisions = [];
  if (imported) {
    assets.push({ ...assets.find(a => a.id === ops[0].parameters!.assetId)!,
      id: "owned", variantGroupId: "builtin-audio:zen-complete" });
    ops[0].parameters!.assetId = "owned";
  }
  const draft: EditProject = JSON.parse(JSON.stringify(executeAutonomousPlan(project, ops, assets)));
  const parent = at(draft, hit(draft).replacementLink!.pictureId);
  const move = (p: EditProject, c: TimelineClip = parent, delta = .4) =>
    moveClipGroup(p, [c.id], c.id, c.start + delta, c.lane ?? 1);
  return { draft, assets, parent, move, start: hit(draft).start };
}

it("tracks the measured occurrence after a non-frame ripple and undoes each edit once", () => {
  const { draft, parent, move, start } = linkedConfirmation();
  expect(parent.id).not.toBe("take");
  expect(start).toBeCloseTo(145/30, 6);
  const moved = move(draft);
  expect(hit(moved).start).toBeCloseTo(start + .4, 6);
  const removed = deleteClipGroup(draft, [parent.id]);
  expect(hit(removed)).toBeUndefined();
  expect(hit(deleteClipGroup(draft, ["take"]))).toEqual(hit(draft));
  expect(at(deleteClipGroup(draft, ["op0"]), parent.id)).toEqual(parent);
  const revision = (p: EditProject, id: string): EditRevision =>
    ({ id, label: id, createdAt: "", clips: p.clips, transcript: p.transcript, duration: p.duration });
  for (const change of [moved, removed]) {
    const saved = { ...change, ...appendEditorRevisions(draft, [revision(change, "after")], revision(draft, "before")) };
    const undone = restoreEditorRevision(saved, 0);
    expect(undone.clips).toEqual(draft.clips);
    expect(restoreEditorRevision(undone, 1).clips).toEqual(change.clips);
  }
  const fresh = rippleRemove(draft, 1.2, 1.35);
  // The actual event moves by 150 ms. Its first visible tick moves by five frames.
  expect(hit(fresh).start).toBeCloseTo(140 / 30, 6);
  expect(hit(move(fresh, at(fresh, parent.id))).start).toBeCloseTo(152 / 30, 6);
  const through = rippleRemove(draft, start - .1, start + .1);
  expect(through.clips.some(c => c.assetId === hit(draft).assetId)).toBe(false);
  expect(hit(draft).start).toBe(start);
});

it("uses the retained half-open piece, the inspector and the shared operation path", () => {
  const { draft, parent, move, start } = linkedConfirmation();
  const event = parent.start + 6.04 - parent.inPoint;
  const split = splitClipGroup(draft, [parent.id], event, () => "child").project;
  expect(hit(split).replacementLink?.pictureId).toBe("child");
  expect(hit(move(split, at(split, "child"))).start).toBeCloseTo(start + .4, 6);
  const shifted = replaceTimelineClip(draft, parent.id, { ...parent, start: parent.start + 1 });
  expect(hit(shifted).start).toBeCloseTo(start + 1, 6);
  const trimmed = replaceTimelineClip(draft, parent.id, {
    ...parent, inPoint: 6.15, duration: parent.outPoint - 6.15,
  });
  expect(hit(trimmed)).toBeUndefined();
  const apply = (type: "move" | "delete") => applyEditOperation(draft, {
    ...draft.proposedChanges[0], type, targetClipIds: [parent.id], id: "separate",
    parameters: { destination: parent.start + .3 },
  });
  expect(hit(apply("move")).start).toBeCloseTo(start + .3, 6);
  expect(hit(apply("delete"))).toBeUndefined();
  const duplicate = pasteClipGroup(draft, [hit(draft)], .5, () => "pasted").project;
  expect(at(duplicate, "pasted").replacementLink).toBeUndefined();
  expect(at(deleteClipGroup(duplicate, [parent.id]), "pasted").start).toBeCloseTo(.5);
});

it("protects locks, independent retiming and manual trims without retroactive relinking", () => {
  const { draft, parent, move, start } = linkedConfirmation();
  const locked = structuredClone(draft);
  hit(locked).locked = true;
  expect(() => move(locked)).toThrow(/Unlock/);
  expect(() => deleteClipGroup(locked, [parent.id])).toThrow(/Unlock/);
  const sound = hit(draft);
  const gain = replaceTimelineClip(draft, sound.id, { ...sound, volume: .07 });
  expect(hit(move(gain)).volume).toBe(.07);
  expect(hit(move(gain)).start).toBeCloseTo(start + .4);
  const moved = move(draft, sound, .1);
  const back = move(moved, hit(moved), -.1);
  const trimmed = replaceTimelineClip(draft, sound.id, { ...sound, duration: .2, outPoint: .2 });
  for (const q of [back, trimmed]) {
    expect(hit(q).replacementLink).toBeUndefined();
    expect(hit(move(q)).start).toBeCloseTo(start, 6);
    expect(hit(deleteClipGroup(q, [parent.id]))).toEqual(hit(q));
  }
});

it("will not infer a link from matching words, markers on another occurrence or stale state", () => {
  const { draft, parent, move, start } = linkedConfirmation();
  const changes = [
    (q: EditProject) => { delete hit(q).replacementLink; },
    (q: EditProject) => { q.id = "different"; },
    (q: EditProject) => { hit(q).assetId = "substitute"; },
    (q: EditProject) => { hit(q).graphicCue = { graphicClipId: "title", edge: "start" }; },
    (q: EditProject) => { q.sourceReviews![0].reviewedAt = "later"; },
    (q: EditProject) => { at(q, parent.id).assetId = "replacement"; },
    (q: EditProject) => { q.clips.push({ ...parent, id: "ambiguous" }); },
    (q: EditProject) => { q.proposedChanges[0].targetClipIds = ["another"]; },
    (q: EditProject) => { q.proposedChanges[0].parameters!.replacementCue!.sourceTime += .1; },
    (q: EditProject) => { q.proposedChanges = []; },
  ];
  for (const mutate of changes) {
    const q = structuredClone(draft);
    mutate(q);
    expect(hit(move(q)).start).toBe(start);
    expect(hit(deleteClipGroup(q, [parent.id])).start).toBe(start);
  }
});

it("checks catalog identity and accepted operation provenance on state recovery", () => {
  const { draft, assets } = linkedConfirmation(true);
  const op = draft.proposedChanges[0];
  expect(op.parameters?.assetId).toBe("catalog:zen-complete");
  expect(hit(draft).assetId).toBe("owned");
  const marker = op.parameters!.replacementCue!;
  for (const value of [null, [], { ...marker, delay: NaN }, { ...marker, extra: true },
    { ...marker, sourceTime: -1 }, { ...marker, projectId: "x".repeat(257) }])
    expect(readReplacementCue(value)).toBeUndefined();
  const context = buildEditPlanningContext(draft, assets);
  const [untrusted] = resolveEditPlanningReferences([{
    type: "sound", start: 0, end: .1, parameters: { assetId: "catalog:zen-complete", replacementCue: marker },
  }], context, draft.duration) as EditOperation[];
  expect(untrusted.parameters?.replacementCue).toBeUndefined();
  expect(hit(verifiedReplacementLinks(draft, assets)).replacementLink).toBeUndefined();
  op.provenance = { operation: "edit-planning", marking: { status: "verified" } } as EditOperation["provenance"];
  expect(hit(verifiedReplacementLinks(draft, assets)).replacementLink).toEqual(hit(draft).replacementLink);
  for (const list of [assets.filter(a => a.id !== "owned"), assets.filter(a => a.id !== "board"),
    assets.map(a => a.id === "owned" ? { ...a, variantGroupId: "other" } : a)])
    expect(hit(verifiedReplacementLinks(draft, list)).replacementLink).toBeUndefined();
});

it("recomputes the first visible frame after fractional moves, including a return to the original clock", () => {
  const { draft, parent, move, start } = linkedConfirmation(true);
  for (const delta of [.01, .018, -.01, -.037, .033, .2]) {
    const next = move(draft, parent, delta);
    const picture = at(next, parent.id);
    const event = picture.start + 6.04 - picture.inPoint;
    expect(hit(next).start).toBeCloseTo(Math.ceil(event * 30 - 1e-8) / 30, 6);
    expect(hit(next).replacementLink).toEqual(hit(draft).replacementLink);
    const reopened = JSON.parse(JSON.stringify(next));
    const reset = move(reopened, at(reopened, parent.id), -delta);
    expect(hit(reset).start).toBeCloseTo(start, 6);
    expect(hit(reset).replacementLink).toEqual(hit(draft).replacementLink);
  }
  const changed = replaceTimelineClip(draft, parent.id, {
    ...parent, speed: 1.5, duration: (parent.outPoint - parent.inPoint) / 1.5,
  });
  const shifted = parent.start + (6.04 - parent.inPoint) / 1.5;
  expect(hit(changed).start).toBeCloseTo(Math.ceil(shifted * 30 - 1e-8) / 30, 6);
});

it("retains a verified ripple link across another move and leaves an independently timed sound detached", () => {
  const { draft, parent, move, assets } = linkedConfirmation(true);
  draft.proposedChanges[0].provenance = {
    operation: "edit-planning", marking: { status: "verified" },
  } as EditOperation["provenance"];
  const cut = rippleRemove(draft, 1.2, 1.35);
  const reopened = verifiedReplacementLinks(JSON.parse(JSON.stringify(cut)), assets);
  expect(hit(reopened).replacementLink?.pictureId).toBe(parent.id);
  const shifted = move(reopened, at(reopened, parent.id), .4);
  expect(hit(shifted).start).toBeCloseTo(152 / 30, 6);
  const separate = move(reopened, hit(reopened), -.013);
  const manual = hit(separate).start;
  expect(hit(separate).replacementLink).toBeUndefined();
  expect(hit(move(separate, at(separate, parent.id), .4)).start).toBe(manual);
});

it.each(exportFrameRates)("samples a linked confirmation on the %i fps delivery clock without editing the timeline", frameRate => {
  const { draft, assets, parent } = linkedConfirmation(true);
  draft.frameRate = 30;
  draft.aspectRatio = "1:1";
  const frozen = structuredClone(draft);
  expect(draft.clips.some(c => c.graphic)).toBe(false);
  const event = parent.start + 6.04 - parent.inPoint;
  const first = Math.ceil(event * frameRate - 1e-8) / frameRate;
  const override = replacementExportClips(draft, draft.clips, assets, frameRate);
  expect(override.find(c => c.id === "op0")?.start).toBeCloseTo(first, 6);
  expect(override.filter(c => c.id !== "op0")).toEqual(draft.clips.filter(c => c.id !== "op0"));
  const plan = buildRenderPlan(draft, assets, new Set(["board", "owned"]), { resolution: 720, frameRate });
  const graph = plan.args[plan.args.indexOf("-filter_complex") + 1];
  expect(graph).toContain("adelay=" + Math.round(first * 48000) + "S:all=1");
  expect(draft).toEqual(frozen);
});

it("respects clocks and exclusions when switching the export rate", () => {
  const { draft, assets, parent } = linkedConfirmation(true);
  draft.frameRate = 30;
  const timing = (p: EditProject, a = assets) =>
    replacementExportClips(p, p.clips, a, 25).find(c => c.id === "op0")!.start;
  expect(timing(draft)).not.toBeCloseTo(hit(draft).start, 3);
  const changes = [
    (q: EditProject) => { hit(q).locked = true; },
    (q: EditProject) => { hit(q).muted = true; },
    (q: EditProject) => { hit(q).start += .019; },
    (q: EditProject) => { hit(q).inPoint = .1; },
    (q: EditProject) => { hit(q).speed = 2; },
    (q: EditProject) => { at(q, parent.id).hidden = true; },
    (q: EditProject) => { at(q, parent.id).locked = true; },
    (q: EditProject) => { delete hit(q).replacementLink; },
    (q: EditProject) => { q.sourceReviews![0].reviewedAt = "stale"; },
    (q: EditProject) => { q.proposedChanges[0].parameters!.sourceIn = .01; },
    (q: EditProject) => { q.proposedChanges[0].parameters!.syncGraphicLabel = "Chosen cue"; },
    (q: EditProject) => { q.clips.push({ ...parent, id: "another" }); },
    (q: EditProject) => { q.duration = 4.82; },
  ];
  for (const change of changes) {
    const next = structuredClone(draft);
    change(next);
    expect(timing(next)).toBe(hit(next).start);
  }
  expect(timing(draft, assets.filter(a => a.id !== "owned"))).toBe(hit(draft).start);
  const noLink = structuredClone(draft);
  delete hit(noLink).replacementLink;
  expect(replacementExportClips(noLink, noLink.clips, assets, 25)).toBe(noLink.clips);
});

it.each([25, 60])("keeps a contiguous audio join intact on a %i fps delivery clock", rate => {
  const { draft, assets } = linkedConfirmation(true);
  draft.frameRate = 30;
  const sound = hit(draft);
  const projected = replacementExportClips(draft, draft.clips, assets, rate).find(c => c.id === sound.id)!;
  const change = projected.start - sound.start;
  expect(Math.abs(change)).toBeGreaterThan(.005);
  const neighbor = { ...sound, id: "separate", locked: true,
    start: sound.start + (change > 0 ? sound.duration : -sound.duration),
    replacementLink: undefined };
  draft.clips.push(neighbor);
  const before = structuredClone(draft);
  expect(replacementExportClips(draft, draft.clips, assets, rate)).toEqual(before.clips);
  expect(draft).toEqual(before);
  neighbor.lane = (sound.lane ?? 1) + 1;
  const separate = replacementExportClips(draft, draft.clips, assets, rate);
  expect(separate.find(c => c.id === sound.id)).toEqual(projected);
  expect(separate.find(c => c.id === neighbor.id)).toBe(neighbor);
});
