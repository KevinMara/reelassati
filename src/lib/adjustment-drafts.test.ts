import { describe, expect, it } from "vitest";
import type { EditProject, EditRevision, TimelineClip, WorkspaceDocument } from "@contracts/workspace";
import { acknowledgeAdjustments, clipSettings, finishAdjustment, matchesAdjustment, replaceAdjustment, submitAdjustment, type Adjustment } from "./adjustment-drafts";
import { editorRunKey } from "@/lib/editor-run-lock";

const shot = { id: "a", assetId: "same-video", label: "shot", start: 0,
  locked: false, muted: false, visual: { x: 0 } } as TimelineClip;
const edit = (base: TimelineClip, scope = "one"): Adjustment => ({
  kind: "clip", scope, base, draft: { ...base, label: "changed" },
});
const captions: Adjustment = { scope: "one", kind: "captions", base: {}, draft: { size: 12 } };
const project = { clips: [shot], transcript: [] } as unknown as EditProject;
const owner = "owner@example.test", brand = "b", scope = editorRunKey(owner, brand, "p");
const accepted = { ...shot, primaryFootage: true, label: "changed" };
const revision: EditRevision = {
  id: "submitted", createdAt: "now", label: "edit", clips: [accepted], transcript: [],
  captionAppearance: { size: 12 },
};
const saved = (versions: EditRevision[]) => ({
  profile: { email: owner }, projects: [{ ...project, id: "p", revisions: versions }],
}) as WorkspaceDocument;

describe("unapplied editor adjustments", () => {
  it("isolates visits, caption appearance and workspace scopes", () => {
    const first = edit(shot);
    const second = edit({ ...shot, id: "b", start: 3 });
    const another = edit(shot, "other");
    const rows = [first, second, captions, another].reduce(replaceAdjustment, [] as Adjustment[]);
    expect(rows).toEqual([first, second, captions, another]);
    expect(finishAdjustment(rows, second)).toEqual([first, captions, another]);
    expect(replaceAdjustment(rows, { ...captions, draft: {} })).toEqual([first, second, another]);
  });
  it("retains a newer draft when an earlier apply completes", () => {
    const old = edit(shot);
    const newer = edit(shot);
    const rows = replaceAdjustment([old], newer);
    expect(finishAdjustment(rows, old)).toEqual([newer]);
    expect(finishAdjustment(rows, newer)).toEqual([]);
  });
  it("keeps edits made during an apply over normalized clip fields", () => {
    const submitted = edit(shot, scope);
    const sent = submitAdjustment([submitted], submitted, revision);
    const newer = replaceAdjustment(sent, { scope, kind: "clip", base: accepted, draft: { ...accepted, label: "later" } });
    const [remaining] = acknowledgeAdjustments(newer, owner, brand, saved([revision]));
    expect(remaining).toMatchObject({ base: accepted, draft: { ...accepted, label: "later" } });
    expect(matchesAdjustment(remaining, { ...project, clips: [accepted] })).toBe(true);
  });
  it("clears only a submitted revision recovered by retry or a later write", () => {
    const row = edit(shot, scope);
    const unsent = { ...captions, scope };
    const sent = submitAdjustment([row, unsent], row, revision);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, "other", saved([revision]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([{ ...revision, clips: [shot] }]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([{ ...revision, id: "other" }]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([revision]))).toEqual([unsent]);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([revision, { ...revision, id: "later" }]))).toEqual([unsent]);
  });
  it("acknowledges caption appearance without consuming newer choices", () => {
    const row = { ...captions, scope };
    const sent = submitAdjustment([row], row, revision);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([{ ...revision, captionStyle: "other" }]))).toBe(sent);
    expect(acknowledgeAdjustments(sent, owner, brand, saved([revision]))).toEqual([]);
    const newer = replaceAdjustment(sent, { scope, kind: "captions", base: revision, draft: { size: 11 } });
    expect(acknowledgeAdjustments(newer, owner, brand, saved([revision]))).toBe(newer);
  });
  it("permits SRT imports and object copies, rejects stale or deleted sources", () => {
    const copy = structuredClone(project);
    copy.transcript = [{ text: "caption" } as EditProject["transcript"][number]];
    expect(matchesAdjustment(captions, copy)).toBe(true);
    expect(matchesAdjustment(edit(shot), copy)).toBe(true);
    expect(matchesAdjustment(captions, { ...copy, captionStyle: "new" })).toBe(false);
    expect(matchesAdjustment(edit(shot), { ...copy, clips: [] })).toBe(false);
    expect(matchesAdjustment(edit(shot), { ...copy, clips: [{ ...shot, start: 8 }] })).toBe(false);
  });
  it("keeps live mute and lock commands outside the settings draft", () => {
    const current = { ...shot, locked: true, muted: true };
    expect(clipSettings(current, shot)).toEqual(current);
    expect(matchesAdjustment(edit(shot), { ...project, clips: [current] })).toBe(true);
  });
});
