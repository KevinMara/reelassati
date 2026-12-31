import { describe, expect, it } from "vitest";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { insertChatAsset } from "./editor-chat-execution";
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
