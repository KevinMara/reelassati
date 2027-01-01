import { captureEditStyle } from "../contracts/edit-style-template";
import { describe, expect, it, vi } from "vitest";
import type { EditorChatAction, EditorChatRequest } from "../contracts/editor-chat";
import type { EditOperation, EditProject, TimelineClip } from "../contracts/workspace";
import { acceptedChangesForBrief } from "../contracts/workspace";
import { restoreEditorRevision } from "../src/lib/editor-history";
import { normalizeEditorChatState } from "../contracts/editor-chat-state";
import { applyChatAction } from "../src/lib/editor-chat-execution";
import { applyChatCompletion } from "../src/lib/editor-chat-safety";
import {
  editorChatModelContext, normalizeEditorChatPlan, parseEditorChatRequest,
  type EditorChatContext,
} from "./editor-chat";

const when = "2026-10-25T10:00:00Z";
const prompt = "Mute only the selected clip.";
const first: TimelineClip = {
  id: "first", track: "video", assetId: "source", start: 0, duration: 7, inPoint: 0, outPoint: 7,
  label: "Scene.mp4", locked: false, color: "blue", volume: 1, lane: 1,
};
const second: TimelineClip = { ...first, id: "second", lane: 2 };
function context(overrides: Partial<EditorChatRequest> = {}, clips = [first, second]): EditorChatContext {
  const request = parseEditorChatRequest({
    requestId: "selection-archive-1", projectId: "example", prompt, selectedClipIds: ["second"],
    mode: "auto", maxCredits: 25, ...overrides,
  });
  const project = {
    id: request.projectId, title: "Test", duration: 7, aspectRatio: "9:16", updatedAt: when,
    clips, transcript: [], proposedChanges: [], revisions: [], playhead: 0,
  } as unknown as EditProject;
  return { request, project, assets: [], normalizeOperations: raw => raw as EditOperation[],
    quoteAudio: () => 10, capability: () => false };
}

function propose(ctx: EditorChatContext, ids: string[], start = 0, end = 7) {
  return normalizeEditorChatPlan({ actions: [{
    kind: "edit", id: "mute", label: first.label, scope: "requested", requestExcerpt: ctx.request.prompt,
    reason: "Requested", operation: {
      id: "gain", type: "audio", status: "proposed", label: second.label, reason: "Requested",
      start, end, targetClipIds: ids, parameters: { volume: 0 },
    },
  }] }, ctx);
}

function reopen(ctx: EditorChatContext, action: EditorChatAction) {
  const saved = {
    ...ctx.project, editorChat: {
      mode: "auto", maxCredits: 25, messages: [{
        id: "reply", role: "assistant", createdAt: when, request: ctx.request, status: "running",
        text: "Apply", plan: { ...propose(ctx, ["second"]), actions: [action] },
      }],
    },
  };
  return { ...ctx.project, editorChat: normalizeEditorChatState(JSON.parse(JSON.stringify(saved.editorChat))) };
}

describe("explicit clip-only chat instructions", () => {
  it.each([
    prompt, "Mute only this clip.", "Mute the selected clips only.",
    "Mute only the selected sound.", "Mute the selected audio.", "Silenzia solo il suono selezionato.",
    "Disattiva l’audio selezionato.", "Mute the selected audio clips only.",
    "Mute the first clip. Correction, mute only the selected clip.",
    "Correction, mute just the selected clip. Change nothing else.",
    "Disattiva l’audio solo nella clip selezionata.", "Silenzia soltanto questa clip.",
    "Correzione, silenzia solo la clip selezionata. Lascia invariato tutto il resto.",
    "Silencia solo el clip seleccionado.", "Coupe le son uniquement du clip sélectionné.",
    "Schalte nur den ausgewählten Clip stumm.", "Silencie apenas o clipe selecionado.",
  ])("restricts the edit to selected IDs for %s", text => {
    const ctx = context({ prompt: text, history: [{ role: "user", text: "Mute the first clip." }] });
    expect(editorChatModelContext(ctx).restrictToSelectedClips).toBe(true);
    expect(propose(ctx, ["first"]).actions).toEqual([]);
    expect(propose(ctx, ["first", "second"]).actions).toEqual([]);
    const plan = propose(ctx, ["second"]);
    expect(plan.actions).toHaveLength(1);
    expect(applyChatAction(reopen(ctx, plan.actions[0]), plan.actions[0], [])
      .clips.map(c => c.volume)).toEqual([1, 0]);
  });

  it.each([
    "Mute only the first clip.", "Mute only “the selected clip”.", "Mute all except the selected clip.",
    "Mute everything except the selected sound.", "What if I mute only the selected audio?",
    "Silenzia solo il suono selezionato e sfuma la musica.", "Do not mute the selected sound.",
    "Do not mute only the selected clip.", "Mute the first clip and lower the selected one.",
    "Correction, mute the first clip instead.", "Use the selected clip as a reference.",
    "Mute only the selected clip. Correction, mute the first clip.",
    "Non silenziare solo la clip selezionata.", "Mute only the selected clip. Actually, mute the first instead.",
  ])("keeps context separate from an explicit instruction, negation, name or mixed request for %s", text => {
    const ctx = context({ prompt: text, history: [{ role: "user", text: prompt }] });
    expect(editorChatModelContext(ctx).restrictToSelectedClips).toBeUndefined();
    expect(propose(ctx, ["first"]).actions).toHaveLength(1);
  });

  it("never substitutes a target after the last selection is removed", () => {
    for (const prompt of ["Mute only the selected sound.", "Disattiva l’audio selezionato."]) {
      expect(() => editorChatModelContext(context({ prompt, selectedClipIds: [] }))).toThrow(/Select a clip/);
    }
    const empty = context({ selectedClipIds: [] });
    expect(() => editorChatModelContext(empty)).toThrow(/Select a clip/);
    expect(propose(empty, ["first"]).actions).toEqual([]);
    const manual = context({ selectedClipIds: [], range: { start: 2, end: 4 } });
    expect(propose(manual, ["first"], 2, 4).actions).toHaveLength(1);
    expect(propose(manual, ["first"], 0, 7).actions).toEqual([]);
    for (const prompt of ["Mute the first clip.", "Mute only this clip."])
      expect(propose(context({ prompt, selectedClipIds: [] }), ["first"]).actions).toHaveLength(1);
  });

  it("applies group membership, locks and linked timing independently", () => {
    const clips = [first, second].map(c => ({ ...c, groupId: "pair" }));
    expect(propose(context({}, clips), ["first"]).actions).toEqual([]);
    const both = { selectedClipIds: ["first", "second"] };
    expect(propose(context(both, clips), both.selectedClipIds).actions).toHaveLength(1);
    expect(propose(context(both, [first, { ...second, locked: true }]), both.selectedClipIds).actions).toEqual([]);
    const linked = [{ ...first, linkId: "pair" }, { ...second, track: "audio" as const, linkId: "pair" }];
    expect(propose(context({}, linked), ["second"]).actions).toHaveLength(1);
    expect(propose(context({}, linked), ["second"], 2, 4).actions).toEqual([]);
    expect(propose(context({}, linked), both.selectedClipIds, 2, 4).actions).toEqual([]);
    expect(propose(context(both, linked), both.selectedClipIds, 2, 4).actions).toHaveLength(1);
    expect(propose(context(both, [{ ...linked[0], locked: true }, linked[1]]), both.selectedClipIds, 2, 4).actions).toEqual([]);
  });

  it("keeps earlier and later approvals when a mute is undone, redone or replaced after reopening", () => {
    const ctx = context();
    const [action] = propose(ctx, ["second"]).actions;
    const project = reopen(ctx, action);
    const previous: EditOperation = {
      id: "original", type: "style", label: "Approved grade", reason: "Requested", confidence: 1,
      intensity: "light", targetClipIds: ["first"], start: 0, end: 7, parameters: { brightness: 0.1 },
      reviewedAt: "2026-10-25T10:00:00Z", status: "accepted",
    };
    project.proposedChanges = [previous];
    const open = (p: EditProject): EditProject => JSON.parse(JSON.stringify(p));
    const saved = open(applyChatAction(project, action, []));
    expect(saved.clips.map(c => c.volume)).toEqual([1, 0]);
    const audio = saved.proposedChanges.at(-1)!;
    const separateReview = { ...audio, reviewedAt: "2026-10-26T10:00:00Z" };
    saved.proposedChanges.push(separateReview);
    const undo = open(restoreEditorRevision(saved, 0));
    expect(undo.clips).toEqual(project.clips);
    expect(undo.proposedChanges).toEqual(saved.proposedChanges);
    expect(acceptedChangesForBrief(undo)).toEqual([previous, separateReview]);
    const redo = open(restoreEditorRevision(undo, 1));
    expect(redo.clips).toEqual(saved.clips);
    expect(acceptedChangesForBrief(redo)).toEqual(saved.proposedChanges);
    const branch = open(applyChatAction(undo, {
      ...action, id: "new", kind: "edit", operation: {
        ...audio, id: "quieter", parameters: { volume: 0.4 }, status: "proposed", reviewedAt: undefined,
      },
    }, []));
    expect(branch.clips.map(c => c.volume)).toEqual([1, 0.4]);
    expect(branch.revisions).toHaveLength(2);
    expect(acceptedChangesForBrief(branch)).toEqual([previous, separateReview, branch.proposedChanges.at(-1)]);
    expect(acceptedChangesForBrief(restoreEditorRevision(branch, 0))).toEqual([previous, separateReview]);
    // Older, unmarked revisions cannot establish which decision they owned.
    const legacy = open(saved);
    delete legacy.revisions[1].autoEditKeys;
    expect(acceptedChangesForBrief(restoreEditorRevision(legacy, 0))).toEqual(saved.proposedChanges);
  });

  it("checks ownership and disjoint time bounds on old plans before the mutation", () => {
    const constrained = context({ ranges: [{ start: 0, end: 1.04 }, { start: 6, end: 7 }] });
    const unconstrained = context({ selectedClipIds: [], prompt: "Change volume." });
    for (const action of [
      propose(unconstrained, ["first"], 0, 1).actions[0],
      propose(unconstrained, ["second"], 2, 4).actions[0],
    ]) {
      const current = reopen(constrained, action);
      const transform = vi.fn(() => current);
      expect(() => applyChatAction(current, action, [])).toThrow(/selection|gap/);
      expect(() => applyChatCompletion(current, "reply", action.id, {
        transform, timelineMutation: true, detail: "Done",
      })).toThrow(/selection|gap/);
      expect(transform).not.toHaveBeenCalled();
    }
    const current = propose(constrained, ["second"], 0, 1.04).actions[0];
    const locked = reopen(constrained, current);
    locked.clips = [first, { ...second, locked: true }];
    expect(() => applyChatAction(locked, current, [])).toThrow(/selection/);
    expect(() => context({ range: { start: 4, end: 3 } })).toThrow(/ranges/);
    expect(() => context({ range: { start: 1, end: 3 }, ranges: [{ start: 0, end: 2 }] })).toThrow(/ranges/);
  });
});

describe("saved Style and the current sound instruction", () => {
  it("omits a proposed gain change on protected audio after an earlier conflicting request", () => {
    const ctx = context({
      prompt: "Use the saved picture treatment. Keep my audio unchanged.",
      history: [{ role: "user", text: "Mute the selected clip." }],
    });
    ctx.project.editStyleTemplate = {
      id: "archive", name: "Picture", source: "edit", profile: captureEditStyle(ctx.project),
    };
    expect(propose(ctx, ["second"]).actions).toEqual([]);
    ctx.request.prompt = "Apply the saved sound.";
    expect(propose(ctx, ["second"]).actions).toHaveLength(1);
    ctx.request.prompt = 'Mantieni il mio audio invariato, tranne la clip "Ambiente".';
    ctx.project.clips = [first, { ...second, label: "Ambiente" }];
    expect(propose(ctx, ["second"]).actions).toHaveLength(1);
    expect(propose(ctx, ["first"]).actions).toEqual([]);
  });
});

describe("an exception to saved Style sound protection", () => {
  const bed = { ...second, track: "audio" as const, label: "Workshop" };
  const ctx = context({ selectedClipIds: [] }, [first, bed]);
  ctx.project.editStyleTemplate = {
    id: "archive", name: "Picture", source: "edit", profile: captureEditStyle(ctx.project),
  };
  it("binds a named exception only to the same instruction and an independent target", () => {
    ctx.request.prompt = 'Keep the original audio unchanged except for the clip "Workshop".';
    expect(propose(ctx, ["second"]).actions).toHaveLength(1);
    expect(propose(ctx, ["first", "second"]).actions).toEqual([]);
    ctx.request.prompt = 'Keep my audio unchanged. Color all clips except for the clip "Workshop".';
    expect(propose(ctx, ["second"]).actions).toEqual([]);
    ctx.request.prompt = 'Mantieni il mio audio invariato, tranne la clip «Workshop».';
    expect(propose(ctx, ["second"]).actions).toHaveLength(1);
    for (const pair of [
      [{ ...first, label: bed.label }, bed],
      [first, { ...bed, linkId: "linked" }],
      [first, { ...bed, groupId: "joined" }],
    ]) {
      ctx.project.clips = pair;
      expect(propose(ctx, ["second"]).actions).toEqual([]);
    }
  });
});
