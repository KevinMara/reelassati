import { describe, expect, it } from "vitest";
import type {
  EditorChatAction,
  EditorChatResponse,
} from "@contracts/editor-chat";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { normalizeGraphic } from "@contracts/motion-graphics";
import type { EditOperation, EditProject } from "@contracts/workspace";
import { applyChatAction } from "./editor-chat-execution";
import { applyChatCompletion } from "./editor-chat-safety";
import { projectChatRippleEdit } from "./editor-chat-ripple";

type Edit = Extract<EditorChatAction, { kind: "edit" }>;
function step(
  id: string,
  type: EditOperation["type"],
  start: number,
  end: number,
  parameters?: EditOperation["parameters"]
): Edit {
  return {
    id,
    kind: "edit",
    label: id,
    reason: id,
    requestExcerpt: id,
    scope: "requested",
    credits: 0,
    dependsOn: [],
    status: "pending",
    operation: {
      id: `op-${id}`,
      type,
      label: id,
      reason: id,
      targetClipIds: type === "graphic" ? [] : ["workshop"],
      start,
      end,
      confidence: 1,
      intensity: "light",
      status: "proposed",
      parameters,
    },
  };
}
function fixture(steps: Edit[], legacy = false): EditProject {
  const date = "2026-12-08T11:00:00.000Z";
  const plan: EditorChatResponse = {
    assistant: "Reel",
    requestId: "plan",
    projectId: "workshop-project",
    projectUpdatedAt: date,
    message: "Keep both takes.",
    planCredits: 5,
    totalCredits: 5,
    maxCredits: 5,
    budgetExceeded: false,
    actions: steps,
    blockedReasons: [],
    ...(legacy ? {} : { editTimeBasis: "original-timeline" }),
  };
  return {
    id: plan.projectId,
    duration: 16.5,
    playhead: 0,
    aspectRatio: "9:16",
    updatedAt: date,
    clips: [
      {
        id: "workshop",
        assetId: "source",
        track: "video",
        start: 0,
        duration: 16.5,
        inPoint: 0,
        outPoint: 16.5,
      },
    ],
    transcript: [],
    proposedChanges: [],
    revisions: [],
    editorChat: {
      messages: [
        {
          id: "reply",
          role: "assistant",
          createdAt: date,
          text: plan.message,
          plan,
        },
      ],
    },
  } as unknown as EditProject;
}
function complete(current: EditProject, action: Edit) {
  return applyChatCompletion(current, "reply", action.id, {
    detail: "Timeline updated",
    timelineMutation: true,
    transform: p => applyChatAction(p, action, []),
  });
}
const restart = step("restart", "silence", 6.177, 10.74);
describe("successive local chat adjustments", () => {
  const target = "clip-be45ce85-ca2f-4b47-9084-388da8a433df";
  const opening = step("grade-opening", "style", 0, 3, {
    exposure: 0.55,
    temperature: 0.4,
    tint: -0.05,
    highlights: -0.1,
    shadows: 0.3,
    brightness: 0.05,
    contrast: 1.02,
    saturation: 1.05,
  });
  const ending = step("grade-ending", "style", 3, 6, {
    exposure: -0.05,
    temperature: 0.15,
    highlights: -0.5,
    shadows: 0.4,
    whites: -0.3,
    blacks: 0.2,
    contrast: 0.9,
    saturation: 1.02,
  });
  opening.operation = {
    ...opening.operation,
    id: "ec486009-fb5a-44bd-b63b-3e41c5b73fec",
    targetClipIds: [target],
  };
  ending.operation = {
    ...ending.operation,
    id: "5dd4889b-b47c-4d3c-9f68-ae6d10ef42b8",
    targetClipIds: [target],
  };
  const child = `${target}-${opening.operation.id}-after`;
  function before(steps = [opening, ending]) {
    const source = fixture(steps);
    source.duration = 6;
    source.clips[0] = {
      ...source.clips[0],
      id: target,
      duration: 6,
      outPoint: 6,
    };
    source.clips.push({ ...source.clips[0], id: target + "-copy", lane: 2 });
    return source;
  }
  it("reopens the first saved grade and applies the second on the exact new piece", () => {
    const source = before(),
      first = complete(source, opening);
    const result = complete(JSON.parse(JSON.stringify(first)), ending);
    expect(result.clips.find(c => c.id === target)).toMatchObject({
      start: 0,
      duration: 3,
      ...opening.operation.parameters,
    });
    expect(result.clips.find(c => c.id === child)).toMatchObject({
      start: 3,
      duration: 3,
      ...ending.operation.parameters,
    });
    expect(result.clips.find(c => c.id === target + "-copy")).toEqual(
      source.clips[1]
    );
    expect(
      result.proposedChanges.find(c => c.id === ending.operation.id)
    ).toMatchObject({ status: "accepted", targetClipIds: [child] });
  });
  it("does not apply across a touching boundary, to a locked descendant, or to an unrelated plan", () => {
    const first = complete(before(), opening);
    const locked = {
      ...first,
      clips: first.clips.map(c =>
        c.id === child ? { ...c, locked: true } : c
      ),
    };
    expect(() => complete(locked, ending)).toThrow(/unlocked/);
    const withoutHistory = { ...first, revisions: [] };
    expect(() => complete(withoutHistory, ending)).toThrow(/No changes made/);
    const unrelated = { ...first, editorChat: undefined };
    expect(() => applyChatAction(unrelated, ending, [])).toThrow(
      /No changes made/
    );
    expect(
      first.proposedChanges.some(
        c => c.id === ending.operation.id && c.status === "accepted"
      )
    ).toBe(false);
  });
  it("applies audio only to the overlapping descendant of an explicit split", () => {
    const split = step("divider", "split", 3, 3);
    const audio = step("level", "audio", 3, 6, { volume: 0.4 });
    for (const action of [split, audio])
      action.operation.targetClipIds = [target];
    const source = before([split, audio]);
    const result = complete(complete(source, split), audio);
    expect(result.clips.find(c => c.id === target)?.volume).toBeUndefined();
    expect(
      result.clips.find(c => c.id === target + "-" + split.operation.id)
    ).toMatchObject({ start: 3, duration: 3, volume: 0.4 });
    expect(result.clips.find(c => c.id === target + "-copy")).toEqual(
      source.clips[1]
    );
  });
  it("rejects repeating an identical effective grade instead of recording a completed action", () => {
    const repeated = step("same", "style", 0, 3, opening.operation.parameters);
    repeated.operation.targetClipIds = [target];
    const first = complete(before([opening, repeated]), opening);
    expect(() => complete(first, repeated)).toThrow(/No changes made/);
    expect(
      first.proposedChanges.some(
        c => c.id === repeated.operation.id && c.status === "accepted"
      )
    ).toBe(false);
  });
});

const tail = step("tail", "silence", 15.61, 16.5);
const first = step("first", "graphic", 0.2, 4.2, {
  graphic: normalizeGraphic({
    kind: "text",
    text: "First take",
    secondaryText: "Friday · 4 PM",
    native: { id: "motion-0155c7d14f4e" },
  }),
});
const confirm = step("confirmed", "graphic", 10.9, 14.9, {
  graphic: normalizeGraphic({
    kind: "text",
    text: "Confirmed",
    secondaryText: "Tuesday · 10 AM",
    native: { id: "motion-8fe360f467f8" },
  }),
});
describe("Edit chat original-timeline projection", () => {
  it("applies two cuts and two distinct editable source designs in plan order, including after reopening", () => {
    const steps = [restart, tail, first, confirm];
    let p = complete(fixture(steps), restart);
    p = {
      ...p,
      editorChat: normalizeEditorChatState(
        JSON.parse(JSON.stringify(p.editorChat))
      ),
    };
    for (const action of steps.slice(1)) p = complete(p, action);
    expect(p.duration).toBeCloseTo(11.047);
    expect(
      p.clips.filter(c => c.track === "video").map(c => [c.inPoint, c.outPoint])
    ).toEqual([
      [0, 6.177],
      [10.74, 15.61],
    ]);
    expect(
      p.clips
        .filter(c => c.graphic)
        .map(c => [
          c.graphic!.text,
          c.graphic!.native?.id,
          Number(c.start.toFixed(3)),
        ])
    ).toEqual([
      ["First take", "motion-0155c7d14f4e", 0.2],
      ["Confirmed", "motion-8fe360f467f8", 6.337],
    ]);
    const terminal = p.proposedChanges.find(o => o.id === tail.operation.id)!;
    expect(terminal.start).toBeCloseTo(11.047);
    expect(terminal.targetClipIds).toEqual(["workshop-after-10.74"]);
    expect(p.editorChat?.messages[0].plan?.actions.map(a => a.status)).toEqual(
      Array(4).fill("completed")
    );
    expect(complete(p, confirm)).toBe(p);
  });
  it("recovers both impossible legacy intervals and keeps a trim on the exact retained source occurrence", () => {
    const trim = step("trim", "trim", 10.74, 15.61, { sourceIn: 10.74 });
    const invalid = step("invalid", "trim", 10.74, 15.61, { sourceIn: 6.18 });
    const p = complete(
      fixture([restart, tail, first, confirm, trim, invalid], true),
      restart
    );
    expect(projectChatRippleEdit(p, tail).start).toBeCloseTo(11.047);
    expect(projectChatRippleEdit(p, confirm).start).toBeCloseTo(6.337);
    const duplicate = { ...p.clips[1], id: "another-library-occurrence" };
    const withDuplicate = { ...p, clips: [...p.clips, duplicate] };
    expect(projectChatRippleEdit(withDuplicate, trim).targetClipIds).toEqual([
      "workshop-after-10.74",
    ]);
    expect(() => projectChatRippleEdit(withDuplicate, invalid)).toThrow(
      /restore source material/
    );
  });
  it("ignores unexecuted cuts, preserves executable legacy clock values, and rejects removed ranges", () => {
    const absent = step("removed", "graphic", 7, 9, first.operation.parameters);
    const older = step("older", "graphic", 8, 10, first.operation.parameters);
    const steps = [restart, tail, confirm, absent, older];
    let p = fixture(steps);
    expect(projectChatRippleEdit(p, confirm)).toBe(confirm.operation);
    p = complete(p, restart);
    expect(projectChatRippleEdit(p, confirm).end).toBeCloseTo(10.337);
    expect(() => projectChatRippleEdit(p, absent)).toThrow(/removed/);
    expect(
      projectChatRippleEdit(complete(fixture(steps, true), restart), older)
    ).toBe(older.operation);
  });
});
