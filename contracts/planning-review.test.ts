import { describe, expect, it } from "vitest";
import {
  PLAN_REVIEW_MAX,
  planningReviewMatchesHandoff,
  encodePlanReview,
  readPlanReview,
  REVIEW_REQUEST_TYPE,
} from "./planning-review";
import { readDecisionEvidence } from "./edit-decision-evidence";
import { planningReviewUrl } from "../sites/planning-review";

const file = (size = 44) =>
  new Blob([new Uint8Array(size).fill(219)], { type: "video/mp4" });
const source = {
  assetId: "video:project-2",
  recordId: "analysis.p2",
  file: file(),
};
const frame = async () =>
  new Uint8Array(
    await encodePlanReview(
      JSON.stringify({ direction: "È l’ultimo sì. そう。" }),
      source
    )!.arrayBuffer()
  );

describe("short-lived planning copy", () => {
  it("round-trips an unaligned byte view, UTF-8 brief and every binary byte, without embedding a movie in JSON", async () => {
    const data = await frame();
    const prefix = new Uint8Array(data.length + 7);
    prefix.set(data, 3);
    const decoded = readPlanReview(prefix.subarray(3, -4));
    expect(decoded).toEqual({
      input: { direction: "È l’ultimo sì. そう。" },
      copy: {
        assetId: source.assetId,
        recordId: source.recordId,
        bytes: new Uint8Array(44).fill(219),
      },
    });
    expect(encodePlanReview("{}", source)?.type).toBe(REVIEW_REQUEST_TYPE);
  });
  it("rejects malformed length pairs and ambiguous ownership metadata before planning", async () => {
    const data = await frame();
    const len = new DataView(data.buffer).getUint32(0);
    for (const [a, b] of [
      [0, 2],
      [1025, 4],
      [len, 0],
      [len, 2000001],
      [len, data.length - 8 - len - 15],
      [0xffffffff, 0xffffffff],
    ]) {
      const bad = data.slice();
      const sizes = new DataView(bad.buffer);
      sizes.setUint32(0, a);
      sizes.setUint32(4, b);
      expect(readPlanReview(bad)).toBeUndefined();
    }
    for (const i of [8, 29, 8 + len]) {
      const bad = data.slice();
      bad[i] = 255;
      expect(readPlanReview(bad)).toBeUndefined();
    }
    const version = data.slice();
    version[8 + Buffer.from(version.slice(8)).indexOf("v1") + 1] = 50;
    expect(readPlanReview(version)).toBeUndefined();
    for (const item of [
      { assetId: "" },
      { recordId: "../bad" },
      { file: file(15) },
      { file: new Blob(["x".repeat(16)]) },
    ])
      expect(encodePlanReview("{}", { ...source, ...item })).toBeUndefined();
    for (const document of ["null", "1", "[]", "{"])
      expect(
        readPlanReview(
          new Uint8Array(
            await encodePlanReview(document, source)!.arrayBuffer()
          )
        )
      ).toBeUndefined();
  });
  it("bounds copy and UTF-8 document separately and together", async () => {
    const max = 20 * 1024 * 1024;
    const good = encodePlanReview("{}", { ...source, file: file(max) });
    expect(
      readPlanReview(new Uint8Array(await good!.arrayBuffer()))?.copy.bytes
        .byteLength
    ).toBe(max);
    expect(
      encodePlanReview("{}", { ...source, file: file(max + 1) })
    ).toBeUndefined();
    expect(
      encodePlanReview(JSON.stringify({ value: "à".repeat(1_000_000) }), source)
    ).toBeUndefined();
    expect(readPlanReview(new Uint8Array(PLAN_REVIEW_MAX + 1))).toBeUndefined();
  });
  it("preserves a partial final base64 block after large full blocks", () => {
    for (const size of [24575, 24576, 24577, 65536]) {
      const bytes = Uint8Array.from(
        { length: size },
        (_, i) => (i * 31 + 7) % 256
      );
      Object.defineProperty(bytes, "toBase64", { value: undefined });
      expect(planningReviewUrl(bytes)).toBe(
        "data:video/mp4;base64," + Buffer.from(bytes).toString("base64")
      );
    }
  });
  it("keeps a derivative distinct from native evidence in receipts, including a mix with stills", () => {
    const fact = { clocks: "server", fps: 29.97, audio: false };
    const decode = (input: string, reviewCopy: unknown = fact) =>
      readDecisionEvidence({
        version: 1,
        events: [],
        sources: [
          { assetId: "footage", input, times: [0, 1.3, 4], reviewCopy },
        ],
      })?.sources[0];
    expect(decode("original")).toEqual({
      assetId: "footage",
      input: "original",
    });
    expect(decode("indirect")).toMatchObject({
      input: "indirect",
      reviewCopy: fact,
    });
    expect(decode("stills")).toMatchObject({
      input: "stills",
      times: [0, 1.3, 4],
      reviewCopy: fact,
    });
    for (const corrupt of [
      { fps: 0 },
      { audio: "yes" },
      { clocks: "other" },
      { fps: Infinity },
    ])
      expect(decode("indirect", { ...fact, ...corrupt })).not.toHaveProperty(
        "reviewCopy"
      );
  });
});

it("binds Optimize to a single explicit report without authorizing older broad handoffs", () => {
  const request = {
    version: 1 as const, assetId: "a", sourceDuration: 30, brief: "Retain the explanation.",
    reportRecordId: "one", createdAt: "today",
  };
  const selection = { recordId: "one", platform: "instagram", actions: [] };
  const experiment = { recordId: "one", platform: "instagram", kind: "opening" as const };
  const matches = (analyzerOptimization?: import("./analyzer-report").AnalyzerOptimization) =>
    planningReviewMatchesHandoff({platform: "instagram", analyzerOptimization}, {id:"a", duration:30}, "one");
  expect(matches()).toBe(true);
  expect(matches(request)).toBe(true);
  expect(matches({...request, selection})).toBe(true);
  expect(matches({...request, reportRecordId:undefined, experiment})).toBe(true);
  for (const change of [
    { reportRecordId:undefined }, { reportRecordId:"two" }, { assetId:"b" }, { sourceDuration:30.02 },
    { brief:" " }, { selection, experiment }, { selection: {...selection, recordId:"old"} },
    { experiment: {...experiment, platform:"youtube"} },
  ]) expect(matches({...request,...change})).toBe(false);
});
