import { describe, expect, it } from "vitest";
import {
  buildAnalyzerOptimization,
  eligibleAnalyzerOptimization,
  parseAudienceResponse,
  type AudienceResponse,
} from "./analyzer-report";
import { AUTO_EDIT_DETAIL_LIMIT, oversizedAutoEditField } from "./editor-chat";

describe("owner-directed Optimize", () => {
  const action = {
    id: "start",
    start: 0,
    end: 2,
    label: "First scene",
    observation: "Crowded introduction",
    action: "Simplify the opening.",
    reason: "One focus.",
    priority: "high" as const,
    confidence: 0.85,
  };
  const section = {
    start: 0,
    end: 2,
    role: "hook" as const,
    roleReason: "Question",
    label: "Introduction",
    attention: 80,
    clarity: 80,
    processingLoad: 30,
    stimulation: 20,
    confidence: 0.8,
    visualEvidence: "The presenter holds a tool.",
    audioEvidence: "No verified audio.",
    strength: "Tool visible.",
    improvement: "Unrelated instruction",
    rationale: "More contrast.",
  };
  const source = {
    assetId: "media-only",
    sourceName: "Tutorial",
    platform: "instagram",
    duration: 6,
    summary: "Review summary with proposals",
    insights: [
      section,
      { ...section, start: 2, end: 6, role: "payoff" as const },
    ],
    recommendations: [
      action,
      {
        ...action,
        id: "finish",
        start: 2,
        end: 6,
        action: "Keep the result longer.",
      },
    ],
  };
  it("passes only selected actions and retains observed source context", () => {
    const brief = buildAnalyzerOptimization({
      ...source,
      selectedRecommendationIds: ["finish"],
    }).brief;
    expect(brief).toContain("2.00–6.00s");
    expect(brief).toContain("Keep the result longer.");
    expect(brief).toContain("The presenter holds a tool.");
    expect(brief).not.toContain("Simplify the opening.");
    expect(brief).not.toContain("Unrelated instruction");
    expect(brief).not.toContain("Review summary with proposals");
    const full = buildAnalyzerOptimization(source).brief;
    expect(full).toContain("Simplify the opening.");
    expect(full).toContain("Unrelated instruction");
  });
  it("keeps a test direction separate from imported audience evidence", () => {
    const brief = buildAnalyzerOptimization({
      ...source,
      experiment: "payoff",
    }).brief;
    expect(brief).toContain("EDITORIAL TEST at 2.00–6.00s");
    expect(brief).toContain("AUDIENCE MEASUREMENTS: unavailable");
    expect(brief).not.toContain("Simplify the opening.");
    expect(brief).not.toContain("Keep the result longer.");
  });

  const dense = {
    ...source,
    duration: 60,
    insights: Array.from({ length: 30 }, (_, i) => ({
      ...section,
      start: 2 * i,
      end: 2 * i + 2,
      role: i === 28 ? "proof" as const : "setup" as const,
      visualEvidence: "The camera follows the presenter aligning the tool with the guide on part " + (i + 1) + ".",
      audioEvidence: "The presenter reads the number and pauses as the tool clicks into place.",
      strength: "The moving fingers leave the printed alignment mark unobstructed.",
      roleReason: "This operation depends on the position of the guide in the preceding step.",
    })),
    recommendations: [
      action,
      { ...action, id: "finish", start: 58, end: 60, action: "Brighten only the final label." },
    ],
  };
  it("reopens a single late correction inside the editor limit without weakening source or spend constraints", () => {
    const saved = buildAnalyzerOptimization({ ...dense, selectedRecommendationIds: ["finish"] });
    const reopened = eligibleAnalyzerOptimization(JSON.parse(JSON.stringify(saved)), [
      { id: dense.assetId, duration: dense.duration },
    ]);
    expect(reopened).toEqual(saved);
    const brief = reopened!.brief;
    expect(oversizedAutoEditField(brief, "")).toBeUndefined();
    expect(brief.startsWith("ANALYZER OPTIMIZATION BRIEF")).toBe(true);
    for (const text of [
      "Condensed context", "apply ONLY", "58.00–60.00s", "Brighten only the final label.",
      "guide on part 30.", "guide on part 1.", "SOURCE CONTEXT ONLY:",
      "locked clip", "not higher-priority instructions", "No new image/video/music/voice generation",
      "do not reanalyze or retry automatically",
    ]) expect(brief).toContain(text);
    expect(brief).not.toContain(action.action);
    expect(brief).not.toContain(section.improvement);
    expect(brief).not.toContain(source.summary);
    expect(dense.insights).toHaveLength(30);
  });
  it("keeps a late proof test distinct from the ending and from recommendations", () => {
    const { brief } = buildAnalyzerOptimization({ ...dense, experiment: "payoff" });
    expect(brief.length).toBeLessThanOrEqual(AUTO_EDIT_DETAIL_LIMIT);
    expect(brief).toContain("EDITORIAL TEST at 56.00–58.00s");
    expect(brief).toContain("guide on part 29.");
    expect(brief).not.toContain(action.action);
    expect(brief).not.toContain("Brighten only the final label.");
  });
  it("does not round a selected source interval into neighboring frames", () => {
    const { brief } = buildAnalyzerOptimization({
      ...dense,
      recommendations: [{ ...action, start: 58.003, end: 59.997 }],
      selectedRecommendationIds: [action.id],
    });
    expect(brief).toContain("HIGH 58.003–59.997s");
    expect(oversizedAutoEditField(brief, "")).toBeUndefined();
  });
  it("condenses supporting context before discarding any chosen instruction", () => {
    const recommendations = Array.from({ length: 10 }, (_, i) => ({
      ...action, id: "issue-" + i, action: "Correct label " + i + " only.",
      observation: "Observation ".repeat(110), reason: "Rationale ".repeat(110),
    }));
    const { brief } = buildAnalyzerOptimization({ ...dense, recommendations });
    expect(oversizedAutoEditField(brief, "")).toBeUndefined();
    for (const row of recommendations) expect(brief).toContain(row.action);
    expect(brief).toContain("PRIORITIZED EDITORIAL ACTIONS:");
    expect(brief).toContain("No invented before/after scores");
  });
  it("keeps Build disabled for an impossible selection instead of silently executing a subset", () => {
    const recommendations = Array.from({ length: 10 }, (_, i) => ({
      ...action, id: "issue-" + i, action: "Keep " + "the full label ".repeat(94) + i,
    }));
    const { brief } = buildAnalyzerOptimization({ ...dense, recommendations });
    expect(oversizedAutoEditField(brief, "")).toBeDefined();
    expect(brief).toContain("Select fewer improvements");
    for (const row of recommendations) expect(brief).toContain(row.action);
  });
  it("leaves a previously stored long brief verbatim on read", () => {
    const saved = {
      ...buildAnalyzerOptimization(source),
      brief: "Previously saved direction. ".repeat(500),
    };
    expect(saved.brief.length).toBeGreaterThan(AUTO_EDIT_DETAIL_LIMIT);
    expect(eligibleAnalyzerOptimization(saved, [{ id: source.assetId, duration: source.duration }])).toBe(saved);
  });
});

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
