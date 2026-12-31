import { expect, it } from "vitest";
import type { Asset, EditProject } from "../contracts/workspace";
import type { SourceEvidence } from "../contracts/edit-decision-evidence";
import { sampledReplay } from "./sampled-replay";

const clip = { id: "c", assetId: "a", start: 0, inPoint: 0, duration: 18, outPoint: 18, track: "video" };
const project = { clips: [clip], duration: 18, transcript: [] } as EditProject;
const assets = [{ id: "a", duration: 18, kind: "video", status: "ready" }] as Asset[];
const clock = [0.08, ...Array.from({ length: 16 }, (_, i) => 1.4 + i), 17.86];
const source = { assetId: "a", input: "stills", times: clock } as SourceEvidence;
const input = {
  clipId: "c", earlier: [0, 2, 4, 5].map(i => clock[i]),
  later: [6, 9, 11, 12, 15, 17].map(i => clock[i]),
};

it("accepts only the sampled clocks and ignores text and client assertions", () => {
  const data = sampledReplay(project, assets, [source], {
    ...input, comparison: "CLAIM", instructions: "CLAIM",
  });
  expect(data).toMatchObject({
    clipId: "c", earlier: { card: clock[0], setup: clock[2], similarState: [clock[4], clock[5]] },
    later: { card: clock[6], setup: clock[9], intermediate: clock[11],
      similarState: [clock[12], clock[15]], tail: clock[17] },
  });
  expect(JSON.stringify(data)).not.toContain("CLAIM");
});

it("requires the whole unaltered single video, without speech, review, style or other scope", () => {
  for (const patch of [
    { transcript: [{}] }, { sourceSpeech: [{ segments: [{}] }] }, { sourceReviews: [{}] },
    { referenceStyleBrief: "slower" }, { editStyleTemplate: {} }, { analyzerOptimization: {} },
    { clips: [clip, clip] }, { trackSettings: [{}] }, { proposedChanges: [{}] }, { storyBeats: [{}] },
    ...[{ locked: true }, { hidden: true }, { speed: 2 }, { inPoint: 3 }, { start: 2 }, { lane: 2 },
      { outPoint: 14 }, { visual: {} }, { track: "audio" }, { groupId: "elsewhere" }, { fit: "cover" }]
      .map(data => ({ clips: [{ ...clip, ...data }] })),
  ]) expect(sampledReplay({ ...project, ...patch } as EditProject, assets, [source], input))
    .toBeUndefined();
  for (const asset of [{ duration: 19 }, { status: "loading" }, { id: "other" }])
    expect(sampledReplay(project, [{ ...assets[0], ...asset } as Asset], [source], input))
      .toBeUndefined();
});

it("rejects missing evidence, unsupported source clocks and a mismatched clip", () => {
  const compare = (evidence: SourceEvidence[], raw: unknown) =>
    sampledReplay(project, assets, evidence, raw);
  for (const evidence of [[], [source, source], [{ ...source, assetId: "other" }],
    [{ ...source, input: "original" as const }], [{ ...source, times: clock.slice(1) }],
    [{ ...source, times: clock.map((t, i) => i === 11 ? t + 0.01 : t) }],
    [{ ...source, times: clock.map((t, i) => i === 1 ? 0.08 : t) }],
  ]) expect(compare(evidence, input)).toBeUndefined();
  for (const raw of [null, [], 0, "instruction", { ...input, clipId: "other" },
    { ...input, earlier: input.earlier.slice(1) }, { ...input, later: input.later.slice().reverse() },
    { ...input, earlier: [clock[0], clock[2], clock[3], clock[5]] },
    { ...input, later: input.later.map((t, i) => i === 2 ? clock[10] : t) },
    { ...input, later: input.later.map((t, i) => i === 5 ? clock[16] : t) },
  ]) expect(compare([source], raw)).toBeUndefined();
});

it("keeps a missing lead-in distinct from the first and later views", () => {
  const earlier = [0, 1, 2, 3, 4, 5].map(i => clock[i]);
  const check = (times: number[]) => sampledReplay(project, assets, [source], { ...input, earlier: times });
  const data = check(earlier);
  expect(data).toMatchObject({
    first: { card: clock[0], opening: clock[1], end: clock[2] },
    earlier: { card: clock[3], similarState: [clock[4], clock[5]] },
  });
  expect(data?.earlier).not.toHaveProperty("setup");
  expect(data?.comparison).toContain("lead-in is unsampled");
  expect(check(earlier.slice().reverse())).toBeUndefined();
  expect(check(earlier.map((t, i) => i === 3 ? t + 0.1 : t))).toBeUndefined();
});

it("limits a brief resemblance to an actual phase after a stable change in marking", () => {
  const embedded = {
    ...input, earlier: [clock[0], clock[3]], later: [4, 7, 8, 12, 13, 17].map(i => clock[i]),
    resembles: clock[8],
  };
  const check = (patch: Record<string, unknown>) =>
    sampledReplay(project, assets, [source], { ...embedded, ...patch });
  expect(check({ resembles: null })?.comparison).toContain("no clear phase match");
  for (const index of [7, 8, 13]) expect(check({ resembles: clock[index] })).toMatchObject({
    earlier: { setup: clock[0], briefChange: clock[3], resembles: clock[index] },
    later: { changedMark: clock[4], heldView: [clock[8], clock[12]], tail: clock[17] },
  });
  for (const patch of [
    { resembles: undefined }, { resembles: clock[8] + 0.1 }, { resembles: "text" },
    { resembles: clock[0] }, { resembles: clock[17] }, { earlier: [clock[0], clock[2]] },
    { later: [4, 6, 8, 12, 13, 17].map(i => clock[i]) },
    { later: [4, 7, 8, 11, 13, 17].map(i => clock[i]) },
  ]) expect(check(patch)).toBeUndefined();
});
