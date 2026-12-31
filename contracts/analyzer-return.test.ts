import { describe, expect, it } from "vitest";
import {
  analyzerInput, compareAnalyzerMoments, linkAnalyzerExport, savedAnalyzerReturn, selectedAnalyzerMoments,
} from "./analyzer-return";
import { analyzerActionLines, checkpointAnalyzerReport, type SavedAnalyzerReport } from "./analyzer-report";
import type { Asset, EditProject } from "./workspace";

const duration = 28.245;
const scope = { ownerEmail: "owner@example.test", brandId: "studio" };
const input = "a".repeat(64), output = "b".repeat(64);
const original = {
  id: "original", name: "Footage.mp4", kind: "video", status: "ready",
  duration, size: 108, contentType: "video/mp4",
} as Asset;
const movie = {
  ...original, id: "movie", size: 300, timelineExport: true, projectId: "project",
} as Asset;
const action = {
  id: "recommendation-1", start: 25, end: duration, label: "Choose an ending",
  action: "Adjust the button", observation: "It does not match the title",
  reason: "Clarity", priority: "high" as const, confidence: 0.8,
};
const origin = { assetId: original.id, duration, platform: "tiktok", reportRecordId: "original-record" };
const project = {
  id: movie.projectId, duration, platform: "tiktok",
  clips: [{
    id: "shot", assetId: original.id, track: "video", start: 0, inPoint: 0, outPoint: duration, duration,
  }],
  analyzerOptimization: {
    version: 1, assetId: original.id, sourceDuration: duration,
    brief: analyzerActionLines([action], true, false, origin).join("\n"),
    selection: { recordId: origin.reportRecordId, platform: "tiktok", actions: [action] },
  },
} as unknown as EditProject;

function report(asset: Asset, digest: string, boundary: number) {
  const recordId = asset.id + "-record";
  const evidence = {
    label: "Section", role: "cta", visualEvidence: "Visible text", rationale: "Check wording",
    roleReason: "Closing action", audioEvidence: "Speech", strength: "Legible",
    improvement: "Match wording", confidence: 0.9,
    attention: 60, clarity: 70, stimulation: 20, processingLoad: 10,
  };
  return {
    assetId: asset.id, duration: asset.duration, platform: "tiktok", createdAt: "2026-01-01",
    result: {
      schemaVersion: "video-analysis-v2", summary: "Review", hook: {}, pacing: {}, retention: [], changes: [],
      insights: [
        { ...evidence, start: 0, end: boundary },
        { ...evidence, start: boundary, end: asset.duration },
      ],
      recommendations: asset === original ? [action] : [],
      coverage: { input: "full-duration-original", durationSeconds: asset.duration },
      provenance: { recordId, operation: "video-analysis" },
      directInput: analyzerInput(scope, asset, "tiktok", recordId, digest),
    },
  } as unknown as SavedAnalyzerReport;
}

function saved() {
  const workspace = {
    assets: [original, movie], analyzerReports: [report(original, input, 25), report(movie, output, 25.1)],
  };
  const selected = selectedAnalyzerMoments(project, workspace, scope);
  expect(selected?.moments).toMatchObject([{ start: 25, end: duration }]);
  const exported = linkAnalyzerExport(movie, selected, input, { size: 300, type: movie.contentType }, output);
  expect(exported.analyzerReturn).toBeDefined();
  workspace.assets[1] = exported;
  return structuredClone(workspace);
}
type Saved = ReturnType<typeof saved>;
const compare = (ws: Saved) => compareAnalyzerMoments(ws.assets[1], "tiktok", "movie-record", ws, scope);

describe("selected Analyzer export and return", () => {
  it("uses the frozen source interval and shows every overlapping section, including a 100 ms overlap", () => {
    const ws = saved();
    const [source, target] = ws.assets;
    target.name = "Renamed";
    expect(savedAnalyzerReturn(target, target.analyzerReturn, ws, scope)).toEqual(target.analyzerReturn);
    const [pair] = compare(ws)!;
    expect(pair.original.map(r => [r.start, r.end])).toEqual([[25, 28.245]]);
    expect(pair.revised.map(r => [r.start, r.end])).toEqual([[0, 25.1], [25.1, 28.245]]);
    expect(pair.action.label).toBe(action.label);
    for (const word of [scope.ownerEmail, scope.brandId, action.action, source.name, "http", "retention"])
      expect(JSON.stringify(target.analyzerReturn)).not.toContain(word);
    expect(compareAnalyzerMoments(target, "instagram", "movie-record", ws, scope)).toBeUndefined();
    expect(compareAnalyzerMoments(target, "tiktok", "old-record", ws, scope)).toBeUndefined();
    for (const bad of [{ ...scope, ownerEmail: "other@example.test" }, { ...scope, brandId: "other" }])
      expect(compareAnalyzerMoments(target, "tiktok", "movie-record", ws, bad)).toBeUndefined();
  });

  it("maps a trimmed and retimed source precisely, without treating later timeline edits as export changes", () => {
    const ws = saved(), edit = structuredClone(project);
    const shot = edit.clips[0];
    Object.assign(shot, { inPoint: 20, start: 1, speed: 2, duration: (duration - 20) / 2 });
    edit.duration = 1 + shot.duration;
    const selected = selectedAnalyzerMoments(edit, ws, scope);
    expect(selected?.moments).toMatchObject([{ start: 3.5, end: edit.duration }]);
    const file = { ...movie, duration: edit.duration };
    ws.assets[1] = linkAnalyzerExport(file, selected, input, { size: 300, type: file.contentType }, output);
    ws.analyzerReports[1] = report(file, output, 3.5);
    shot.speed = 1;
    expect(compare(ws)?.[0].moment).toMatchObject({ start: 3.5, end: file.duration });
  });

  it("does not map partial footage, repeats, transitions, an occluding picture or a stale selection", () => {
    const ws = saved();
    for (const change of [
      (p: EditProject) => { p.clips[0].outPoint = 27; p.clips[0].duration = 27; },
      (p: EditProject) => { p.clips.push({ ...p.clips[0], id: "repeat" }); },
      (p: EditProject) => { p.clips.push({ ...p.clips[0], id: "cover", assetId: "other", lane: 2 }); },
      (p: EditProject) => { p.clips[0].hidden = true; },
      (p: EditProject) => { Object.assign(p.clips[0], { shotTransition: {} }); },
      (p: EditProject) => { p.analyzerOptimization!.selection!.actions[0].start = 25.001; },
      (p: EditProject) => { delete p.analyzerOptimization!.selection; },
    ]) {
      const altered = structuredClone(project);
      change(altered);
      expect(selectedAnalyzerMoments(altered, ws, scope)).toBeUndefined();
    }
  });

  it("discards mismatched snapshots without rebinding a similar movie or reporting estimates for missing coverage", () => {
    for (const change of [
      (ws: Saved) => { ws.assets[1].size++; },
      (ws: Saved) => { ws.assets[0].id = "foreign"; },
      (ws: Saved) => { ws.assets[1].projectId = "other-project"; },
      (ws: Saved) => { ws.assets[1].analyzerReturn!.moments[0].start = 25.001; },
      (ws: Saved) => { ws.analyzerReports[0].result.recommendations![0].label = "Changed"; },
      (ws: Saved) => { ws.analyzerReports[0].result.provenance.recordId = "replaced"; },
      (ws: Saved) => { ws.analyzerReports[1].result.insights[0].end = 24.9; },
      (ws: Saved) => { ws.analyzerReports[1].result.coverage!.input = "full-duration-proxy"; },
      (ws: Saved) => { ws.analyzerReports.push(ws.analyzerReports[1]); },
      (ws: Saved) => { ws.analyzerReports[1] = report(movie, input, 25.1); },
      (ws: Saved) => { delete ws.analyzerReports[0].result.directInput; },
    ]) {
      const ws = saved();
      change(ws);
      expect(compare(ws)).toBeUndefined();
    }
  });

  it("never drops an otherwise valid paid report to fit optional identity metadata", () => {
    const r = checkpointAnalyzerReport([], report(original, input, 25))[0];
    delete r.result.directInput;
    r.result.summary += "x".repeat(249990 - JSON.stringify(r).length);
    const plain = checkpointAnalyzerReport([], r)[0];
    r.result.directInput = analyzerInput(scope, original, "tiktok", "original-record", input);
    expect(checkpointAnalyzerReport([], r)[0]).toEqual(plain);
  });
});
