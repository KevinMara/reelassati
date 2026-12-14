import { it, expect } from "vitest";
import {
  planningEvidence,
  appliedEvidence,
  readDecisionEvidence,
} from "./edit-decision-evidence";
import { normalizeEditorChatState } from "./editor-chat-state";
import type { Asset, EditOperation, TimelineClip } from "./workspace";

const [bad, old, next] = ["0", "1", "2"].map(n => "stock-" + n.repeat(24));
const catalog = {
  considered: [old, bad, next],
  verified: [old, next],
  unavailable: [bad],
  replacements: [{ rejected: bad, selected: next }],
};
const op = (id: string, item: string) =>
  ({
    id,
    start: 2,
    end: 4,
    type: "broll",
    parameters: { assetId: "shared:" + item },
  }) as EditOperation;
const actions = [op("1", next), op("2", old)];
const receipt = planningEvidence(
  [{ assetId: "a", input: "stills", times: [0.65] }],
  catalog,
  [op("1", old), actions[1]],
  actions
);
it("tracks evidence, replacement, withdrawal, placement and local omission separately through chat normalization", () => {
  const before = { assetId: "registered", id: "a", start: 0 } as TimelineClip;
  const stored = appliedEvidence(
    receipt,
    [before],
    [
      {
        clips: [before, { ...before, id: "insert", start: 2 }],
        operation: "1",
      },
    ],
    [{ id: "registered", catalog: { id: next } } as Asset]
  );
  expect(stored?.events.map(e => e.phase)).toEqual([
    "withdrawn",
    "applied",
    "omitted",
  ]);
  expect(stored?.events[1].clips).toEqual(["insert"]);
  expect(receipt?.events[1].phase).toBe("planned");
  const reopen = normalizeEditorChatState({
    mode: "ask",
    messages: [
      {
        role: "assistant",
        id: "activity-1",
        text: "Ready",
        createdAt: "2026-03-01T10:00:00Z",
        activity: {
          kind: "auto-edit",
          steps: ["Saved"],
          decisionEvidence: stored,
        },
      },
    ],
  });
  expect(reopen?.messages[0].activity?.decisionEvidence).toEqual(stored);
});
it("does not preserve unknown keys, URLs, invalid identifiers or unverified insertions", () => {
  const unsafe = "https://invalid.example";
  const normalized = readDecisionEvidence({
    ...receipt,
    token: unsafe,
    catalog: {
      ...catalog,
      verified: [bad, next, unsafe],
      considered: [bad, next, unsafe],
    },
    events: [{ item: bad, operation: "1", from: 0, to: 1, phase: "applied" }],
    sources: [{ assetId: unsafe, input: "original" }],
  });
  expect(normalized?.catalog.verified).toEqual([next]);
  expect(normalized?.sources).toEqual([]);
  expect(normalized?.events).toEqual([]);
  expect(JSON.stringify(normalized)).not.toContain(unsafe);
  expect(readDecisionEvidence(undefined)).toBeUndefined();
});
