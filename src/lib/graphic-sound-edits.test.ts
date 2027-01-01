import { describe, expect, it } from "vitest";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { insertChatAsset, recordChatEdit } from "./editor-chat-execution";
import { restoreEditorRevision } from "./editor-history";
import { applyEditOperation, rippleRemove } from "@contracts/edit-timeline";
import type { EditOperation } from "@contracts/workspace";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { clipLaneKind } from "@contracts/timeline-layers";
import { bindPlannedGraphicSounds } from "@contracts/graphic-sound-cues";
import {
  catalogAudioPlacement,
  findCatalogAudio,
} from "@contracts/editor-catalog-audio";
import {
  deleteClipGroup,
  moveClipGroup,
  pasteClipGroup,
  replaceTimelineClip,
  splitClipGroup,
  toggleTimelineLane,
} from "./editor-manual";

const parent = {
  id: "confirmation",
  label: "Confirmation cue",
  track: "overlay",
  graphic: { kind: "title", text: "Confirmed" },
  start: 11.06,
  duration: 3.2,
  inPoint: 0,
  outPoint: 3.2,
} as unknown as TimelineClip;
const sound = {
  id: "zen",
  assetId: "same-sound",
  label: "Zen achievement",
  track: "audio",
  start: 10.495937,
  duration: 0.911179,
  inPoint: 0,
  outPoint: 0.911179,
  volume: 0.12,
  graphicCue: { graphicClipId: parent.id, edge: "start" },
} as TimelineClip;
const unrelated = {
  ...sound,
  id: "unrelated",
  start: 9,
  graphicCue: undefined,
};
const fixture = (...clips: TimelineClip[]) =>
  ({
    id: "workshop",
    duration: 17.5,
    playhead: 0,
    clips,
    transcript: [],
    proposedChanges: [],
    revisions: [],
  }) as unknown as EditProject;
const fresh = () =>
  JSON.parse(JSON.stringify(fixture(parent, sound, unrelated))) as EditProject;
const at = (p: EditProject, id: string) => p.clips.find(c => c.id === id)!;

describe("graphic-linked catalog sound editing", () => {
  it("records the verified graphic on an inserted Library sound and keeps repeated insertion idempotent", () => {
    const asset = { id: sound.assetId, kind: "audio", name: sound.label, status: "ready", duration: sound.duration } as Asset;
    const project = fixture(parent);
    const inserted = insertChatAsset(project, asset, sound.id, sound.start, sound.duration, sound.volume, sound.graphicCue);
    expect(at(inserted, "chat-clip-" + sound.id).graphicCue).toEqual(sound.graphicCue);
    expect(insertChatAsset(inserted, asset, sound.id, 0)).toBe(inserted);
    expect(() => insertChatAsset(fixture(), asset, sound.id, sound.start, sound.duration, sound.volume, sound.graphicCue)).toThrow(/existing graphic/);
  });
  it("follows explicit graphic visibility during playback without rewriting mixer choices", () => {
    const original = fresh();
    const lane = { kind: clipLaneKind(parent), number: 1 };
    const hidden = toggleTimelineLane(original, lane, "hidden");
    const audible = (project: EditProject) => effectiveTimelineClips(project)
      .filter(c => c.track === "audio" && !c.muted).map(c => c.id);
    expect(audible(hidden)).toEqual([unrelated.id]);
    expect(at(hidden, sound.id)).toEqual(at(original, sound.id));
    expect(audible(toggleTimelineLane(hidden, lane, "hidden")))
      .toEqual([sound.id, unrelated.id]);
    expect(audible(fixture({ ...parent, muted: true }, sound, unrelated))).toEqual([unrelated.id]);
    const separatelyMuted = fixture(parent, { ...sound, muted: true }, unrelated);
    expect(audible(separatelyMuted)).toEqual([unrelated.id]);
    const video = { ...parent, id: "background", track: "video", graphic: undefined } as TimelineClip;
    const solo = fixture(parent, sound, unrelated, video);
    solo.trackSettings = [{ kind: "video", number: 1, soloPicture: true }];
    expect(audible(solo)).toEqual([sound.id, unrelated.id]);
  });
  it("moves each explicitly linked sound once and preserves a separately placed occurrence of the same asset", () => {
    const result = moveClipGroup(
      fresh(),
      [parent.id, sound.id],
      parent.id,
      12.06,
      1
    );
    expect(at(result, sound.id).start).toBeCloseTo(11.495937, 6);
    expect(at(result, unrelated.id).start).toBe(9);
    const locked = fixture(parent, { ...sound, locked: true }, unrelated);
    expect(() =>
      moveClipGroup(locked, [parent.id], parent.id, 12.06, 1)
    ).toThrow(/Unlock/);
  });
  it("follows only the attached edge when trimming and protects a locked sound", () => {
    const endSound = {
      ...sound,
      id: "end",
      start: 13.695937,
      graphicCue: { graphicClipId: parent.id, edge: "end" as const },
    };
    const result = replaceTimelineClip(
      fixture(parent, sound, endSound, unrelated),
      parent.id,
      { ...parent, duration: 2.2, outPoint: 2.2 }
    );
    expect(at(result, endSound.id).start).toBeCloseTo(12.695937, 6);
    expect(at(result, sound.id).start).toBe(sound.start);
    expect(at(result, unrelated.id).start).toBe(unrelated.start);
    expect(() =>
      replaceTimelineClip(
        fixture(parent, { ...endSound, locked: true }),
        parent.id,
        { ...parent, duration: 2.2, outPoint: 2.2 }
      )
    ).toThrow(/Unlock/);
  });
  it("duplicates the selected parent and exactly one attached sound, remaps their identity, and keeps independent copies free", () => {
    let serial = 0;
    const id = () => "copy-" + ++serial;
    const dup = pasteClipGroup(fresh(), [parent, sound], 14.26, id);
    const newParent = dup.project.clips.find(
      c => c.graphic && c.id !== parent.id
    )!;
    const newSound = dup.project.clips.find(
      c => c.graphicCue?.graphicClipId === newParent.id
    )!;
    expect(dup.ids).toHaveLength(2);
    // Explicitly selecting both preserves their relative offset, like any selected group.
    expect(newParent.start - newSound.start).toBeCloseTo(
      parent.start - sound.start,
      6
    );
    const single = pasteClipGroup(fresh(), [parent], 14.26, id);
    expect(single.ids).toHaveLength(2);
    const oneParent = single.project.clips.find(
      c => c.graphic && c.id !== parent.id
    )!;
    expect(oneParent.start).toBeCloseTo(14.26, 6);
    const oneCue = single.project.clips.find(
      c => c.graphicCue?.graphicClipId === oneParent.id
    )!;
    expect(oneCue.start).toBeCloseTo(13.695937, 6);
    expect(
      at(deleteClipGroup(single.project, [oneParent.id]), sound.id).start
    ).toBe(sound.start);
    const standalone = pasteClipGroup(fresh(), [sound], 15, id);
    expect(
      at(standalone.project, standalone.ids[0]).graphicCue
    ).toBeUndefined();
  });
  it("recovers an exact declared Build event from an accepted receipt; ambiguous or unconstrained media stay independent", () => {
    const bare = { ...sound, graphicCue: undefined };
    const p = fixture(parent, bare, unrelated);
    p.proposedChanges = [
      {
        id: sound.id,
        type: "sound",
        status: "accepted",
        parameters: {
          syncGraphicLabel: "Confirmation cue",
          syncGraphicSourceTime: 0.564063,
        },
      },
    ] as EditProject["proposedChanges"];
    expect(at(bindPlannedGraphicSounds(p), sound.id).graphicCue).toEqual(
      sound.graphicCue
    );
    expect(
      at(
        bindPlannedGraphicSounds({
          ...p,
          clips: [...p.clips, { ...parent, id: "another" }],
        }),
        sound.id
      ).graphicCue
    ).toBeUndefined();
    expect(
      at(bindPlannedGraphicSounds({ ...p, proposedChanges: [] }), sound.id)
        .graphicCue
    ).toBeUndefined();
    const raw = {
      start: sound.start,
      duration: sound.duration,
      graphicCue: sound.graphicCue,
    };
    expect(
      catalogAudioPlacement(findCatalogAudio("zen-achievement"), raw, 17.5)
        ?.graphicCue
    ).toBeUndefined();
    expect(
      catalogAudioPlacement(
        findCatalogAudio("zen-achievement"),
        raw,
        17.5,
        undefined,
        true
      )?.graphicCue
    ).toEqual(sound.graphicCue);
  });
});

describe("retaining the authored edge of a graphic", () => {
  const title = { ...parent, start: 9.85, duration: 3.2, outPoint: 3.2 };
  const exit = {
    ...sound, id: "exit", start: 12.699833, duration: 0.636984, outPoint: 0.636984,
    graphicCue: { graphicClipId: title.id, edge: "end" as const },
  };
  const entry = { ...sound, start: 9.89 };
  const initial = () => fixture(title, exit, entry, unrelated);
  const op = (type: EditOperation["type"]): EditOperation => ({
    id: "action", type, label: "Edit title", status: "proposed", intensity: "balanced",
    start: 11.125, end: 13.05, targetClipIds: [title.id], confidence: 1, reason: "Edit title",
  });
  const split = (p: EditProject) =>
    splitClipGroup(p, [title.id], 11.125, () => "tail").project;

  it("keeps end cues with the last piece through a split, move, reopen, undo, redo and deletion", () => {
    const p = initial();
    const cut = recordChatEdit(p, split(p), "cut", "Split");
    const moved = recordChatEdit(cut, moveClipGroup(cut, ["tail"], "tail", 11.475, 1), "move", "Move");
    const reopened = JSON.parse(JSON.stringify(moved)) as EditProject;
    expect(at(cut, exit.id)).toEqual({ ...exit, graphicCue: { graphicClipId: "tail", edge: "end" } });
    expect(at(reopened, exit.id).start).toBeCloseTo(13.049833, 6);
    expect(at(reopened, entry.id)).toEqual(entry);
    expect(at(reopened, unrelated.id)).toEqual(unrelated);
    const undone = restoreEditorRevision(reopened, 0);
    expect(at(undone, exit.id)).toEqual(exit);
    expect(restoreEditorRevision(undone, 2).clips).toEqual(reopened.clips);
    const firstRemoved = deleteClipGroup(reopened, [title.id]);
    expect(at(firstRemoved, exit.id)).toEqual(at(reopened, exit.id));
    expect(at(firstRemoved, entry.id)).toBeUndefined();
    const lastRemoved = deleteClipGroup(reopened, ["tail"]);
    expect(at(lastRemoved, exit.id)).toBeUndefined();
    expect(at(lastRemoved, entry.id)).toEqual(entry);
  });

  it("updates operation and ripple splits without applying a second time shift", () => {
    const cut = applyEditOperation(initial(), op("split"));
    expect(at(cut, exit.id).graphicCue?.graphicClipId).toBe(title.id + "-action");
    expect(at(cut, exit.id).start).toBe(exit.start);
    const ripple = rippleRemove(initial(), 11, 11.25);
    expect(at(ripple, exit.id).graphicCue?.graphicClipId).toBe(title.id + "-after-11.25");
    expect(at(ripple, exit.id).start).toBeCloseTo(exit.start - 0.25, 6);
    expect(at(ripple, entry.id)).toEqual(entry);
    const shifted = rippleRemove(initial(), 9.7, 10.1);
    expect(at(shifted, exit.id).graphicCue?.graphicClipId).toBe(title.id + "-after-10.1");
    expect(at(shifted, exit.id).start).toBeCloseTo(exit.start - 0.4, 6);
  });

  it("does not retime a separately offset exit sound on split, even when both layers split", () => {
    const offset = { ...exit, start: 10.9 };
    let i = 0;
    const cut = splitClipGroup(fixture(title, offset), [title.id, offset.id], 11.125, () => "split-" + ++i).project;
    const parts = cut.clips.filter(c => c.track === "audio");
    expect(parts.map(c => c.start)).toEqual([10.9, 11.125]);
    expect(parts.map(c => c.graphicCue?.graphicClipId)).toEqual(["split-1", "split-1"]);
    expect(parts[1].inPoint).toBeCloseTo(0.225, 6);
  });

  it("recovers only an unambiguous original accepted edge before splitting old projects", () => {
    const old = fixture(title, { ...exit, graphicCue: undefined });
    old.proposedChanges = [{ ...op("sound"), id: exit.id, status: "accepted",
      parameters: { syncGraphicLabel: title.label, syncGraphicSourceTime: 0.350167 } }];
    expect(at(split(old), exit.id).graphicCue).toEqual({ graphicClipId: "tail", edge: "end" });
    const overlap = { ...old, clips: [...old.clips, { ...title, id: "other" }] };
    expect(at(split(overlap), exit.id).graphicCue).toBeUndefined();
    expect(at(old, exit.id).graphicCue).toBeUndefined();
  });

  it("retimes an end cue once on speed change and removes only dependent sounds on operation delete", () => {
    const paced = applyEditOperation(initial(), { ...op("pacing"), parameters: { speed: 2 } });
    expect(at(paced, exit.id).start).toBeCloseTo(exit.start - 1.6, 6);
    expect(at(paced, entry.id)).toEqual(entry);
    expect(at(paced, unrelated.id)).toEqual(unrelated);
    expect(applyEditOperation(initial(), op("delete")).clips).toEqual([unrelated]);
    const unrelatedRemoval = applyEditOperation(initial(), { ...op("delete"), targetClipIds: [unrelated.id] });
    expect(at(unrelatedRemoval, exit.id)).toEqual(exit);
  });

  it("leaves a locked entrance alone and blocks changing ownership or timing of a locked exit", () => {
    const frozen = fixture(title, { ...exit, locked: true });
    expect(() => split(frozen)).toThrow(/Unlock/);
    expect(() => applyEditOperation(frozen, op("delete"))).toThrow(/Unlock/);
    expect(() => applyEditOperation(frozen, { ...op("pacing"), parameters: { speed: 2 } })).toThrow(/Unlock/);
    const untouched = { ...entry, locked: true };
    expect(at(split(fixture(title, untouched)), entry.id)).toEqual(untouched);
  });
});

it("keeps an older accepted end offset when pacing moves the anchor outside its previous interval", () => {
  const cue = { ...sound, graphicCue: undefined, start: 13.695937 };
  const doc = fixture(parent, cue, unrelated);
  const pace: EditOperation = {
    id: "speed", type: "pacing", start: parent.start, end: parent.start + parent.duration,
    label: "Faster", confidence: 1, status: "proposed", intensity: "balanced",
    reason: "Shorten title", targetClipIds: [parent.id], parameters: { speed: 2 },
  };
  doc.proposedChanges = [{ ...pace, type: "sound", id: cue.id, status: "accepted",
    parameters: { syncGraphicLabel: parent.label, syncGraphicSourceTime: 0.564063 } }];
  const changed = applyEditOperation(doc, pace);
  expect(at(changed, cue.id).start).toBeCloseTo(cue.start - 1.6, 6);
  expect(at(changed, cue.id).graphicCue).toEqual({ edge: "end", graphicClipId: parent.id });
  expect(at(changed, unrelated.id)).toEqual(unrelated);
  expect(at(doc, cue.id)).toEqual(cue);
});
