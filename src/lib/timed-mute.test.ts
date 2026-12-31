import { describe, it, expect } from "vitest";
import type { Asset, EditOperation, EditProject, TimelineClip, WorkspaceDocument } from "@contracts/workspace";
import type { EditorChatRequest } from "@contracts/editor-chat";
import { applyEditOperation } from "@contracts/edit-timeline";
import { MUTE_RANGE_ERROR, MUTE_REOPEN, parseTimedMute, timedMuteIntent } from "@contracts/timed-mute";
import { audioMixAt } from "@contracts/audio-mix";
import { editorFailureMessage } from "@contracts/editor-errors";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { timedMuteUi } from "./i18n/locales/ui-timed-mute";
import { restoreEditorRevision } from "./editor-history";
import { reelAdditionKey } from "./reel-additions";
import { applyTimedMute, muteSelectedClips } from "./timed-mute";
import { muteSelectionOnly } from "@contracts/editor-chat-targets";
import { localMuteEdit } from "./local-mute-edit";
import { buildRenderPlan } from "./render-plan";

const interval = { start: 2, end: 3.125 };
const prompt = "Mute only from 2 to 3.125 seconds.";
const clip: TimelineClip = {
  id: "c", assetId: "a", track: "video", lane: 1, locked: false, color: "blue", label: "Talk",
  inPoint: 0.1, outPoint: 9.7, start: 0, duration: 12, speed: .8, volume: .8,
  audioMix: { pan: .3, gainKeys: [{ at: .1, gain: .32 }, { at: 2.2, gain: 1.21 }, { at: 9.7, gain: .4 }] },
};
const other: TimelineClip = { ...clip, track: "audio", id: "d", assetId: "b" };
const assets = ["a","b","p"].map(id =>
  ({ id, kind: id === "a" ? "video" : id === "b" ? "audio" : "image", name: id, status: "ready" })
) as Asset[];
function project(...clips: TimelineClip[]) {
  return {
    id: "p", duration: 12, frameRate: 30, aspectRatio: "1:1", clips,
    proposedChanges: [], revisions: [], transcript: [{ id: "speech", start: 0, end: 4, text: "demo" }],
  } as unknown as EditProject;
}

describe("one named selection", () => {
  it.each(["Mute only the selected sound.", "Mute the selected audio.", "Silenzia solo la clip selezionata.",
    "Disattiva l’audio selezionato.", "Mute just my selected clips."])("keeps %s local", p => {
    expect(muteSelectionOnly(p)).toBe(true);
  });
  it.each(["Disattiva la clip selezionata.", "Mute only this clip.", "Unmute only the selected clip.",
    "Lower the selected sound.", "Please do not mute the selected sound.", "Mute the selected clip at the end.",
    "Mute the selected sound and grade the sky."])("does not interpret %s as a standalone mute", p => {
    expect(muteSelectionOnly(p)).toBe(false);
  });
  it("uses only the chosen clip and keeps its mixer and history in both surfaces", () => {
    const original = project(clip, other), selectedClipIds = ["d"];
    for (const scope of [{ selectedClipIds }, { chat: { selectedClipIds } }]) {
      const tx = localMuteEdit({original, id: "sel", prompt: "Mute the selected sound.",
        summary: "Mute audio", interval: "selection", ...scope });
      const w = { projects: [original], assets } as unknown as WorkspaceDocument;
      const next = tx.update(w);
      const saved = JSON.parse(JSON.stringify(next.projects[0])) as EditProject;
      expect(saved.clips).toEqual([clip, { ...other, muted: true }]);
      expect(saved.editorChat?.messages.at(-1)).toMatchObject({ selectedClipIds, usedCredits: 0 });
      const undo = restoreEditorRevision(saved, 0);
      expect(undo.clips).toEqual(original.clips);
      expect(restoreEditorRevision(undo, 1).clips).toEqual(saved.clips);
      expect(tx.undoRejected(next).projects).toEqual(w.projects);
    }
  });
  it("refuses a stale, locked, still-image or empty selection without changing sibling tracks", () => {
    for (const ids of [[], ["gone"], ["c","d"], ["c","still"]]) {
      const p = project(clip, { ...other, locked: true }, { ...clip, id: "still", assetId: "p" });
      expect(() => muteSelectedClips(p, assets, ids)).toThrow(MUTE_RANGE_ERROR);
      expect(p.clips[0].muted).toBeUndefined();
    }
  });
});

describe("one exact sound interval", () => {
  it.each([
    prompt, "Silenzia solo da 2 a 3,125 secondi.", "Please just mute 2s-3.125s!",
    "Mute the audio from 00:02 to 0:03.125. Don't change anything else.",
    "Per favore, togli l’audio tra 2 e 3,125 s e lascia invariato il resto.",
    "Nothing else, mute between 2 seconds and 3.125 seconds",
    "Metti in muto 2–3.125", "Turn off the sound 2—3.125 only",
  ])("recognizes %s", text => {
    expect(parseTimedMute(text)).toEqual(interval);
  });
  it.each([
    "Don't mute 2–3.125", "Non silenziare da 2 a 3,125", "Add text “Mute 2–3”",
    "Mute only the selected sound.", "Mute 2-3 seconds and lift the midtones",
    "Mute from 2 to 3, then cut to the demonstration", "Mute the second speaker for 2 seconds",
    "Silenzia la musica tra 2 e 3", "mute", "Fai tu!", "", null,
  ])("leaves compound, quoted and untimed requests alone (%s)", text => {
    expect(timedMuteIntent(text)).toBeUndefined();
  });
  it.each([
    "Mute from 5 to 2", "Mute -1–3 s", "Mute 2-2", "Mute 0:72-2:18",
    "Mute only from 2s", "Mute 2s and 3s", "Mute 1-3s or 4-5s",
    "Silenzia solo dai 2 ai 2", "Mute 0-86401", "Mute 23.0000011–24",
  ])("blocks invalid or ambiguous times before billing (%s)", text => {
    expect(timedMuteIntent(text)).toBeNull();
    expect(() => parseTimedMute(text)).toThrow(MUTE_RANGE_ERROR);
  });
  it("keeps actionable errors and both time substitutions in all UI languages", () => {
    expect(timedMuteIntent("Mute only from 21 to 28 seconds.", 19.687)).toBeNull();
    expect(timedMuteIntent("Mute only from 1.001 to 1.023 seconds.", 19.687)).toEqual({start:1.001,end:1.023});
    for (const msg of [MUTE_RANGE_ERROR, MUTE_REOPEN]) expect(editorFailureMessage(msg)).toBe(msg);
    for (const locale of INTERFACE_LANGUAGE_CODES) {
      expect(Object.keys(timedMuteUi[locale])).toEqual(Object.keys(timedMuteUi.en));
      for (const [key, text] of Object.entries(timedMuteUi[locale])) {
        if (locale !== "en") expect(text).not.toEqual(key);
        expect(text.match(/{{\w+}}/g)).toEqual(key.match(/{{\w+}}/g));
      }
    }
  });
  it.each([.25,.5,.8,1,1.25,1.5,2,4])("preserves outside gain on the sample clock at %sx", speed => {
    const source = { ...clip, speed, outPoint: .1 + speed * 12 };
    const input = project(source);
    const untouched = structuredClone(input);
    const output = applyTimedMute(input, assets, interval);
    expect(input).toEqual(untouched);
    expect(output.clips).toHaveLength(1);
    const [muted] = output.clips;
    expect({ ...muted, audioMix: source.audioMix }).toEqual(source);
    expect(muted.audioMix?.pan).toBe(.3);
    for (const n of [0,1,690,95998,95999,96000,96001,145356,149998,149999,150000,150001,442000]) {
      const t = n/48000;
      expect(audioMixAt(muted,t).gain, "at " + t).toBeCloseTo(
        t >= interval.start && t < interval.end ? 0 : audioMixAt(source,t).gain, 9);
    }
  });
  it("respects track solo and stays inside the selected clips and disjoint sections", () => {
    const p = project(clip, other, { ...clip, id: "still", assetId: "p", locked: true });
    const ranges = [{ start: 1, end: 3.5 }, { start: 6, end: 8 }];
    const selected = applyTimedMute(p, assets, interval, { ranges, selectedClipIds: ["d"] });
    expect(selected.clips[0]).toBe(clip);
    expect(selected.clips[1]).not.toBe(other);
    expect(selected.clips[2]).toBe(p.clips[2]);
    expect(() => applyTimedMute(p, assets, { start: 3, end: 7 }, { ranges })).toThrow();
    expect(() => applyTimedMute(p, assets, interval, { range: ranges[1] })).toThrow();
    expect(() => applyTimedMute(p, assets, interval, { selectedClipIds: ["d","stale"] })).toThrow();
    const solo = applyTimedMute({ ...p, trackSettings: [{ kind: "audio", number: 1, soloSound: true }] }, assets, interval);
    expect(solo.clips).toEqual(selected.clips);
    const both = applyTimedMute(p, assets, interval);
    expect(both.clips.map(c => c.audioMix?.gainKeys.length)).toEqual([6,6,3]);
  });
  it("does not partially apply when any requested sound is locked or missing", () => {
    const p = project(clip, { ...other, locked: true });
    expect(() => applyTimedMute(p, assets, interval)).toThrow();
    expect(() => applyTimedMute(project(clip, other), assets.slice(0,1), interval)).toThrow();
    const selected = applyTimedMute(p, assets, interval, { selectedClipIds: ["c"] });
    expect(selected.clips[1]).toBe(p.clips[1]);
    expect(() => applyTimedMute(project({ ...clip, muted: true }), assets, interval)).toThrow();
    expect(() => applyTimedMute(project(clip), assets, { start: 1.000001, end: 1.000003 })).toThrow();
    expect(() => applyTimedMute(project(clip), assets, { start: 1, end: 13 })).toThrow();
    const full = { ...clip, audioMix: { pan: 0, gainKeys: Array.from({ length: 64 }, (_, i) => ({ at: 4+i/100, gain: .5 })) } };
    expect(() => applyTimedMute(project(full), assets, interval)).toThrow();
  });
  it("retains a single speed filter and the exact picture after grading", () => {
    const op: EditOperation = {
      id: "grade", type: "style", label: "Local grade", reason: "Lift the correction", status: "proposed",
      start: 2, end: 5, parameters: { brightness: .06 }, confidence: 1, intensity: "light", targetClipIds: ["c"],
    };
    const graded = applyEditOperation({ ...project(clip), proposedChanges: [op] }, op);
    expect(graded.clips).toHaveLength(3);
    const output = applyTimedMute(graded, assets, interval);
    expect(output.clips.every(c => JSON.stringify(c.audioMix) === JSON.stringify(output.clips[0].audioMix))).toBe(true);
    function graph(p: EditProject) {
      const { args } = buildRenderPlan(p, assets, new Set(["a"]));
      return args[args.indexOf("-filter_complex")+1].split(";");
    }
    const before = graph(graded), after = graph(output);
    expect(after.filter(s => s.includes("atempo="))).toHaveLength(1);
    expect(after.filter(s => !s.includes("atempo="))).toEqual(before.filter(s => !s.includes("atempo=")));
    expect(() => applyTimedMute(graded, assets, interval, { selectedClipIds: ["c"] })).toThrow();
  });
});

describe("timed mute as one saved mutation", () => {
  const id = "c8963901-8c31-4f25-9665-dc1888c2c69e", summary = "Muted a single sound interval";
  const original = project(clip);
  const w = { projects: [original, project(other)], assets } as unknown as WorkspaceDocument;
  w.projects[1].id = "elsewhere";
  it("survives save, Undo and Redo with no credits, changes to other projects or overwritten metadata", () => {
    const tx = localMuteEdit({original,id,prompt,summary,interval});
    const fresh = { ...w, projects: [{ ...original, title: "Later title" }, w.projects[1]] };
    const applied = tx.update(fresh);
    const edited = applied.projects[0];
    expect(edited.title).toBe("Later title");
    expect(applied.projects[1]).toBe(w.projects[1]);
    expect(edited.revisions).toHaveLength(2);
    expect(edited.transcript).toEqual(original.transcript);
    const reopened: EditProject = JSON.parse(JSON.stringify(edited));
    const messages = normalizeEditorChatState(reopened.editorChat)!.messages;
    expect(messages.map(m => m.text)).toEqual([prompt,summary]);
    expect(messages[1]).toMatchObject({ status: "completed", usedCredits: 0, creditReceipts: [], activity: { appliedTypes: ["audio"] } });
    const undone = restoreEditorRevision(reopened,0);
    expect(undone.clips).toEqual(original.clips);
    expect(restoreEditorRevision(undone,1).clips).toEqual(edited.clips);
    expect(tx.undoRejected(applied)).toEqual(fresh);
    const later = { ...applied, projects: [{ ...edited, title: "Newer" }, w.projects[1]] };
    expect(tx.undoRejected(later).projects[0]).toMatchObject({ title: "Newer", clips: original.clips, revisions: [] });
    expect(() => tx.update(applied)).toThrow("Your edit changed");
    expect(() => tx.update({ ...w, projects: [{ ...original, revisions: edited.revisions }] })).toThrow();
  });
  it("updates a paused addition in place exactly once without releasing its target", () => {
    const request: EditorChatRequest = {requestId:id,projectId:"p",prompt,mode:"ask",maxCredits:50,selectedClipIds:["c"],references:[]};
    const createdAt = "2026-01-02T03:04:05.000Z";
    const current:EditProject = { ...original, editorChat: { mode:"ask",maxCredits:200, messages:[
      {id,role:"user",text:prompt,request,requestId:id,createdAt},
      {id:id+"-reel",role:"assistant",text:"Waiting",request,requestId:id,createdAt,
        status:"stopped",pendingAddition:true,planningAttempted:false},
    ] } };
    const make = (priorKey:string) => localMuteEdit({original,id,prompt,summary,interval,chat:{selectedClipIds:["c"],priorKey}});
    const fresh = { ...w, projects:[current] };
    expect(() => make("stale").update(fresh)).toThrow("Your edit changed");
    const tx = make(reelAdditionKey(request));
    const applied = tx.update(fresh);
    expect(applied.projects[0].editorChat?.messages.map(m=>m.id)).toEqual([id,id+"-reel"]);
    expect(applied.projects[0].editorChat?.messages[1]).toMatchObject({status:"completed",usedCredits:0,createdAt});
    expect(tx.undoRejected(applied)).toEqual(fresh);
    expect(() => tx.update(applied)).toThrow();
  });
});
