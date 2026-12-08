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
