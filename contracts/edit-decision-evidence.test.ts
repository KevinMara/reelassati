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
it("retains just the two timed editorial alternatives across apply, save and reopen",()=>{
 const opening={clipId:"clip-2",assetId:"a",at:4.15,sourceTime:0.65,sceneId:"scene:2",basis:"still" as const};
 const payoff={clipId:"clip-3",assetId:"b",at:10.7,sourceTime:8.2,sceneId:"scene:3",basis:"original" as const};
 const comparison={selected:"b" as const,a:{opening,payoff},b:{opening:payoff,payoff:opening}};
 const recorded=planningEvidence([{assetId:"a",input:"stills",times:[0.65]},{assetId:"b",input:"original"}],catalog,[],[],comparison);
 expect(recorded?.comparison).toEqual(comparison);
 const stored=appliedEvidence(recorded,[],[],[]);
 const prior=normalizeEditorChatState({messages:[{
   id:"prior",role:"assistant",text:"Ready",createdAt:"2026-12-01T10:00:00Z",
   activity:{kind:"auto-edit",status:"complete",steps:["Saved"],decisionEvidence:stored},
 }]});
 expect(prior?.messages[0]?.activity?.decisionEvidence?.comparison).toEqual(comparison);
 for(const wrong of [{basis:"copy"},{assetId:"elsewhere"},{sourceTime:0.78},{at:NaN},{clipId:"https://bad"}]){
  const altered=readDecisionEvidence({...recorded,comparison:{...comparison,b:{opening:payoff,payoff:{...opening,...wrong}}}});
  expect(altered?.comparison).toBeUndefined();
  expect(altered?.sources).toEqual(recorded?.sources);
 }
 const clean=readDecisionEvidence({...recorded,comparison:{
  ...comparison,a:{opening:{...opening,command:"run",url:"https://bad"},payoff},raw:"unused",
 }});
 expect(clean).toEqual(recorded);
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

it("joins a built-in cue to its actual insert, preserving the original plan clock", () => {
  const sound = (id: string, item: string) =>
    ({ ...op(id, item), type: "sound", parameters: { assetId: item } }) as EditOperation;
  const approved = [sound("1", "catalog:zen-check"), sound("2", "catalog:chill-lofi")];
  const planned = planningEvidence([], catalog,
    [sound("1", "catalog:zen-achievement"), approved[1]], approved);
  expect(planned?.events.map(e => [e.phase, e.sound])).toEqual([
    ["withdrawn", "sfx"], ["planned", "sfx"], ["planned", "music"],
  ]);
  const old = { id: "original", assetId: "a", start: 0, duration: 1 } as TimelineClip;
  const added = { ...old, id: "cue", start: 1.75, duration: 0.5 };
  const assets = [
    { id: "a", kind: "audio", status: "ready", variantGroupId: "builtin-audio:zen-check" } as Asset,
  ];
  const after = appliedEvidence(planned, [old],
    [{ operation: "1", clips: [old, added] }, { operation: "2", clips: [old, added] }], assets);
  expect(after?.events[1]).toEqual({
    item: "catalog:zen-check", sound: "sfx", operation: "1", phase: "applied",
    from: 2, to: 4, clips: ["cue"], placed: [{ clip: "cue", from: 1.75, to: 2.25 }],
  });
  expect(after?.events[2]).toMatchObject({ phase: "omitted", sound: "music" });
  expect(after?.catalog).toEqual(catalog);
  expect(readDecisionEvidence(JSON.parse(JSON.stringify(after)))).toEqual(after);
  const same = appliedEvidence(planned, [old], [{ operation: "1", clips: [old] }], assets);
  expect(same?.events[1].phase).toBe("omitted");
  expect(planned?.events[1].phase).toBe("planned");
});

it("strips unknown sound IDs, spoofed stock, URLs and foreign or reversed spans", () => {
  const fixed = { operation: "k", from: 0, to: 1, phase: "applied",
    clips: ["clip"], sound: "music", placed: [
      { clip: "other", from: 0, to: 1 },
      { clip: "clip", from: 1, to: 0 },
      { clip: "https://invalid.example", from: 0, to: 1 },
    ] };
  const events = ["catalog:missing", "https://invalid.example", "catalog:zen-check"].map(
    item => ({ ...fixed, item })
  );
  expect(readDecisionEvidence({ ...receipt, events })?.events).toEqual([
    { operation: "k", from: 0, to: 1, phase: "applied", clips: ["clip"],
      item: "catalog:zen-check", sound: "sfx" },
  ]);
  const fake = op("k", "catalog:zen-check");
  expect(planningEvidence([], catalog, [fake], [fake])?.events).toEqual([]);
});
