import { describe, expect, it } from "vitest";
import type { EditOperation, EditProject, TimelineClip } from "../contracts/workspace";
import { acceptedChangesForBrief } from "../contracts/workspace";
import { applyChatAction } from "../src/lib/editor-chat-execution";
import { restoreEditorRevision } from "../src/lib/editor-history";
import {
  editorChatModelContext, normalizeEditorChatPlan, parseEditorChatRequest,
  type EditorChatContext,
} from "./editor-chat";

const picture: TimelineClip = {
  id: "p", track: "video", assetId: "raw", start: 0, duration: 12, inPoint: 0, outPoint: 12,
  label: "Video", locked: false, color: "blue", volume: 0.8,
};
const selected = { start: 7, end: 10 };
const prompt = "Applica il colore solo da 7 a 10 secondi. Lascia invariato tutto il resto.";
const grade = {
  ...selected, type: "style", id: "g", status: "proposed", targetClipIds: ["p"],
  label: "Grade", reason: "Lift the correction", parameters: { exposure: 0.25 },
} as EditOperation;
function context(overrides = {}, clips = [picture]): EditorChatContext {
  const request = parseEditorChatRequest({
    requestId: "grade-0123456789", projectId: "project", prompt, range: selected,
    mode: "ask", maxCredits: 5, ...overrides,
  });
  const project = {
    id: request.projectId, title: "Test", duration: 12, aspectRatio: "9:16",
    clips, transcript: [], proposedChanges: [], revisions: [], playhead: 0,
  } as unknown as EditProject;
  return { request, project, assets: [], normalizeOperations: raw => raw as EditOperation[],
    quoteAudio: () => 10, capability: () => false };
}
function plan(ctx: EditorChatContext, ...operations: EditOperation[]) {
  return normalizeEditorChatPlan({ actions: operations.map((operation, i) => ({
    id: "step" + i, label: "Grade", reason: "Requested", kind: "edit", scope: "requested",
    requestExcerpt: ctx.request.prompt, dependsOn: [], operation,
  })) }, ctx);
}

describe("explicit chat clip targeting before model invocation", () => {
  it("never drops missing or malformed clip targets from a regular instruction", () => {
    const prompt = "Adjust these selected shots.";
    for (const selectedClipIds of [["gone"], ["p", "gone"], ["p", 123], [" "], "p"]) {
      expect(() => editorChatModelContext(context({ prompt, selectedClipIds, range: undefined })))
        .toThrow(/current timeline/i);
    }
    for (const selectedClipIds of [[], undefined, null])
      expect(editorChatModelContext(context({ prompt, selectedClipIds })).selectedClipIds).toEqual([]);
  });
  it("accepts all 20 distinct targets and refuses a partial plan for 21", () => {
    const clips = Array.from({ length: 21 }, (_, i) => ({ ...picture, id: "p" + i }));
    const ids = clips.map(c => c.id);
    const prompt = "Keep the selected shots";
    const selected = (selectedClipIds: string[]) =>
      editorChatModelContext(context({ prompt, selectedClipIds, range: undefined }, clips)).selectedClipIds;
    expect(selected(ids.slice(0, 20))).toEqual(ids.slice(0, 20));
    expect(selected([...ids.slice(0, 20), ids[0]])).toEqual(ids.slice(0, 20));
    expect(() => selected(ids)).toThrow(/20 clips/);
  });
  it("accepts a grade on both sides of the selected cut while respecting a removed target", () => {
    const clips = [{ ...picture, duration: 8, outPoint: 8 }, { ...picture, id: "q", start: 8, duration: 4, inPoint: 8 }];
    const choose = (selectedClipIds: string[]) =>
      editorChatModelContext(context({ selectedClipIds, range: undefined }, clips));
    expect(choose(["q", "p"]).gradeOnly?.targetClipIds).toEqual(["p", "q"]);
    expect(() => choose(["p"])).toThrow(/color/i);
    expect(() => choose(["q"])).toThrow(/color/i);
  });
});

describe("standalone grade requests in Editor chat", () => {
  it("rejects a partial, extra, duplicate, neutral or non-color proposal as a whole", () => {
    const sound = { ...grade, id: "sound", type: "audio", parameters: { volume: 0.5 } } as EditOperation;
    for (const ops of [[sound], [grade, sound], [grade, grade], [{ ...grade, end: 9 }],
      [{ ...grade, parameters: { contrast: 1 } }], [{ ...grade, parameters: { exposure: 0.2, volume: 0.5 } }]]) {
      const result = plan(context(), ...ops);
      expect(result.actions).toHaveLength(0);
      expect(result.blockedReasons.length).toBeGreaterThan(0);
    }
    const mixed = context({ prompt: "Grade 7 to 10 seconds and lower the volume." });
    expect(plan(mixed, grade, sound).actions).toHaveLength(2);
  });

  it("keeps a tighter correction, separate shot controls and selected layers available", () => {
    const correction = context({ prompt: "Correzione, applica il colore solo da 7 a 9 secondi." });
    expect(plan(correction, { ...grade, end: 9, parameters: { shadows: 0.2, temperature: -0.5 } }).actions).toHaveLength(1);
    expect(plan(correction, grade).actions).toHaveLength(0);
    const second = { ...picture, id: "q", start: 8, duration: 4, inPoint: 8 };
    const two = context({}, [{ ...picture, duration: 8, outPoint: 8 }, second]);
    expect(plan(two, { ...grade, end: 8 }, { ...grade, id: "two", start: 8, targetClipIds: ["q"],
      parameters: { tint: 0.15 } }).actions).toHaveLength(2);
    const layer = { ...picture, id: "q", track: "overlay" as const, lane: 2 };
    const single = context({ selectedClipIds: ["q"], range: undefined }, [picture, layer]);
    expect(plan(single, { ...grade, targetClipIds: ["q"] }).actions).toHaveLength(1);
    expect(plan(single, grade).actions).toHaveLength(0);
  });

  it("rejects a locked target, stale selection, missing frame or section gap before planning", () => {
    for (const ctx of [
      context({}, [{ ...picture, locked: true }]),
      context({ selectedClipIds: ["gone"], range: undefined }),
      context({ range: { start: 7, end: 9 } }),
      context({ prompt: "Only grade 8.155001–8.156001 seconds." }),
      context({ ranges: [{ start: 7, end: 8 }, { start: 9, end: 10 }] }),
    ]) expect(() => editorChatModelContext(ctx)).toThrow(/color|grade/i);
  });

  it("undoes and redoes only this grade in the reopened brief and keeps the full approval log", () => {
    const ctx = context();
    const earlier = { ...grade, id: "previous", status: "accepted" as const, parameters: { tint: -0.05 } };
    ctx.project.proposedChanges = [earlier];
    const [action] = plan(ctx, grade).actions;
    const reopen = (p: EditProject): EditProject => JSON.parse(JSON.stringify(p));
    const saved = reopen(applyChatAction(ctx.project, action, []));
    expect(acceptedChangesForBrief(saved)).toHaveLength(2);
    expect(applyChatAction(saved, action, [])).toBe(saved);
    const undo = reopen(restoreEditorRevision(saved, 0));
    expect(acceptedChangesForBrief(undo)).toEqual([earlier]);
    expect(undo.proposedChanges).toEqual(saved.proposedChanges);
    expect(undo.clips).toEqual(ctx.project.clips);
    const redo = reopen(restoreEditorRevision(undo, 1));
    expect(acceptedChangesForBrief(redo)).toEqual(acceptedChangesForBrief(saved));
    expect(redo.clips).toEqual(saved.clips);
  });
});
