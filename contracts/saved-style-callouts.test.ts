import { rippleRemove } from "./edit-timeline";
import { numberHoldSuggestion, projectDisplayCaptions } from "./speech-cut-boundaries";
import { captionRuns } from "./caption-runs";
import { captionMotionFrame } from "./caption-motion";
import { getCaptionPreset } from "./editor-presets";
import { numberRevealAt, withNumberReveals } from "./number-reveal";
import { verifiedReplacementLinks } from "./replacement-cues";
import { executeAutonomousPlan } from "./autonomous-execution";
import { revealCorrection } from "../src/lib/reveal-correction";
import { moveClipGroup, deleteClipGroup, splitClipGroup, replaceTimelineClip } from "../src/lib/editor-manual";

import { expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { captureEditBlueprint } from "./edit-template-blueprint";
import { captureEditStyle, normalizeEditStyleTemplate } from "./edit-style-template";
import { editPlanQualityAssets } from "./edit-plan-quality";
import { draftAutonomousPlan } from "./autonomous-execution";
import { graphicFrame, normalizeGraphic } from "./motion-graphics";
import { exportFrameRates } from "./export-settings";
import { graphicAssEvents } from "../src/lib/graphic-ass";
import { savedStyleCallouts } from "./saved-style-callouts";

function fixture(lines = ["what gate do we need?", "no de puerta 14", "sale de puerta 28"]) {
  const title = lines[0].split(" ")[1];
  const old = lines[1].split(" ").at(-1)!;
  const next = lines[2].split(" ").at(-1)!;
  const durations = [[.3,1.6],[3.6,4.25],[5.25,6.4]];
  const transcript = lines.map((text,i) => {
    const [start,end] = durations[i];
    const parts = text.split(" "), step = (end-start)/parts.length;
    return {text,start,end,sourceClipId:"take",id:"chat-caption-"+i,
      words: parts.map((text,j) => ({text,start:start+j*step,end:start+(j+1)*step}))};
  });
  const labels = [
    { id:"from", start:0, end:7.2, regionId:"before", confidence:.95, text:old },
    { id:"to", start:7.2, end:9.3, regionId:"after", confidence:.95, text:next },
    { id:"title", start:0, end:9.3, regionId:"name", confidence:.95, text:title.toUpperCase() },
  ];
  const regions = labels.map(({regionId,start,end}) => ({
    id:regionId,start,end,kind:"text",confidence:.95,rect:regionId === "name"
      ? {x:.1,y:.27,width:.27,height:.07} : {x:.1,y:.34,width:.3,height:.18},
  }));
  const review = {
    assetId:"card", reviewedAt:"saved", captions:"absent", observations:[
      {start:4.5,end:7.2,confidence:.95,visualEvidence:"Red line across "+old},
      {start:7.2,end:9.3,confidence:.95,visualEvidence:"Digits now read "+next},
    ],
    visualProtection:{version:1,regions,observedText:labels,coverage:"complete",
      sourceDuration:9.3,reviewedRanges:[{start:0,end:9.3}]},
  };
  const p = {
    id:"sample",frameRate:30,duration:9.3,aspectRatio:"1:1",proposedChanges:[],revisions:[],
    sourceReviews:[review],sourceSpeech:[{assetId:"card",segments:structuredClone(transcript)}],
    transcript, clips:[{id:"take",track:"video",assetId:"card",start:0,duration:9.3,inPoint:0,outPoint:9.3,
      label:"Schedule",locked:false,color:"red"}],
  } as unknown as EditProject;
  const archive = structuredClone(p);
  for (const [i,id] of ["motion-13753b973019","motion-8fe360f467f8"].entries()) {
    archive.clips.push({...archive.clips[0],id:"title-"+i,track:"overlay",assetId:undefined,
      start:2+i*4,duration:2,outPoint:2,graphic:normalizeGraphic({
        native:{id,values:{},enter:.5,exit:.5},kind:"text",text:i ? "Very good" : "Welcome",
        color:"#FFFFFF",accent:i ? "#166143" : "#583379",animation:"none",
      })});
  }
  p.editStyleTemplate = normalizeEditStyleTemplate({id:"story",name:"Saved",source:"edit",
    profile:captureEditStyle(archive),blueprint:captureEditBlueprint(archive)});
  const assets = editPlanQualityAssets([{id:"card",kind:"video",status:"ready",name:"Schedule",
    contentType:"video/mp4",size:5000,width:300,height:500,url:"",createdAt:"",duration:9.3} as Asset],[]);
  const changes = [
    ...[[0,1.8],[4.4,9.3]].map(([start,end]) => ({type:"graphic",start,end,
      parameters:{graphicMode:"create",graphic:normalizeGraphic({kind:"arrow",x:57,y:43,rotation:180,color:"#ABCDEF"})}})),
    {type:"style",start:0,end:9.3,parameters:{contrast:1.04}},
    {type:"sound",start:7.2,end:7.502,parameters:{assetId:"catalog:zen-check",volume:.12}},
  ].map((op,i) => ({...op,id:"op"+i,targetClipIds:["take"],status:"proposed",label:"Entry",reason:"Review"})) as EditOperation[];
  const stamp = {clipId:"take",assetId:"card",reviewedAt:"saved",crossedInk:true};
  const measures = [
    {...stamp,state:"strike",textId:"from",sourceTime:4.5,quietUntil:5.2},
    {...stamp,state:"replace",textId:"to",sourceTime:7.2},
  ];
  const run = (request="", checkpoint?: () => void) => savedStyleCallouts(p,changes,assets,request,measures,
    [{assetId:"card",input:"original"}],checkpoint);
  return {run,p,transcript,changes,labels,regions,measures,review,assets};
}

it.each([
  ["what gate do we need?", "no de puerta 14", "sale de puerta 28"],
  ["quale piano ci serve?", "not on floor 9", "is on floor 6"],
  ["quel quai est indiqué?", "non dal binario 2", "parte dal binario 4"],
  ["quale uscita serve?", "no en salida 12", "es en salida 8"],
])("adapts saved colors to a measured correction after %s", (...lines) => {
  const {p,run,changes,assets} = fixture(lines);
  const original = structuredClone(changes);
  const result = run()!;
  expect(result).toHaveLength(4);
  expect(result[2]).toBe(changes[2]);
  expect(result[3]).toBe(changes[3]);
  expect(changes).toEqual(original);
  const [first,second] = result;
  const [question,answer] = result.slice(0,2).map(op => op.parameters!.graphic!);
  expect(question.text+" "+question.secondaryText).toBe(lines[0].split(" ").slice(0,2).join(" ")+"?");
  expect(answer.text).toBe(lines[2].split(" ").slice(-2).join(" "));
  expect(first.parameters?.styleSource).toEqual({exampleId:"story",layerId:"layer-1",palette:["#FFFFFF","#583379"]});
  expect(second.parameters?.styleSource).toEqual({exampleId:"story",layerId:"layer-2",palette:["#FFFFFF","#166143"]});
  expect(question.fontId).toBe("bebasneue-regular");
  expect(JSON.stringify(result)).not.toMatch(/Welcome|Very good/);
  const {draft} = draftAutonomousPlan(p,result,assets);
  expect(draft.transcript).toEqual(p.transcript);
  expect(draft.clips.filter(c => c.graphic?.kind === "callout")).toHaveLength(2);
  for (const op of [first,second]) {
    const start = op === first ? 1.65 : 7.2;
    const g = op.parameters!.graphic!;
    expect(g.text).toBeTruthy();
    for (let frame=0; frame/30 < start-.00001; frame++)
      expect(graphicFrame(g,frame/30-op.start,op.end-op.start).opacity).toBe(0);
    expect(graphicFrame(g,start+.3-op.start,op.end-op.start).opacity).toBe(1);
  }
  expect(run("Keep the arrows")).toBeUndefined();
  expect(() => run("",()=>{ throw Error("cancel"); })).toThrow("cancel");
});

it.each(["Fai tu.", "Auto", "you decide", "Tú decides", "你决定"])(
  "uses the same measured correction for the complete delegation %s as for a blank brief", request => {
    const { run, changes, measures } = fixture();
    const original = structuredClone(changes);
    const blank = run();
    expect(blank?.[1].parameters?.graphic?.kind).toBe("callout");
    expect(run(request)).toEqual(blank);
    measures[1].crossedInk = false;
    expect(run(request)).toBeUndefined();
    expect(changes).toEqual(original);
  }
);

it.each(["Fai tu, ma mantieni le frecce", "Auto without text", "Keep only the arrows", "Tú decides, sin títulos"])(
  "never treats a qualified direction as permission to substitute a callout for %s", request => {
    expect(fixture().run(request)).toBeUndefined();
  }
);

it.each([
  ["what gate do we need?", "not on floor 14", "is on floor 28"],
  ["which gate should we avoid?", "no de puerta 14", "sale de puerta 28"],
  ["which gate isn't open?", "no de puerta 14", "sale de puerta 28"],
  ["quale piano è chiuso?", "not on floor 9", "is on floor 6"],
  ["quel quai est fermé?", "non dal binario 2", "parte dal binario 4"],
  ["quale uscita evitare?", "no en salida 12", "es en salida 8"],
  ["what gate do we need?", "not at minute 14", "is at minute 28"],
  ["which room is booked?", "no de puerta 14", "sale de puerta 28"],
  ["quel quai est indiqué?", "non dal piano 2", "parte dal piano 4"],
  ["quale uscita serve?", "no en entrada 12", "es en entrada 8"],
  ["which table is free?", "not at table 1", "is at table 2"],
  ["which unit do we need?", "no en unidad 14", "es en unidad 28"],
])("preserves the approved plan for mismatched, duplicate or unrecognized fields after %s", (...lines) => {
  const {run,changes} = fixture(lines);
  const original = structuredClone(changes);
  expect(run()).toBeUndefined();
  expect(changes).toEqual(original);
});

it.each(exportFrameRates)("keeps both text and plate invisible before the first corrected frame at %i fps", rate => {
  const ms = (stamp: string) => {
    const [h,m,s] = stamp.split(":").map(Number);
    return Math.round((h*3600 + m*60 + s)*1000);
  };
  for (const [start,green] of [[4.4,7.2],[4.41875,7.203],[4.433001,7.201],[4.4,7.200000001]]) {
    const {p,changes,measures,run,assets} = fixture();
    p.frameRate = rate;
    changes[1].start = start;
    measures[1].sourceTime = green;
    const result = run()!;
    const {draft} = draftAutonomousPlan(p,result,assets);
    const clip = draft.clips.find(c => c.graphic?.text === result[1].label)!;
    const events = graphicAssEvents([clip],720,720,p.duration,rate).split("\n").map(line => {
      const [,from,to] = line.split(",");
      return {from:ms(from),to:ms(to),painted:!line.includes("\\alpha&Hff&")};
    });
    const first = Math.ceil(green * rate);
    for (let frame=Math.ceil(start*rate); frame<first; frame++) {
      const now = Math.floor(frame*1000/rate);
      const active = events.filter(row => row.from <= now && now < row.to);
      expect(active.some(row => row.painted), "frame "+frame).toBe(false);
      const elapsed = (frame - clip.start * rate) / rate;
      const t = elapsed + Number.EPSILON * 4 * Math.max(1,elapsed,clip.start);
      expect(graphicFrame(clip.graphic!,t,clip.duration).opacity).toBe(0);
      expect(graphicFrame(clip.graphic!,t,clip.duration,false).opacity).toBe(0);
    }
    const visible = Math.floor((first+2)*1000/rate);
    expect(events.filter(row => row.from <= visible && visible < row.to && row.painted)).toHaveLength(2);
  }
});

it("declines the entire pair when one clock, word, layout or binding is unsafe", () => {
  const edits: ((f: ReturnType<typeof fixture>) => void)[] = [
    f => f.p.editStyleTemplate = undefined,
    f => f.p.referenceStyleBrief = "Direct reference",
    f => f.p.editStyleTemplate!.source = "reference",
    f => f.p.editStyleTemplate!.blueprint!.clips[1].hidden = true,
    f => f.p.editStyleTemplate!.blueprint!.clips[1].graphic!.accent = "#EEEEEE",
    f => f.p.editStyleTemplate!.blueprint!.clips[1].graphic!.secondaryText = "extra content",
    f => f.p.editStyleTemplate!.blueprint!.clips[1].start = 5,
    f => f.p.editStyleTemplate!.examples = [f.p.editStyleTemplate!],
    f => f.changes[0].status = "accepted",
    f => f.changes[0].parameters!.styleSource = {exampleId:"s",layerId:"layer-1"},
    f => f.changes[0].parameters!.graphic!.x -= 2,
    f => f.changes[1].parameters!.graphic!.rotation = 0,
    f => f.changes[1].end = 7.5,
    f => f.changes[3].parameters!.assetId = "missing",
    f => f.changes.shift(),
    f => f.changes[2].type = "trim",
    f => f.p.clips[0].locked = true,
    f => f.p.sourceSpeech = [],
    f => f.p.sourceSpeech![0].segments[0].start = 8,
    f => f.transcript[1].text = "no de puerta 15",
    f => f.transcript[2].id = "manual",
    f => f.labels[0].text = "15",
    f => f.labels[2].text = "SPARE",
    f => f.measures[1].crossedInk = false,
    f => f.measures[0].reviewedAt = "stale",
    f => f.measures.pop(),
    f => f.regions.push({id:"other",start:7.2,end:9.3,kind:"face",confidence:.98,
      rect:{x:.5,y:.25,width:.43,height:.4}}),
    f => f.review.captions = "present",
  ];
  for (const edit of edits) {
    const f = fixture();
    edit(f);
    const snapshot = structuredClone(f.changes);
    expect(f.run(),String(edit)).toBeUndefined();
    expect(f.changes).toEqual(snapshot);
  }
  for (const reply of ["no de puerta 28","evita de puerta 28","sale de ruta 28","sale de puerta 14"]) {
    expect(fixture(["what gate do we need?","no de puerta 14",reply]).run()).toBeUndefined();
  }
});

it.each([
  ["what gate do we need?", "no de puerta 14", "sale de puerta 28"],
  ["quel quai est indiqué?", "non dal binario 2", "parte dal binario 4"],
  ["quale uscita serve?", "no en salida 12", "es en salida 8"],
])("withholds just the confirmed digits in a new automatic caption after %s", (...lines) => {
  const {p,measures} = fixture(lines);
  const old = structuredClone(p);
  const result = revealCorrection(p,measures,"");
  for (const request of ["Fai tu", "Auto", "Tú decides", "You decide, please."]) {
    expect(revealCorrection(p, measures, request)).toEqual(result);
    expect(revealCorrection(p, [], request)).toBe(p);
  }
  for (const request of ["Fai tu, ma anticipa la risposta", "Auto without captions"]) {
    expect(revealCorrection(p, measures, request)).toBe(p);
  }
  const row = result.transcript.at(-1)!;
  const last = row.words!.at(-1)!;
  expect(numberRevealAt(row)).toBe(last.start);
  expect(result.transcript.slice(0,-1)).toEqual(p.transcript.slice(0,-1));
  expect(row.words).toEqual(p.transcript.at(-1)!.words);
  const phase = { ...row, numberReveal:{text:row.text,phase:.25} };
  const at = numberRevealAt(phase)!;
  expect(withNumberReveals(p.transcript,[phase]).at(-1)).toEqual(phase);
  for (const animation of ["none","active-word","word-pulse","word-reveal","word-only","word-fade"] as const) {
    const preset = getCaptionPreset("classic",{animation});
    const shown = (t: number) => captionRuns(phase,preset,t).filter(r => !r.hidden).map(r => r.text).join("");
    expect(shown(at-.01)).not.toContain(last.text);
    expect(shown(at+.01)).toContain(last.text);
    if (animation === "none" || animation === "active-word")
      expect(shown(at-.01).trim()).toBe(lines[2].split(" ").slice(0,-1).join(" "));
  }
  for (const unit of ["line","word","letter"] as const) {
    const preset = getCaptionPreset("motion-rise",{animation:"motion",motion:{unit}});
    const show = (t:number) => captionMotionFrame(phase,preset,t)!.units
      .filter(u => u.opacity > 0).map(u => u.text).join("");
    expect(show(at-.01)).not.toContain(last.text);
    expect(show(at+.14)).toContain(last.text);
  }
  expect(p).toEqual(old);
});

it("uses the speech clock absent a clear attack and declines stale and user-timed text", () => {
  const {p,measures} = fixture();
  const peaks = new Float32Array(558).fill(.15), periodicity = new Uint8Array(558).fill(91);
  const wave = {duration:9.3,peaks,periodicity};
  const row = p.transcript.at(-1)!;
  const last = row.words!.at(-1)!;
  const run = () => numberRevealAt(revealCorrection(p,measures,"",wave).transcript.at(-1)!);
  expect(run()).toBe(last.start);
  const edge = Math.ceil(60*last.start)+3;
  periodicity.fill(28,edge,edge+5);
  expect(run()).toBeCloseTo(edge/60,6);
  peaks[edge] = .00001;
  expect(run()).toBe(last.start);
  expect(revealCorrection(p,measures,"preview the answer")).toBe(p);
  expect(revealCorrection(p,[],"")).toBe(p);
  for (const phase of [-.1,.41,Infinity,NaN]) {
    const forged = {...row,numberReveal:{text:row.text,phase}};
    expect(withNumberReveals(p.transcript,[forged]).at(-1)).toBe(row);
  }
  row.id = "manual";
  expect(revealCorrection(p,measures,"")).toBe(p);
  row.id = "chat-caption-2";
  last.start += .05;
  expect(revealCorrection(p,measures,"")).toBe(p);
});

it("follows only the unedited saved answer through source edits and preserves manual cards", () => {
  const {p,run,assets} = fixture();
  const ops = run()!;
  const draft = executeAutonomousPlan({...p,proposedChanges:structuredClone(ops)},ops,assets);
  const get = (q:EditProject,id:string) => q.clips.find(c => c.id === id)!;
  const move = (q:EditProject,id:string,by:number) => moveClipGroup(q,[id],id,get(q,id).start+by,1);
  const card = get(draft,ops[1].id);
  expect(ops[0].parameters?.answerCue).toBeUndefined();
  expect(card.answerPictureId).toBe("take");
  const next = move(draft,"take",.4);
  expect(get(next,ops[0].id)).toEqual(get(draft,ops[0].id));
  expect(get(next,card.id).start).toBeCloseTo(card.start+.4);
  expect(get(deleteClipGroup(draft,["take"]),card.id)).toBeUndefined();
  expect(get(deleteClipGroup(draft,[card.id]),"take")).toBeTruthy();
  const split = splitClipGroup(draft,["take"],7,()=>"child").project;
  expect(get(move(split,"child",.4),card.id).start).toBeCloseTo(card.start+.4);
  const manual = move(draft,card.id,.25);
  expect(get(manual,card.id).answerPictureId).toBeUndefined();
  expect(get(move(manual,"take",.4),card.id).start).toBeCloseTo(card.start+.25);
  const retitled = replaceTimelineClip(draft,card.id,{...card,graphic:{...card.graphic!,text:"Another message"}});
  expect(get(move(retitled,"take",.4),card.id).start).toBe(card.start);
  const locked = structuredClone(draft);
  get(locked,card.id).locked = true;
  expect(() => move(locked,"take",.4)).toThrow(/Unlock/);
  expect(() => deleteClipGroup(locked,["take"])).toThrow(/Unlock/);
  const stale = structuredClone(draft);
  stale.sourceReviews![0].reviewedAt = "later";
  expect(get(move(stale,"take",.4),card.id).start).toBe(card.start);
  expect(get(verifiedReplacementLinks(draft,assets),card.id).answerPictureId).toBeUndefined();
  const linked = structuredClone(draft);
  get(linked,ops[3].id).graphicCue = {graphicClipId:card.id,edge:"start"};
  expect(get(move(linked,"take",.4),card.id).start).toBe(card.start);
});

it.each(["none", "active-word"] as const)("keeps a corrected digit readable after the %s emphasis ends", animation => {
  const { p, measures } = fixture();
  p.captionAppearance = { animation };
  const draft = revealCorrection(p, measures, "");
  const rows = withNumberReveals(p.transcript, JSON.parse(JSON.stringify(draft.transcript)));
  const last = rows.at(-1)!;
  const frozen = structuredClone(rows);
  const visible = projectDisplayCaptions({ ...p, transcript: rows });
  const held = visible.at(-1)!;
  const start = numberRevealAt(last)!;
  expect(last.numberReveal?.confirmationAt).toBe(7.2);
  expect(held.end).toBe((Math.ceil(start * 30) + 16) / 30);
  expect(held.end).toBeGreaterThan(last.end);
  expect(held.end).toBeLessThanOrEqual(7);
  expect(visible.slice(0, -1)).toEqual(rows.slice(0, -1));
  expect(held.words).toEqual(last.words);
  const preset = getCaptionPreset("classic", { animation });
  const runs = captionRuns(held, preset, held.end - .01);
  expect(runs.map(r => r.text).join("")).toBe(last.text);
  expect(runs.some(r => r.active)).toBe(false);
  expect(rows).toEqual(frozen);
});

it("offers the board change as a draft without replacing the automatic reading time", () => {
  const { p, measures } = fixture();
  p.captionAppearance = { animation: "none" };
  const original = revealCorrection(p, measures, "");
  const before = structuredClone(original);
  const automatic = projectDisplayCaptions(original).at(-1)!;
  const hold = numberHoldSuggestion(original)!;
  expect(hold.end).toBe(7.2);
  expect(hold.previewAt).toBeGreaterThan(automatic.end);
  expect(hold.previewAt).toBeLessThan(hold.end);
  expect(original).toEqual(before);
  const edited = structuredClone(original);
  edited.transcript.at(-1)!.end = hold.end;
  expect(numberHoldSuggestion(edited)).toBeUndefined();
  expect(projectDisplayCaptions(edited).at(-1)).toEqual({ ...automatic, end: 7.2 });
  expect(edited.sourceSpeech).toEqual(before.sourceSpeech);
  for (const change of [
    (q: EditProject) => { q.clips[0].locked = true; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.observedText![0].end = 6.7; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.observedText![1].confidence = .2; },
    (q: EditProject) => { q.clips.push({ ...q.clips[0], id: "title", track: "overlay", start: 7 }); },
    (q: EditProject) => { q.clips[0].duration = q.clips[0].outPoint = 7; },
    (q: EditProject) => { q.transcript.at(-1)!.end += .01; },
  ]) {
    const changed = structuredClone(original);
    change(changed);
    expect(numberHoldSuggestion(changed)).toBeUndefined();
  }
});

it("leaves a short corrected answer alone if reading time could change another beat", () => {
  const { p, measures } = fixture();
  p.captionAppearance = { animation: "none" };
  const draft = revealCorrection(p, measures, "");
  const cases: ((q: EditProject) => void)[] = [
    q => { delete q.transcript.at(-1)!.numberReveal!.confirmationAt; },
    q => { q.transcript.at(-1)!.numberReveal!.confirmationAt = 6.7; },
    q => { q.transcript.at(-1)!.text = "different 28"; },
    q => { q.transcript.at(-1)!.end += .01; },
    q => { q.transcript.at(-1)!.words!.at(-1)!.start += .02; },
    q => { q.transcript.unshift({ id: "next", start: 6.41, end: 7.3, text: "Next stop" }); },
    q => { q.sourceReviews = []; },
    q => { q.sourceSpeech![0].segments.at(-1)!.text = "other 28"; },
    q => { q.clips[0].locked = true; },
    q => { q.clips[0].speed = 2; },
    q => { q.clips[0].hidden = true; },
    q => { q.clips[0].duration = q.clips[0].outPoint = 6.5; },
    q => { q.clips.push({ ...q.clips[0], id: "copy", start: 8 }); },
    q => { q.clips.push({ ...q.clips[0], id: "title", track: "overlay", start: 6.5 }); },
    q => { q.captionAppearance = { animation: "word-only" }; },
  ];
  for (const change of cases) {
    const q = structuredClone(draft);
    change(q);
    expect(projectDisplayCaptions(q), String(change)).toBe(q.transcript);
  }
  for (const confirmationAt of [NaN, Infinity, -1, 0, "7.2"]) {
    const last = draft.transcript.at(-1)!;
    const forged = { ...last, numberReveal: { ...last.numberReveal, confirmationAt } };
    expect(withNumberReveals(p.transcript, [forged]).at(-1)!.numberReveal?.confirmationAt).toBeUndefined();
  }
});

it.each(exportFrameRates)("keeps the answer attached across a fractional ripple and a second drag at %i fps", rate => {
  const { p, run, assets } = fixture();
  p.frameRate = rate;
  const ops = run()!;
  const draft = executeAutonomousPlan({ ...p, proposedChanges: structuredClone(ops) }, ops, assets);
  const answer = (q: EditProject) => q.clips.find(c => c.id === ops[1].id)!;
  const card = answer(draft);
  expect(card.answerPictureId).toBe("take");
  const cut = rippleRemove(draft, 2.01, 2.16);
  const ownerId = answer(cut).answerPictureId;
  expect(ownerId).toBeTruthy();
  const picture = cut.clips.find(c => c.id === ownerId)!;
  expect(picture.track).toBe("video");
  const reopened: EditProject = JSON.parse(JSON.stringify(cut));
  for (const delta of [.01, -.01, .4, .037]) {
    const next = moveClipGroup(reopened, [picture.id], picture.id, picture.start + delta, 1);
    const c = answer(next);
    const owner = next.clips.find(t => t.id === c.answerPictureId)!;
    const event = owner.start + 7.2 - owner.inPoint;
    const previous = (Math.ceil(event * rate - 1e-8) - 1) / rate;
    expect(graphicFrame(c.graphic!, previous - c.start + 1e-12, c.duration).opacity).toBe(0);
    expect(c.start).toBeCloseTo(card.start - .15 + delta, 6);
    expect(c.start + c.duration).toBeCloseTo(owner.start + owner.duration, 6);
  }
});
