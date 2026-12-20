import { describe, expect, it } from "vitest";
import { automaticCatalogQuery, delegatesEditChoices } from "@contracts/automatic-direction";
import { graphicRequestScope } from "@contracts/automatic-graphic-protection";
import { preflightAutonomousPlan } from "@contracts/autonomous-execution";
import { reviewEditPlanGraphics } from "@contracts/edit-plan-quality";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { buildAnalyzerOptimization, type SavedAnalyzerReport } from "@contracts/analyzer-report";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { analyzerTextTarget, confirmAnalyzerCorrection, previewAnalyzerCorrection, labelTimes, stableLabel } from "./analyzer-correction";

function setup() {
  const action = {
    id: "two", start: 5.011, end: 9.245, label: "Final label",
    observation: 'The label reads "READ MORE".', reason: "Make the action clear.",
    action: "Correct the final label.", confidence: 0.9, priority: "high" as const,
  };
  const rect = { x: 0.36, y: 0.54, width: 0.28, height: 0.04 };
  const region = { id: "box", kind: "text" as const, rect, start: 5, end: 10, confidence: 1 };
  const word = { id: "t", regionId: "box", text: "READ MORE", start: 5.25, end: 9, confidence: 1 };
  const review = { version: 1 as const, sourceDuration: 10, coverage: "complete" as const,
    reviewedRanges: [{ start: 0, end: 10 }], observedText: [word], regions: [region] };
  const source = { assetId: "s", sourceName: "Example", duration: 10, reportRecordId: "report",
    platform: "instagram", summary: "Review", recommendations: [
      { ...action, id: "one", start: 0, end: 5, action: "Unselected change" }, action,
    ], insights: [{ start: 0, end: 10, role: "hook" as const, label: "Shot", roleReason: "Scene",
      attention: 60, stimulation: 60, processingLoad: 10, clarity: 90, confidence: 1,
      visualEvidence: "The result is visible.", audioEvidence: "Voice", strength: "Result",
      improvement: "Keep it", rationale: "One shot" }] };
  const optimization = buildAnalyzerOptimization({ ...source, selectedRecommendationIds: ["two"] });
  const report = { assetId: "s", duration: 10, createdAt: "first", platform: "instagram",
    result: { recommendations: source.recommendations, review: { visualProtection: review },
      provenance: { recordId: "report", operation: "video-analysis" } } } as SavedAnalyzerReport;
  const asset = { id: "s", duration: 10, status: "ready", kind: "video", width: 540, height: 960 } as Asset;
  const project = { id: "project", platform: "instagram", analyzerOptimization: optimization,
    duration: 5, aspectRatio: "9:16", transcript: [], proposedChanges: [], revisions: [],
    clips: [{ id: "c", assetId: "s", track: "video", lane: 1, start: 1, inPoint: 2, outPoint: 10,
      speed: 2, duration: 4, locked: false, fit: "contain" }] } as unknown as EditProject;
  const sources = { assets: [asset], analyzerReports: [report] };
  function target() {
    const found = analyzerTextTarget(project, sources);
    if ("reason" in found) throw new Error(found.reason);
    return found;
  }
  const samples = () => {
    const t = target();
    return { binding: t.binding, frames: labelTimes(t).map(at => ({
      at, width: 40, gray: Uint8Array.from({ length: 400 }, (_, k) =>
        at >= word.start && at < word.end && k % 4 < 2 ? 200 : 20),
    })) };
  };
  return { project, sources, target, action, review, optimization, source, samples };
}

describe("one selected Analyzer correction", () => {
  it("preserves the source clock separately from the editable brief", () => {
    const { optimization, source } = setup();
    expect(JSON.parse(JSON.stringify(optimization)).selection).toEqual({ recordId: "report",
      platform: "instagram", actions: [{ id: "two", start: 5.011, end: 9.245, label: "Final label",
        action: "Correct the final label." }] });
    expect(optimization.brief).not.toContain("Unselected change");
    expect(buildAnalyzerOptimization(source).selection).toBeUndefined();
    expect(buildAnalyzerOptimization({ ...source, experiment: "payoff" }).selection).toBeUndefined();
  });

  it.each(["ANALYZER OPTIMIZATION BRIEF", "Edited header", "", "  Analyzer Optimization Brief  "])(
    "preserves a narrow direction while withholding generated authority for header %j", header => {
      const { project, sources, review } = setup();
      project.sourceReviews = [{ assetId: "s", reviewedAt: "", summary: "", moments: [], captions: "unknown",
        captionNote: "", audio: "unknown", audioNote: "", visualProtection: review }];
      const text = 'Replace the existing text "READ MORE" with "MORE INFO". Keep the timing.';
      const request = (header + "\n" + text).trim();
      const graphic = normalizeGraphic({ kind: "callout", text: "MORE INFO", x: 50, y: 56,
        size: 5.5, padding: 5, animation: "none" })!;
      const op = { id: "change", label: "Button", type: "graphic", status: "proposed", start: 2.625, end: 4.5,
        targetClipIds: ["c"], parameters: { graphic, graphicMode: "create" } } as EditOperation;
      expect(delegatesEditChoices(request)).toBe(false);
      expect(automaticCatalogQuery(request, request)).toBe(request);
      expect(graphicRequestScope(project, graphic, { request }).intent).toBe("automatic");
      for (const result of [
        preflightAutonomousPlan(project, [op], sources.assets, undefined, { request }),
        reviewEditPlanGraphics(project, [op], sources.assets, request, () => {}),
      ]) {
        expect(result.changes).toEqual([]);
        expect(result.omitted[0].issues.map(issue => issue.reason)).toContain("source-overlap");
      }
      const ordinary = { ...project, analyzerOptimization: undefined };
      if (/analyzer/i.test(header))
        expect(graphicRequestScope(ordinary, graphic, { request }).intent).toBe("automatic");
      expect(graphicRequestScope(ordinary, graphic, { request: text })).toEqual({
        intent: "replace", replacementRegions: new Set(["s:box"]),
      });
    }
  );

  it("maps through a retained speed and offset, adds one editable clip and preserves all other fields", () => {
    const { target, project, sources, samples } = setup();
    const t = target();
    const apply = confirmAnalyzerCorrection(t, "MORE INFO", "one", samples());
    const result = JSON.parse(JSON.stringify(apply(project, sources)));
    expect(result.clips).toHaveLength(2);
    expect(result.clips[1]).toMatchObject({ start: 2.625, duration: 1.875, id: "one",
      graphic: { kind: "callout", animation: "none", text: "MORE INFO" } });
    expect({ ...result, clips: result.clips.slice(0, 1) }).toEqual(project);
    expect(() => apply(project, sources)).toThrow();
    expect(analyzerTextTarget(result, sources)).toHaveProperty("reason");
  });

  it("requires independent wording and never silently truncates it", () => {
    const t = setup().target();
    for (const value of ["", "READ MORE", " NEW ", "NEW\nLINE", "BLUE".repeat(21)])
      expect(previewAnalyzerCorrection(t, value)).toHaveProperty("reason");
  });

  it("holds missing, blank, moving, persistent and wrongly timed samples", () => {
    const { target, samples } = setup();
    const t = target();
    expect(stableLabel(t, samples())).toBe(true);
    for (const change of ["blank", "moving", "persistent", "missing", "delayed", "foreign", "too small"]) {
      const fixture = samples();
      const f = fixture.frames;
      if (change === "blank") f.forEach(s => s.gray.fill(125));
      if (change === "moving") f[1].gray.reverse();
      if (change === "persistent") f[4].gray = f[2].gray;
      if (change === "missing") f.pop();
      if (change === "delayed") f[3].at += 0.1;
      if (change === "foreign") fixture.binding = "different";
      if (change === "too small") f.forEach(s => { s.width = 8; });
      expect(stableLabel(t, fixture)).toBe(false);
      expect(() => confirmAnalyzerCorrection(t, "MORE INFO", "one", fixture)).toThrow();
    }
  });

  type Fixture = ReturnType<typeof setup>;
  const altered: [string, (fixture: Fixture) => void][] = [
    ["other source", f => { f.sources.assets[0].id = "foreign"; }],
    ["different report", f => { f.sources.analyzerReports[0].result.provenance.recordId = "new"; }],
    ["action changed", f => { f.action.action = "Other words"; }],
    ["changed source range", f => { f.action.start = 4; }],
    ["target extends beyond selection", f => { f.review.observedText[0].end = 9.3; }],
    ["outside surviving source", f => { f.project.clips[0].outPoint = 8; f.project.clips[0].duration = 3; }],
    ["another copy", f => { f.project.clips.push({ ...f.project.clips[0], id: "next" }); }],
    ["locked clip", f => { f.project.clips[0].locked = true; }],
    ["unseen clip", f => { f.project.clips[0].hidden = true; }],
    ["active solo", f => { f.project.trackSettings = [{ kind: "video", number: 1, soloPicture: true }]; }],
    ["missing coverage", f => { f.review.reviewedRanges[0].end = 8; }],
    ["one shared box", f => { f.review.observedText.push({ ...f.review.observedText[0], id: "t2", text: "TITLE" }); }],
    ["unverified copy", f => { f.review.observedText[0].text = "OTHER"; }],
    ["low confidence", f => { f.review.regions[0].confidence = 0.2; }],
    ["legacy draft", f => { delete f.optimization.selection; }],
    ["changed revision", f => { f.project.revisionIndex = 0; }],
    ["changed reviewed bounds", f => { f.review.regions[0].rect.x += 0.001; }],
    ["another project", f => { f.project.id = "copy"; }],
  ];
  it.each(altered)("invalidates stale confirmation for %s", (_, alter) => {
    const f = setup();
    const apply = confirmAnalyzerCorrection(f.target(), "MORE INFO", "one", f.samples());
    alter(f);
    expect(() => apply(f.project, f.sources)).toThrow();
  });
  it.each(["face", "demonstration", "text"] as const)("holds an overlapping %s", kind => {
    const f = setup();
    const review = f.sources.analyzerReports[0].result.review!.visualProtection!;
    review.regions.push({ ...f.review.regions[0], id: "extra", kind, start: 7.0001, end: 7.0002 });
    expect(previewAnalyzerCorrection(f.target(), "MORE INFO")).toHaveProperty("reason");
  });
});
