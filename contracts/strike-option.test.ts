import { expect, it } from "vitest";
import type { EditOperation, EditProject } from "./workspace";
import { alignReplacementConfirmation, selectedStrike, strikeOption, strikeTargets } from "./strike-option";
import { catalogSoundPeakSeconds, editorAudioCatalog } from "./editor-audio-catalog";
import { preflightAutonomousPlan, draftAutonomousPlan } from "./autonomous-execution";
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
  expect(result[0].parameters).toBe(ops[0].parameters);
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
