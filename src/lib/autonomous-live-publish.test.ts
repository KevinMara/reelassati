import { describe, expect, it, vi } from "vitest";
import type {
  EditOperation,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";
import { acceptedChangesForBrief } from "@contracts/workspace";
import { publishAutonomousSteps } from "./autonomous-live-publish";
import { appendEditorRevisions, currentRevisionIndex, restoreEditorRevision } from "./editor-history";

const original = () =>
  ({
    id: "project",
    duration: 10,
    clips: [
      {
        id: "clip",
        start: 0,
        duration: 10,
        inPoint: 0,
        outPoint: 10,
        track: "video",
      },
    ],
    transcript: [],
    proposedChanges: [],
    revisions: [],
    playhead: 0,
    captionStyle: "classic",
    aspectRatio: "9:16",
    frameRate: 30,
  }) as unknown as EditProject;
describe("live publishing of a reviewed auto-edit", () => {
  const accepted = (id: string) => ({
    id, status: "accepted", reviewedAt: "2026-09-10T00:00:00Z",
    provenance: { recordId: "origin-" + id },
  } as EditOperation);
  const reopened = (project: EditProject): EditProject => JSON.parse(JSON.stringify(project));
  async function publish(before: EditProject, additions: EditOperation[]) {
    let workspace = { projects: [before] } as WorkspaceDocument;
    const saved: EditProject[] = [];
    await publishAutonomousSteps({
      original: before,
      steps: additions.map((change, i) => ({
        label: change.id,
        project: {
          ...before,
          clips: before.clips.map(c => ({ ...c, exposure: i + .1 })),
          proposedChanges: [...before.proposedChanges, ...additions.slice(0, i + 1)],
        },
      })),
      update: async fn => {
        workspace = fn(workspace);
        saved.push(reopened(workspace.projects[0]));
        return workspace;
      },
      checkpoint: vi.fn(),
      onStep: vi.fn(),
    });
    return saved;
  }

  it("keeps a concurrent speech registration through a grade, Undo and Redo", async () => {
    const before = original();
    before.transcript = [{ id: "cue", start: 1, end: 2, text: "Hello" }];
    before.sourceSpeech = [];
    const latest = reopened(before);
    latest.transcriptProvenance = { recordId: "new" } as EditProject["transcriptProvenance"];
    latest.sourceSpeech = [{ assetId: "source", segments: latest.transcript, provenance: latest.transcriptProvenance }];
    let workspace = { projects: [latest] } as WorkspaceDocument;
    await publishAutonomousSteps({
      original: before, gradeOnly: true,
      steps: [{ label: "Color", project: {
        ...before, proposedChanges: [accepted("grade")],
        clips: before.clips.map(c => ({ ...c, exposure: .2 })),
      } }],
      update: async fn => (workspace = fn(workspace)), checkpoint: vi.fn(), onStep: vi.fn(),
    });
    const applied = reopened(workspace.projects[0]);
    const undo = restoreEditorRevision(applied, 0), redo = restoreEditorRevision(undo, 1);
    for (const project of [applied, undo, redo]) {
      expect(project.sourceSpeech).toEqual(latest.sourceSpeech);
      expect(project.transcriptProvenance).toEqual(latest.transcriptProvenance);
    }
    expect(acceptedChangesForBrief(undo)).toHaveLength(0);
    expect(acceptedChangesForBrief(redo)).toHaveLength(1);
  });

  it("undoes all saved steps in the current brief while keeping approvals and their origin", async () => {
    const before = original();
    before.proposedChanges = [accepted("prior")];
    const operations = [accepted("camera"), accepted("grade")];
    const saved = await publish(before, operations);
    for (const [i, step] of saved.entries()) {
      // The server may reconcile origin after a step. Keep that exact record.
      step.proposedChanges[1].provenance!.recordId = "reconciled";
      const approvals = structuredClone(step.proposedChanges);
      const history = structuredClone(step.revisions);
      const undo = restoreEditorRevision(step, 0);
      expect(acceptedChangesForBrief(undo)).toEqual(before.proposedChanges);
      expect(undo.proposedChanges).toEqual(approvals);
      expect(undo.revisions).toEqual(history);
      expect(JSON.stringify(undo.revisions)).not.toContain("recordId");
      const redo = restoreEditorRevision(reopened(undo), 1);
      expect(acceptedChangesForBrief(redo)).toEqual(approvals);
      expect(redo.clips).toEqual(step.clips);
      expect(redo.revisions).toEqual(history);
      expect(redo.proposedChanges).toHaveLength(i + 2);
    }
  });

  it("leaves later chat, pending review and independent approvals alone when branching", async () => {
    const [saved] = await publish(original(), [accepted("auto")]);
    const pending = { id: "review", status: "proposed" } as EditOperation;
    const later = accepted("chat");
    saved.proposedChanges.push(pending, later);
    saved.editorChat = { messages: [], actions: [] } as unknown as EditProject["editorChat"];
    const undo = restoreEditorRevision(saved, 0);
    expect(undo.editorChat).toBe(saved.editorChat);
    expect(undo.proposedChanges).toBe(saved.proposedChanges);
    expect(acceptedChangesForBrief(undo)).toEqual([later]);
    expect(undo.proposedChanges).toContain(pending);
    const branch = {
      ...undo,
      ...appendEditorRevisions(undo, [{ ...undo.revisions[0], id: "manual" }], undo.revisions[0]),
    };
    expect(acceptedChangesForBrief(reopened(branch))).toEqual([later]);
    const [next] = await publish(reopened(branch), [accepted("new")]);
    expect(acceptedChangesForBrief(next).map(op => op.id)).toEqual(["chat", "new"]);
    expect(acceptedChangesForBrief(restoreEditorRevision(next, 0))).toEqual([later]);
    const reviewed = { ...accepted("auto"), reviewedAt: "2026-09-11T00:00:00Z" };
    expect(acceptedChangesForBrief({ ...undo, proposedChanges: [reviewed] })).toEqual([reviewed]);
  });

  it("crosses two Auto edits in either direction and makes no guesses for legacy snapshots", async () => {
    const [first] = await publish(original(), [accepted("one")]);
    const [second] = await publish(first, [accepted("two")]);
    const previous = restoreEditorRevision(second, 2);
    expect(acceptedChangesForBrief(previous).map(op => op.id)).toEqual(["one"]);
    const start = restoreEditorRevision(previous, 0);
    expect(acceptedChangesForBrief(start)).toEqual([]);
    expect(acceptedChangesForBrief(restoreEditorRevision(start, 3))).toEqual(second.proposedChanges);
    const legacy = reopened(second);
    for (const revision of legacy.revisions) delete revision.autoEditKeys;
    expect(acceptedChangesForBrief(restoreEditorRevision(legacy, 0))).toEqual(second.proposedChanges);
  });

  it.each(["acknowledged", "optimistic", "manual"] as const)(
    "uses the write receipt when captions are normalized and the local timeline is %s",
    async state => {
      const before = original();
      const cue = {
        id: "cue", text: "Confirmed", start: 1, end: 2,
        words: [{ text: "Confirmed", start: 1, end: 2 }], sourceClipId: "clip",
      };
      const first = { ...before, transcript: [cue] };
      const normalized = {
        id: cue.id, start: cue.start, end: cue.end, text: cue.text,
        sourceClipId: cue.sourceClipId, words: cue.words,
      };
      const second = { ...first, clips: first.clips.map(c => ({ ...c, exposure: 0.1 })) };
      expect(normalized).toEqual(cue);
      expect(JSON.stringify(normalized)).not.toBe(JSON.stringify(cue));
      let workspace = { projects: [before] } as WorkspaceDocument;
      const onStep = vi.fn();
      const publish = publishAutonomousSteps({
        original: before,
        steps: [{ label: "Sound", project: first }, { label: "Picture", project: second }],
        checkpoint: vi.fn(),
        onStep,
        update: async fn => {
          const submitted = fn(workspace);
          const saved = { ...submitted.projects[0], transcript: [normalized] };
          const receipt = { ...submitted, projects: [saved] };
          workspace = state === "optimistic" ? submitted : receipt;
          if (state === "manual")
            workspace = { ...receipt, projects: [{ ...saved, transcript: [{ ...normalized, text: "A manual change" }] }] };
          return receipt;
        },
      });
      if (state === "manual") {
        await expect(publish).rejects.toThrow("timeline changed");
        expect(onStep).toHaveBeenCalledTimes(1);
        expect(workspace.projects[0].transcript[0].text).toBe("A manual change");
      } else {
        await publish;
        expect(onStep).toHaveBeenCalledTimes(2);
        expect(workspace.projects[0].clips[0].exposure).toBe(0.1);
      }
    }
  );

  it("accepts server retention and provenance reconciliation between steps", async () => {
    const before = original();
    const step = {
      ...before,
      proposedChanges: Array.from(
        { length: 125 },
        (_, index) =>
          ({ id: `op-${index}`, status: "accepted" }) as EditOperation
      ),
    };
    let workspace = { projects: [before] } as WorkspaceDocument;
    const onStep = vi.fn();
    await publishAutonomousSteps({
      original: before,
      steps: [
        { label: "First", project: step },
        { label: "Second", project: step },
      ],
      checkpoint: vi.fn(),
      onStep,
      update: async fn => {
        workspace = fn(workspace);
        workspace.projects[0].proposedChanges =
          workspace.projects[0].proposedChanges
            .slice(-120)
            .map(operation => ({
              ...operation,
              provenance: { recordId: "server" } as EditOperation["provenance"],
            }));
      },
    });
    expect(onStep).toHaveBeenCalledTimes(2);
  });
  it("saves real intermediate clips and keeps one complete Undo", async () => {
    const before = original(),
      first = {
        ...before,
        clips: before.clips.map(c => ({ ...c, exposure: 0.15 })),
      },
      last = {
        ...first,
        clips: first.clips.map(c => ({ ...c, contrast: 1.08 })),
      };
    let workspace = { projects: [before] } as WorkspaceDocument;
    const saved: EditProject[] = [];
    await publishAutonomousSteps({
      original: before,
      steps: [
        { label: "Exposure", project: first },
        { label: "Contrast", project: last },
      ],
      checkpoint: vi.fn(),
      onStep: vi.fn(),
      update: async fn => {
        workspace = fn(workspace);
        saved.push(workspace.projects[0]);
      },
    });
    expect(saved[0].clips[0]).toMatchObject({ exposure: 0.15 });
    expect(saved[1].clips[0]).toMatchObject({ contrast: 1.08 });
    const restored = restoreEditorRevision(workspace.projects[0], 0);
    expect(restored.clips).toEqual(before.clips);
    expect(workspace.projects[0].revisions).toHaveLength(2);
  });
  it("stops before overwriting a concurrent manual edit", async () => {
    const before = original();
    let workspace = { projects: [before] } as WorkspaceDocument;
    const completed = vi.fn(() => {
      workspace.projects[0] = {
        ...workspace.projects[0],
        clips: workspace.projects[0].clips.map(c => ({
          ...c,
          label: "Manual change",
        })),
      };
    });
    await expect(
      publishAutonomousSteps({
        original: before,
        steps: [
          {
            label: "First",
            project: {
              ...before,
              clips: before.clips.map(c => ({ ...c, exposure: 0.1 })),
            },
          },
          { label: "Second", project: before },
        ],
        checkpoint: vi.fn(),
        onStep: completed,
        update: async fn => {
          workspace = fn(workspace);
        },
      })
    ).rejects.toThrow("timeline changed");
    expect(completed).toHaveBeenCalledTimes(1);
    expect(workspace.projects[0].clips[0].label).toBe("Manual change");
  });
  it("starts no save after cancellation", async () => {
    const update = vi.fn();
    await expect(
      publishAutonomousSteps({
        original: original(),
        steps: [{ label: "First", project: original() }],
        checkpoint: () => {
          throw new DOMException("Stopped", "AbortError");
        },
        onStep: vi.fn(),
        update,
      })
    ).rejects.toThrow("Stopped");
    expect(update).not.toHaveBeenCalled();
  });
  it.each([
    ["aspect ratio", { aspectRatio: "16:9" }],
    ["frame rate", { frameRate: 60 }],
    ["duration", { duration: 12 }],
  ])("keeps a concurrent %s change", async (_name, patch) => {
    const before = original();
    let workspace = {
      projects: [{ ...before, ...patch }],
    } as WorkspaceDocument;
    const initial = structuredClone(workspace);
    await expect(
      publishAutonomousSteps({
        original: before,
        steps: [{ label: "First", project: before }],
        checkpoint: vi.fn(),
        onStep: vi.fn(),
        update: async fn => {
          workspace = fn(workspace);
        },
      })
    ).rejects.toThrow("timeline changed");
    expect(workspace).toEqual(initial);
  });
  it("honors Undo between steps even when the clips did not change", async () => {
    const before = original();
    let workspace = { projects: [before] } as WorkspaceDocument;
    const onStep = vi.fn(() => {
      const project = workspace.projects[0];
      workspace = {
        ...workspace,
        projects: [
          restoreEditorRevision(project, currentRevisionIndex(project) - 1),
        ],
      };
    });
    await expect(
      publishAutonomousSteps({
        original: before,
        steps: [
          { label: "First", project: before },
          { label: "Second", project: before },
        ],
        checkpoint: vi.fn(),
        onStep,
        update: async fn => {
          workspace = fn(workspace);
        },
      })
    ).rejects.toThrow("timeline changed");
    expect(onStep).toHaveBeenCalledTimes(1);
    expect(currentRevisionIndex(workspace.projects[0])).toBe(0);
  });
  it("preserves current project metadata and navigation", async () => {
    const before = original();
    const metadata = {
      title: "Renamed",
      folderId: "folder",
      platform: "YouTube",
      status: "ready",
      playhead: 4,
    };
    let workspace = {
      projects: [{ ...before, ...metadata }],
    } as unknown as WorkspaceDocument;
    await publishAutonomousSteps({
      original: before,
      steps: [{ label: "First", project: before }],
      checkpoint: vi.fn(),
      onStep: vi.fn(),
      update: async fn => {
        workspace = fn(workspace);
      },
    });
    expect(workspace.projects[0]).toMatchObject(metadata);
  });
  it("keeps earlier history and supports one Undo and Redo for all steps", async () => {
    let before = original();
    let workspace = { projects: [before] } as WorkspaceDocument;
    const update = async (
      fn: (workspace: WorkspaceDocument) => WorkspaceDocument
    ) => {
      workspace = fn(workspace);
    };
    await publishAutonomousSteps({
      original: before,
      steps: [{ label: "Prior edit", project: before }],
      update,
      checkpoint: vi.fn(),
      onStep: vi.fn(),
    });
    before = workspace.projects[0];
    const final = {
      ...before,
      clips: before.clips.map(c => ({ ...c, exposure: 0.2 })),
    };
    await publishAutonomousSteps({
      original: before,
      steps: [
        { label: "First", project: before },
        { label: "Final", project: final },
      ],
      update,
      checkpoint: vi.fn(),
      onStep: vi.fn(),
    });
    const result = workspace.projects[0];
    const previous = restoreEditorRevision(
      result,
      currentRevisionIndex(result) - 1
    );
    expect(previous.clips).toEqual(before.clips);
    expect(
      restoreEditorRevision(previous, currentRevisionIndex(previous) + 1).clips
    ).toEqual(final.clips);
    expect(result.revisions.slice(0, 2)).toEqual(before.revisions);
  });
  it("checks cancellation again inside a delayed workspace mutation", async () => {
    const before = original();
    let cancelled = false;
    let workspace = { projects: [before] } as WorkspaceDocument;
    await expect(
      publishAutonomousSteps({
        original: before,
        steps: [{ label: "First", project: before }],
        checkpoint: () => {
          if (cancelled) throw new DOMException("Stopped", "AbortError");
        },
        onStep: vi.fn(),
        update: async fn => {
          cancelled = true;
          workspace = fn(workspace);
        },
      })
    ).rejects.toThrow("Stopped");
    expect(workspace.projects[0]).toBe(before);
  });
  it("starts no later step after a save fails", async () => {
    const before = original();
    const update = vi.fn(async () => {
      throw new Error("Save failed");
    });
    const onStep = vi.fn();
    await expect(
      publishAutonomousSteps({
        original: before,
        steps: [
          { label: "First", project: before },
          { label: "Second", project: before },
        ],
        checkpoint: vi.fn(),
        onStep,
        update,
      })
    ).rejects.toThrow("Save failed");
    expect(update).toHaveBeenCalledTimes(1);
    expect(onStep).not.toHaveBeenCalled();
  });
});
