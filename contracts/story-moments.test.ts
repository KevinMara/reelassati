import { describe, expect, it } from "vitest";
import {
  storyCutHolds,
  placedStoryMoments,
  verifiedStoryLinks,
} from "./story-moments";
import {
  appliedEvidence,
  planningEvidence,
  readDecisionEvidence,
  type ProposalComparison,
} from "./edit-decision-evidence";
import { normalizeEditorChatState } from "./editor-chat-state";
import type { TimelineClip, EditOperation } from "./workspace";

const shot: TimelineClip = {
  id: "visit",
  label: "Camera demonstration",
  assetId: "machine",
  track: "video",
  start: 13,
  duration: 7.2,
  inPoint: 10.4,
  outPoint: 19.4,
  speed: 1.25,
  muted: true,
  locked: false,
  color: "#000000",
};
const payoff = {
  sceneId: "scene:1",
  clipId: shot.id,
  assetId: "machine",
  at: 16.2,
  sourceTime: 14.4,
  basis: "original" as const,
};
const opening = { ...payoff, at: 13.6, sourceTime: 11.15 };
const alternative = { ...payoff, at: 15, sourceTime: 12.9 };
const comparison: ProposalComparison = {
  selected: "a",
  a: { opening, payoff },
  b: { opening: alternative, payoff },
};
const cut = (start: number, end: number, id = "cut") =>
  ({
    id,
    start,
    end,
    type: "silence",
    targetClipIds: ["other"],
  }) as EditOperation;
const proposals = [
  cut(16, 16.2, "ends"),
  cut(16.2, 16.5, "starts"),
  cut(13.45, 13.89, "opening"),
  cut(14.9, 15.2, "alternative"),
];
const holds = [
  { operation: "starts", from: 16.2, to: 16.5 },
  { operation: "opening", from: 13.45, to: 13.89 },
];
const late = {
  ...shot,
  id: "visit-after-13.89",
  start: 13.45,
  duration: 6.31,
  inPoint: 11.5125,
};
const earlier = { ...shot, duration: 0.45, outPoint: 10.9625 };

describe("selected picture moments", () => {
  it("only jumps to a corroborated, still-current picture after reopening", () => {
    const stored = {
      comparison,
      storyPlacement: { opening: null, payoff: { clipId: late.id, at: 15.76 } },
    };
    const links = verifiedStoryLinks(stored, [earlier, late]);
    expect(links).toHaveLength(1);
    expect(links[0].role).toBe("payoff");
    expect(links[0].at).toBeCloseTo(15.76, 9);
    expect(verifiedStoryLinks({ comparison }, [earlier, late])).toEqual([]);
    for (const delta of [
      { hidden: true },
      { id: "another" },
      { start: 13.9 },
      { speed: 1 },
      { outPoint: 14.4 },
      { assetId: "x" },
    ])
      expect(
        verifiedStoryLinks(stored, [earlier, { ...late, ...delta }])
      ).toEqual([]);
    const notes = {
      ...comparison,
      a: { opening, payoff: { ...payoff, basis: "review" as const } },
    };
    expect(
      verifiedStoryLinks({ ...stored, comparison: notes }, [earlier, late])
    ).toEqual([]);
  });
  it("uses the chosen pair on half-open intervals even under mute and a different named target", () => {
    expect(storyCutHolds([shot], comparison, proposals)).toEqual(holds);
    expect(
      storyCutHolds([shot], { ...comparison, selected: "b" }, proposals)
    ).toEqual([holds[0], { operation: "alternative", from: 14.9, to: 15.2 }]);
  });
  it.each(["original", "copy", "still", "review"] as const)(
    "distinguishes a timed %s from scene notes",
    basis => {
      const ref = {
        ...comparison,
        a: { opening, payoff: { ...payoff, basis } },
      };
      expect(storyCutHolds([shot], ref, proposals)).toEqual(
        basis === "review" ? holds.slice(1) : holds
      );
    }
  );
  it("never protects a picture from a different visit, a stale clock, a handle, or a hidden track", () => {
    for (const delta of [
      { id: "visit-2" },
      { assetId: "other" },
      { speed: 1 },
      { start: 12 },
      { hidden: true },
      { transitionHandle: true },
      { track: "audio" as const },
    ]) {
      expect(
        storyCutHolds([{ ...shot, ...delta }], comparison, proposals)
      ).toEqual([]);
    }
    const moved = {
      ...proposals[0],
      type: "move" as const,
      targetClipIds: [shot.id],
    };
    expect(storyCutHolds([shot], comparison, [moved, ...proposals])).toEqual(
      []
    );
  });
  it("follows actual descendants through a ripple and a second split at the payoff", () => {
    const right = {
      ...late,
      id: late.id + "-b",
      start: 15.76,
      duration: 4,
      inPoint: 14.4,
    };
    const left = { ...late, duration: 2.31, outPoint: 14.4 };
    const steps = [
      { clips: [earlier, late] },
      { clips: [earlier, left, right] },
    ];
    expect(placedStoryMoments(comparison, [shot], steps)).toEqual({
      opening: null,
      payoff: { clipId: right.id, at: right.start },
    });
  });
  it("does not mistake existing lookalikes, later re-use, or a silent transition handle for a surviving original", () => {
    const other = { ...shot, id: "visit-copy", start: 22 };
    expect(
      placedStoryMoments(comparison, [shot, other], [{ clips: [other] }])
    ).toEqual({ opening: null, payoff: null });
    expect(
      placedStoryMoments(comparison, [shot], [{ clips: [] }, { clips: [shot] }])
    ).toEqual({ opening: null, payoff: null });
    expect(
      placedStoryMoments(
        comparison,
        [shot],
        [{ clips: [{ ...other, transitionHandle: true }] }]
      )
    ).toEqual({ opening: null, payoff: null });
  });
  it("recalculates the post-edit clock and persists only valid, comparison-bound facts", () => {
    const receipt = planningEvidence(
      [{ assetId: "machine", input: "original" }],
      { verified: [], considered: [], unavailable: [], replacements: [] },
      [],
      [],
      comparison,
      holds.slice(0, 1)
    );
    expect(receipt).not.toHaveProperty("storyPlacement");
    const hostile = {
      ...receipt,
      heldStoryCuts: [
        { ...holds[0], note: "private" },
        holds[0],
        { operation: "x", from: 14.4, to: 15.2 },
        { operation: "https://bad", from: 16, to: 17 },
      ],
      storyPlacement: {
        opening: null,
        payoff: { clipId: "https://bad", at: 4 },
      },
    };
    const stored = appliedEvidence(
      hostile,
      [shot],
      [{ clips: [earlier, late], operation: "applied" }],
      []
    );
    expect(stored?.storyPlacement?.opening).toBeNull();
    expect(stored?.storyPlacement?.payoff?.at).toBeCloseTo(15.76, 8);
    expect(stored?.heldStoryCuts).toEqual(holds.slice(0, 1));
    expect(readDecisionEvidence(hostile)).not.toHaveProperty("storyPlacement");
    const stripped = readDecisionEvidence({ ...stored, comparison: undefined });
    expect(stripped).not.toHaveProperty("heldStoryCuts");
    expect(stripped).not.toHaveProperty("storyPlacement");
    const reopened = normalizeEditorChatState({
      messages: [
        {
          id: "saved",
          role: "assistant",
          text: "Ready",
          createdAt: "2026-12-01T10:00:00Z",
          activity: {
            kind: "auto-edit",
            status: "partial",
            steps: ["Saved"],
            decisionEvidence: stored,
          },
        },
      ],
    });
    expect(reopened?.messages[0].activity?.decisionEvidence).toEqual(stored);
  });
});
