import { describe, expect, it } from "vitest";
import { reviewMovieParts } from "./export-review";
import {
  appliedEvidence,
  type ProposalComparison,
} from "../contracts/edit-decision-evidence";
import type { EditProject, TimelineClip } from "../contracts/workspace";
import { editApprovalKey } from "../contracts/workspace";
import { normalizeEditorChatState } from "../contracts/editor-chat-state";
import type { ExportReviewHeader } from "../contracts/export-review";

const paid = "private-reservation";
const shot = {
  id: "original-visit",
  assetId: "private-recording",
  start: 5,
  inPoint: 18,
  outPoint: 28,
  duration: 5,
  speed: 2,
  track: "video",
  muted: false,
  locked: false,
  label: "Private label",
} as TimelineClip;
const cue = {
  sceneId: "private-scene",
  clipId: shot.id,
  assetId: shot.assetId!,
  at: 5.25,
  sourceTime: 18.5,
  basis: "original" as const,
};
const candidate: ProposalComparison = {
  selected: "b",
  a: {
    opening: { ...cue, at: 6, sourceTime: 20 },
    payoff: { ...cue, at: 9, sourceTime: 26 },
  },
  b: {
    opening: cue,
    payoff: {
      ...cue,
      at: 7,
      sourceTime: 22,
      hold: [6.5, 7.5],
      needsPicture: true,
    },
  },
};
// The same visit moves to the start, trimmed and re-timed.
// Source 22 is now at movie 4. Source [21,23) becomes movie [3,5).
const placed = { ...shot, start: 0, speed: 1, duration: 7, outPoint: 25 };
function edit(comparison = candidate, other = false) {
  const sources = [
    { assetId: shot.assetId, input: "original", prose: "private explanation" },
  ];
  const decisionEvidence = appliedEvidence(
    { version: 1, comparison, sources, events: [] },
    [shot],
    [{ operation: "move", clips: [placed] }],
    []
  );
  const message = {
    id: "private-message",
    role: "assistant",
    createdAt: "2026-12-01T10:00:00Z",
    text: "private conversation",
    status: "partial",
    activity: {
      kind: "auto-edit",
      steps: ["private step"],
      appliedTypes: ["style"],
      decisionEvidence,
    },
    creditReceipts: [
      { id: other ? "another" : paid, status: "settled", credits: 5 },
    ],
    creditReceiptsComplete: true,
  };
  return {
    id: "my-edit",
    duration: 7,
    clips: [placed],
    transcript: [],
    editorChat: normalizeEditorChatState({
      mode: "ask",
      maxCredits: 50,
      preferencesVersion: 2,
      messages: [message],
    }),
    proposedChanges: [
      {
        id: "move",
        type: "style",
        status: "accepted",
        reviewedAt: "2026-12-01T10:00:00Z",
      },
    ],
  } as EditProject;
}
function packet(p: EditProject, duration = 7) {
  const header = {
    planId: paid,
    mode: "direct",
    language: "en",
  } as ExportReviewHeader;
  const [part] = reviewMovieParts(p, header, duration, true, "movie");
  if (part.type !== "text") throw Error("No intent");
  expect(part.text).not.toContain("private");
  return JSON.parse(part.text);
}
describe("the selected opening and payoff on the delivered clock", () => {
  it("passes only the chosen live points and re-times the complete movement after a save", () => {
    const project = edit();
    const expected = [
      { role: "opening", at: 0.5 },
      { role: "payoff", at: 4, needsPicture: true, hold: [3, 5] },
    ];
    expect(packet(project).storyChecks).toEqual(expected);
    const latest = JSON.parse(JSON.stringify(project));
    latest.editorChat = normalizeEditorChatState(latest.editorChat);
    expect(packet(latest).storyChecks).toEqual(expected);
  });
  it("does not keep a hold across a cut or invent one for notes and stills", () => {
    const p = edit();
    expect(packet(p, 4.2).storyChecks).toEqual([
      { role: "opening", at: 0.5 },
      { role: "payoff", at: 4, needsPicture: true },
    ]);
    expect(packet(p, 4).storyChecks).toEqual([{ role: "opening", at: 0.5 }]);
    const shorter = { ...placed, duration: 4.2, outPoint: 22.2 };
    expect(packet({ ...p, clips: [shorter] }).storyChecks[1]).toEqual({
      role: "payoff",
      at: 4,
      needsPicture: true,
    });
    const note = { ...cue, basis: "review" as const };
    expect(
      packet(edit({ ...candidate, b: { opening: note, payoff: note } }))
    ).not.toHaveProperty("storyChecks");
  });
  it("drops malformed or inactive approvals without revealing any earlier comparison", () => {
    for (const patch of [
      { status: "released", credits: 0 },
      { status: "reserved", credits: 0 },
      { status: "settled", credits: 0 },
    ]) {
      const p = edit();
      Object.assign(p.editorChat!.messages[0].creditReceipts![0], patch);
      expect(packet(p)).not.toHaveProperty("storyChecks");
    }
    for (const ids of [
      [],
      ["move", "move"],
      ["private value"],
      ["move", "deleted"],
      ["move", null],
    ]) {
      const p = edit();
      const saved =
        p.editorChat!.messages[0].activity!.decisionEvidence!.storyPlacement!;
      Object.assign(saved, { operations: ids });
      expect(packet(p)).not.toHaveProperty("storyChecks");
    }
    const p = edit();
    p.trackSettings = [{ kind: "video", number: 2, soloPicture: true }];
    p.clips.push({ ...placed, id: "other-visit", lane: 2 } as TimelineClip);
    expect(packet(p)).not.toHaveProperty("storyChecks");
  });
  it("preserves only the point for an uncorroborated hold or a single still", () => {
    for (const hold of [
      [4, 7.5],
      [6.5, 10.1],
      [7, 7],
      [7.1, 8],
    ]) {
      const p = edit({
        ...candidate,
        b: {
          ...candidate.b,
          payoff: { ...candidate.b.payoff, hold: hold as [number, number] },
        },
      });
      expect(packet(p).storyChecks[1]).toEqual({
        role: "payoff",
        at: 4,
        needsPicture: true,
      });
    }
    const p = edit();
    const evidence = p.editorChat!.messages[0].activity!.decisionEvidence!;
    evidence.sources = [
      { assetId: shot.assetId!, input: "stills", times: [18.5, 20, 22, 26] },
    ];
    for (const pair of [evidence.comparison!.a, evidence.comparison!.b]) {
      pair.opening.basis = "still";
      pair.payoff.basis = "still";
    }
    expect(packet(p).storyChecks[1]).toEqual({
      role: "payoff",
      at: 4,
      needsPicture: true,
    });
    evidence.sources[0].times = [18.5, 22, 26];
    expect(packet(p)).not.toHaveProperty("storyChecks");
  });
  it("requires the actual active plan and cannot mistake a re-use for the same visit", () => {
    expect(packet(edit(candidate, true))).not.toHaveProperty("storyChecks");
    const p = edit(),
      msg = p.editorChat!.messages[0];
    const undoneAutoEditKeys = p.proposedChanges.map(editApprovalKey);
    for (const delta of [
      { undoneAutoEditKeys },
      { proposedChanges: [] },
      { editorChat: undefined },
      { editorChat: { ...p.editorChat!, messages: [msg, msg] } },
      {
        editorChat: {
          ...p.editorChat!,
          messages: [{ ...msg, status: "failed" as const }],
        },
      },
      {
        editorChat: {
          ...p.editorChat!,
          messages: [{ ...msg, creditReceiptsComplete: false }],
        },
      },
      { clips: [{ ...placed, id: "other-visit" }] },
      { clips: [{ ...placed, hidden: true }] },
      { clips: [{ ...placed, assetId: "other" }] },
      { clips: [{ ...placed, start: 0.25 }] },
    ])
      expect(packet({ ...p, ...delta })).not.toHaveProperty("storyChecks");
  });
});
