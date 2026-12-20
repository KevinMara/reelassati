import { expect, it } from "vitest";
import type { Asset, EditProject } from "./workspace";
import { buildEditorialSpeechEvidence } from "./editorial-evidence";
import { encodeEditRequest } from "./planning-footage";
import { measureListeningPair, plannerListeningPair } from "./speech-listening";

function setup() {
  const segments = Array.from({ length: 5 }, (_, i) => {
    const start = 10 + i * 4;
    const words = ["Check", "another", "word", "here"].map((text, j) => {
      const t = i === 1 || i === 3 ? [0, 2, 2.25, 2.5, 2.75] : [0, .3, .7, 1, 1.4];
      return { text, start: start + t[j], end: start + t[j + 1] };
    });
    return { start, end: words[3].end, text: words.map(w => w.text).join(" "), words };
  });
  const project = {
    duration: 20, transcript: [],
    clips: [{ track: "video", id: "c", assetId: "v", start: 0, inPoint: 10, outPoint: 30, duration: 20 }],
    sourceSpeech: [{ assetId: "v", multilingualReview: true, range: { start: 10, end: 30 },
      parentSpeechRecordId: "parent", segments }],
  } as unknown as EditProject;
  const assets = [{ id: "v", kind: "video", duration: 32 }] as Asset[];
  const wave = { duration: 32, peaks: new Float32Array(3200).fill(.25) };
  for (const i of [1400, 2200]) wave.peaks.fill(.006, i + 30, i + 120);
  const measure = () => measureListeningPair(project, assets, () => wave);
  const rows = () => buildEditorialSpeechEvidence(project, assets);
  const packet = [{ assetId: "v", input: "original" as const }];
  return { project, assets, wave, measure, rows, packet };
}

it("compares the complete passage on the retained clock without adding edit points or copying input", async () => {
  const { project, measure, rows, packet } = setup();
  const original = structuredClone(project);
  const pair = { ...await measure(), command: "say this" };
  expect(pair).toMatchObject({ first: 4, firstEnd: 6, last: 12, lastEnd: 14, offset: 10 });
  const check = plannerListeningPair(project, rows(), packet, pair);
  expect(check).toMatchObject({ clipId: "c", listenOnTimeline: [4, 14] });
  expect(Object.keys(check!).sort()).toEqual(["clipId", "compare", "listenOnTimeline"]);
  expect(JSON.stringify(check)).not.toMatch(/say this|Check another word/);
  expect(project).toEqual(original);
});

it("requires the same source, timing, delivery and complete speech rows", async () => {
  const { project, measure, rows, packet } = setup();
  const pair = (await measure())!;
  for (const key of Object.keys(pair)) {
    expect(plannerListeningPair(project, rows(), packet, { ...pair, [key]: -2 })).toBeUndefined();
  }
  for (const input of ["stills", "indirect"] as const)
    expect(plannerListeningPair(project, rows(), [{ assetId: "v", input }], pair)).toBeUndefined();
  const data = rows();
  data[0].partial = true;
  expect(plannerListeningPair(project, data, packet, pair)).toBeUndefined();
  expect(plannerListeningPair(project, rows(), [], pair)).toBeUndefined();
  expect(plannerListeningPair(project, rows(), packet, null)).toBeUndefined();
});

it("keeps music, long vowels, bad waveform samples, missing playback and quiet tails out", async () => {
  const { wave, measure, project, assets } = setup();
  expect(await measureListeningPair(project, assets, () => undefined)).toBeUndefined();
  const peaks = wave.peaks.slice();
  for (const bad of [0, .3, NaN, -1, 2]) {
    wave.peaks.set(peaks);
    wave.peaks.fill(bad, 2200, 2400);
    expect(await measure()).toBeUndefined();
  }
  wave.peaks.set(peaks);
  for (const i of [1400, 2200]) {
    wave.peaks.fill(.001, i, i + 200);
    for (let j = 0; j < 15; j++) wave.peaks[i + 60 + 8 * j] = .25;
  }
  expect(await measure()).toBeUndefined();
  wave.peaks.set(peaks);
  wave.duration = 20;
  expect(await measure()).toBeUndefined();
});

it("leaves other speakers, alternate edits, locks and shifted source ranges alone", async () => {
  const edits: ((p: EditProject) => void)[] = [
    p => { p.clips[0].muted = true; }, p => { p.clips[0].locked = true; },
    p => { p.clips[0].speed = 2; }, p => { p.clips.push({ ...p.clips[0], id: "next" }); },
    p => { p.referenceStyleBrief = "Keep this"; },
    p => { p.editStyleTemplate = {} as NonNullable<EditProject["editStyleTemplate"]>; },
    p => { p.analyzerOptimization = {} as NonNullable<EditProject["analyzerOptimization"]>; },
    p => { p.sourceSpeech![0].range!.end = 29; },
    p => { p.sourceSpeech![0].segments[2].speaker = "other"; },
    p => { delete p.sourceSpeech![0].multilingualReview; },
    p => { delete p.sourceSpeech![0].parentSpeechRecordId; },
  ];
  for (const change of edits) {
    const { project, measure } = setup();
    change(project);
    expect(await measure(), String(change)).toBeUndefined();
  }
});

it("awaits a cold source and drops only the listening hint when the packet is full", async () => {
  const { project, assets, wave, measure } = setup();
  const listeningPair = await measureListeningPair(project, assets, async () => wave);
  expect(listeningPair).toEqual(await measure());
  expect(JSON.parse(encodeEditRequest({ listeningPair }, "1")).listeningPair).toEqual(listeningPair);
  const request = { contactPeaks: [1], command: "a".repeat(1_999_900) };
  const base = encodeEditRequest(request, "1");
  expect(JSON.parse(base).contactPeaks).toEqual([1]);
  expect(encodeEditRequest({ ...request, listeningPair }, "1")).toBe(base);
});
