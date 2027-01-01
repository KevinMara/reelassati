import { expect, it } from "vitest";
import { createEmptyWorkspace, type Asset } from "@contracts/workspace";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import { currentAnalyzerSource, linkedAnalyzerProjects } from "./analyzer-project";

function setup() {
  const source: Asset = {
    id: "media", kind: "video", status: "ready", duration: 28.245, size: 12_345,
    contentType: "video/mp4", name: "Creator", width: 720, height: 1280,
    createdAt: "2026-12-01", url: "initial",
  };
  const report = {
    assetId: source.id, duration: source.duration, platform: "tiktok", createdAt: "2026-12-04",
    result: { provenance: { recordId: "id-1" }, summary: "The result at 17–21 s" },
  } as SavedAnalyzerReport;
  const fresh = createEmptyWorkspace("local@example.com");
  fresh.assets = [{...source, url:"renewed"}];
  fresh.analyzerReports = [structuredClone(report)];
  const selected = () => currentAnalyzerSource(fresh, source, report, "id-1", {platform:"tiktok"});
  return {fresh, source, report, selected};
}

it("allows a new project after another tab changed a script, retaining the current file link", () => {
  const { fresh, selected } = setup();
  fresh.revision += 2;
  fresh.scripts.push({
    id: "draft", title: "Mi familia", hook: "Mi madre es boliviana.", fullScript: "Mi madre es boliviana.",
    body: "", cta: "", createdAt: "", platform:"instagram", tone: "", language:"es", duration: 10,
  });
  const expected = structuredClone(fresh);
  expect(selected()).toBe(fresh.assets[0]);
  expect(fresh).toEqual(expected);
});

it("refuses removed, duplicate, replaced and stale recordings or changed report evidence", () => {
  function refuse(edit: (s: ReturnType<typeof setup>)=>void) {
    const s = setup();
    edit(s);
    expect(s.selected(),edit.toString()).toBeUndefined();
  }
  refuse(({fresh})=>{fresh.assets=[];});
  refuse(({fresh})=>{fresh.assets.push(fresh.assets[0]);});
  refuse(({fresh})=>{fresh.assets[0].duration=28.24;});
  refuse(({fresh})=>{fresh.assets[0].createdAt="replaced";});
  refuse(({fresh})=>{fresh.assets[0].width=1080;});
  refuse(({fresh})=>{fresh.assets[0].status="processing";});
  refuse(({fresh})=>{fresh.assets[0].name="Other";});
  refuse(({fresh})=>{fresh.analyzerReports=[];});
  refuse(({fresh})=>{fresh.analyzerReports![0].platform="instagram";});
  refuse(({fresh})=>{fresh.analyzerReports![0].result.provenance.recordId="id-2";});
  refuse(({fresh})=>{fresh.analyzerReports![0].result.summary="Changed";});
  refuse(({fresh})=>{fresh.analyzerReports!.push(fresh.analyzerReports![0]);});
  const {fresh, source, report} = setup();
  expect(currentAnalyzerSource(fresh, source, report, "id-1", {
    platform:"tiktok",speech:{assetId:"media",segments:[]}
  })).toBeUndefined();
  expect(currentAnalyzerSource(fresh, source, report, "id-1", {platform:"instagram"})).toBeUndefined();
  expect(currentAnalyzerSource(fresh, source, undefined, undefined)).toBe(fresh.assets[0]);
});

it("identifies each saved decision without inferring which one to open", () => {
  const { source } = setup();
  const request = {
    version: 1 as const, assetId: source.id, platform: "tiktok", reportRecordId: "one",
    sourceDuration: source.duration!, brief: "Keep both answers.", createdAt: "today",
  };
  const saved = {
    id: "first", title: "Take", platform: "tiktok", duration: 20,
    clips: [{track:"video",assetId:source.id}],
    analyzerOptimization: {...request,createdAt:"yesterday"},
  } as unknown as import("@contracts/workspace").EditProject;
  const second = { ...saved, id: "other", duration: 18 };
  const choose = (projects: typeof saved[]) =>
    linkedAnalyzerProjects(projects,source,"tiktok",request).map(p=>p.id);
  expect(choose([second, saved])).toEqual(["other", "first"]);
  expect(choose([saved, saved, second])).toEqual(["other"]);
  expect(choose([{ ...saved, clips:[] },{...second,platform:"instagram"}])).toEqual([]);
  const selection = {recordId:"one",platform:"tiktok",actions:[]};
  for (const change of [
    {reportRecordId:"older"}, {reportRecordId:undefined}, {assetId:"unrelated"}, {sourceDuration:28},
    {brief:"A different assignment."}, {selection},
    {experiment:{recordId:"one",platform:"tiktok",kind:"opening" as const}},
  ]) expect(choose([{...saved,analyzerOptimization:{...request,...change}}])).toEqual([]);
  const narrower = {...saved, id:"new", analyzerOptimization:{...request, selection}};
  expect(linkedAnalyzerProjects([saved,narrower],source,"tiktok",{...request,selection})).toEqual([narrower]);
  expect(linkedAnalyzerProjects([saved],source,"tiktok",request,{assetId:"media",segments:[]})).toEqual([]);
});
