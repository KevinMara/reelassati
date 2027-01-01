import { describe, expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import { editPlanQualityAssets } from "../contracts/edit-plan-quality";
import { buildEditorialSpeechEvidence } from "../contracts/editorial-evidence";
import { executeAutonomousPlan } from "../contracts/autonomous-execution";
import { editorAudioCatalog } from "../contracts/editor-audio-catalog";
import { SPEECH_ROOM_NOTE } from "../contracts/editorial-repair-notes";
import { accentWindow } from "./accent-windows";
import { leaveRoomForSpeech } from "./speech-room";

const createdAt = "2026-12-01T10:00:00Z";
const footage: Asset = {
  id: "interview", name: "Interview", kind: "video", duration: 96.447, size: 12,
  contentType: "video/webm", width: 1280, height: 720, url: "/interview", status: "ready", createdAt,
};
const assets = editPlanQualityAssets([footage], []);
const project: EditProject = {
  id: "mix", title: "Test", status: "editing", platform: "youtube", template: "", createdAt,
  updatedAt: createdAt, duration: 9.5, playhead: 0, aspectRatio: "16:9",
  revisions: [], proposedChanges: [], qualitySignals: [], transcript: [],
  clips: [{
    id: "speaker", track: "video", assetId: footage.id, start: 0, inPoint: 64.5,
    outPoint: 74, duration: 9.5, volume: .35, label: "Answer", color: "#222", locked: true,
    audioMix: { pan: 0, gainKeys: [
      { at: 65.765, gain: 1 }, { at: 65.815, gain: .5 },
      { at: 65.998, gain: .5 }, { at: 66.052, gain: 1 },
    ] },
  }],
  trackSettings: [{ kind: "video", number: 1, gain: .72 }],
  sourceSpeech: [{ assetId: footage.id, segments: [
    { id: "words", start: 65.71, end: 66.52, text: "Not now",
      words: [{ text: "Not", start: 65.71, end: 65.93 }, { text: "now", start: 66.25, end: 66.52 }] },
    { id: "phrase", start: 67, end: 69, text: "Listen to the rest." },
  ] }],
};
const cue: EditOperation = {
  id: "cue", type: "sound", label: "Click", reason: "Confirm the answer.",
  status: "proposed", intensity: "light", targetClipIds: [], confidence: .98,
  start: 1.323, end: 1.593, parameters: { assetId: "catalog:zen-copy", volume: .14 },
};
const fresh = () => ({ summary: "Click at 14%.", changes: [structuredClone(cue)], editorialNotes: [] });
const check = () => {};
const speech = buildEditorialSpeechEvidence(project, assets);

describe("automatic effect levels over timed speech", () => {
  it("uses the source-clock volume dip without altering the locked interview or a prior proposal", () => {
    const plan = fresh();
    const before = structuredClone({ project, plan });
    const result = leaveRoomForSpeech(project, assets, speech, "Fai tu!", plan, check);
    expect(result.changes[0]).toEqual({
      ...cue, reason: SPEECH_ROOM_NOTE, parameters: { ...cue.parameters, volume: .0459 },
    });
    expect(result.summary).toBe("Prepared 1 change. " + SPEECH_ROOM_NOTE);
    expect(result.qualityReview?.repairedOperationIds).toEqual(["cue"]);
    expect(leaveRoomForSpeech(project, assets, speech, "", result, check)).toBe(result);
    expect({ project, plan }).toEqual(before);
    const opened = JSON.parse(JSON.stringify(result.changes));
    const after = executeAutonomousPlan({ ...project, proposedChanges: opened }, opened, assets);
    expect(after.clips[0]).toEqual(project.clips[0]);
    expect(after.trackSettings).toEqual(project.trackSettings);
    expect(after.clips[1]).toMatchObject({ start: 1.323, volume: .0459, fadeIn: .015, fadeOut: .04 });
  });

  it("uses measured phrases when words are unavailable, preserving the gap between timed words", () => {
    const plan = fresh();
    plan.changes[0] = { ...cue, start: 1.54, end: 1.81 };
    expect(leaveRoomForSpeech(project, assets, speech, "", plan, check)).toBe(plan);
    plan.changes[0] = { ...cue, start: 2.71, end: 2.98 };
    const quieter = leaveRoomForSpeech(project, assets, speech, "", plan, check);
    expect(quieter.changes[0].parameters?.volume).toBe(.0919);
    for (const patch of [{ partial: true }, { text: "[laughter]" }, { end: 8 }]) {
      const rows = speech.map(s => ({ ...s, ...patch }));
      expect(leaveRoomForSpeech(project, assets, rows, "", plan, check)).toBe(plan);
    }
  });

  it("follows a moved, sped-up clip without mistaking another occurrence for its speech", () => {
    const sped = { ...project, clips: [{ ...project.clips[0], speed: 2, start: 2, duration: 4.75 }] };
    const rows = buildEditorialSpeechEvidence(sped, assets);
    const plan = fresh();
    plan.changes[0] = { ...cue, start: 2.651, end: 2.921 };
    const moved = leaveRoomForSpeech(sped, assets, rows, "", plan, check);
    expect(moved.changes[0].parameters?.volume).toBe(.0459);
    expect(leaveRoomForSpeech(sped, assets, rows.map(s => ({ ...s, clipId: "other" })), "", plan, check)).toBe(plan);
  });

  it("compares the energy of the particular effect, keeping its chosen onset and fades", () => {
    const plan = fresh();
    plan.changes[0] = { ...cue, end: cue.start + .14585, parameters: { assetId: "catalog:swish-03", volume: .14 } };
    expect(leaveRoomForSpeech(project, assets, speech, "", plan, check).changes[0].parameters?.volume).toBe(.01);
    const entry = editorAudioCatalog.find(e => e.id === "swish-03")!;
    expect(accentWindow(entry)).toEqual({ frame: 2506, rmsDbfs: -6.53 });
    expect(accentWindow({ ...entry, sha256: "replaced" })).toBeUndefined();
    expect(accentWindow({ ...entry, duration: 2 })).toBeUndefined();
    expect(accentWindow({ ...entry, type: "music" })).toBeUndefined();
  });

  it("keeps precise direction, unresolved mixes, intentional quiet, selected media and reviewed choices", () => {
    const plan = fresh();
    for (const request of ["Use a click at 14%", "Auto, but use my mix", "Fai tu, mantieni il volume."])
      expect(leaveRoomForSpeech(project, assets, speech, request, plan, check)).toBe(plan);
    for (const source of [
      { ...project, referenceStyleBrief: "Follow my mix." },
      { ...project, clips: [{ ...project.clips[0], muted: true }] },
      { ...project, trackSettings: [{ kind: "audio" as const, number: 1, gain: 1.5 }] },
      { ...project, trackSettings: [{ kind: "video" as const, number: 1, soloSound: true }] },
    ]) expect(leaveRoomForSpeech(source, assets, speech, "", plan, check)).toBe(plan);
    for (const patch of [
      { sourceIn: .05 }, { fadeOut: 0 }, { fadeIn: .001 }, { assetId: "user-voice" },
      { volume: .03 }, { volume: 0 }, { assetId: "catalog:chill-lofi" },
    ]) {
      const changed = { ...plan, changes: [{ ...cue, parameters: { ...cue.parameters, ...patch } }] };
      expect(leaveRoomForSpeech(project, assets, speech, "", changed, check)).toBe(changed);
    }
    for (const changes of [
      [{ ...cue, reviewedAt: createdAt }], [{ ...cue, end: cue.end - .1 }],
      [cue, { ...cue, id: "overlap", type: "silence" as const }],
      [cue, { ...cue, id: "volume", type: "audio" as const }],
    ]) {
      const changed = { ...plan, changes };
      expect(leaveRoomForSpeech(project, assets, speech, "", changed, check)).toBe(changed);
    }
    expect(leaveRoomForSpeech(project, assets, [], "", plan, check)).toBe(plan);
    expect(() => leaveRoomForSpeech(project, assets, speech, "", plan, () => { throw new Error("cancel"); })).toThrow("cancel");
  });
});
