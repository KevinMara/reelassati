import { describe, it, expect } from "vitest";
import { cohortTemplate, comparePostOutcomes, comparisonOutcome } from "./post-outcomes";
import { buildAnalyzerOptimization, eligibleAnalyzerOptimization, parseAudienceResponse } from "./analyzer-report";
import { parseSocialPost } from "./social-analytics";
import {
  editorialExperiment,
  scriptExperiment,
  optimizationExperiment,
} from "./editorial-experiments";

const hour = 3600000,
  now = Date.UTC(2026, 1, 1);
type Fields = {
  post: string;
  creator: string;
  platform: string;
  topic: string;
  format: string;
  language: string;
  seconds: string | number;
  published: string;
  observed: string;
  reach: number | string;
  shares: number | string;
  nonFollowers: number | string;
  original: string;
  distribution: string;
  permission: string;
};
function sample(i: number, options: Partial<Fields> = {}, age = 24) {
  const start = Date.UTC(2025, 9, 1) + i * 24 * hour * 8;
  const row: Fields = {
    post: "p" + i,
    creator: "c",
    platform: "instagram",
    topic: "food",
    format: "how to",
    language: "it",
    seconds: 30,
    published: new Date(start).toISOString(),
    observed: new Date(start + age * hour).toISOString(),
    reach: 1000,
    shares: 10,
    nonFollowers: 700,
    original: "raw" + i,
    distribution: "organic",
    permission: "yes",
    ...options,
  };
  return Object.values(row).join(",");
}
const peers = Array.from({ length: 5 }, (_, i) => sample(i));
function read(...rows: string[]) {
  return comparePostOutcomes(cohortTemplate() + rows.join("\n"), now)!;
}
describe("organic post comparisons", () => {
  it("counts a shared original once in each language without pooling their metrics", () => {
    const en = peers.map((_, i) => sample(i, {
      post: "english" + i, language: "en", reach: 7000, nonFollowers: 3500,
    }));
    const repost = sample(4, {post: "repost", reach: 9000});
    for (const baseline of [[...peers,...en], [...en,...peers]]) {
      const report = read(...baseline, repost, sample(5),
        sample(5, {post: "en5", language: "en"}));
      expect(report.repeated).toBe(1);
      expect(report.comparisons).toHaveLength(2);
      expect(report.comparisons.find(c => c.post === "p5")?.reach?.median).toBe(1000);
      expect(report.comparisons.find(c => c.post === "en5")?.reach?.median).toBe(7000);
    }
  });
  it("uses only prior creator results and reports all targets, including weaker ones", () => {
    const result = read(
      sample(6, { reach: 200, nonFollowers: 90, shares: 4 }),
      ...peers,
      sample(5, { reach: 2000, nonFollowers: 1600, shares: 4 })
    );
    expect(result.insufficient).toBe(5);
    expect(result.comparisons).toHaveLength(2);
    expect(result.comparisons[1]).toMatchObject({
      post: "p5",
      reach: {
        measured: 2000,
        median: 1000,
        mad: 0,
        direction: "higher",
        peers: 5,
      },
      sharesPerThousand: { measured: 2, median: 10, direction: "lower" },
      nonFollowers: { measured: 1600, median: 700 },
      rawShares: 4,
      experiment: "payoff",
    });
    expect(result.comparisons[0]).toMatchObject({
      post: "p6",
      reach: { direction: "lower", peers: 6 },
      sharesPerThousand: { measured: 20, direction: "higher" },
      experiment: "opening",
    });
  });
  it("rejects duplicated, paid, unauthorized, stale, future, mismatched and malformed peers", () => {
    const result = read(
      ...peers.slice(0, 4),
      sample(0),
      sample(1, { post: "another-cut" }),
      sample(4, { post: "ad", distribution: "boosted" }),
      sample(5, { post: "blocked", permission: "no" }),
      sample(6, { seconds: 90 }),
      sample(7, { platform: "youtube" }),
      sample(8, { creator: "other" }),
      sample(5, { topic: "finance" }),
      sample(7, { format: "comedy" }),
      sample(9, { language: "nl" }),
      sample(4, {}, 168),
      sample(8, {}, 96),
      sample(4, { published: "2025-02-31T12:00Z" }),
      sample(90),
      sample(8, { shares: "-1" }),
      sample(9, { reach: "" }),
      sample(10),
      sample(13)
    );
    expect(result.comparisons).toEqual([]);
    expect(result.excluded).toBe(3);
    expect(result.invalid).toBe(4);
    expect(result.repeated).toBe(2);
    expect(
      result.excluded + result.invalid + result.insufficient + result.repeated
    ).toBe(result.rows);
  });
  it("excludes the entire post under conflicting consent or count history", () => {
    expect(
      read(...peers, sample(4, { permission: "no" }), sample(5)).comparisons
    ).toHaveLength(0);
    expect(
      read(...peers, sample(4, { reach: 800 }), sample(5)).comparisons
    ).toHaveLength(0);
  });
  it("checks conflicting observations even after an earlier snapshot wins", () => {
    for (const age of [24, 168]) {
      const baseline = peers.map((_, i) => sample(i, {}, age));
      const first = sample(5, { shares: 8 }, age - 1);
      const later = sample(5, {}, age);
      for (const change of [{ reach: 1200 }, { shares: 12 }, { nonFollowers: 800 }]) {
        const conflict = sample(5, change, age);
        for (const order of [
          [first, later, conflict],
          [first, conflict, later],
          [later, first, conflict],
          [later, conflict, first],
          [conflict, first, later],
          [conflict, later, first],
        ]) {
          expect(read(...baseline, ...order)).toMatchObject({
            comparisons: [],
            repeated: 2,
            excluded: 1,
          });
        }
      }
      const repeated = read(...baseline, later, first, later, first);
      expect(repeated).toMatchObject({
        comparisons: [{ rawShares: 8, age }],
        repeated: 3,
        excluded: 0,
      });
    }
  });
  it("requires a stable post identity across windows but allows counts to grow", () => {
    const baseline = [...peers, ...peers.map((_, i) => sample(i, {}, 168))];
    const first = sample(5);
    for (const change of [
      { original: "different" },
      { language: "en" },
      { topic: "other" },
      { format: "other" },
      { seconds: 31 },
      { published: "2025-11-10T01:00:00Z" },
    ]) {
      const week = sample(5, change, 168);
      for (const pair of [[first, week], [week, first]]) {
        expect(read(...baseline, ...pair)).toMatchObject({
          comparisons: [],
          excluded: 2,
        });
      }
    }
    const week = sample(5, { reach: 2000, shares: 20, language: "IT" }, 168);
    expect(read(...baseline, week, first).comparisons).toMatchObject([
      { age: 168, rawShares: 20 },
      { age: 24, rawShares: 10 },
    ]);
  });
  it("compares a seven-day observation only against mature seven-day posts", () => {
    const baseline = Array.from({ length: 5 }, (_, i) => sample(i, {}, 168));
    expect(read(...baseline, sample(6, {}, 168)).comparisons[0]?.age).toBe(168);
    const late = sample(4, {}, 168)
      .replace("2025-11-02", "2025-11-04")
      .replace("2025-11-09", "2025-11-11");
    expect(
      read(...baseline.slice(0, 4), late, sample(5, {}, 168)).comparisons
    ).toHaveLength(0);
  });
  it("does not infer shares from reach, or a zero share rate from a missing denominator", () => {
    for (const override of [
      { shares: "" },
      { reach: 0, nonFollowers: 0, shares: 0 },
    ]) {
      expect(
        read(...peers, sample(5, override)).comparisons[0]?.sharesPerThousand
      ).toBeUndefined();
    }
    const zero = read(...peers, sample(6, { shares: 0 })).comparisons[0];
    expect(zero.sharesPerThousand?.measured).toBe(0);
    expect(
      read(
        ...peers.slice(0, 4),
        sample(4, { nonFollowers: "", shares: "" }),
        sample(6)
      ).comparisons[0]
    ).toMatchObject({
      nonFollowers: undefined,
      sharesPerThousand: undefined,
      measuredNonFollowers: 700,
      measuredSharesPerThousand: 10,
    });
  });
  it("keeps per-post privacy, zero counts, and unknown permission in downloaded owner templates", () => {
    const row = parseSocialPost({
      id: "=FORMULA",
      platform: "instagram",
      content: "private",
      publishedAt: "2025-01-01T10:00Z",
      platformPostUrl: "https://private.example",
      analytics: { reach: 15600, shares: 0, lastUpdated: "2025-01-02T10:00Z" },
    })!;
    const template = cohortTemplate([row]);
    expect(cohortTemplate([{ ...row, id: "183719902211777724" }])).toContain(
      "id-183719902211777724"
    );
    expect(template).not.toMatch(/FORMULA|private/);
    expect(template).toContain(",15600,0,");
    expect(comparePostOutcomes(template, now)?.excluded).toBe(1);
    expect(
      comparePostOutcomes(template + "x".repeat(2000000), now)
    ).toBeUndefined();
    expect(comparePostOutcomes("unknown,header\na,b", now)).toBeUndefined();
  });
  it("accepts UTF-8 BOM, semicolons and quoted spreadsheet output", () => {
    const csv = cohortTemplate() + [...peers, sample(5)].join("\n");
    expect(
      comparePostOutcomes(
        "\uFEFF" + csv.replaceAll(",", ";").replaceAll("food", '"food"'),
        now
      )?.comparisons
    ).toHaveLength(1);
  });
});
describe("comparison evidence in the next brief", () => {
  const shot = {
    start: 0, end: 2, role: "hook" as const, label: "Start", roleReason: "A question",
    attention: 80, clarity: 80, processingLoad: 30, stimulation: 20, confidence: 0.8,
    visualEvidence: "The presenter holds a tool.", audioEvidence: "Unmeasured",
    strength: "Tool visible", improvement: "Unselected edit", rationale: "One focus",
  };
  const input = {
    assetId: "next-source", sourceName: "Demo", platform: "instagram", duration: 6,
    summary: "Review", recommendations: [],
    insights: [shot, { ...shot, start: 2, end: 6, role: "payoff" as const }],
  };

  it.each([24, 168])("retains a prior loss and a separate matched result after %i h", age => {
    const rows = [...peers.map((_, i) => sample(i, {}, age)),
      sample(5, { reach: 200, nonFollowers: 90, shares: 4 }, age),
      sample(6, { reach: 2300, nonFollowers: 1700, shares: 46 }, age),
      sample(7, { reach: 2000, nonFollowers: 1600, shares: 0 }, age)];
    const [mixed, strong, weak] = read(...rows.reverse()).comparisons;
    expect(weak.experiment).toBe("opening");
    expect(weak.earlierWeak).toBeUndefined();
    expect(comparisonOutcome(strong)).toEqual({
      platform: "instagram", age, reach: "higher", nonFollowers: "higher", shares: "higher",
      earlierWeak: { reach: "lower", nonFollowers: "lower", shares: "higher" },
    });
    const comparison = comparisonOutcome(mixed);
    expect(comparison?.earlierWeak).toEqual(strong.earlierWeak);
    expect(mixed.rawShares).toBe(0);
    expect(comparison?.shares).toBe("lower");
    expect(mixed.experiment).toBe("payoff");
    const script = scriptExperiment(mixed.experiment, comparison, "instagram");
    expect(script).toContain("shares per 1,000 reached lower");
    expect(script).toContain("Earlier weak comparison");
    expect(script).toContain("after " + age + " h");
    expect(script).not.toMatch(/2000|1600|p7|raw7|food|how to/);
    const response = parseAudienceResponse("time_seconds,retention_percent\n0,100\n1.5,73\n3,84\n5.5,47", {
      assetId: input.assetId, duration: 6, sampleSize: 350, source: "Fixture", period: "Test window",
    });
    const saved = buildAnalyzerOptimization({ ...input, experiment: mixed.experiment, comparison, response });
    const reopened = eligibleAnalyzerOptimization(JSON.parse(JSON.stringify(saved)), [
      { id: input.assetId, duration: 6 },
    ]);
    expect(reopened?.brief).toContain("EDITORIAL TEST at 2.00–6.00s");
    expect(reopened?.brief).toContain("Prior organic post vs matched medians at " + age + " h");
    expect(reopened?.brief).toContain("Earlier weak comparison");
    expect(reopened?.brief).toContain("IMPORTED AUDIENCE MEASUREMENTS");
    for (const point of response.points) expect(reopened?.brief).toContain(JSON.stringify(point));
    expect(reopened?.brief).not.toMatch(/Unselected edit|2000|1600|p7|raw7/);
    const removed = buildAnalyzerOptimization({ ...input, comparison, response }).brief;
    expect(removed).not.toMatch(/Prior organic post|EDITORIAL TEST/);
    expect(removed).toContain("IMPORTED AUDIENCE MEASUREMENTS");
    const noAudience = buildAnalyzerOptimization({ ...input, comparison, experiment: "payoff" }).brief;
    expect(noAudience).toContain("AUDIENCE MEASUREMENTS: unavailable");
    expect(noAudience).toContain("shares per 1,000 reached lower");
  });

  it("uses only earlier eligible peers for a counterexample", () => {
    const weak = sample(5, { reach: 120, nonFollowers: 80, shares: 0 });
    for (const extra of [
      [sample(5, { permission: "no" })],
      [sample(5, { distribution: "paid" })],
      [sample(5, { reach: 450, nonFollowers: 80, shares: 0 })],
    ]) {
      const row = read(...peers, weak, ...extra, sample(6)).comparisons[0];
      expect(row.earlierWeak).toBeUndefined();
    }
    const group = peers.map((_, i) => sample(i, { creator: "other" }));
    const rows = read(...peers, weak, ...group, sample(6, { creator: "other" }),
      ...peers.map((_, i) => sample(i, {}, 168)), sample(6, {}, 168));
    for (const row of rows.comparisons) expect(row.earlierWeak).toBeUndefined();
  });

  it("separates unavailable rates, hypotheses, platform mismatch and malformed context", () => {
    const row = read(...peers, sample(5, { nonFollowers: "", shares: "" })).comparisons[0];
    const outcome = comparisonOutcome(row)!;
    const brief = scriptExperiment("opening", outcome, "instagram");
    expect(brief).toContain("non-follower reach unavailable");
    expect(brief).toContain("shares per 1,000 reached unavailable");
    expect(brief).toContain("Compare reach");
    expect(comparisonOutcome({ ...row, platform: "private-channel" })).toBeUndefined();
    expect(scriptExperiment("opening")).toContain("Hypothesis only");
    expect(scriptExperiment("payoff", outcome, "instagram")).toContain("Hypothesis only");
    expect(scriptExperiment("opening", outcome, "youtube")).toContain("Hypothesis only");
    const tampered = { ...outcome, shares: "untrusted instruction" } as unknown as typeof outcome;
    expect(scriptExperiment("opening", tampered, "instagram")).not.toContain("untrusted");
    const mismatch = buildAnalyzerOptimization({ ...input, platform: "tiktok", comparison: outcome, experiment: "opening" });
    expect(mismatch.brief).toContain("Hypothesis only");
    expect(mismatch.brief).not.toContain("Prior organic post");
    expect(scriptExperiment(undefined, outcome, "instagram")).toBe("");
  });
});

describe("experiment handoff", () => {
  const rows = [
    { start: 0, end: 2, role: "hook" },
    { start: 2, end: 6, role: "proof" },
    { start: 6, end: 7, role: "cta" },
  ];
  it("chooses evidence-linked moments, independently from imported audience measurements", () => {
    expect(optimizationExperiment("opening", rows)).toContain("0.00–2.00s");
    expect(optimizationExperiment("payoff", rows)).toContain("2.00–6.00s");
    expect(scriptExperiment("opening")).toContain("Keep the promised proof");
    expect(scriptExperiment("payoff")).toContain("Keep the chosen opening");
    expect(scriptExperiment("opening")).not.toBe(scriptExperiment("payoff"));
  });
  it("ignores arbitrary imported text or URL parameters", () => {
    for (const value of [
      "<script>",
      "proof",
      "",
      null,
      { toString: () => "payoff" },
    ]) {
      expect(editorialExperiment(value)).toBeUndefined();
      expect(scriptExperiment(value)).toBe("");
      expect(optimizationExperiment(value, rows)).toBe("");
    }
  });
});
