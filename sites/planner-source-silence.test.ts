import { describe, expect, it, vi } from "vitest";
import { LOCAL_SILENCE_CHECK, LOCAL_SPEECH_MODEL } from "../contracts/local-speech-model";
import type { Asset, EditProject } from "../contracts/workspace";
import type { SourceEvidence } from "../contracts/edit-decision-evidence";
import { plannerSourceSilence } from "./planner-source-silence";

const asset = {
  id: "private-source",
  name: "DO NOT FORWARD",
  contentType: "video/mp4",
  status: "ready",
  kind: "video",
  duration: 10.77,
  size: 4220539,
} as Asset;
const base: EditProject = {
  id: "project", title: "Test", template: "blank", status: "editing",
  platform: "instagram", aspectRatio: "16:9", playhead: 0,
  createdAt: "2026-03-01", updatedAt: "2026-03-02",
  proposedChanges: [], qualitySignals: [], revisions: [],
  duration: 10.77,
  clips: [{
    assetId: asset.id, id: "private-clip", track: "video", start: 0,
    duration: 10.77, inPoint: 0, outPoint: 10.77, locked: false, label: "source", color: "#fff",
  }],
  transcript: [],
  sourceSpeech: [{
    assetId: asset.id, segments: [],
    provenance: {
      origin: "standard-edit", operation: "transcription", recordId: "private-record",
      provider: "Local browser", model: LOCAL_SILENCE_CHECK,
      generatedAt:"2026-03-02", policyVersion:"test",
      marking:{scheme:"reelassati-provenance-v1",method:"signed-record+sha256-fingerprint",status:"verified"},
    },
  }],
};
const entry = base.sourceSpeech![0];
const clip = base.clips[0];
const receipt = {
  sourceAssetId: asset.id,
  method: LOCAL_SILENCE_CHECK,
  execution: "client-reported-local",
  segments: [],
  privateNote: "NEVER SEND",
};
const receipts = (data: unknown = receipt) => [{
  id: entry.provenance!.recordId, metadata_json: JSON.stringify(data),
}];
const samples: SourceEvidence[] = [{ assetId: asset.id, input: "stills", times: [1,5,9] }];
const probe = (
  patch: Partial<EditProject> = {},
  assets: Asset[] = [asset],
  media = samples,
  proof = receipts()
) => plannerSourceSilence({...base,...patch}, assets, media, async () => proof);

describe("source silence in automatic planning", () => {
  it("reports only fixed enums and measured placement numbers, never the source row or transcript identity", async () => {
    const read = vi.fn(async () => receipts());
    const measured = await plannerSourceSilence(base,[asset],samples,read);
    expect(read).toHaveBeenCalledWith(["private-record"]);
    expect(measured).toEqual({
      basis: "client-reported-all-decoded-channels-zero",
      scope: "solo-score-option",
      placements: [{ clipIndex: 0, start: 0, end: 10.77, sourceStart: 0, sourceEnd: 10.77 }],
    });
    expect(await probe({},[asset],[{ assetId:asset.id,input:"original" }])).toEqual(measured);
  });
  it("requires official video metadata, owner-authorized packet placement and the matching registered source", async () => {
    for (const assets of [
      [], [{...asset,status:"failed" as const}], [{...asset,kind:"image" as const}],
      [{...asset,contentType:"audio/mp4"}], [{...asset,size:0}], [{...asset,duration:undefined}],
      [{...asset,duration:9}], [{...asset,duration:Number.NaN}],
    ]) expect(await probe({},assets)).toBeUndefined();
    for (const media of [
      [], [{assetId:asset.id,input:"indirect" as const}],
      [{assetId:"somewhere-else",input:"original" as const}],
      [{assetId:asset.id,input:"stills" as const,times:[12]}],
    ]) expect(await probe({},[asset],media)).toBeUndefined();
    for (const stale of [
      [], receipts({...receipt,sourceAssetId:"other"}), receipts({...receipt,method:"ASR"}),
      receipts({...receipt,segments:[{}]}), receipts({...receipt,execution:"provider"}),
      [{id:"other",metadata_json:JSON.stringify(receipt)}], [{id:"private-record",metadata_json:"{"}],
    ]) expect(await probe({},[asset],samples,stale)).toBeUndefined();
  });
  it("does not mistake empty ASR, excerpts, duplicate measurements or contradictory speech for silence", async () => {
    const stamp = entry.provenance!;
    for (const sourceSpeech of [
      [], [entry,entry], [{...entry,range:{start:0,end:10}}],
      [{...entry,provenance:{...stamp,model:LOCAL_SPEECH_MODEL.id}}],
      [{...entry,provenance:{...stamp,provider:"other"}}],
      [{...entry,provenance:{...stamp,humanReview:{status:"rejected"}}}],
      [{...entry,segments:[{id:"s",text:"hello",start:0,end:1}]}],
    ]) expect(await probe({sourceSpeech:sourceSpeech as EditProject["sourceSpeech"]})).toBeUndefined();
    expect(await probe({transcript:[{id:"s",text:"hello",start:0,end:1}]})).toBeUndefined();
    expect(await probe({sourceReviews:[{assetId:asset.id,audio:"present"}] as EditProject["sourceReviews"]})).toBeUndefined();
    expect(await probe({editStyleTemplate:{} as EditProject["editStyleTemplate"]})).toBeUndefined();
    expect(await probe({referenceStyleBrief:"Use the supplied score"})).toBeUndefined();
  });
  it("maps repeated placements independently and keeps other sources outside the measurement", async () => {
    const a={...clip,duration:2,inPoint:1,outPoint:5,speed:2};
    const b={...clip,id:"b",start:6,duration:3,inPoint:6,outPoint:9};
    const audio={...clip,id:"music",assetId:"other",track:"audio" as const,locked:true};
    const clips=[a,audio,b];
    const hint = await probe({clips},[asset],[{assetId:asset.id,input:"original"}]);
    expect(hint).toMatchObject({
      scope:"listed-placements-only",
      placements:[
        {clipIndex:0,start:0,end:2,sourceStart:1,sourceEnd:5},
        {clipIndex:2,start:6,end:9,sourceStart:6,sourceEnd:9},
      ],
    });
    expect((await probe({clips}))?.placements).toEqual(hint?.placements.slice(0,1));
  });
  it("respects locked clips, source bounds, active gain, solo and existing mixing choices", async () => {
    for (const patch of [
      {hidden:true},{muted:true},{locked:true},{volume:0},{transitionHandle:true},
      {inPoint:-1},{start:1},{outPoint:12},{speed:0},{speed:2},
    ]) expect(await probe({clips:[{...clip,...patch}]})).toBeUndefined();
    expect(await probe({trackSettings:[{kind:"video",number:1,gain:0}]})).toBeUndefined();
    const clips=[clip,{...clip,id:"other",assetId:"unreviewed",lane:2}];
    for (const setting of [{soloSound:true},{soloPicture:true}])
      expect(await probe({clips,trackSettings:[{kind:"video",number:2,...setting}]})).toBeUndefined();
    expect((await probe({clips:[{...clip,volume:.5}]}))?.scope).toBe("listed-placements-only");
  });
});
