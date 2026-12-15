import { afterEach, expect, it, vi } from "vitest";
import { catalogSoundPeakSeconds, editorAudioCatalog } from "@contracts/editor-audio-catalog";
import { alignReplacementConfirmation, measuredPair, strikeOption, strikeTargets } from "@contracts/strike-option";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { measureLabelChanges } from "./measure-label-changes";

const wave = vi.hoisted(() => vi.fn());
vi.mock("./timeline-media", () => ({
  TIMELINE_MEDIA_LIMITS: { audioBytes: 100 },
  boundedSource: async () => new Blob(["abc"]),
  timelineWaveform: wave,
  timelineThumbnails: async (_asset: unknown, times: number[]) =>
    times.map(t => ({ url: String(Math.floor(t*25)), sourceTime: Math.floor(t*25)/25 })),
}));
vi.mock("@contracts/analysis-proxy", () => ({
  readMp4VideoTimingByRange: async () => ({frameTimes:Float64Array.from({length:200},(_,i) => i/25)}),
}));
afterEach(() => {
  wave.mockReset();
  vi.unstubAllGlobals();
});

const inputs = [{assetId:"board",input:"original" as const}];
const asset = {id:"board",kind:"video",duration:8,size:3,status:"ready",
  contentType:"video/mp4",url:"blob:local"} as Asset;
function project(description = "Le numéro 14 est barré par un trait rouge.") {
  const observedText = [
    {id:"a",regionId:"r1",confidence:.95,text:"14",start:0,end:5.44},
    {id:"b",regionId:"r2",confidence:.95,text:"28",start:5.44,end:8},
  ];
  const regions = observedText.map(row => ({id:row.regionId,kind:"text",confidence:.95,
    start:row.start,end:row.end,rect:{x:.1,y:.3,width:.30,height:.17}}));
  return {
    clips:[{id:"take",assetId:"board",track:"video",inPoint:0,outPoint:8,duration:8,start:0}],
    duration:8,frameRate:25,transcript:[],editStyleTemplate:{source:"edit",blueprint:{clips:[]}},
    sourceReviews:[{assetId:"board",reviewedAt:"today",visualProtection:{
      observedText,regions,sourceDuration:8,coverage:"complete",reviewedRanges:[{start:0,end:8}],
    },observations:[
      {start:2.4,end:5.44,confidence:.95,visualEvidence:description},
      {start:5.44,end:8,confidence:.95,visualEvidence:"28"},
    ]}],
  } as unknown as EditProject;
}

// Stub the decoder only. The client must still prove two stable changes,
// red ink across both digits and exact preceding MP4 presentations.
function pixels(line = 17) {
  let frame = 0;
  const ctx = {
    drawImage: (image: {src:string}) => { frame = Number(image.src); },
    getImageData: (_x: number,_y: number,w: number,h: number) => {
      const data = new Uint8ClampedArray(w*h*4);
      for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
        const ink = y>=7 && y<31 && ((x>=4 && x<17) || (x>=28 && x<42));
        const red = frame>=60 && frame<136 && y>=line && y<line+3 && x>2 && x<w-3;
        const color = red ? [220,52,48] : !ink ? [25,31,34] : frame>=136 ? [110,220,150] : [232,177,106];
        data.set([...color,255],4*(y*w+x));
      }
      return {data};
    },
  };
  vi.stubGlobal("document",{createElement:() => ({getContext:() => ctx})});
  vi.stubGlobal("Image",class { naturalWidth=160; naturalHeight=200; async decode() {} });
}
function confirmed(p: EditProject, measurements: unknown) {
  const sound = editorAudioCatalog.find(s => s.id === "zen-complete")!;
  const start = 5.44 - catalogSoundPeakSeconds(sound);
  const ops = [{id:"cue",label:"Confirmation on 28",reason:"Confirm 28",type:"sound",status:"proposed",
    targetClipIds:["take"],start,end:start+sound.duration,
    parameters:{assetId:"catalog:zen-complete",volume:.12,sourceIn:0}}] as EditOperation[];
  const result = alignReplacementConfirmation(ops,p,measurements,"",inputs,
    [{cue:{sceneId:"change",edge:"start",align:"peak"}}]);
  return result[0].start === 5.44;
}

it.each([[false,false],[false,true],[true,false],[true,true]])(
  "keeps verified visual clocks with independent quiet windows at strike %s and replacement %s",
  async (first,second) => {
    pixels();
    const p = project();
    const peaks = new Float32Array(8000);
    if (!first) peaks.fill(.1,2250,2650);
    if (!second) peaks.fill(.1,5300,5700);
    wave.mockResolvedValue({duration:8,peaks});
    const rows = await measureLabelChanges(p,[asset],new AbortController().signal,true);
    const pair = measuredPair(p,rows,"",inputs);
    expect(pair?.first.sourceTime).toBe(2.4);
    expect(pair?.second.sourceTime).toBe(5.44);
    expect(!!strikeOption(p,rows,"",inputs)).toBe(first);
    expect(confirmed(p,rows)).toBe(second);
    expect(measuredPair(p,rows,"Only grade",inputs)).toBeUndefined();
    expect(measuredPair(p,rows,"",[{assetId:"board",input:"stills"}])).toBeUndefined();
  });

it("preserves measured pictures after audio failure and refuses an underline", async () => {
  pixels();
  const p = project();
  wave.mockRejectedValue(new Error("No waveform"));
  const measure = () => measureLabelChanges(p,[asset],new AbortController().signal,true);
  const rows = await measure();
  expect(measuredPair(p,rows,"",inputs)).toBeDefined();
  expect(strikeOption(p,rows,"",inputs)).toBeUndefined();
  expect(confirmed(p,rows)).toBe(false);
  for (const bad of [null,-1,2.4,NaN,Infinity,8.5,"3.2"]) {
    const invalid = rows.map(r => ({...r,quietUntil:bad}));
    const pair = measuredPair(p,invalid,"",inputs)!;
    expect(pair.first.quietUntil).toBeUndefined();
    expect(pair.second.quietUntil).toBeUndefined();
    expect(strikeOption(p,invalid,"",inputs)).toBeUndefined();
    expect(confirmed(p,invalid)).toBe(false);
  }
  pixels(33);
  expect(await measure()).toEqual([]);
});

it.each([
  "14 est barré.", "La valeur 14 est barre\u0301e.", "Le 14 reçoit un trait rouge.",
  "14 è barrato.", "14 con una riga rossa.", "14 está tachado.", "14 está riscado.",
  "14 ist durchgestrichen.", "14 is doorgestreept.", "14 is crossed out.",
  "14 przekreślone.", "14 este tăiat.", "14 зачёркнуто.", "14 закреслено.",
])("uses a localized hint only to look for crossed ink in %s", description => {
  const p = project(description);
  expect(strikeTargets(p)).toHaveLength(2);
  expect(measuredPair(p,[],"",inputs)).toBeUndefined();
});

it.each(["14 n'est pas barré.", "14 sans trait rouge.", "14, no red line.",
  "14, nicht durchgestrichen.", "14 n'est pas un mot.", "14 appears.", "114 est barré.",
  "14 au panneau barrépartout."])("rejects ambiguous strike evidence in %s", description => {
  expect(strikeTargets(project(description))).toEqual([]);
});
