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
import type { TimelineClip, EditOperation, Asset } from "./workspace";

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
  const retain = (sourceIn: number, duration: number, start = 0) =>
    ({
      id: "retain",
      type: "trim",
      targetClipIds: [shot.id],
      start,
      end: start + duration,
      parameters: { sourceIn },
    }) as EditOperation;
  const motion: ProposalComparison = {
    ...comparison,
    a: { opening, payoff: { ...payoff, hold: [16, 16.8] } },
  };
  it("protects the action before and the result after the chosen picture", () => {
    const changes = [
      cut(15.1, 16, "left-edge"),
      cut(15.85, 16.05, "leading"),
      cut(16.45, 16.65, "following"),
      cut(16.8, 17.1, "right-edge"),
    ];
    expect(storyCutHolds([shot], motion, changes)).toEqual([
      { operation: "leading", from: 15.85, to: 16.05 },
      { operation: "following", from: 16.45, to: 16.65 },
    ]);
    expect(
      storyCutHolds([shot], { ...motion, selected: "b" }, changes)
    ).toEqual([]);
    expect(storyCutHolds([shot], comparison, changes)).toEqual([]);
  });
  it("uses the retained source extent on both sides of a shifted, sped-up trim", () => {
    const solo: ProposalComparison = {
      ...motion,
      a: { opening: { ...opening, basis: "review" }, payoff: motion.a.payoff },
    };
    // 14.15..15.15 source seconds map to 16..16.8 seconds on this 1.25x visit.
    expect(storyCutHolds([shot], solo, [retain(14.15, 0.8, 7)])).toEqual([]);
    const head = storyCutHolds([shot], solo, [retain(14.275, 0.8, 7)]);
    expect(head).toHaveLength(1);
    expect(head[0]).toMatchObject({ operation: "retain", from: 13 });
    expect(head[0].to).toBeCloseTo(16.1, 8);
    const tail = storyCutHolds([shot], solo, [retain(14.15, 0.25, 7)]);
    expect(tail).toHaveLength(1);
    expect(tail[0]).toMatchObject({ operation: "retain", to: 20.2 });
    expect(tail[0].from).toBeCloseTo(16.25, 8);
    const other = { ...shot, id: "another-visit", start: 22 };
    expect(
      storyCutHolds([shot, other], solo, [
        { ...retain(14.15, 0.25), targetClipIds: [other.id] },
      ])
    ).toEqual([]);
  });
  it("keeps the affected interval in a saved receipt without promotion of a still or a note", () => {
    const held = { operation: "follow", from: 16.4, to: 16.7 };
    const receipt = planningEvidence(
      [{ assetId: "machine", input: "original" }],
      { verified: [], considered: [], unavailable: [], replacements: [] },
      [],
      [],
      motion,
      [held]
    );
    expect(readDecisionEvidence(receipt)?.comparison).toEqual(motion);
    expect(readDecisionEvidence(receipt)?.heldStoryCuts).toEqual([held]);
    for (const basis of ["still", "review"] as const) {
      const wrong: ProposalComparison = {
        ...motion,
        a: { opening, payoff: { ...motion.a.payoff, basis } },
      };
      expect(storyCutHolds([shot], wrong, [cut(16.4, 16.7)])).toEqual([]);
      const checked = readDecisionEvidence({
        ...receipt,
        comparison: {
          ...wrong,
          a: { opening, payoff: { ...wrong.a.payoff, assetId: "one-frame" } },
        },
        sources: [
          { assetId: "machine", input: "original" },
          { assetId: "one-frame", input: "stills", times: [14.4] },
        ],
      });
      expect(checked?.comparison?.a.payoff).not.toHaveProperty("hold");
      expect(checked).not.toHaveProperty("heldStoryCuts");
    }
  });
  it("does not use a motion interval outside this placement or after the user retimes it", () => {
    for (const hold of [
      [12.82, 16.66],
      [16, 25],
      [17.12, 17.3],
    ] as [number, number][]) {
      const invalid = {
        ...motion,
        a: { opening, payoff: { ...payoff, hold } },
      };
      expect(storyCutHolds([shot], invalid, [cut(16.35, 18)])).toEqual([]);
      expect(storyCutHolds([shot], invalid, [cut(16.1, 16.3)])).toHaveLength(1);
    }
    const retime = { ...retain(14.15, 0.8), type: "pacing" as const };
    expect(storyCutHolds([shot], motion, [retime, cut(16.35, 18)])).toEqual([]);
  });
  it("uses the original visit for a shifted take, not its new position", () => {
    const study = retain(12.9, 3.2);
    expect(storyCutHolds([shot], comparison, [study])).toEqual([
      { operation: "retain", from: 13, to: 15 },
    ]);
    expect(
      storyCutHolds([shot], { ...comparison, selected: "b" }, [study])
    ).toEqual([]);
    expect(storyCutHolds([shot], comparison, [retain(11.15, 2.61)])).toEqual(
      []
    );
    expect(storyCutHolds([shot], comparison, [retain(11.15, 2.6)])).toEqual([
      { operation: "retain", from: 16.2, to: 20.2 },
    ]);
  });

  it("holds only an opaque automatic cutaway covering the selected picture or its surrounding action", () => {
    const visit = { ...shot, speed: 1, start: 5, inPoint: 0, outPoint: 7.2 };
    const picture: ProposalComparison = { ...motion, a: { opening, payoff: { ...motion.a.payoff, needsPicture: true } } };
    const media = { assets: [{ id: "machine", status: "ready", kind: "video", duration: 24, contentType: "video/mp4" } as Asset] };
    const insert: EditOperation = {
      ...cut(16.4, 16.7, "insert"), type: "broll", targetClipIds: [shot.id], status: "proposed",
      parameters: { assetId: "machine", sourceIn: 4, fit: "cover" },
    };
    const clips = [{ ...visit, id: "earlier" }, shot];
    const held = [{ operation: "insert", from: 16.4, to: 16.7 }];
    expect(storyCutHolds(clips, picture, [insert], media)).toEqual(held);
    const receipt = planningEvidence(
      [{ assetId: "machine", input: "original" }],
      { verified: [], considered: [], replacements: [], unavailable: [] },
      [insert], [], picture, held
    );
    const restored = readDecisionEvidence(JSON.parse(JSON.stringify(receipt)));
    expect(restored?.comparison?.a.payoff.needsPicture).toBe(true);
    expect(restored?.heldStoryCuts).toEqual(held);
    expect(storyCutHolds(clips, motion, [insert], media)).toEqual([]);
    expect(storyCutHolds(clips, { ...picture, selected: "b" }, [insert], media)).toEqual([]);
    expect(storyCutHolds(clips, picture, [{ ...insert, start: 8, end: 9, targetClipIds: ["earlier"] }], media)).toEqual([]);
    expect(storyCutHolds(clips, picture, [insert], { ...media, trackSettings: [{ kind: "video", number: 1, soloPicture: true }] })).toEqual([]);
    expect(storyCutHolds([{ ...shot, locked: true }], picture, [insert], media)).toEqual([]);
    expect(storyCutHolds([{ ...shot, hidden: true }], picture, [insert], media)).toEqual([]);
    expect(storyCutHolds([{ ...shot, lane: 3 }], picture, [insert], media)).toEqual([]);
    expect(storyCutHolds(clips, picture, [insert], {
      assets: [{ ...media.assets[0], contentType: "video/webm" }],
    })).toEqual([]);
    const adjacent = { ...insert, start: 17, end: 17.5, parameters: { ...insert.parameters, sourceIn: 6 } };
    expect(storyCutHolds(clips, picture, [adjacent, insert], media)).toEqual(held);
    for (const patch of [
      { visual: { opacity: 0.6 } }, { visual: { scale: 0.25, x: -30 } },
      { visual: { mask: "ellipse" as const } }, { visual: { blendMode: "multiply" as const } },
      { fit: "contain" as const }, { assetId: "missing" }, { sourceIn: 25 },
    ]) {
      expect(storyCutHolds(clips, picture, [{ ...insert, parameters: { ...insert.parameters, ...patch } }], media)).toEqual([]);
    }
    expect(storyCutHolds(clips, picture, [{ ...insert, status: "accepted" }], media)).toEqual([]);
    expect(storyCutHolds(clips, picture, [{ ...insert, targetClipIds: ["missing"] }], media)).toEqual([]);
    expect(storyCutHolds(clips, picture, [insert])).toEqual([]);
    const unchanged = { ...insert, start: 16, end: 16.5, parameters: { assetId: "machine", sourceIn: 14.2 } };
    const normal = { ...shot, speed: 1, inPoint: 11.2 };
    expect(storyCutHolds([normal], picture, [unchanged], media)).toEqual([]);
    expect(storyCutHolds([normal], picture, [{ ...unchanged, parameters: { ...unchanged.parameters, sourceIn: 14.9 } }], media)).toHaveLength(1);
    expect(storyCutHolds([shot], picture, [unchanged], media)).toHaveLength(1);
  });
  it("protects the selected cue even alongside a safe retained trim or another conflicting cut", () => {
    const ripple = cut(16.1, 16.3);
    const trim = retain(10.4, 6, 13);
    const conflict = retain(10.4, 3, 13);
    const held = { operation: "cut", from: 16.1, to: 16.3 };
    expect(storyCutHolds([shot], comparison, [trim, ripple])).toEqual([held]);
    expect(storyCutHolds([shot], comparison, [conflict, cut(13, 14)])).toEqual([
      { operation: "retain", from: 16, to: 20.2 },
      { operation: "cut", from: 13, to: 14 },
    ]);
  });
  it("checks a deletion against the entire visit and keeps unrelated visits independent", () => {
    const other = { ...shot, id: "take-2", start: 0 };
    const clips = [shot, other];
    const remove = { ...retain(10.4, 1, 14), type: "delete" as const };
    const sameAsset = { ...remove, id: "other", targetClipIds: [other.id] };
    expect(storyCutHolds(clips, comparison, [sameAsset, remove])).toEqual([
      { operation: "retain", from: 13, to: 20.2 },
    ]);
    for (const delta of [
      { locked: true },
      { hidden: true },
      { inPoint: 10.5 },
      { assetId: "other" },
    ]) {
      expect(
        storyCutHolds([{ ...shot, ...delta }], comparison, [remove])
      ).toEqual([]);
    }
    const notes = {
      ...comparison,
      a: {
        opening: { ...opening, basis: "review" as const },
        payoff: { ...payoff, basis: "review" as const },
      },
    };
    expect(storyCutHolds(clips, notes, [remove, retain(10.4, 0.1)])).toEqual(
      []
    );
    const linked = { ...remove, targetClipIds: [shot.id, other.id] };
    expect(
      storyCutHolds([shot, { ...other, locked: true }], comparison, [linked])
    ).toEqual([]);
    expect(storyCutHolds([shot], comparison, [linked])).toEqual([]);
  });
  it("does not lose an exact exclusive boundary to floating-point rounding", () => {
    // The projected incoming clock is 13.600000000000001 instead of 13.6.
    const narrow = retain(10.4, 0.6000000000000014);
    const firstOnly = {
      ...comparison,
      a: { opening, payoff: { ...payoff, basis: "review" as const } },
    };
    expect(storyCutHolds([shot], firstOnly, [narrow])).toEqual([
      { operation: "retain", from: 13.6, to: 20.2 },
    ]);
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
