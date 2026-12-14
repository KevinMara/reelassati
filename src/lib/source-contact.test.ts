import { expect, it } from "vitest";
import { creativeDirection } from "@contracts/creative-direction";
import { encodeEditRequest } from "@contracts/planning-footage";
import { measureSourceContacts, plannerSourceContacts } from "@contracts/source-contact";
import type { Asset, EditProject } from "@contracts/workspace";
import { pcmWaveform, TimelineMediaCache } from "./timeline-media";

// Synthetic PCM and invented observations. Times in source seconds.
const video = {
  id: "v", kind: "video", status: "ready", duration: 5, size: 4000, contentType: "video/mp4",
} as Asset;
const packet = [{ assetId: video.id, input: "original" as const }];
function scene() {
  return {
    duration: 5, transcript: [],
    clips: [{ id: "a", assetId: video.id, track: "video", start: 0, duration: 5, inPoint: 0, outPoint: 5 }],
    sourceReviews: [{
      assetId: video.id, reviewedAt: "2026-12-14", audio: "present", audioNote: "Location sound.",
      observations: [{
        start: 0.18, end: 0.68, confidence: 0.91,
        visualEvidence: "The cups touch and separate.",
        audioEvidence: "A brief clink rings out.",
      }],
    }],
  } as unknown as EditProject;
}
const sampleRate = 6000;
const wave = (peakAt = 0.35, bed = 0.02) => {
  const channel = new Float32Array(sampleRate * 5).fill(bed);
  const begin = Math.round(sampleRate * peakAt);
  for (let i = 0; i < 900; i++) channel[begin + i] = 0.65 * Math.exp(-i / 230);
  return pcmWaveform([new Float32Array(channel.length), channel], sampleRate);
};
const measure = (p: EditProject, audio = wave(), direction = "") =>
  measureSourceContacts(p, [video], direction, () => audio);

it("offers the existing contact with a clean alternative and never snaps to later motion", () => {
  const p = scene();
  const peaks = measure(p);
  expect(peaks.length).toBe(1);
  expect(Object.values(peaks[0]).every(Number.isFinite)).toBe(true);
  const accepted = plannerSourceContacts(p, [video], "", packet, peaks);
  const plan = creativeDirection(p, undefined, [], accepted);
  expect(plan.options.map(o => o.form)).toEqual(["contact", "preserve"]);
  expect(plan.continuity.sourceContacts).toEqual([{clipId: "a", observation: 0, peakAt: 0.358}]);
  expect(plan.options[0].finish).toContain("Preserve authored cues");
  expect(measure(p, wave(0.963))).toEqual([]);
});

it("anchors a delayed rattle to the trimmed and retimed placement", () => {
  const p = scene();
  Object.assign(p.sourceReviews![0].observations![0], {
    start: 3.64, end: 4.65, visualEvidence: "Una mano scuote il contenitore.",
    audioEvidence: "Si sente un breve tintinnio.",
  });
  Object.assign(p.clips[0], {start: 1, duration: 1, speed: 2, inPoint: 3, outPoint: 5});
  const peaks = measure(p, wave(4.12), "fai tu");
  const [accepted] = plannerSourceContacts(p, [video], "fai tu", packet, peaks);
  expect(Math.abs(accepted.peakAt - 1.5625)).toBeLessThan(1e-6);
  expect(Math.abs(accepted.at - 1.32)).toBeLessThan(1e-6);
  p.clips[0].outPoint = 4;
  expect(plannerSourceContacts(p, [video], "fai tu", packet, peaks)).toEqual([]);
});

it("keeps a resonant clink at its first strong peak only with quiet attack, sustained body and decay", () => {
  const p = scene();
  const a = new Float32Array(sampleRate * 5).fill(0.02);
  a.fill(0.37, 1700, 3800);
  a[1700] = 0.82;
  a[2700] = 0.93;
  const ring = () => pcmWaveform([a], sampleRate);
  const review = p.sourceReviews![0].observations![0];
  review.end = 2.1;
  const peaks = measure(p, ring());
  expect(peaks[0].peakBin).toBe(17);
  const check = (patch: Record<string, unknown>) =>
    plannerSourceContacts(p, [video], "", packet, [{...peaks[0], ...patch}]);
  expect(check({}).length).toBe(1);
  for (const patch of [{ringFloor:0.01},{ringFloor:"0.5"},{ringCrest:1.1},{ringCrest:undefined},{after:0.52}])
    expect(check(patch)).toEqual([]);
  expect(measure({...p,transcript:[{id:"s",start:0.41,end:0.48,text:"yes"}]},ring())).toEqual([]);
  review.audioEvidence = "A short knock.";
  expect(measure(p, ring())).toEqual([]);
  review.audioEvidence = "A glass clinks.";
  a.fill(0.02, 2100, 2300); // isolated hits with a gap
  expect(measure(p, ring())).toEqual([]);
  a.fill(0.37, 2100, 2300);
  a.fill(0.6, 3800); // sustained background continues
  expect(measure(p, ring())).toEqual([]);
});

it("tolerates short codec padding only when the reviewed clock is unambiguous", () => {
  const p = scene();
  const review = p.sourceReviews![0].observations![0];
  Object.assign(review, {start:3.64, end:4.7, visualEvidence:"A hand releases a pouch.",audioEvidence:"A rattle follows."});
  const v = {...video,duration:15.04};
  p.duration = 15.04;
  Object.assign(p.clips[0],{duration:15.04,outPoint:15.04});
  const candidate = {clip:0,observation:0,duration:14.985,bins:900,peakBin:248,peak:0.9,before:0.33,after:0.32};
  const run = (duration: number) => plannerSourceContacts(p,[v],"",packet,[
    {...candidate,duration,bins:Math.ceil(duration * 60)},
  ]);
  expect(run(14.985).length).toBe(1);
  expect(run(14.96)).toEqual([]);
  expect(run(15.095)).toEqual([]);
  review.start = 4.12;
  expect(run(14.985)).toEqual([]);
});

it("a silent gesture, flat bed or unassessed audio cannot establish a contact", () => {
  const p = scene();
  expect(measureSourceContacts(p, [video], "", () => undefined)).toEqual([]);
  expect(measure(p, pcmWaveform([new Float32Array(sampleRate * 5)], sampleRate))).toEqual([]);
  expect(measure(p, wave(0.35, 0.52))).toEqual([]);
  const faulty = wave();
  faulty.peaks[12] = NaN;
  expect(measure(p, faulty)).toEqual([]);
  const row = p.sourceReviews![0].observations![0];
  for (const patch of [
    { confidence: 0.5 }, { audioEvidence: "" }, { visualEvidence: "Hands pulling away." },
    { audioEvidence: "There is no clink." }, { audioEvidence: "Unclear metallic impact." },
    { audioEvidence: 'A speaker says "clink".' }, { audioEvidence: "Add a clink." },
    { audioEvidence: "A synthetic clink." }, { audioEvidence: "Music with sharp clinks." },
    { visualEvidence: "The caption reads cups touch." }, { end: 3.7 },
  ]) {
    p.sourceReviews![0].observations = [{...row, ...patch}];
    expect(measure(p)).toEqual([]);
  }
  p.sourceReviews![0].observations = [row];
  p.sourceReviews![0].audio = "unknown";
  expect(measure(p)).toEqual([]);
});

it("preserves directed edits, references, locks, mixer state and existing cues", () => {
  const p = scene(), peaks = measure(p);
  for (const command of ["Add a sharp hit.", "fai tu ma non toccare il suono", "only grade 1–3 seconds"]) {
    expect(measure(p, wave(), command)).toEqual([]);
    expect(plannerSourceContacts(p, [video], command, packet, peaks)).toEqual([]);
  }
  expect(measure({...p, referenceStyleBrief: "requested example"})).toEqual([]);
  for (const flag of [{hidden:true}, {muted:true}, {locked:true}, {volume:0.01}])
    expect(measure({...p, clips: [{...p.clips[0], ...flag}]})).toEqual([]);
  expect(measure({...p, trackSettings: [{kind:"video", number:1, gain:0}]})).toEqual([]);
  expect(measure({...p, transcript: [{id:"voice",start:0.3,end:0.4,text:"yes"}]})).toEqual([]);
  const hidden = {...p.clips[0], id:"other", assetId:"other", hidden:true};
  expect(measure({...p, clips: [...p.clips, hidden]})).toEqual([]);
  expect(measure({...p, clips: [...p.clips, {...hidden, muted:true}]})).toEqual(peaks);
  p.clips.push({...p.clips[0], id:"authored", track:"audio", assetId:"cue"});
  const before = JSON.stringify(p);
  expect(measure(p)).toEqual([]);
  expect(plannerSourceContacts(p, [video], "", packet, peaks)).toEqual([]);
  expect(JSON.stringify(p)).toBe(before);
});

it("rechecks the original asset, measurement and evidence delivered to the planner", () => {
  const p = scene(), peaks = measure(p);
  expect(plannerSourceContacts(p, [], "", packet, peaks)).toEqual([]);
  const still = {assetId:video.id, input:"stills" as const};
  expect(plannerSourceContacts(p,[video],"",[{...still, times:[0.39]}],peaks).length).toBe(1);
  for (const evidence of [
    { ...still, times:[0.68, 0.96] }, {assetId:video.id, input:"indirect" as const},
    {...packet[0], assetId:"elsewhere"},
  ]) expect(plannerSourceContacts(p,[video],"",[evidence],peaks)).toEqual([]);
  for (const patch of [{peak:"1"},{duration:4},{peakBin:98},{bins:60},{before:0.52},{after:0.6},{clip:2}])
    expect(plannerSourceContacts(p,[video],"",packet,[{...peaks[0], ...patch}])).toEqual([]);
  expect(plannerSourceContacts(p,[video],"",packet,[...peaks,...peaks])).toEqual([]);
  const actual = plannerSourceContacts(p,[video],"",packet,[{...peaks[0], note:"untrusted"}]);
  expect(JSON.stringify(actual)).not.toContain("untrusted");
});

it("optional evidence cannot evict a frame or grow an already full edit request", () => {
  const request = {sourceStills:[{clipId:"a",sourceTime:0.39,url:"picture"}], command:""};
  const peaks = measure(scene());
  expect(JSON.parse(encodeEditRequest({...request,contactPeaks:peaks},"id")).contactPeaks).toEqual(peaks);
  request.command = "x".repeat(1_999_845);
  const baseline = encodeEditRequest(request, "id");
  expect(JSON.parse(baseline).sourceStills).toEqual(request.sourceStills);
  expect(encodeEditRequest({...request,contactPeaks:peaks},"id")).toBe(baseline);
});

it("cache inspection neither starts nor waits for a decode and never serves a failure", async () => {
  const cache = new TimelineMediaCache<number>(() => 1);
  const signal = new AbortController().signal;
  let produced = 0;
  expect(cache.peek("a")).toBeUndefined();
  const pending = cache.get("a", async () => ++produced, signal);
  expect(cache.peek("a")).toBeUndefined();
  await pending;
  expect(cache.peek("a")).toBe(1);
  await cache.get("bad", async () => { throw new Error("failed"); }, signal).catch(() => undefined);
  expect(cache.peek("bad")).toBeUndefined();
  expect(produced).toBe(1);
});
