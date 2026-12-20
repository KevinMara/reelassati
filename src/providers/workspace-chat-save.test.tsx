import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EditProject, WorkspaceDocument } from "@contracts/workspace";
import { WorkspaceProvider, useWorkspace } from "./workspace";
import { useEditorChat } from "@/components/studio/useEditorChat";
import { PlatformApiError } from "@/lib/platform-api";

const service = vi.hoisted(() => ({
  scope: vi.fn(),
  read: vi.fn(),
  save: vi.fn(),
  planner: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ loading: false, user: null, logout: vi.fn() }),
}));
vi.mock("@/lib/i18n/ui", async original => ({
  ...(await original<typeof import("@/lib/i18n/ui")>()),
  useUiText: () => (value: string) => value,
}));
vi.mock("@/lib/workspace-scope", async original => ({
  ...(await original<typeof import("@/lib/workspace-scope")>()),
  selectedBrand: () => "test-brand",
}));
vi.mock("@/lib/platform-api", async original => ({
  ...(await original<typeof import("@/lib/platform-api")>()),
  captureUploadRequestScope: service.scope,
  platformApi: { workspace: service.read, saveWorkspace: service.save, editorChat: service.planner },
}));

function editor(externalBusy = false, adopt = true) {
  let workspace!: ReturnType<typeof useWorkspace>;
  let chat!: ReturnType<typeof useEditorChat>;
  const project = {
    id: "private-project",
    title: "Original",
    duration: 10,
    clips: [],
    transcript: [],
    revisions: [],
    proposedChanges: [],
  } as unknown as EditProject;
  function Editor() {
    workspace = useWorkspace();
    chat = useEditorChat(project, { onSeek: () => undefined, externalBusy });
    return null;
  }
  renderToStaticMarkup(
    <MemoryRouter>
      <WorkspaceProvider>
        <Editor />
      </WorkspaceProvider>
    </MemoryRouter>
  );
  if (adopt) workspace.adoptWorkspace({
    ...workspace.getWorkspaceSnapshot(),
    projects: [project],
  });
  const visible = () => workspace.getWorkspaceSnapshot().projects[0];
  return { workspace, chat, visible };
}

describe("ordinary chat and the workspace save queue", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    service.scope.mockResolvedValue({
      ownerEmail: "creator@reelassati.local",
      brandId: "test-brand",
    });
    service.save.mockImplementation(async (w: WorkspaceDocument) => ({
      workspace: structuredClone({ ...w, revision: w.revision + 1 }),
    }));
  });

  it.each(["failed", "conflict", "success", "adopt"])(
    "permits editor entry recovery only on the untouched first read (%s)",
    async outcome => {
      expect(editor().workspace.getUntouchedWorkspace()).toBeUndefined();
      const { workspace } = editor(false, false);
      const snapshot = workspace.getWorkspaceSnapshot();
      expect(workspace.getUntouchedWorkspace()).toBeUndefined();
      service.read.mockResolvedValue({ workspace: snapshot, capabilities: {} });
      await expect(workspace.refresh()).resolves.toBe(true);
      expect(workspace.getUntouchedWorkspace()).toBe(snapshot);
      if (outcome === "adopt") {
        workspace.adoptWorkspace(snapshot);
      } else {
        if (outcome !== "success") service.save.mockRejectedValueOnce(
          outcome === "failed" ? new TypeError("Offline") : new PlatformApiError("Conflict", 409)
        );
        const save = workspace.updateWorkspace(current => current);
        expect(workspace.getUntouchedWorkspace()).toBeUndefined();
        if (outcome === "success") await save;
        else await expect(save).rejects.toThrow();
      }
      expect(workspace.getUntouchedWorkspace()).toBeUndefined();
      expect(service.planner).not.toHaveBeenCalled();
    }
  );

  it.each([false, true])(
    "removes rejected rows from the visible project and a later queued save (busy=%s)",
    async busy => {
      const { workspace, chat, visible } = editor(busy);
      let signalSave!: () => void;
      let rejectSave!: (e: Error) => void;
      const started = new Promise<void>(resolve => {
        signalSave = resolve;
      });
      service.save.mockImplementationOnce(() => {
        signalSave();
        return new Promise((_resolve, reject) => {
          rejectSave = reject;
        });
      });
      const rejected = expect(
        chat.send("Preserve the rejected draft")
      ).rejects.toThrow("The save was rejected");
      await started;
      expect(visible().editorChat?.messages.at(-1)?.status).toBe(
        busy ? "stopped" : "planning"
      );
      const concurrent = workspace.updateWorkspace(w => ({
        ...w,
        projects: w.projects.map(p => ({
          ...p,
          title: "Independent saved edit",
        })),
      }));
      rejectSave(new Error("The save was rejected"));
      await rejected;
      await concurrent;
      expect(visible().editorChat).toBeUndefined();
      expect(visible().title).toBe("Independent saved edit");
      expect(
        service.save.mock.calls[1][0].projects[0].editorChat
      ).toBeUndefined();
      expect(service.planner).not.toHaveBeenCalled();
    }
  );

  it("blocks planner submission when scope capture fails and sends the retained draft once on explicit retry", async () => {
    const { chat, visible } = editor();
    const draft = "Keep the first clip and grade the second";
    const references = [{ name: "settings", text: "Lift shadows" }];
    service.scope.mockRejectedValueOnce(new Error("Sign in again"));
    await expect(chat.send(draft, references)).rejects.toThrow("Sign in again");
    expect(visible().editorChat).toBeUndefined();
    expect(service.save).not.toHaveBeenCalled();
    expect(service.planner).not.toHaveBeenCalled();
    service.planner.mockImplementationOnce(async request => ({
      requestId: request.requestId,
      projectId: request.projectId,
      actions: [],
      blockedReasons: [],
      message: "Ready",
    }));
    expect(
      await chat.send(draft, references, undefined, [], {
        executionMode: "plan",
      })
    ).toBe(true);
    expect(service.planner).toHaveBeenCalledTimes(1);
    expect(service.planner.mock.calls[0][0]).toMatchObject({
      prompt: draft,
      references,
    });
    const messages = visible().editorChat!.messages;
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ text: draft, references });
    expect(messages[1]).toMatchObject({ status: "ready", usedCredits: 5 });
  });

  it("keeps a saved addition at zero credits and its original identity when a resume conflicts", async () => {
    const { chat, visible, workspace } = editor(true);
    await chat.send("Preserve the original addition");
    const previous = structuredClone(visible().editorChat);
    service.save.mockRejectedValueOnce(
      new PlatformApiError("A newer workspace copy exists.", 409)
    );
    await chat.resume(previous!.messages.at(-1)!.id);
    await workspace.retrySave();
    expect(visible().editorChat).toEqual(previous);
    expect(visible().editorChat?.messages.at(-1)).toMatchObject({
      pendingAddition: true,
      planningAttempted: false,
      usedCredits: 0,
    });
    expect(service.save).toHaveBeenCalledTimes(2);
    expect(service.planner).not.toHaveBeenCalled();
  });

  it("ignores an acknowledgement from a previous workspace after the same project was reopened", async () => {
    const { chat, visible, workspace } = editor();
    const original = workspace.getWorkspaceSnapshot();
    service.save.mockImplementationOnce(async (w: WorkspaceDocument) => {
      workspace.adoptWorkspace(original);
      return { workspace: { ...w, revision: w.revision + 1 } };
    });
    await expect(chat.send("Draft from previous workspace")).rejects.toThrow(
      "workspace changed"
    );
    expect(visible().editorChat).toBeUndefined();
    expect(service.planner).not.toHaveBeenCalled();
  });
});
