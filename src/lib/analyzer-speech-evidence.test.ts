import { describe, expect, it } from "vitest";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import { analyzerInput } from "@contracts/analyzer-return";
import { analysisEvidenceKey, analysisSourceKey } from "@contracts/source-analysis";
import type { SourceVisualEvidence } from "@contracts/source-visual-evidence";
import type { Asset } from "@contracts/workspace";
import { analyzerSpeechEvidence } from "./analyzer-speech-evidence";

const scope = { ownerEmail: "qa@example.test", brandId: "brand" };
const platform = "instagram", id = "checked", sha = "a".repeat(64);
const asset = {
  id: "original", kind: "video", status: "ready", size: 2_000, duration: 22,
  createdAt: "2026-03-01T00:00:00Z", contentType: "video/mp4",
} as Asset;
function fixture(change?: (evidence: SourceVisualEvidence) => void): SavedAnalyzerReport {
  const visualProtection: SourceVisualEvidence = {
    version: 1, sourceDuration: 22, coverage: "complete", reviewedRanges: [{ start: 0, end: 22 }],
    regions: [
      { id: "words", start: 1, end: 15, kind: "text", confidence: .96,
        rect: { x: .1, y: .65, width: .8, height: .15 } },
      { id: "prop", start: 4, end: 9, kind: "demonstration", confidence: .92,
        rect: { x: .4, y: .2, width: .15, height: .25 } },
    ],
    observedText: [
      { id: "line1", start: 4, end: 5.7, text: "Scegli da 1", confidence: .94, regionId: "words" },
      { id: "line2", start: 5.7, end: 8, text: "a 5, poi decidi", confidence: .94, regionId: "words" },
      { id: "label", start: 5, end: 7, text: "1 – 5", confidence: .93, regionId: "prop" },
    ],
  };
  change?.(visualProtection);
  const result = {
    schemaVersion: "video-analysis-v2", summary: "Source", retention: [], changes: [], insights: [],
    provenance: { recordId: id, operation: "video-analysis", marking: { status: "verified" } },
    coverage: { input: "full-duration-original", durationSeconds: 22, providerFrameSampling: "provider-controlled" },
    directInput: analyzerInput(scope, asset, platform, id, sha),
    review: { captions: "present", audio: "present", visualProtection },
  } as unknown as SavedAnalyzerReport["result"];
  result.sourceAnalysis = {
    version: 1, sourceVersion: "b".repeat(64), transport: "original", reviewedSha256: sha,
    sourceKey: analysisSourceKey(scope, asset, platform), provenanceRecordId: id,
    evidenceKey: analysisEvidenceKey(result, 22), language: "it",
  };
  return { assetId: asset.id, duration: 22, platform, createdAt: asset.createdAt, result };
}
function inspect(reports: SavedAnalyzerReport[], source = asset, who = scope, key = id) {
  return analyzerSpeechEvidence(reports, source, who, platform, key);
}

describe("visual support for a short original under review", () => {
  it("uses only the overlap of the two lines and a separate number label", () => {
    const report = fixture();
    const snapshot = JSON.stringify(report);
    expect(inspect([report])).toEqual({
      assetId: asset.id, duration: 22, originalSha256: sha,
      counts: [{ start: 5, join: 5.7, end: 7, low: 1, high: 5, before: "scegli", after: "poi" }],
    });
    expect(JSON.stringify(report)).toBe(snapshot);
  });

  it("requires the same original, scope, platform, report and source digest", () => {
    const report = fixture();
    expect(inspect([])).toBeUndefined();
    expect(inspect([report, report])).toBeUndefined();
    expect(inspect([{ ...report, platform: "youtube" }])).toBeUndefined();
    expect(inspect([report], asset, scope, "other")).toBeUndefined();
    for (const who of [{ ...scope, brandId: "other" }, { ...scope, ownerEmail: "else@example.test" }])
      expect(inspect([report], asset, who)).toBeUndefined();
    for (const source of [
      { id: "another" }, { size: 2_001 }, { duration: 22.01 }, { duration: 40 },
      { createdAt: "later" }, { status: "deleted" }, { kind: "audio" },
    ]) expect(inspect([report], { ...asset, ...source } as Asset)).toBeUndefined();
    const bad = fixture();
    bad.result.directInput!.sha256 = "f".repeat(64);
    expect(inspect([bad])).toBeUndefined();
    const stale = fixture();
    stale.result.review!.visualProtection!.observedText[0].text = "Nuovo da 1";
    expect(inspect([stale])).toBeUndefined();
    const rejected = fixture();
    rejected.result.provenance.humanReview = { status: "rejected" };
    expect(inspect([rejected])).toBeUndefined();
    const unknown = fixture();
    unknown.result.provenance.marking.status = "failed";
    expect(inspect([unknown])).toBeUndefined();
    const copy = fixture();
    if (copy.result.sourceAnalysis) copy.result.sourceAnalysis.transport = "server-compared-clocks";
    expect(inspect([copy])).toBeUndefined();
  });

  it("rejects incomplete coverage, low confidence, conflicting, omitted or displaced readings", () => {
    for (const change of [
      v => { v.coverage = "partial"; },
      v => { v.regions[1].confidence = .7; },
      v => { v.observedText[2].confidence = .7; },
      v => { v.observedText[2].text = "1-8"; },
      v => { v.observedText[2].regionId = "words"; },
      v => { v.observedText.pop(); },
      v => { v.observedText[2].start = 6; },
      v => { v.observedText[1].start = 6; },
      v => { v.observedText[1].text = "a 5.1 poi decidi"; },
      v => { v.observedText[0].text = "Non scegli da 1"; },
      v => { v.observedText[0].text = "Scegli da 01"; },
      v => { v.observedText.push({ ...v.observedText[2], id: "other", text: "1-6" }); },
    ] as Array<(v: SourceVisualEvidence) => void>) {
      expect(inspect([fixture(change)])?.counts ?? []).toEqual([]);
    }
  });
});
