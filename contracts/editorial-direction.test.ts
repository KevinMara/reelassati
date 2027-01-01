import { describe, expect, it } from "vitest";
import {
  readEditorialDirection,
  adviceForShort,
  savedEditorialDirection,
  shortlistReport,
} from "./editorial-direction";
import type { SavedAnalyzerReport } from "./analyzer-report";

const asset = { id: "test", contentType: "video/mp4", size: 5000 };
const facts = {
  assetId: asset.id,
  bytes: asset.size,
  duration: 82,
  contentType: asset.contentType,
};
const observations = [
  { start: 0, end: 5, confidence: 0.9 },
  { start: 12, end: 75, confidence: 1 },
  { start: 75, end: 80, confidence: 0 },
];
const recommendations = [{ id: "one" }, { id: "two" }];
const highlight = {
  format: "interview",
  opening: 1,
  payoff: 63,
  reason: "The speaker qualifies the initial answer.",
};
const valid = {
  takeaway: "Keep the second answer.",
  caution: "The first statement is provisional.",
  assessments: [
    { id: "two", note: "Wait for the qualification." },
    { id: "one", note: "Keep the question." },
  ],
  highlights: [highlight],
};
const read = (input: unknown) =>
  readEditorialDirection(input, facts, observations, recommendations);
const restore = (input: unknown) =>
  savedEditorialDirection(
    input,
    facts.assetId,
    facts.duration,
    observations,
    recommendations
  );
describe("the Analyzer's second opinion", () => {
  it("matches the chosen analysis regardless of order or a newer review on another platform", () => {
    const source = { ...asset, duration: facts.duration };
    const review = (platform: string, recordId: string) =>
      ({
        assetId: source.id,
        platform,
        duration: facts.duration,
        result: { provenance: { recordId }, editorialDirection: read(valid) },
      }) as SavedAnalyzerReport;
    const target = review("tiktok", "picked");
    const instagram = review("instagram", "newer");
    const replacement = review("tiktok", "updated");
    for (const reports of [
      [target, instagram],
      [instagram, target],
    ]) {
      expect(shortlistReport(reports, source, "picked", "tiktok")).toBe(target);
      expect(shortlistReport(reports, source, "newer", "instagram")).toBe(
        instagram
      );
      expect(
        shortlistReport(reports, source, "picked", "instagram")
      ).toBeUndefined();
      expect(shortlistReport(reports, source, null, "tiktok")).toBeUndefined();
      expect(shortlistReport(reports, source, "picked", null)).toBeUndefined();
    }
    for (const reports of [
      [replacement, instagram],
      [replacement, target],
      [],
      [{ ...target, duration: 81 }],
    ])
      expect(
        shortlistReport(reports, source, "picked", "tiktok")
      ).toBeUndefined();
    for (const delta of [
      { duration: 81.978625 },
      { id: "new" },
      { size: 5001 },
      { contentType: "video/webm" },
    ])
      expect(
        shortlistReport([target], { ...source, ...delta }, "picked", "tiktok")
      ).toBeUndefined();
  });
  it("keeps supported observations with real IDs, stripping changes and scores", () => {
    const result = read({
      ...valid,
      changes: [{ type: "delete" }],
      score: 100,
    });
    expect(result).toEqual({ ...valid, ...facts, version: "observed-v1" });
    expect(restore(result)).toEqual(result);
    expect(restore({ ...result, assetId: "another" })).toBeUndefined();
    expect(restore({ ...result, duration: 81 })).toBeUndefined();
    expect(restore({ ...result, version: "invalid" })).toBeUndefined();
  });
  it("declines new, omitted, duplicate or empty recommendations", () => {
    const [a, b] = valid.assessments;
    for (const assessments of [
      [],
      [a],
      [a, a],
      [b, { ...a, note: " " }],
      [a, { ...b, id: "third" }],
      [a, b, b],
    ]) {
      expect(read({ ...valid, assessments })).toBeUndefined();
    }
  });
  it("declines evidence gaps and out-of-range, unsupported and duplicate moments", () => {
    for (const change of [
      { format: "general" },
      { format: "new" },
      { opening: 5 },
      { payoff: 75 },
      { opening: -1 },
      { payoff: 82 },
      { payoff: 0 },
      { opening: NaN },
      { payoff: Infinity },
      { reason: "" },
    ])
      expect(
        read({ ...valid, highlights: [{ ...highlight, ...change }] })
      ).toBeUndefined();
    expect(
      read({ ...valid, highlights: [highlight, highlight] })
    ).toBeUndefined();
  });
  it("keeps both beats in the right source and preset, with an exclusive end", () => {
    const result = read(valid),
      range = { start: 1, end: 64 };
    expect(adviceForShort(result, asset, 82, "interview", range)).toEqual(
      highlight
    );
    for (const change of [
      { start: 1.01 },
      { end: 63 },
      { needsContext: true },
      { uncertain: true },
      { end: 83 },
    ])
      expect(
        adviceForShort(result, asset, 82, "interview", { ...range, ...change })
      ).toBeUndefined();
    for (const change of [
      { id: "other" },
      { size: 5001 },
      { contentType: "video/webm" },
    ])
      expect(
        adviceForShort(result, { ...asset, ...change }, 82, "interview", range)
      ).toBeUndefined();
    expect(adviceForShort(result, asset, 82, "general", range)).toBeUndefined();
    expect(
      adviceForShort(result, asset, 82.1, "interview", range)
    ).toBeUndefined();
  });
});
