import { describe, it, expect } from "vitest";
import type {
  Asset,
  EditProject,
  TimelineClip,
  WorkspaceDocument,
} from "@contracts/workspace";
import { exactCommand, literalCommand } from "@contracts/literal-command";
import { normalizeGraphic } from "@contracts/motion-graphics";
import {
  literalBinding,
  literalTarget,
  type LocalLiteral,
} from "./local-literal-edit";
import { localEditorChange } from "./local-mute-edit";
import { restoreEditorRevision } from "./editor-history";

const base: TimelineClip = {
  id: "voice",
  track: "audio",
  lane: 1,
  locked: false,
  assetId: "a",
  start: 0,
  duration: 20,
  inPoint: 1,
  outPoint: 21,
  color: "#1a1a1a",
  label: "Music",
  volume: 90,
  fadeIn: 0.9,
  fadeOut: 1.5,
  audioMix: { pan: -0.1, gainKeys: [{ at: 4, gain: 0.5 }] },
};
const heading: TimelineClip = {
  ...base,
  id: "heading",
  track: "overlay",
  assetId: undefined,
  graphic: normalizeGraphic({
    kind: "text",
    text: "Yesterday",
    secondaryText: "Episode 1",
    x: 25,
    y: 10,
    animation: "fade",
    rotation: 12,
    background: "#334455",
  })!,
};
const assets = [{ id: "a", kind: "audio", status: "ready" }] as Asset[];
const original = {
  id: "project",
  duration: 20,
  frameRate: 30,
  aspectRatio: "9:16",
  clips: [base, heading],
  proposedChanges: [],
  revisions: [],
  transcript: [
    { id: "before", start: 0, end: 3, text: "Before" },
    { id: "after", start: 5, end: 6, text: "After" },
  ],
  transcriptProvenance: { status: "verified" },
} as unknown as EditProject;
const workspace = {
  projects: [original],
  assets,
} as unknown as WorkspaceDocument;
const gain = {
  prompt: "Set only the selected clip’s volume to 53.75%",
  selectedClipIds: ["voice"],
};
const line = {
  prompt: 'Add only the caption "Caffè. €1,50! 🐝"',
  range: { start: 3, end: 5 },
};
const label = {
  prompt: "Cambia solo il titolo selezionato in «Oggi a Zürich»",
  selectedClipIds: ["heading"],
};
const intent = (brief: typeof gain | typeof line) => {
  const proposal = literalTarget(original, assets, brief);
  if (!proposal?.edit) throw new Error("Expected an exact local edit.");
  return proposal.edit;
};
describe("free literal edits", () => {
  it.each([
    "Set only the selected clip volume by 10%",
    "Don't set the selected clip volume to 18%",
    "Could you set the selected clip volume to 50%?",
    "Set the selected clip volume to 50% and delete the picture.",
    "Set the selected clip volume to -5 dB",
    "Set every clip volume to 25%",
    "Change the selected title to be simpler",
    "Cambia solo il titolo selezionato in “Dopo” e taglia la fine",
    'Add the caption "STOP". Then delete a word.',
    'Add the caption "x"\nand run a plan',
    'Summarize: Add only the caption "Watch closely"',
    '"Set the selected clip volume to 50%"',
  ])("leaves ambiguous instructions alone %s", prompt =>
    expect(literalCommand(prompt)).toBeUndefined()
  );
  it("preserves complete requests with style references, plan-only and tasks for review", () => {
    for (const add of [
      { executionMode: "plan" as const },
      { references: [{ assetId: "mood" }] },
      { task: "story-sections" as const },
    ])
      expect(exactCommand({ ...gain, ...add })).toBeUndefined();
  });
  it("matches the amount and language without reinterpreting copy as a command", () => {
    expect(intent(gain)).toEqual({
      kind: "volume",
      id: "voice",
      volume: 0.5375,
    });
    expect(
      literalCommand("Imposta il volume della clip selezionata al 75,5%")
    ).toEqual({ kind: "volume", volume: 0.755 });
    expect(
      literalCommand('Aggiungi il sottotitolo "Fermo." da 3,04 a 5 secondi')
    ).toEqual({
      kind: "caption",
      range: { start: 3.04, end: 5 },
      text: "Fermo.",
    });
    expect(
      literalCommand(
        'Change the selected title to "Mute only the selected sound."'
      )
    ).toEqual({ kind: "label", text: "Mute only the selected sound." });
  });
  it("blocks a wrong, locked, conflicting, stale, partial or out-of-range target", () => {
    for (const brief of [
      { ...gain, selectedClipIds: [] },
      { ...gain, selectedClipIds: ["voice", "heading"] },
      { ...gain, selectedClipIds: ["heading"] },
      { ...gain, range: line.range },
      { ...gain, prompt: "Set the selected clip volume to 201%" },
      { ...line, range: undefined },
      { ...line, range: { start: 3, end: 5.01 } },
      { ...line, prompt: 'Add the caption "Hi" from 3 to 4 seconds' },
      { ...line, range: { start: 3, end: 3.01 } },
      { ...line, ranges: [line.range] },
      { ...line, selectedClipIds: ["voice"] },
      { ...label, selectedClipIds: ["voice"] },
    ])
      expect(literalTarget(original, assets, brief)?.problem).toBeTruthy();
    for (const patch of [
      { muted: true },
      { hidden: true },
      { locked: true },
      { linkId: "x" },
      { groupId: "x" },
      { assetId: "gone" },
    ])
      expect(
        literalTarget(
          { ...original, clips: [{ ...base, ...patch }] },
          assets,
          gain
        )?.problem
      ).toBeTruthy();
    expect(literalTarget(original, [], gain)?.problem).toBeTruthy();
  });
  it("changes a mirrored timeline label and keeps a custom label independent", () => {
    const literal = intent(label);
    for (const [before, after] of [
      ["Yesterday", "Oggi a Zürich"],
      ["Intro", "Intro"],
    ]) {
      const current = { ...original, clips: [{ ...heading, label: before }] };
      const tx = localEditorChange({
        original: current,
        id: "test",
        prompt: label.prompt,
        summary: "Title",
        literal,
        chat: label,
      });
      expect(
        tx.update({ ...workspace, projects: [current] }).projects[0].clips[0]
          .label
      ).toBe(after);
    }
  });
  it("binds a queued level to the intended source and gain while ignoring unrelated changes", async () => {
    const read = (project: EditProject) =>
      literalBinding(project, intent(gain));
    const key = await read(original);
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(await read({ ...original, clips: [base] })).toBe(key);
    for (const patch of [
      { volume: 1.5 },
      { assetId: "replacement" },
      { inPoint: 2 },
      { speed: 0.8 },
    ])
      expect(
        await read({ ...original, clips: [{ ...base, ...patch }] })
      ).not.toBe(key);
  });
  it.each([gain, label, line])(
    "persists one undoable change and restores a failed save for $prompt",
    brief => {
      const edit = intent(brief);
      const tx = localEditorChange({
        original,
        id: "s",
        prompt: brief.prompt,
        summary: "Direct",
        literal: edit,
        chat: brief,
      });
      const result = tx.update(workspace);
      const p = result.projects[0];
      const expected =
        edit.kind === "volume"
          ? [{ ...base, volume: 0.5375 }, heading]
          : edit.kind === "label"
            ? [
                base,
                {
                  ...heading,
                  graphic: { ...heading.graphic, text: "Oggi a Zürich" },
                },
              ]
            : original.clips;
      expect(p.clips).toEqual(expected);
      if (edit.kind === "caption") {
        expect(p.transcript).toEqual([
          original.transcript[0],
          { id: "reel-caption-s", start: 3, end: 5, text: "Caffè. €1,50! 🐝" },
          original.transcript[1],
        ]);
        expect(p.transcriptProvenance).toBeUndefined();
      } else {
        expect(p.transcript).toEqual(original.transcript);
        expect(p.transcriptProvenance).toEqual(original.transcriptProvenance);
      }
      expect(p.editorChat!.messages.at(-1)).toMatchObject({
        status: "completed",
        usedCredits: 0,
        creditReceipts: [],
        creditReceiptsComplete: true,
      });
      const reopened = JSON.parse(JSON.stringify(p));
      const undone = restoreEditorRevision(reopened, 0);
      expect(undone.clips).toEqual(original.clips);
      expect(undone.transcript).toEqual(original.transcript);
      const redone = restoreEditorRevision(undone, 1);
      expect(redone.clips).toEqual(p.clips);
      expect(redone.transcript).toEqual(p.transcript);
      expect(tx.undoRejected(result).projects).toEqual(workspace.projects);
      const later = tx.undoRejected({
        ...result,
        projects: [{ ...p, title: "New title" }],
      }).projects[0];
      expect(later).toMatchObject({
        title: "New title",
        clips: original.clips,
        transcript: original.transcript,
        transcriptProvenance: original.transcriptProvenance,
      });
      expect(() => tx.update(result)).toThrow();
      const forged: LocalLiteral =
        edit.kind === "volume"
          ? { ...edit, volume: 0.01 }
          : { ...edit, text: "Other" };
      expect(() =>
        localEditorChange({
          original,
          id: "x",
          prompt: brief.prompt,
          summary: "Fake",
          literal: forged,
          chat: brief,
        }).update(workspace)
      ).toThrow();
    }
  );
});
