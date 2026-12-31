import { describe, expect, it } from "vitest";
import type { Asset, EditOperation, EditProject, TimelineClip } from "@contracts/workspace";
import { editApprovalKey } from "@contracts/workspace";
import { applyEditOperation } from "@contracts/edit-timeline";
import { normalizeVisual } from "@contracts/clip-visual";
import {
  blueprintDesign, captureEditBlueprint, normalizeEditBlueprint, projectFromEditBlueprint,
} from "@contracts/edit-template-blueprint";
import { buildRenderPlan } from "./render-plan";

const source: TimelineClip = {
  id: "camera", assetId: "raw", track: "video", lane: 1, locked: false, color: "blue",
  label: "Recorded voice", volume: 0.8, inPoint: 0.1, outPoint: 9.7, start: 0, duration: 12, speed: 0.8,
};
const assets = ["raw", "voice"].map(id => ({
  id, kind: id === "raw" ? "video" : "audio", name: id, status: "ready",
})) as Asset[];
function project(...clips: TimelineClip[]) {
  return {
    duration: 12, frameRate: 30, aspectRatio: "1:1", clips,
    proposedChanges: [], revisions: [], transcript: [],
  } as unknown as EditProject;
}
function grade(p: EditProject, patch: Partial<EditOperation> = {}) {
  const op: EditOperation = {
    id: "grade", type: "style", label: "Local grade", reason: "Lift the correction", status: "proposed",
    start: 7, end: 10, parameters: { brightness: 0.06 }, confidence: 1, intensity: "light",
    targetClipIds: ["camera"], ...patch,
  };
  return applyEditOperation({ ...p, proposedChanges: [...p.proposedChanges, op] }, op);
}
function graph(p: EditProject, audio = ["raw", "voice"]) {
  const { args } = buildRenderPlan(p, assets, new Set(audio));
  const lines = args[args.indexOf("-filter_complex") + 1].split(";");
  return {
    sound: lines.filter(line => /\[a\d+\]$/.test(line)),
    picture: lines.filter(line => /\[v\d+\]$/.test(line)),
  };
}

describe("source sound through an accepted numeric grade", () => {
  it.each([[7, 10], [0, 7], [7, 12], [8.17, 8.6]])(
    "uses one continuous source for a visual edit at %s–%s without changing picture boundaries",
    (start, end) => {
      const p = project({
        ...source, fadeIn: 0.05, fadeOut: 0.2, visual: normalizeVisual({ mask: "circle" }),
        audioMix: { pan: -0.2, gainKeys: [{ at: 1, gain: 0.8 }, { at: 9, gain: 0.6 }] },
      });
      const edited = grade(p, { start, end });
      const copy = structuredClone(edited);
      expect(graph(edited).sound).toEqual(graph(p).sound);
      expect(graph(edited).picture).toHaveLength(edited.clips.length);
      expect(edited).toEqual(copy);
    }
  );

  it("preserves the original sound after a second grade inside the first", () => {
    const p = project(source);
    const edited = grade(grade(p), { id: "detail", start: 7.2, end: 8.1, parameters: { tint: -0.05 } });
    expect(edited.clips).toHaveLength(5);
    expect(graph(edited).sound).toEqual(graph(p).sound);
  });

  it("keeps a separately recorded linked voice in sync, with its own gain and pan", () => {
    const p = project(
      { ...source, linkId: "pair", muted: true },
      { ...source, id: "voice", assetId: "voice", track: "audio", linkId: "pair",
        volume: 0.6, audioMix: { pan: 0.1, gainKeys: [] } }
    );
    const edited = grade(p, { targetClipIds: ["camera", "voice"] });
    const output = graph(edited).sound;
    expect(output).toHaveLength(1);
    expect(output[0].replace(/^\[\d+:a\]/, "").replace(/\[a\d+\]$/, ""))
      .toBe(graph(p).sound[0].replace(/^\[\d+:a\]/, "").replace(/\[a\d+\]$/, ""));
    expect(edited.clips).toHaveLength(6);
  });

  it.each([
    ["manual split", { id: "manual" }], ["locked footage", { locked: true }],
    ["actual source cut", { inPoint: 5.71, outPoint: 8.11 }], ["moved boundary", { start: 7.01 }],
    ["speed", { speed: 0.82 }], ["gain", { volume: 0.5 }], ["muted", { muted: true }],
    ["mix", { audioMix: { pan: 0.25, gainKeys: [] } }], ["lane", { lane: 2 }],
    ["interior fade", { fadeIn: 0.04 }], ["transition handle", { transitionHandle: true }],
  ] as const)("respects a subsequent %s", (_, patch) => {
    const edited = grade(project(source));
    Object.assign(edited.clips[1], patch);
    expect(graph(edited).sound).toHaveLength("muted" in patch ? 2 : 3);
  });

  it("does not join an ordinary cut, an unsigned coincidence or a transition", () => {
    const edited = grade(project(source));
    expect(graph({ ...edited, proposedChanges: [] }).sound).toHaveLength(3);
    const [op] = edited.proposedChanges;
    expect(graph({ ...edited, proposedChanges: [{ ...op, status: "proposed" }] }).sound).toHaveLength(3);
    expect(graph({ ...edited, undoneAutoEditKeys: [editApprovalKey(op)] }).sound).toHaveLength(3);
    const transition = { ...source, id: "handle", muted: true, shotTransition: {
      incomingId: source.id, outgoingId: "other",
      incomingEntrance: normalizeVisual().entrance, outgoingExit: normalizeVisual().exit,
    }};
    expect(graph({ ...edited, clips: [...edited.clips, transition] }).sound).toHaveLength(3);
    const ordinary = grade(project(source), { parameters: { brightness: 0.06, fadeIn: 0.1 } });
    expect(graph(ordinary).sound).toHaveLength(3);
  });

  it("falls back to separate audio for a partial or stale saved approval", () => {
    const edited = grade(project(source));
    const [op] = edited.proposedChanges;
    expect(graph({ ...edited, proposedChanges: [null] as unknown as EditOperation[] }).sound).toHaveLength(3);
    for (const patch of [{ targetClipIds: undefined }, { id: "" }, { end: 9.9 }, { start: 7.1 }]) {
      const proposedChanges = [{ ...op, ...patch } as EditOperation];
      expect(graph({ ...edited, proposedChanges }).sound).toHaveLength(3);
    }
  });
});

describe("saved Style sound through a visual grade", () => {
  const restore = (edit: EditProject) =>
    projectFromEditBlueprint(captureEditBlueprint(edit), "saved", "Saved look");

  it("keeps sound through the worker's immutable archive without carrying approvals, prompts or history", () => {
    const original = project(source);
    const edited = grade(grade(original), {
      id: "detail", start: 7.2, end: 8.1, parameters: { tint: -0.05 },
    });
    const archive = captureEditBlueprint(edited);
    const saved = restore(edited);
    expect(saved.proposedChanges).toEqual([]);
    expect(saved.revisions).toEqual([]);
    expect(JSON.stringify(archive)).not.toContain("Lift the correction");
    expect(graph(saved)).toEqual(graph(edited));
    expect(graph(saved).sound).toEqual(graph(original).sound);
    expect(captureEditBlueprint(saved)).toEqual(archive);
    expect(archive.gradeAudioSplits).toEqual([
      { id: "grade", start: 7, end: 10, targetClipIds: ["camera"] },
      { id: "detail", start: 7.2, end: 8.1, targetClipIds: ["camera"] },
    ]);
    expect(JSON.stringify(blueprintDesign(archive))).not.toContain("gradeAudioSplits");
  });

  it("carries only the linked recorded voice's continuous audio through a picture grade", () => {
    const edited = grade(project(
      { ...source, linkId: "pair", muted: true },
      { ...source, id: "voice", assetId: "voice", track: "audio", linkId: "pair",
        volume: 0.6, audioMix: { pan: 0.1, gainKeys: [] } }
    ), { targetClipIds: ["camera", "voice"] });
    expect(graph(restore(edited))).toEqual(graph(edited));
    expect(graph(restore(edited)).sound).toHaveLength(1);
  });

  it("leaves legacy, unapproved and undone cuts alone even if their names match", () => {
    const edited = grade(project(source));
    const legacy = captureEditBlueprint({ ...edited, proposedChanges: [] });
    expect(legacy).not.toHaveProperty("gradeAudioSplits");
    expect(normalizeEditBlueprint(legacy)).toEqual(legacy);
    expect(graph(projectFromEditBlueprint(legacy, "old", "Old")).sound).toHaveLength(3);
    const undone = { ...edited, undoneAutoEditKeys: [editApprovalKey(edited.proposedChanges[0])] };
    expect(captureEditBlueprint(undone)).toEqual(legacy);
    expect(graph(restore(undone)).sound).toHaveLength(3);
  });

  it("keeps an altered sequence, source, mix, transition or ambiguous clip identity separate", () => {
    const saved = restore(grade(project(source)));
    const [before, middle, after] = saved.clips;
    const transition = { ...source, id: "handle", muted: true, shotTransition: {
      incomingId: source.id, outgoingId: "other",
      incomingEntrance: normalizeVisual().entrance, outgoingExit: normalizeVisual().exit,
    }};
    for (const clips of [
      [after, middle, before],
      [before, { ...middle, assetId: "voice" }, after],
      [before, { ...middle, audioMix: { pan: 0.3, gainKeys: [] } }, after],
      [before, middle, after, transition],
      [before, middle, after, { ...middle, muted: true }],
      [before, middle, { ...after, linkId: "absent" }],
    ]) {
      expect(graph({ ...saved, clips }).sound).toHaveLength(3);
    }
  });

  it("filters extra information, rejects stale markers and still checks actual audio and timing", () => {
    const edited = grade(project(source));
    const archive = captureEditBlueprint(edited);
    const marker = { id: "grade", start: 7, end: 10, targetClipIds: ["camera"] };
    const filtered = normalizeEditBlueprint({
      ...archive,
      gradeAudioSplits: [null, {}, { ...marker, targetClipIds: ["other"] }, { ...marker, reason: "private" }],
    });
    expect(filtered?.gradeAudioSplits).toEqual([marker]);
    const saved = restore(edited);
    for (const patch of [{ start: 7.1 }, { id: "other" }, { end: 9.9 }]) {
      expect(graph({ ...saved, gradeAudioSplits: [{ ...marker, ...patch }] }).sound).toHaveLength(3);
    }
    for (const patch of [{ start: 7.1 }, { volume: 0.4 }, { fadeOut: 0.1 }, { locked: true }]) {
      const changed = structuredClone(saved);
      Object.assign(changed.clips[1], patch);
      expect(graph(restore(changed)).sound).toHaveLength(3);
    }
  });
});
