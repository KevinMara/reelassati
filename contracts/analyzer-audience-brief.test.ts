import { describe, expect, it } from "vitest";
import {
  buildAnalyzerOptimization,
  parseAudienceResponse,
  type AudienceResponse,
} from "./analyzer-report";

function measuredBrief(points: AudienceResponse["points"]) {
  const response = parseAudienceResponse(
    "time_seconds,retention_percent\n" +
      points.map(({ time, retention }) => `${time},${retention}`).join("\n"),
    {
      assetId: "exact-source",
      source: "Test fixture",
      period: "Control",
      sampleSize: 300,
      duration: 6,
    }
  );
  const { brief } = buildAnalyzerOptimization({
    assetId: response.assetId,
    duration: response.duration,
    platform: "youtube",
    sourceName: "Timing control",
    summary: "A short demonstration.",
    recommendations: [],
    response,
    insights: [
      {
        start: 0,
        end: 6,
        role: "setup",
        roleReason: "The tool is introduced.",
        label: "Introduction",
        attention: 70,
        clarity: 80,
        processingLoad: 30,
        stimulation: 20,
        confidence: 0.8,
        visualEvidence: "The tool changes position.",
        audioEvidence: "Audio was not assessed.",
        strength: "The controls are visible.",
        improvement: "Make the label larger.",
        rationale: "It is hard to read on a phone.",
      },
    ],
  });
  expect(response.points).toEqual(points);
  const line = brief.split("\n").find(s => s.startsWith("IMPORTED AUDIENCE"))!;
  expect(line).toContain("association does not establish cause");
  return JSON.parse(line.slice(line.indexOf("{"), line.lastIndexOf("}") + 1))
    .points as AudienceResponse["points"];
}

describe("measured audience samples in the Optimize handoff", () => {
  it.each([2, 159, 160])("keeps all %i samples within budget", n => {
    const points = Array.from({ length: n }, (_, i) => ({
      time: i / n,
      retention: 100 - i / 2,
    }));
    expect(measuredBrief(points)).toEqual(points);
  });

  it.each([161, 320, 501, 5000])(
    "preserves real one-sample departures and replays across %i irregular timestamps",
    n => {
      const points = Array.from({ length: n }, (_, i) => ({
        time: Number((6 * (i / (n - 1)) ** 1.12).toFixed(5)),
        retention: i === 51 ? 6 : i === 103 ? 180 : 90,
      }));
      const brief = measuredBrief(points);
      expect(brief.length).toBeLessThanOrEqual(160);
      for (const i of [0, 50, 51, 52, 102, 103, 104, n - 1])
        expect(brief).toContainEqual(points[i]);
      const observed = new Set(brief.map(p => p.time));
      expect(brief).toEqual(points.filter(p => observed.has(p.time)));
    }
  );

  it("keeps both sides of the largest changes even away from the extremes", () => {
    const points = Array.from({ length: 500 }, (_, i) => ({
      time: i / 100,
      retention: 150 - i / 4 - (i >= 113 && i <= 202 ? 30 : 0),
    }));
    const brief = measuredBrief(points);
    for (const i of [0, 112, 113, 202, 203, 499])
      expect(brief).toContainEqual(points[i]);
  });
});
