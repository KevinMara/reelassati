import { CREDIT_QUOTE_CHANGED } from "@contracts/action-tariff";
import { exactProblems } from "@contracts/literal-command";
import { ORIGINAL_CLIP_LOCKED, REFERENCE_UNAVAILABLE, unplannedReference } from "@contracts/editor-errors";
import { PlatformApiError } from "@/lib/platform-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";
import { EDITOR_PLANNING_PLACEHOLDER, type EditorChatAction, type EditorChatRequest } from "@contracts/editor-chat";
import { editorEffectCatalog } from "@contracts/editor-effect-catalog";
import {
  sharedCatalogPlanningAssets,
  type SharedMediaCatalogItem,
} from "@contracts/shared-media-catalog";
import type { CatalogOverlayPreflightOptions } from "@/lib/catalog-overlay-preflight";

const harness = vi.hoisted(() => ({
  workspace: undefined as unknown as WorkspaceDocument,
  brand: "brand",
  specialist: false,
  cleanups: [] as Array<() => void>,
  effects: [] as Array<() => void>,
  update: vi.fn(),
  captureScope: vi.fn(),
  analyzeMedia: vi.fn(),
  editorChat: vi.fn(),
  transcribeMedia: vi.fn(),
  provider: vi.fn(),
  waveform: vi.fn(),
  resolveSharedCatalogAsset: vi.fn(),
  resolveCatalogEffect: vi.fn(),
  overlayPreflight: vi.fn(),
  overlayBinding: vi.fn(),
}));

// Exercise the hook's real async coordinator without mounting browser UI.
vi.mock("react", () => ({
  useEffectEvent: (handler: unknown) => handler,
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [
    typeof initial === "function" ? initial() : initial,
    vi.fn(),
  ],
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: () => void | (() => void)) => {
    harness.effects.push(effect);
    const cleanup = effect();
    if (cleanup) harness.cleanups.push(cleanup);
  },
}));
vi.mock("@/lib/i18n/ui", () => ({ translateUi: (text: string) => text }));
vi.mock("@/lib/timeline-media", () => ({
  timelineWaveform: (...args: unknown[]) => harness.waveform(...args),
}));
vi.mock("@/lib/workspace-scope", () => ({ selectedBrand: () => harness.brand }));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({
    capabilities: { specialistModels: harness.specialist },
    workspace: harness.workspace,
    getWorkspaceSnapshot: () => harness.workspace,
    updateWorkspace: harness.update,
  }),
}));
vi.mock("@/lib/platform-api", async importOriginal => ({
  PlatformApiError: (await importOriginal<typeof import("@/lib/platform-api")>()).PlatformApiError,
  platformApi: {
    editorChat: (...args: unknown[]) => harness.editorChat(...args),
  },
  captureUploadRequestScope: () => harness.captureScope(),
  verifyUploadRequestScope: vi.fn(),
}));
vi.mock("@/lib/analyze-media", () => ({
  analyzeMedia: (...args: unknown[]) => harness.analyzeMedia(...args),
}));
vi.mock("@/lib/transcribe-media", () => ({
  transcribeMedia: (...args: unknown[]) => harness.transcribeMedia(...args),
}));
vi.mock("@/lib/shared-media-catalog", async importOriginal => ({
  ...(await importOriginal<typeof import("@/lib/shared-media-catalog")>()),
  resolveSharedCatalogAsset: (...args: unknown[]) =>
    harness.resolveSharedCatalogAsset(...args),
}));
vi.mock("@/lib/editor-chat-catalog-effect", async importOriginal => ({
  ...(await importOriginal<
    typeof import("@/lib/editor-chat-catalog-effect")
  >()),
  resolveChatCatalogEffect: (...args: unknown[]) =>
    harness.resolveCatalogEffect(...args),
}));
vi.mock("@/lib/catalog-overlay-preflight", () => ({
  preflightCatalogOverlays: (...args: unknown[]) =>
    harness.overlayPreflight(...args),
  catalogOverlayDraftBinding: (...args: unknown[]) =>
    harness.overlayBinding(...args),
}));

import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { editorChatTargetContext } from "@/lib/editor-chat-target";
import { useEditorChat } from "./useEditorChat";
import { activeEditorProjects, editorRunKey } from "@/lib/editor-run-lock";
import { beginGradeRun } from "@/lib/grade-correction";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

const scope = { ownerEmail: "owner@example.com", brandId: "brand" };
const savedMessage = () =>
  harness.workspace.projects[0].editorChat!.messages[0];

beforeEach(() => {
  vi.clearAllMocks();
  harness.specialist = false;
  harness.brand = "brand";
  harness.cleanups = [];
  harness.effects = [];
  activeEditorProjects.clear();
  const project = {
    id: "project",
    updatedAt: "2026-10-26T10:00:00.000Z",
    platform: "instagram",
    duration: 10,
    clips: [],
    transcript: [],
    revisions: [],
    proposedChanges: [],
    editorChat: {
      mode: "ask",
      maxCredits: 200,
      preferencesVersion: 2,
      messages: [
        {
          id: "message",
          role: "assistant",
          text: "Review the source",
          status: "ready",
          mode: "ask",
          maxCredits: 200,
          usedCredits: 5,
          createdAt: "2026-10-26T10:00:00.000Z",
          plan: {
            requestId: "request-0000000001",
            projectId: "project",
            projectUpdatedAt: "2026-10-26T10:00:00.000Z",
            actions: [
              {
                id: "analysis",
                kind: "analyze",
                assetId: "video",
                label: "Review source",
                reason: "Requested",
                requestExcerpt: "Review source",
                scope: "requested",
                status: "pending",
                credits: 25,
                dependsOn: [],
              },
            ],
            blockedReasons: [],
          },
        },
      ],
    },
  } as unknown as EditProject;
  harness.workspace = {
    profile: { email: scope.ownerEmail },
    projects: [project],
    assets: [{ id: "video", name: "Source.mp4", kind: "video" }],
  } as unknown as WorkspaceDocument;
  harness.captureScope.mockResolvedValue(scope);
  harness.overlayBinding.mockImplementation(
    (options: CatalogOverlayPreflightOptions) =>
      JSON.stringify({
        clips: options.project.clips,
        regions: options.project.sourceReviews,
        tracks: options.project.trackSettings,
        aspectRatio: options.project.aspectRatio,
        assets: options.assets.map(asset => [
          asset.id,
          asset.duration,
          asset.width,
          asset.height,
          asset.catalog?.media.sha256,
        ]),
        owners: options.operationClipIds,
      })
  );
  harness.overlayPreflight.mockImplementation(
    async (options: CatalogOverlayPreflightOptions) => ({
      checkedOperationIds: Object.keys(options.operationClipIds),
      blockedOperationIds: [],
      unverifiedOperationIds: [],
      findings: [],
      canvas: { width: 1080, height: 1920, frameRate: 30 },
      draftBinding: harness.overlayBinding(options),
    })
  );
  harness.analyzeMedia.mockImplementation(async (...args: unknown[]) => {
    (args[4] as AbortSignal).throwIfAborted();
    harness.provider();
    return { summary: "Source reviewed", review: {}, retention: [] };
  });
  harness.update.mockImplementation(
    async (updater: (w: WorkspaceDocument) => WorkspaceDocument) => {
      harness.workspace = updater(harness.workspace);
      return harness.workspace;
    }
  );
});

afterEach(() => {
  for (const cleanup of harness.cleanups) cleanup();
  activeEditorProjects.clear();
});

describe("Auto-edit grade corrections", () => {
  const prompt = "Correzione, applica il colore solo da 7 a 9 secondi. Lascia invariato tutto il resto.";
  function useGradeTest() {
    const project = harness.workspace.projects[0];
    project.clips = [{
      id: "original", assetId: "video", track: "video", label: "Original",
      start: 0, duration: 10, inPoint: 0, outPoint: 10, locked: false, color: "#222222",
    }];
    const key = editorRunKey(scope.ownerEmail, scope.brandId, project.id);
    activeEditorProjects.add(key);
    const controller = new AbortController();
    const run = beginGradeRun(key, "build", { start: 7, end: 10 }, controller.signal);
    const chat = useEditorChat(project, { onSeek: vi.fn(), externalBusy: true });
    return { run, chat, controller, key };
  }
  it("reserves before a slow save, deduplicates and never places a correction in the paid inbox", async () => {
    const { run, chat, key } = useGradeTest(), gate = deferred();
    try {
      harness.update.mockImplementationOnce(async fn => {
        await gate.promise;
        harness.workspace = fn(harness.workspace);
        return harness.workspace;
      });
      const first = chat.send(prompt, [], undefined, ["original"], { executionMode: "execute" });
      const second = chat.send(prompt);
      const reservation = run.lock();
      expect(reservation?.range).toEqual({ start: 7, end: 9 });
      expect(harness.workspace.projects[0].editorChat!.messages).toHaveLength(1);
      gate.resolve();
      expect(await Promise.all([first,second,reservation!.saved])).toEqual([true,true,true]);
      expect(harness.update).toHaveBeenCalledTimes(1);
      const saved = harness.workspace.projects[0];
      expect(saved.editorChat!.messages).toHaveLength(2);
      const last = saved.editorChat!.messages.at(-1)!;
      expect(last).toMatchObject({ role: "user", text: prompt });
      expect(last.request).toBeUndefined();
      expect(last.pendingAddition).toBeUndefined();
      run.finish();
      activeEditorProjects.delete(key);
      const reopened = useEditorChat(saved, { onSeek: vi.fn() });
      expect(await reopened.send(prompt)).toBe(false);
      expect(harness.editorChat).not.toHaveBeenCalled();
    } finally { gate.resolve(); run.finish(); }
  });
  it.each(["late", "stopped", "failed", "wider", "mixed", "plan", "foreign"])("holds a %s correction", async scenario => {
    const { run, chat, controller } = useGradeTest();
    try {
      if (scenario === "late") run.lock();
      if (scenario === "stopped") controller.abort();
      if (scenario === "failed") harness.update.mockRejectedValueOnce(new Error("offline"));
      const input = scenario === "wider" ? prompt.replace("da 7", "da 6") :
        scenario === "mixed" ? prompt + " Aggiungi musica." : prompt;
      const sent = await chat.send(input, [], undefined, scenario === "foreign" ? ["elsewhere"] : [],
        { executionMode: scenario === "plan" ? "plan" : "execute" });
      expect(sent).toBe(false);
      if (scenario === "failed") expect(await run.lock()!.saved).toBe(false);
      else expect(() => run.lock()).toThrow();
      expect(harness.editorChat).not.toHaveBeenCalled();
    } finally { run.finish(); }
  });
});

describe("Reel pause removal in the saved workspace", () => {
  function usePauseTest() {
    const project = harness.workspace.projects[0];
    project.clips = [{
      id: "original", assetId: "video", track: "video", label: "Original",
      start: 0, duration: 10, inPoint: 0, outPoint: 10, locked: false, color: "#222222",
    }];
    const operation = {
      id: "pause", type: "silence", start: 4.9, end: 5.2, status: "proposed",
      targetClipIds: ["original"], label: "Tighten pause", reason: "Transcript gap",
      confidence: 1, intensity: "light",
    } satisfies EditProject["proposedChanges"][number];
    savedMessage().plan!.actions = [{
      id: "remove-pause", kind: "edit", scope: "requested", operation,
      label: operation.label, reason: operation.reason, requestExcerpt: "Delete 4.9–5.2",
      status: "pending", credits: 0, dependsOn: [],
    }];
    const peaks = new Float32Array(600);
    peaks[311] = 0.64;
    harness.waveform.mockResolvedValue({ peaks, duration: 10 });
    return { project, operation, chat: useEditorChat(project, { onSeek: vi.fn() }) };
  }

  it("preserves an audible onset despite a model claiming precise times in its excerpt", async () => {
    const { chat } = usePauseTest();
    await chat.resume("message");
    expect(harness.waveform).toHaveBeenCalledOnce();
    expect(savedMessage().plan!.actions[0].error).toMatch(/pause could not be verified/);
    expect(harness.workspace.projects[0].duration).toBe(10);
  });

  it("honors the human's literal interval independently of the pause detector", async () => {
    const { chat } = usePauseTest();
    savedMessage().request = {
      requestId: "request-0000000001", projectId: "project",
      mode: "ask", maxCredits: 200, prompt: "Delete 4.9–5.2",
    };
    await chat.resume("message");
    expect(harness.waveform).not.toHaveBeenCalled();
    expect(harness.workspace.projects[0].duration).toBeCloseTo(9.7);
  });

  it("checks a saved removal before applying it, but never blocks rejection", async () => {
    const { chat, project, operation } = usePauseTest();
    project.proposedChanges = [operation];
    await expect(chat.reviewSavedSuggestion(operation.id, true)).rejects.toThrow(/pause could not be verified/);
    await chat.reviewSavedSuggestion(operation.id, false);
    expect(harness.waveform).toHaveBeenCalledOnce();
    expect(harness.workspace.projects[0].proposedChanges[0].status).toBe("rejected");
    expect(harness.workspace.projects[0].duration).toBe(10);
  });
});

describe("Reel cancellation while persisting an action claim", () => {
  it.each(["stop", "unmount"] as const)(
    "does not submit analysis after %s during the claim save",
    async cancellation => {
      const claimed = deferred();
      const releaseClaim = deferred();
      let held = false;
      harness.update.mockImplementation(
        async (updater: (w: WorkspaceDocument) => WorkspaceDocument) => {
          const before = savedMessage().plan!.actions[0].status;
          harness.workspace = updater(harness.workspace);
          if (
            !held &&
            before === "pending" &&
            savedMessage().plan!.actions[0].status === "running"
          ) {
            held = true;
            claimed.resolve();
            await releaseClaim.promise;
          }
          return harness.workspace;
        }
      );
      const chat = useEditorChat(harness.workspace.projects[0], {
        onSeek: vi.fn(),
      });
      const running = chat.resume("message");
      await claimed.promise;
      if (cancellation === "stop") chat.stop();
      else for (const cleanup of harness.cleanups) cleanup();
      releaseClaim.resolve();
      await running;

      expect(harness.captureScope).not.toHaveBeenCalled();
      expect(harness.analyzeMedia).not.toHaveBeenCalled();
      expect(harness.provider).not.toHaveBeenCalled();
      expect(savedMessage()).toMatchObject({
        status: "stopped",
        usedCredits: 5,
      });
      expect(savedMessage().plan!.actions[0]).toMatchObject({
        status: "pending",
      });
      expect(
        savedMessage().plan!.actions[0].runtime?.startedAt
      ).toBeUndefined();
      expect(activeEditorProjects.size).toBe(0);
    }
  );

  it("keeps Stop effective while analysis is acquiring its request scope", async () => {
    const capturing = deferred();
    const releaseScope = deferred<typeof scope>();
    harness.captureScope.mockImplementation(() => {
      capturing.resolve();
      return releaseScope.promise;
    });
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
    });
    const running = chat.resume("message");
    await capturing.promise;
    chat.stop();
    releaseScope.resolve(scope);
    await running;
    expect(harness.analyzeMedia).not.toHaveBeenCalled();
    expect(harness.provider).not.toHaveBeenCalled();
    expect(savedMessage().status).toBe("stopped");
  });

  it("executes the same claimed analysis once when no cancellation occurs", async () => {
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
    });
    await chat.resume("message");
    expect(harness.provider).toHaveBeenCalledTimes(1);
    expect(savedMessage().status).toBe("completed");
    expect(savedMessage().plan!.actions[0].status).toBe("completed");
    expect(activeEditorProjects.size).toBe(0);
  });
});

describe("continuing an addition while its parent awaits approval", () => {
  function useWaitingAddition() {
    const project = harness.workspace.projects[0];
    const parent = savedMessage();
    parent.request = {
      requestId: parent.plan!.requestId, projectId: project.id, prompt: "Review the source",
      mode: "ask", executionMode: "plan", maxCredits: 200,
    };
    parent.status = "planning";
    const key = editorRunKey(scope.ownerEmail, scope.brandId, project.id);
    activeEditorProjects.add(key);
    const chat = useEditorChat(project, { onSeek: vi.fn() });
    return enqueue(chat, key);
  }

  async function enqueue(chat: ReturnType<typeof useEditorChat>, key: string) {
    await chat.send("Set the frame rate to 25", [], undefined, [], { executionMode: "execute" });
    activeEditorProjects.delete(key);
    savedMessage().status = "ready";
    const current = () => harness.workspace.projects[0].editorChat!.messages.at(-1)!;
    const dispatch = async () => {
      chat.state.messages = harness.workspace.projects[0].editorChat!.messages;
      harness.effects[1]();
      await new Promise(resolve => setTimeout(resolve, 0));
    };
    await dispatch();
    expect(harness.editorChat).not.toHaveBeenCalled();
    harness.editorChat.mockImplementation(async request => ({
      ...savedMessage().plan,
      requestId: request.requestId,
      projectUpdatedAt: harness.workspace.projects[0].updatedAt,
      message: "Use 25 fps",
      actions: [{
        ...savedMessage().plan!.actions[0], kind: "settings", id: "frame-rate", frameRate: 25,
        status: "pending", credits: 0,
      }],
    }));
    return { chat, current, dispatch };
  }

  it.each(["success", "interrupted"] as const)(
    "never redispatches a manually continued addition after %s", async outcome => {
      const { chat, current, dispatch } = await useWaitingAddition();
      if (outcome === "interrupted")
        harness.editorChat.mockRejectedValueOnce(new Error("Connection lost"));
      await chat.resume(current().id);
      expect(harness.editorChat).toHaveBeenCalledOnce();
      const saved = structuredClone(current());
      expect(saved.status).toBe(outcome === "success" ? "completed" : "failed");
      await chat.resume("message", undefined, true);
      expect(savedMessage().status).toBe("completed");
      await dispatch();
      await dispatch();
      expect(harness.editorChat).toHaveBeenCalledOnce();
      expect(current()).toEqual(saved);
      expect(harness.workspace.projects[0].revisions.filter(r => r.id === "chat-revision-frame-rate"))
        .toHaveLength(outcome === "success" ? 1 : 0);
    }
  );

  it("applies an untouched addition once with its original approval mode and credit cap", async () => {
    const { chat, current, dispatch } = await useWaitingAddition();
    const saved = structuredClone(current().request!);
    await chat.setPreferences({ mode: "auto", maxCredits: 500 });
    await chat.resume("message", undefined, true);
    await dispatch();
    await dispatch();
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0]).toMatchObject(saved);
    expect(current()).toMatchObject({ status: "completed", mode: "ask", maxCredits: 200 });
    expect(harness.workspace.projects[0].frameRate).toBe(25);
    expect(harness.workspace.projects[0].revisions.filter(r => r.id === "chat-revision-frame-rate"))
      .toHaveLength(1);
  });

  it("never overwrites the result of a manual continuation when stopping the parent", async () => {
    const { chat, current } = await useWaitingAddition();
    await chat.resume(current().id);
    const completed = structuredClone(current());
    chat.stop();
    await Promise.resolve();
    expect(current()).toEqual(completed);
    expect(harness.editorChat).toHaveBeenCalledOnce();
  });

  it("does not submit a replacement body under the same saved user and assistant IDs", async () => {
    const { chat, current, dispatch } = await useWaitingAddition();
    const messages = harness.workspace.projects[0].editorChat!.messages;
    for (const m of messages.slice(-2))
      m.request = { ...m.request!, range: { start: 5, end: 9 } };
    await chat.resume("message", undefined, true);
    await dispatch();
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(current().status).toBe("stopped");
  });

  it("accepts unchanged saved data after storage reorders its properties", async () => {
    const { chat, current, dispatch } = await useWaitingAddition();
    current().request = Object.fromEntries(
      Object.entries(current().request!).reverse()
    ) as unknown as EditorChatRequest;
    await chat.resume("message", undefined, true);
    await dispatch();
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(current().status).toBe("completed");
  });

  it("checks the latest limit after measuring audio for a queued request", async () => {
    const { chat, current, dispatch } = await useWaitingAddition();
    const project = harness.workspace.projects[0];
    project.clips = [{ id: "c", assetId: "video" }] as EditProject["clips"];
    project.sourceSpeech = [{
      assetId: "video",
      segments: [{ id: "s", text: "Hello", start: 0, end: 1, words: [{ text: "Hello", start: 0, end: 1 }] }],
    }];
    harness.waveform.mockImplementationOnce(async () => {
      harness.workspace.projects[0].editorChat!.maxCredits = 50;
      throw new Error("Offline");
    });
    await chat.resume("message", undefined, true);
    await dispatch();
    expect(harness.waveform).toHaveBeenCalledOnce();
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0].maxCredits).toBe(50);
    expect(current().maxCredits).toBe(50);
  });

  it("respects a lower current limit on manual continuation before the first attempt", async () => {
    const { chat, current } = await useWaitingAddition();
    await chat.setPreferences({ mode: "auto", maxCredits: 50 });
    await chat.resume(current().id);
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0]).toMatchObject({ mode: "ask", maxCredits: 50 });
    expect(current()).toMatchObject({ mode: "ask", maxCredits: 50 });
  });

  it("uses a lower current credit cap for an unstarted addition", async () => {
    const { chat, current, dispatch } = await useWaitingAddition();
    await chat.setPreferences({ mode: "ask", maxCredits: 50 });
    await chat.resume("message", undefined, true);
    await dispatch();
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0].maxCredits).toBe(50);
    expect(current().maxCredits).toBe(50);
  });

  it("does not resume another project's saved addition on this project", async () => {
    const { chat, current } = await useWaitingAddition();
    current().request!.projectId = "other-project";
    const saved = structuredClone(current());
    await chat.resume(current().id);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(current()).toEqual(saved);
  });

  it.each(["attempted", "legacy", "different project", "mismatched ID", "changed prompt"] as const)(
    "does not auto-submit a saved request that is %s", async reason => {
      const { chat, current, dispatch } = await useWaitingAddition();
      if (reason === "attempted") current().planningAttempted = true;
      if (reason === "legacy") delete current().planningAttempted;
      if (reason === "different project") current().request!.projectId = "other-project";
      if (reason === "mismatched ID") current().request!.requestId = "other-request";
      if (reason === "changed prompt") current().request!.prompt = "Replace the soundtrack";
      await chat.resume("message", undefined, true);
      await dispatch();
      expect(harness.editorChat).not.toHaveBeenCalled();
    }
  );
});

describe("submitted clip selection", () => {
  it.each(["resume", "recover"])("never launches an older replan that lost excluded time on %s", async mode => {
    const message = savedMessage();
    message.request = {
      requestId: message.plan!.requestId, projectId: "project", mode: "ask", maxCredits: 200,
      prompt: "Edit these two sections only.", range: { start: 0, end: 10 },
      ranges: [{ start: 0, end: 2 }, { start: 8, end: 10 }],
    };
    message.plan!.actions = [{
      id: "replan", kind: "replan", prompt: "Review source", credits: 5, label: "Replan",
      status: mode === "recover" ? "interrupted" : "pending", scope: "requested", requestExcerpt: "Edit",
      reason: "Source measured", dependsOn: [],
      runtime: { request: { ...message.request, requestId: "request-0000000002", ranges: undefined } },
    }];
    const chat = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn() });
    if (mode === "recover") await chat.recover("message", "replan");
    else await chat.resume("message");
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(savedMessage().usedCredits).toBe(5);
    expect(savedMessage().plan!.actions[0].status).toBe(mode === "recover" ? "interrupted" : "blocked");
  });

  it.each(["send", "queued", "resume"])("retains the original display on %s and sends only the IDs", async mode => {
    const project = harness.workspace.projects[0];
    const ids = ["first", "second"];
    project.clips = ids.map((id, i) => ({
      id, track: "video", assetId: "video", start: i * 5, duration: 5, inPoint: i * 5,
      outPoint: (i + 1) * 5, color: "blue", label: "Original", locked: false,
    }));
    const key = editorRunKey(scope.ownerEmail, scope.brandId, project.id);
    if (mode !== "send") activeEditorProjects.add(key);
    const chat = useEditorChat(project, { onSeek: vi.fn() });
    harness.editorChat.mockImplementation(async request => ({
      ...savedMessage().plan, requestId: request.requestId, message: "Selected", actions: [],
    }));
    const messages = () => harness.workspace.projects[0].editorChat!.messages;
    await chat.send("Only use these two shots", [], undefined, ids);
    const user = messages().at(-2)!;
    expect(user.inputDetails).toEqual([{
      label: "Selected clip", value: "Original · 0.0–5.0s, Original · 5.0–10.0s",
    }]);
    if (mode !== "send") {
      expect(harness.editorChat).not.toHaveBeenCalled();
      activeEditorProjects.delete(key);
      harness.workspace.projects[0].clips[0].label = "New name";
      if (mode === "resume") {
        chat.stop();
        await chat.resume(messages().at(-1)!.id);
      } else {
        chat.state.messages = messages();
        harness.effects[1]();
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    expect(harness.editorChat).toHaveBeenCalledOnce();
    const planned = harness.editorChat.mock.calls[0][0];
    expect(planned.selectedClipIds).toEqual(ids);
    expect(JSON.stringify(planned)).not.toContain("Original");
    expect(messages().at(-2)?.inputDetails).toEqual(user.inputDetails);
    expect(messages().at(-1)?.inputDetails).toBeUndefined();
  });
});

describe("continuity on return to a saved project", () => {
  const savedText = "Your addition is saved. Resume it when you're ready.";
  const key = editorRunKey(scope.ownerEmail, scope.brandId, "project");

  it("keeps a second project's addition manual while the first project's run finishes", async () => {
    const original = harness.workspace.projects[0];
    savedMessage().status = "running";
    const second = { ...original, id: "second", editorChat: undefined };
    harness.workspace.projects.push(second);
    const before = structuredClone(original);
    activeEditorProjects.add(key);
    const chat = useEditorChat(second, { onSeek: vi.fn(), externalBusy: true, busyElsewhere: true });
    await chat.send("Set the frame rate to 25");
    expect(harness.workspace.projects[0]).toEqual(before);
    const child = harness.workspace.projects[1].editorChat!.messages.at(-1)!;
    expect(child).toMatchObject({
      pendingAddition: true, text: savedText, planningAttempted: false,
      request: { projectId: second.id },
    });
    activeEditorProjects.delete(key);
    await Promise.resolve();
    for (const cleanup of harness.cleanups.splice(0)) cleanup();
    useEditorChat(harness.workspace.projects[1], { onSeek: vi.fn() });
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(harness.update).toHaveBeenCalledOnce();
  });

  it("waits across an immediate planner to action handoff and ignores other workspaces", async () => {
    savedMessage().status = "running";
    activeEditorProjects.add(key);
    useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn() });
    activeEditorProjects.delete(key);
    activeEditorProjects.add(key);
    const elsewhere = editorRunKey(scope.ownerEmail, "other", "project");
    activeEditorProjects.add(elsewhere);
    activeEditorProjects.delete(elsewhere);
    await Promise.resolve();
    expect(harness.update).not.toHaveBeenCalled();
    activeEditorProjects.delete(key);
    await Promise.resolve();
    expect(harness.update).toHaveBeenCalledOnce();
    expect(savedMessage().status).toBe("stopped");
    expect(harness.editorChat).not.toHaveBeenCalled();
  });

  it("waits for the original local run and preserves its completed receipt", async () => {
    const parent = savedMessage();
    parent.status = "running";
    activeEditorProjects.add(key);
    const first = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy: true });
    await first.send("Set the frame rate to 25");
    for (const cleanup of harness.cleanups.splice(0)) cleanup();
    const before = structuredClone(harness.workspace.projects[0]);
    useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy: true });
    expect(harness.workspace.projects[0]).toEqual(before);
    savedMessage().status = "completed";
    savedMessage().text = "Review complete";
    savedMessage().creditReceiptsComplete = true;
    savedMessage().creditReceipts = [];
    activeEditorProjects.delete(key);
    await Promise.resolve();
    expect(savedMessage()).toMatchObject({
      status: "completed", text: "Review complete", creditReceiptsComplete: true,
    });
    expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
      pendingAddition: true, text: savedText, planningAttempted: false,
    });
    expect(harness.editorChat).not.toHaveBeenCalled();
  });

  it.each(["interrupted", "left", "other owner", "other brand"] as const)(
    "reconciles an unfinished local operation only in its original mounted scope (%s)", async reason => {
      const parent = savedMessage();
      parent.status = "running";
      parent.plan!.actions[0].status = "running";
      activeEditorProjects.add(key);
      useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn() });
      expect(harness.update).not.toHaveBeenCalled();
      if (reason === "left") for (const cleanup of harness.cleanups) cleanup();
      if (reason === "other owner") harness.workspace.profile.email = "second@example.com";
      if (reason === "other brand") harness.brand = "second-brand";
      activeEditorProjects.delete(key);
      await Promise.resolve();
      if (reason === "interrupted") {
        expect(savedMessage()).toMatchObject({ status: "stopped", creditReceiptsComplete: false });
        expect(savedMessage().plan!.actions[0].status).toBe("interrupted");
      } else {
        expect(harness.update).not.toHaveBeenCalled();
        expect(savedMessage().status).toBe("running");
      }
      expect(harness.editorChat).not.toHaveBeenCalled();
      expect(harness.provider).not.toHaveBeenCalled();
    }
  );

  it("does not commit a second save for an already paused addition on each reopen", async () => {
    const first = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy: true });
    await first.send("Change only my correction");
    first.stop();
    for (const cleanup of harness.cleanups.splice(0)) cleanup();
    const writes = harness.update.mock.calls.length;
    expect(harness.workspace.projects[0].editorChat!.messages.at(-1)?.text).toBe(savedText);
    useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn() });
    expect(harness.update).toHaveBeenCalledTimes(writes);
    expect(harness.editorChat).not.toHaveBeenCalled();
  });
});

describe("the complete editor request at the save boundary", () => {
  const ranges = [{ start: 0, end: 2 }, { start: 8, end: 10 }];
  const range = { start: 0, end: 10 };
  const sections = ranges.map((span, i) => ({
    ...span, id: "s" + i, label: i ? "CTA" : "Hook",
    kind: i ? "cta" as const : "hook" as const,
  }));
  const detail = editorChatTargetContext({ range, ranges, sections }).sectionReference!;
  const assets = Array.from({ length: 8 }, (_, i) => ({ assetId: "asset-" + i }));
  const text = (length: number) => ({ name: "notes.txt", text: "x".repeat(length) });
  const full = [text(16000), text(16000), text(8000 - ("text" in detail ? detail.text.length : 0))];
  const options = { executionMode: "plan" as const, ranges, effort: "balanced" as const };

  it.each([false, true])("declines lossy references before saving or planning (busy=%s)", async externalBusy => {
    const chat = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy });
    for (const refs of [
      [...assets, detail],
      [...full, text(1), detail],
      [text(16001)],
      [{ url: "https://example.test/" + "a".repeat(1980) }],
    ]) {
      expect(await chat.send("Only these sections", refs, range, [], options)).toBe(false);
    }
    expect(harness.update).not.toHaveBeenCalled();
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(harness.workspace.projects[0].editorChat!.messages).toHaveLength(1);
    expect(activeEditorProjects.size).toBe(0);
  });

  // Multibyte text can reach the conversation's byte limit while all
  // reference character counts still fit. Check the actual dispatch row.
  const large = [
    { name: "字".repeat(158) + "🔊 end", text: "示".repeat(16000) },
    { name: "B", text: "例".repeat(16000) },
    { name: "C", text: "字".repeat(8000) },
  ];
  it.each(["send", "queued", "resume"])("allows a complete multibyte draft without an oversized fourth copy on %s", async mode => {
    const current = () => harness.workspace.projects[0];
    const rows = () => current().editorChat!.messages;
    const bytes = () => new TextEncoder().encode(JSON.stringify(rows())).length;
    const key = editorRunKey(scope.ownerEmail, scope.brandId, current().id);
    if (mode !== "send") activeEditorProjects.add(key);
    const chat = useEditorChat(current(), { onSeek: vi.fn() });
    let measured = 0;
    harness.editorChat.mockImplementationOnce(async request => {
      measured = bytes();
      return { ...savedMessage().plan, requestId: request.requestId, message: "Selected", actions: [] };
    });
    expect(await chat.send("Only this title", large, undefined, [], { executionMode: "plan" })).toBe(true);
    activeEditorProjects.delete(key);
    if (mode === "queued") {
      chat.state.messages = rows();
      harness.effects[1]();
      await new Promise(resolve => setTimeout(resolve, 0));
    } else if (mode === "resume") {
      chat.stop();
      await chat.resume(rows().at(-1)!.id);
    }
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(measured).toBeGreaterThan(360000);
    expect(measured).toBeLessThanOrEqual(400000);
    expect(bytes()).toBeLessThanOrEqual(400000);
    const original = harness.editorChat.mock.calls[0][0].references;
    expect(original[0].name).toBe("字".repeat(158) + "…");
    expect(original[0].text).toBe(large[0].text);
    const reopened = normalizeEditorChatState(JSON.parse(JSON.stringify(current().editorChat)))!;
    expect(reopened.messages.at(-2)?.references).toEqual(original);
    expect(reopened.messages.at(-1)?.request?.references).toEqual(original);
  });

  it.each([false, true])("declines an unrepresentable draft without removing another message (busy=%s)", async externalBusy => {
    const before = structuredClone(harness.workspace);
    const chat = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy });
    await expect(chat.send("字".repeat(6000), large)).rejects.toThrow("saved chat limit");
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(harness.workspace).toEqual(before);
    expect(activeEditorProjects.size).toBe(0);
  });

  it.each(["queued", "resume"])("holds a saved request if history grows before %s and permits one later attempt", async mode => {
    const current = () => harness.workspace.projects[0];
    const rows = () => current().editorChat!.messages;
    const key = editorRunKey(scope.ownerEmail, scope.brandId, current().id);
    activeEditorProjects.add(key);
    const chat = useEditorChat(current(), { onSeek: vi.fn() });
    expect(await chat.send("Use the notes", large, undefined, [], { executionMode: "plan" })).toBe(true);
    activeEditorProjects.delete(key);
    const pending = structuredClone(rows().at(-1)!);
    const user = structuredClone(rows().at(-2)!);
    // Material added to the earlier conversation fits while paused, but
    // there is no space to copy that context into a new planning request.
    rows().unshift(...["A", "B"].map(id => ({
      id, role: "assistant" as const, status: "ready" as const, text: "字".repeat(6000),
      createdAt: "2026-10-25T10:00:00Z",
    })));
    expect(new TextEncoder().encode(JSON.stringify(rows())).length).toBeLessThan(400000);
    if (mode === "queued") {
      chat.state.messages = rows();
      harness.effects[1]();
      await new Promise(resolve => setTimeout(resolve, 0));
    } else {
      chat.stop();
      await chat.resume(pending.id);
    }
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(rows().at(-1)).toMatchObject({
      status: "stopped", planningAttempted: false, pendingAddition: true, usedCredits: 0,
      request: pending.request,
    });
    expect(rows().at(-2)).toEqual(user);
    for (const message of rows().slice(0, 2)) message.text = "Done";
    harness.editorChat.mockRejectedValueOnce(Error("Offline"));
    await chat.resume(pending.id);
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0]).toMatchObject(pending.request!);
  });

  it.each(["send", "queued", "resume"])("preserves eight references with exactly 40,000 characters through %s", async mode => {
    const project = harness.workspace.projects[0];
    const key = editorRunKey(scope.ownerEmail, scope.brandId, project.id);
    if (mode !== "send") activeEditorProjects.add(key);
    const chat = useEditorChat(project, { onSeek: vi.fn() });
    harness.editorChat.mockImplementation(async request => ({
      ...savedMessage().plan, requestId: request.requestId, message: "Selected", actions: [],
    }));
    const references = [...assets.slice(0, 4), ...full, detail];
    expect(await chat.send("Only these sections", references, range, [], options)).toBe(true);
    const current = harness.workspace.projects[0];
    const reopened = normalizeEditorChatState(JSON.parse(JSON.stringify(current.editorChat)))!;
    current.editorChat = reopened;
    const user = reopened.messages.at(-2)!;
    expect(user.references).toEqual(references);
    expect(user.request).toMatchObject({ references, range, ...options });
    if (mode !== "send") {
      const queued = reopened.messages.at(-1)!;
      expect(queued).toMatchObject({ pendingAddition: true, usedCredits: 0, planningAttempted: false });
      expect(queued.request).toEqual(user.request);
      expect(harness.editorChat).not.toHaveBeenCalled();
      activeEditorProjects.delete(key);
      if (mode === "resume") {
        chat.stop();
        const refreshed = useEditorChat(current, { onSeek: vi.fn() });
        expect(harness.editorChat).not.toHaveBeenCalled();
        await refreshed.resume(queued.id);
      } else {
        chat.state.messages = reopened.messages;
        harness.effects[1]();
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      chat.state.messages = harness.workspace.projects[0].editorChat!.messages;
      harness.effects[1]();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0]).toMatchObject({
      requestId: user.requestId, references, range, ...options, mode: "ask", maxCredits: 200,
    });
  });
});

describe("continuing a stopped local sound instruction", () => {
  const prompt = "Mute only from 1.001 to 1.023 seconds.";
  const ranges = [{ start: 0, end: 2 }, { start: 8, end: 10 }];
  const range = { start: 0, end: 10 };
  const assets = Array.from({ length: 7 }, (_, i) => ({ assetId: "asset-" + i }));
  const detail = { name: "Hook + CTA", text: JSON.stringify({ selectedRanges: ranges }) };
  const current = () => harness.workspace.projects[0];
  const last = () => current().editorChat!.messages.at(-1)!;
  function usePaused(text = prompt, plan = false) {
    const project = current();
    harness.workspace.assets[0].status = "ready";
    project.clips = ["first", "other"].map((id, i) => ({
      id, assetId: "video", track: "video", lane: i + 1,
      label: "Scene", color: "blue", locked: false, start: 0, duration: 10, inPoint: 0, outPoint: 10,
    }));
    const key = editorRunKey(scope.ownerEmail, scope.brandId, project.id);
    activeEditorProjects.add(key);
    const chat = useEditorChat(project, { onSeek: vi.fn() });
    return enqueue(chat, key, text, plan);
  }
  async function enqueue(chat: ReturnType<typeof useEditorChat>, key: string, text: string, plan: boolean) {
    expect(await chat.send(text, [...assets, detail], range, ["first"], {
      executionMode: plan ? "plan" : "execute", ranges,
    })).toBe(true);
    activeEditorProjects.delete(key);
    chat.stop();
    await new Promise(resolve => setTimeout(resolve, 0));
    const saved = current();
    saved.editorChat = normalizeEditorChatState(JSON.parse(JSON.stringify(saved.editorChat)));
    saved.editorChat!.maxCredits = 15;
    expect(last()).toMatchObject({ status: "stopped", pendingAddition: true, planningAttempted: false, usedCredits: 0 });
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(current().revisions).toHaveLength(0);
  }

  it("applies only the original selection once on manual resume, preserving history, scope and the lower cap", async () => {
    await usePaused();
    const chat = useEditorChat(current(), { onSeek: vi.fn() }), id = last().id;
    const before = structuredClone(current());
    await Promise.all([chat.resume(id), chat.resume(id)]);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(harness.provider).not.toHaveBeenCalled();
    expect(harness.analyzeMedia).not.toHaveBeenCalled();
    expect(current().editorChat!.maxCredits).toBe(15);
    expect(current().editorChat!.messages.slice(0, -1)).toEqual(before.editorChat!.messages.slice(0, -1));
    expect(last()).toMatchObject({ id, status: "completed", usedCredits: 0, creditReceipts: [],
      creditReceiptsComplete: true, selectedClipIds: ["first"], range, ranges });
    expect(last().pendingAddition).toBeUndefined();
    expect(current().clips[0].audioMix?.gainKeys).toHaveLength(4);
    expect(current().clips[1]).toEqual(before.clips[1]);
    expect(current().revisions).toHaveLength(2);
    expect(activeEditorProjects.size).toBe(0);
  });

  it.each(["gap", "missing", "locked", "changed", "brand", "interrupted", "receipt"])(
    "holds an unsafe paused mute without dispatch or a new receipt (%s)", async reason => {
      await usePaused(reason === "gap" ? "Mute only from 3 to 4 seconds." : prompt);
      const chat = useEditorChat(current(), { onSeek: vi.fn() });
      if (reason === "missing") current().clips.shift();
      if (reason === "locked") current().clips[0].locked = true;
      if (reason === "changed") current().editorChat!.messages.at(-2)!.text += " changed";
      if (reason === "brand") harness.brand = "different";
      if (reason === "interrupted") harness.update.mockRejectedValueOnce(Error("Workspace changed"));
      if (reason === "receipt") last().usedCredits = 5;
      const before = structuredClone(current());
      await chat.resume(last().id);
      expect(harness.editorChat).not.toHaveBeenCalled();
      expect(current()).toEqual(before);
      expect(activeEditorProjects.size).toBe(0);
    }
  );

  it.each(["attempted", "legacy", "plan"])("keeps the existing planner path and identity for %s", async reason => {
    await usePaused(prompt, reason === "plan");
    const chat = useEditorChat(current(), { onSeek: vi.fn() });
    const row = last();
    if (reason !== "plan") {
      row.pendingAddition = undefined;
      row.planningAttempted = reason === "attempted" ? true : undefined;
      row.usedCredits = 5;
    }
    const original = structuredClone(row.request);
    harness.editorChat.mockRejectedValueOnce(Error("Planning unavailable"));
    await chat.resume(row.id);
    expect(harness.editorChat).toHaveBeenCalledOnce();
    const planned = harness.editorChat.mock.calls[0][0];
    if (reason !== "plan") expect(planned).toEqual(original);
    else expect(planned).toMatchObject({ requestId: original!.requestId, maxCredits: 15, executionMode: "plan" });
    expect(current().revisions).toHaveLength(0);
    expect(current().clips[0].audioMix).toBeUndefined();
  });
});

describe("saved additions and input retention", () => {
  it.each([false, true])("rejects an oversized draft before saving, queueing or contacting a provider (busy=%s)", async externalBusy => {
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
      externalBusy,
    });
    const prompt = "a".repeat(6000) + "Z";
    await expect(chat.send(prompt)).resolves.toBe(false);
    expect(harness.update).not.toHaveBeenCalled();
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(activeEditorProjects.size).toBe(0);
  });
  it("rejects a failed initial request save so the composer can restore its input", async () => {
    harness.update.mockRejectedValue(new Error("The workspace has not loaded"));
    const before = structuredClone(harness.workspace);
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
    });

    await expect(chat.send("Keep this exact instruction")).rejects.toThrow(
      "The workspace has not loaded"
    );

    expect(harness.workspace).toEqual(before);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(activeEditorProjects.size).toBe(0);
  });

  it.each([false, true])("removes the rejected optimistic request while keeping a concurrent edit (busy=%s)", async externalBusy => {
    const before = structuredClone(savedMessage());
    const visible = deferred();
    const reject = deferred();
    const chat = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy });
    harness.update.mockImplementationOnce(async (
      update: (w: WorkspaceDocument) => WorkspaceDocument,
      undo: (w: WorkspaceDocument) => WorkspaceDocument
    ) => {
      harness.workspace = update(harness.workspace);
      visible.resolve();
      await reject.promise;
      harness.workspace = undo(harness.workspace);
      throw new Error("A newer workspace copy exists.");
    });
    const request = chat.send("Keep the full original draft");
    const rejection = expect(request).rejects.toThrow("A newer workspace copy exists.");
    await visible.promise;
    const current = harness.workspace.projects[0];
    expect(current.editorChat!.messages.at(-2)?.text).toBe("Keep the full original draft");
    expect(current.editorChat!.messages.at(-1)?.status).toBe(externalBusy ? "stopped" : "planning");
    const later = { id: "later", role: "user" as const, text: "My later edit", createdAt: before.createdAt };
    harness.workspace = { ...harness.workspace, projects: [{ ...current, title: "New title",
      editorChat: { ...current.editorChat!, messages: [...current.editorChat!.messages, later] } }] };
    reject.resolve();
    await rejection;
    expect(harness.workspace.projects[0].title).toBe("New title");
    expect(harness.workspace.projects[0].editorChat!.messages).toEqual([before, later]);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(activeEditorProjects.size).toBe(0);
  });

  it("restores the original saved request and known zero cost when its resume save is rejected", async () => {
    const chat = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn(), externalBusy: true });
    await chat.send("Keep my saved addition and its request ID");
    const before = structuredClone(harness.workspace.projects[0].editorChat!.messages);
    const addition = before.at(-1)!;
    expect(addition.usedCredits).toBe(0);
    harness.update.mockImplementationOnce(async (
      update: (w: WorkspaceDocument) => WorkspaceDocument,
      undo: (w: WorkspaceDocument) => WorkspaceDocument
    ) => {
      harness.workspace = update(harness.workspace);
      expect(harness.workspace.projects[0].editorChat!.messages.at(-1)?.status).toBe("planning");
      harness.workspace = undo(harness.workspace);
      throw new Error("A newer workspace copy exists.");
    });
    await chat.resume(addition.id);
    expect(harness.workspace.projects[0].editorChat!.messages).toEqual(before);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(activeEditorProjects.size).toBe(0);
  });

  it("holds a saved addition for explicit resume when its parent was rejected", async () => {
    const saving = deferred();
    const release = deferred();
    const project = harness.workspace.projects[0];
    const chat = useEditorChat(project, { onSeek: vi.fn() });
    harness.update.mockImplementationOnce(async (
      update: (w: WorkspaceDocument) => WorkspaceDocument,
      undo: (w: WorkspaceDocument) => WorkspaceDocument
    ) => {
      harness.workspace = update(harness.workspace);
      saving.resolve();
      await release.promise;
      harness.workspace = undo(harness.workspace);
      throw new Error("Save rejected");
    });
    const failed = expect(chat.send("Apply this change")).rejects.toThrow("Save rejected");
    await saving.promise;
    await chat.send("Make that change shorter");
    release.resolve();
    await failed;
    const messages = harness.workspace.projects[0].editorChat!.messages;
    expect(messages.map(m => m.text)).not.toContain("Apply this change");
    // Simulate the chat state the addition effect sees once the run ends.
    chat.state.messages = messages;
    harness.effects[1]();
    await Promise.resolve();
    expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
      text: "Your addition is saved. Resume it when you're ready.",
      pendingAddition: true,
      planningAttempted: false,
      usedCredits: 0,
    });
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(activeEditorProjects.size).toBe(0);
  });

  it.each(["stop", "unmount"] as const)(
    "keeps a durable but unattempted request at zero credits after %s during its first save",
    async cancellation => {
      const saving = deferred();
      const release = deferred();
      const chat = useEditorChat(harness.workspace.projects[0], { onSeek: vi.fn() });
      harness.update.mockImplementationOnce(async (
        update: (w: WorkspaceDocument) => WorkspaceDocument
      ) => {
        harness.workspace = update(harness.workspace);
        saving.resolve();
        await release.promise;
        return harness.workspace;
      });
      const submitted = chat.send("Keep this instruction for later");
      await saving.promise;
      if (cancellation === "stop") chat.stop();
      else for (const cleanup of harness.cleanups) cleanup();
      release.resolve();
      expect(await submitted).toBe(true);
      expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
        status: "stopped",
        planningAttempted: false,
        usedCredits: 0,
        creditReceipts: [],
        creditReceiptsComplete: true,
        request: { prompt: "Keep this instruction for later" },
      });
      expect(harness.editorChat).not.toHaveBeenCalled();
      expect(activeEditorProjects.size).toBe(0);
    }
  );

  it("retains every accepted addition when more than thirty are submitted", async () => {
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
      externalBusy: true,
    });
    for (let index = 0; index < 35; index++) {
      expect(await chat.send(`Instruction ${index}`)).toBe(true);
    }
    const messages = harness.workspace.projects[0].editorChat!.messages;
    expect(messages.filter(message => message.pendingAddition)).toHaveLength(
      35
    );
    expect(
      messages.filter(message => message.role === "user").map(m => m.text)
    ).toEqual(Array.from({ length: 35 }, (_, index) => `Instruction ${index}`));
    expect(messages.some(message => message.id === "message")).toBe(true);
    expect(harness.editorChat).not.toHaveBeenCalled();
  });

  it("rejects an oversized addition before discarding accepted instructions", async () => {
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
      externalBusy: true,
    });
    const reference = { name: "notes", text: "a".repeat(16000) };
    for (let index = 0; index < 8; index++)
      await chat.send(`Keep accepted addition ${index}`, [reference]);
    const before = structuredClone(harness.workspace);
    await expect(
      chat.send("Do not lose this next draft", [reference])
    ).rejects.toThrow("saved chat limit");
    expect(harness.workspace).toEqual(before);
    expect(harness.editorChat).not.toHaveBeenCalled();
  });

  it("blocks a stale multi-source transcription quote before the first cloud call", async () => {
    const project = harness.workspace.projects[0];
    harness.workspace.assets[0].duration = 30;
    harness.workspace.assets.push({ ...harness.workspace.assets[0], id: "long", duration: 61 });
    const plan = savedMessage().plan!;
    plan.actions = [{
      ...plan.actions[0], kind: "transcribe", assetIds: ["video", "long"],
      replace: true, credits: 4,
    }];
    const chat = useEditorChat(project, { onSeek: vi.fn(), externalBusy: true });
    await chat.resume("message");
    expect(harness.transcribeMedia).not.toHaveBeenCalled();
    expect(savedMessage().plan!.actions[0]).toMatchObject({
      status: "blocked", error: expect.stringContaining("credit quote"),
    });
    expect(savedMessage().usedCredits).toBe(5);
  });

  it("resumes a single-range addition without replacing captions outside its saved range", async () => {
    harness.workspace.assets[0].duration = 30;
    const project = harness.workspace.projects[0];
    project.duration = 30;
    project.clips = [
      {
        id: "clip",
        assetId: "video",
        track: "video",
        start: 0,
        duration: 30,
        inPoint: 0,
        outPoint: 30,
        speed: 1,
      },
    ] as EditProject["clips"];
    project.transcript = [
      { id: "before", start: 0, end: 5, text: "Keep before" },
      { id: "inside", start: 12, end: 18, text: "Replace inside" },
      { id: "after", start: 25, end: 30, text: "Keep after" },
    ];
    const chat = useEditorChat(project, {
      onSeek: vi.fn(),
      externalBusy: true,
    });
    const references = [{ name: "style", text: "Use sentence case" }];
    await chat.send(
      "Replace captions in this selection",
      references,
      { start: 10, end: 20 },
      ["clip"]
    );
    const addition = harness.workspace.projects[0].editorChat!.messages.at(-1)!;
    const request = structuredClone(addition.request);
    chat.stop();
    harness.editorChat.mockResolvedValue({
      ...savedMessage().plan!,
      requestId: addition.requestId,
      message: "Replacing the selected captions",
      actions: [
        {
          id: "captions",
          kind: "transcribe",
          assetIds: ["video"],
          replace: true,
          label: "Captions",
          reason: "Requested",
          requestExcerpt: "Replace captions",
          scope: "requested",
          status: "pending",
          credits: 2,
          dependsOn: [],
        },
      ],
    });
    harness.transcribeMedia.mockResolvedValue({
      segments: [
        { id: "new", start: 0, end: 30, text: "New measured captions" },
      ],
    });

    await chat.resume(addition.id);

    expect(harness.editorChat).toHaveBeenCalledTimes(1);
    expect(harness.editorChat.mock.calls[0][0]).toMatchObject(request!);
    const current = harness.workspace.projects[0];
    const resumed = current.editorChat!.messages.find(
      m => m.id === addition.id
    )!;
    expect(resumed).toMatchObject({
      range: { start: 10, end: 20 },
      selectedClipIds: ["clip"],
      references,
      usedCredits: 7,
      status: "completed",
    });
    expect(harness.transcribeMedia.mock.calls[0][7]).toEqual({
      messageId: addition.id, actionId: "captions",
    });
    expect(current.transcript).toEqual([
      { id: "before", start: 0, end: 5, text: "Keep before" },
      expect.objectContaining({
        start: 10,
        end: 20,
        text: "New measured captions",
      }),
      { id: "after", start: 25, end: 30, text: "Keep after" },
    ]);
  });

  it("counts a resumed addition's first planning charge against its saved cap", async () => {
    harness.workspace.projects[0].editorChat!.maxCredits = 5;
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
      externalBusy: true,
    });
    await chat.send("Review this source");
    const addition = harness.workspace.projects[0].editorChat!.messages.at(-1)!;
    chat.stop();
    harness.editorChat.mockResolvedValue({
      ...savedMessage().plan!,
      requestId: addition.requestId,
      message: "Reviewing the source",
      actions: [{ ...savedMessage().plan!.actions[0], credits: 5 }],
    });
    await chat.resume(addition.id);

    expect(harness.editorChat).toHaveBeenCalledTimes(1);
    expect(harness.analyzeMedia).not.toHaveBeenCalled();
    expect(
      harness.workspace.projects[0].editorChat!.messages.at(-1)
    ).toMatchObject({
      usedCredits: 5,
      plan: { actions: [expect.objectContaining({ status: "pending" })] },
    });
  });

  it.each(["stop", "unmount"] as const)(
    "starts no planning after %s during an addition's resume save",
    async cancellation => {
      const chat = useEditorChat(harness.workspace.projects[0], {
        onSeek: vi.fn(),
        externalBusy: true,
      });
      await chat.send("Keep this addition saved");
      const addition =
        harness.workspace.projects[0].editorChat!.messages.at(-1)!;
      chat.stop();
      const saving = deferred();
      const release = deferred();
      harness.update.mockImplementation(
        async (updater: (w: WorkspaceDocument) => WorkspaceDocument) => {
          harness.workspace = updater(harness.workspace);
          saving.resolve();
          await release.promise;
          return harness.workspace;
        }
      );
      const resuming = chat.resume(addition.id);
      await saving.promise;
      if (cancellation === "stop") chat.stop();
      else for (const cleanup of harness.cleanups) cleanup();
      release.resolve();
      await resuming;
      expect(harness.editorChat).not.toHaveBeenCalled();
      expect(activeEditorProjects.size).toBe(0);
      expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
        request: addition.request,
        status: "stopped",
        pendingAddition: true,
        planningAttempted: false,
        usedCredits: 0,
        creditReceiptsComplete: true,
      });
    }
  );

  it("adds current conversation only to an unattempted addition, then retries its exact saved body", async () => {
    const parentPlan = savedMessage().plan!;
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
      externalBusy: true,
    });
    await chat.send("Make that calmer");
    const addition = harness.workspace.projects[0].editorChat!.messages.at(-1)!;
    await chat.send("A later instruction that must wait");
    chat.stop();
    const parent = savedMessage();
    parent.status = "completed";
    parent.text = "The current source review is saved";
    const calls: string[] = [];
    harness.editorChat.mockImplementation(async request => {
      const saved = harness.workspace.projects[0].editorChat!.messages.find(
        m => m.id === addition.id
      )!;
      expect(saved.planningAttempted).toBe(true);
      expect(saved.text).toBe(EDITOR_PLANNING_PLACEHOLDER);
      expect(saved.request).toEqual(request);
      calls.push(JSON.stringify(request));
      if (calls.length === 1) throw new Error("Response connection was lost");
      return {
        ...parentPlan,
        requestId: request.requestId,
        message: "Ready",
        actions: [],
      };
    });

    await chat.resume(addition.id);
    const firstRequest = JSON.parse(calls[0]);
    expect(firstRequest.history).toEqual([
      { role: "assistant", text: "The current source review is saved" },
    ]);
    expect(JSON.stringify(firstRequest.history)).not.toContain(
      "A later instruction"
    );
    savedMessage().text = "New context after the original attempt";
    await chat.resume(addition.id);

    expect(calls).toHaveLength(2);
    expect(calls[1]).toBe(calls[0]);
    expect(
      harness.workspace.projects[0].editorChat!.messages.find(
        m => m.id === addition.id
      )
    ).toMatchObject({
      planningAttempted: true,
      usedCredits: 5,
      status: "completed",
    });
  });

  it("preserves a legacy addition's request body when its attempt state is unknown", async () => {
    const plan = savedMessage().plan!;
    const chat = useEditorChat(harness.workspace.projects[0], {
      onSeek: vi.fn(),
      externalBusy: true,
    });
    await chat.send("Legacy saved addition");
    const addition = harness.workspace.projects[0].editorChat!.messages.at(-1)!;
    delete addition.planningAttempted;
    const request = structuredClone(addition.request);
    chat.stop();
    harness.editorChat.mockResolvedValue({
      ...plan,
      message: "Ready",
      actions: [],
    });

    await chat.resume(addition.id);

    expect(harness.editorChat.mock.calls[0][0]).toEqual(request);
    expect(harness.editorChat.mock.calls[0][0]).not.toHaveProperty("history");
  });
});

describe("Reel catalog overlay pixel checks", () => {
  const useOverlayFixture = (
    kind: "shared-media" | "catalog-effect",
    insert = true
  ) => {
    const project = harness.workspace.projects[0];
    project.aspectRatio = "9:16";
    project.frameRate = 30;
    project.clips = [
      {
        id: "source-clip",
        assetId: "video",
        track: "video",
        start: 0,
        duration: 10,
        inPoint: 0,
        outPoint: 10,
        locked: false,
        label: "Source",
        color: "#ffffff",
        primaryFootage: true,
      },
    ];
    harness.workspace.assets = [
      {
        id: "video",
        kind: "video",
        status: "ready",
        duration: 10,
        width: 1080,
        height: 1920,
        name: "Source.mp4",
        url: "/source",
        createdAt: "2026-11-13",
      },
    ] as Asset[];
    const hash = "a".repeat(64);
    const item: SharedMediaCatalogItem = {
      id: `stock-${hash.slice(0, 24)}`,
      name: "Film frame",
      group: "Frames",
      designId: "frame",
      variant: "portrait",
      kind: "video",
      tags: ["frame"],
      duration: 2,
      width: 1080,
      height: 1920,
      blendMode: "screen",
      media: {
        file: `media/${hash}.mp4`,
        sha256: hash,
        bytes: 100,
        contentType: "video/mp4",
      },
      poster: {
        file: `media/${"b".repeat(64)}.png`,
        sha256: "b".repeat(64),
        bytes: 10,
        contentType: "image/png",
      },
      license: "platform-licensed",
      credits: 0,
    };
    const entry = editorEffectCatalog[0];
    const asset: Asset =
      kind === "shared-media"
        ? {
            ...sharedCatalogPlanningAssets([item])[0],
            id: "overlay-asset",
            url: "/overlay",
          }
        : ({
            id: "overlay-asset",
            kind: "video",
            name: entry.name,
            status: "ready",
            duration: entry.duration,
            width: entry.width,
            height: entry.height,
            url: "/effect",
            createdAt: "2026-11-13",
            variantGroupId: `builtin-effect:${entry.id}`,
          } as Asset);
    const action: EditorChatAction = {
      id: "overlay",
      ...(kind === "shared-media"
        ? { kind, catalogId: item.id, catalog: item }
        : { kind, catalogId: entry.id }),
      label: "Add the overlay",
      reason: "Requested",
      requestExcerpt: "Add this overlay",
      scope: "requested",
      status: "pending",
      credits: 0,
      dependsOn: [],
      ...(insert
        ? { insert: { start: 1, duration: Math.min(1, asset.duration ?? 1) } }
        : {}),
    };
    savedMessage().plan!.actions = [action];
    harness.resolveSharedCatalogAsset.mockResolvedValue(asset);
    harness.resolveCatalogEffect.mockResolvedValue(asset);
    return {
      asset,
      project,
      chat: useEditorChat(project, { onSeek: vi.fn() }),
    };
  };

  it.each(["shared-media", "catalog-effect"] as const)(
    "checks the final %s draft before saving its insertion",
    async kind => {
      const { chat, asset } = useOverlayFixture(kind);
      const original = structuredClone(harness.workspace.projects[0].clips);
      harness.overlayPreflight.mockImplementation(
        async (options: CatalogOverlayPreflightOptions) => {
          expect(harness.workspace.projects[0].clips).toEqual(original);
          expect(harness.workspace.assets).toContainEqual(asset);
          expect(options.operationClipIds).toEqual({
            overlay: ["chat-clip-overlay"],
          });
          expect(
            options.project.clips.find(clip => clip.id === "chat-clip-overlay")
          ).toMatchObject({
            assetId: asset.id,
            start: 1,
            duration: Math.min(1, asset.duration ?? 1),
            visual: { blendMode: "screen" },
          });
          return {
            checkedOperationIds: ["overlay"],
            blockedOperationIds: [],
            unverifiedOperationIds: [],
            findings: [],
            draftBinding: harness.overlayBinding(options),
          };
        }
      );
      await chat.resume("message");
      expect(harness.overlayPreflight).toHaveBeenCalledTimes(1);
      expect(harness.workspace.projects[0].clips).toHaveLength(2);
      expect(savedMessage().plan!.actions[0].status).toBe("completed");
    }
  );

  it.each([
    "blocked",
    "unverified",
    "missing-check",
    "wrong-binding",
    "failure",
  ] as const)(
    "keeps the Library asset and original timeline when pixels are %s",
    async result => {
      const { chat, asset } = useOverlayFixture("shared-media");
      const original = structuredClone(harness.workspace.projects[0]);
      harness.overlayPreflight.mockImplementation(
        async (options: CatalogOverlayPreflightOptions) => {
          if (result === "failure")
            throw new Error("Private renderer diagnostic");
          return {
            checkedOperationIds: result === "wrong-binding" ? ["overlay"] : [],
            blockedOperationIds: result === "blocked" ? ["overlay"] : [],
            unverifiedOperationIds: result === "unverified" ? ["overlay"] : [],
            findings: [],
            draftBinding:
              result === "wrong-binding"
                ? "another-draft"
                : harness.overlayBinding(options),
          };
        }
      );
      await chat.resume("message");
      const current = harness.workspace.projects[0];
      expect(current.clips).toEqual(original.clips);
      expect(current.revisions).toEqual(original.revisions);
      expect(harness.workspace.assets).toContainEqual(asset);
      expect(savedMessage().plan!.actions[0]).toMatchObject({
        status: "blocked",
      });
      expect(savedMessage().plan!.actions[0].error).toContain(
        "saved in Library"
      );
      expect(savedMessage().plan!.actions[0].error).not.toContain("Private");
    }
  );

  it.each(["version", "geometry", "source-evidence", "asset"] as const)(
    "never inserts a stale overlay after %s changes during its check",
    async change => {
      const { chat, asset } = useOverlayFixture("shared-media");
      const checking = deferred();
      const release = deferred();
      harness.overlayPreflight.mockImplementation(
        async (options: CatalogOverlayPreflightOptions) => {
          const draftBinding = harness.overlayBinding(options);
          checking.resolve();
          await release.promise;
          return {
            checkedOperationIds: ["overlay"],
            blockedOperationIds: [],
            unverifiedOperationIds: [],
            findings: [],
            draftBinding,
          };
        }
      );
      const running = chat.resume("message");
      await checking.promise;
      const current = harness.workspace.projects[0];
      if (change === "version") current.updatedAt = "2026-11-13T12:00:00.000Z";
      if (change === "geometry")
        current.clips[0].visual = { scale: 1.2 } as NonNullable<
          EditProject["clips"][number]["visual"]
        >;
      if (change === "source-evidence")
        current.sourceReviews = [
          {
            assetId: "video",
            reviewedAt: "now",
            summary: "New source evidence",
          },
        ] as NonNullable<EditProject["sourceReviews"]>;
      if (change === "asset")
        harness.workspace.assets.find(item => item.id === "video")!.width = 720;
      const expectedClips = structuredClone(current.clips);
      release.resolve();
      await running;
      expect(harness.workspace.projects[0].clips).toEqual(expectedClips);
      expect(harness.workspace.assets).toContainEqual(asset);
      expect(savedMessage().plan!.actions[0]).toMatchObject({
        status: "blocked",
        error: expect.stringContaining("timeline changed"),
      });
    }
  );

  it("rechecks the exact project inside a delayed final workspace mutation", async () => {
    const { chat } = useOverlayFixture("catalog-effect");
    let checked = false;
    let changed = false;
    harness.overlayPreflight.mockImplementation(
      async (options: CatalogOverlayPreflightOptions) => {
        checked = true;
        return {
          checkedOperationIds: ["overlay"],
          blockedOperationIds: [],
          unverifiedOperationIds: [],
          findings: [],
          draftBinding: harness.overlayBinding(options),
        };
      }
    );
    harness.update.mockImplementation(
      async (updater: (workspace: WorkspaceDocument) => WorkspaceDocument) => {
        if (checked && !changed) {
          changed = true;
          harness.workspace.projects[0].clips[0].label =
            "Manual change after inspection";
        }
        harness.workspace = updater(harness.workspace);
        return harness.workspace;
      }
    );
    await chat.resume("message");
    expect(changed).toBe(true);
    expect(harness.workspace.projects[0].clips).toHaveLength(1);
    expect(harness.workspace.projects[0].clips[0].label).toBe(
      "Manual change after inspection"
    );
    expect(savedMessage().plan!.actions[0].error).toContain("timeline changed");
  });

  it("preserves an addition submitted while an unchanged overlay draft is being checked", async () => {
    const { chat } = useOverlayFixture("shared-media");
    const checking = deferred();
    const release = deferred();
    harness.overlayPreflight.mockImplementation(
      async (options: CatalogOverlayPreflightOptions) => {
        const draftBinding = harness.overlayBinding(options);
        checking.resolve();
        await release.promise;
        return {
          checkedOperationIds: ["overlay"],
          blockedOperationIds: [],
          unverifiedOperationIds: [],
          findings: [],
          draftBinding,
        };
      }
    );
    const running = chat.resume("message");
    await checking.promise;
    expect(await chat.send("Keep the newer title instruction")).toBe(true);
    release.resolve();
    await running;
    expect(harness.workspace.projects[0].clips).toHaveLength(2);
    expect(
      harness.workspace.projects[0].editorChat!.messages.some(
        message =>
          message.role === "user" &&
          message.text === "Keep the newer title instruction"
      )
    ).toBe(true);
    expect(
      harness.workspace.projects[0].editorChat!.messages.at(-1)?.pendingAddition
    ).toBe(true);
    expect(savedMessage().plan!.actions[0].status).toBe("completed");
  });

  it.each(["stop", "unmount"] as const)(
    "applies no overlay after %s during the pixel check",
    async cancellation => {
      const { chat, asset } = useOverlayFixture("shared-media");
      const checking = deferred();
      const release = deferred();
      harness.overlayPreflight.mockImplementation(
        async (options: CatalogOverlayPreflightOptions) => {
          const draftBinding = harness.overlayBinding(options);
          checking.resolve();
          await release.promise;
          return {
            checkedOperationIds: ["overlay"],
            blockedOperationIds: [],
            unverifiedOperationIds: [],
            findings: [],
            draftBinding,
          };
        }
      );
      const running = chat.resume("message");
      await checking.promise;
      if (cancellation === "stop") chat.stop();
      else for (const cleanup of harness.cleanups) cleanup();
      release.resolve();
      await running;
      expect(harness.workspace.projects[0].clips).toHaveLength(1);
      expect(harness.workspace.assets).toContainEqual(asset);
      expect(savedMessage().status).toBe("stopped");
    }
  );

  it.each(["shared-media", "catalog-effect"] as const)(
    "does not inspect pixels for a Library-only %s request",
    async kind => {
      const { chat, asset } = useOverlayFixture(kind, false);
      await chat.resume("message");
      expect(harness.overlayPreflight).not.toHaveBeenCalled();
      expect(harness.workspace.assets).toContainEqual(asset);
      expect(harness.workspace.projects[0].clips).toHaveLength(1);
      expect(savedMessage().plan!.actions[0].status).toBe("completed");
    }
  );

  it("also blocks an obscuring built-in effect while retaining its Library file", async () => {
    const { chat, asset } = useOverlayFixture("catalog-effect");
    harness.overlayPreflight.mockImplementation(
      async (options: CatalogOverlayPreflightOptions) => ({
        checkedOperationIds: [],
        blockedOperationIds: ["overlay"],
        unverifiedOperationIds: [],
        findings: [],
        draftBinding: harness.overlayBinding(options),
      })
    );
    await chat.resume("message");
    expect(harness.overlayPreflight).toHaveBeenCalledTimes(1);
    expect(harness.workspace.projects[0].clips).toHaveLength(1);
    expect(harness.workspace.assets).toContainEqual(asset);
    expect(savedMessage().plan!.actions[0].status).toBe("blocked");
  });

  it("preserves shared audio insertion without invoking a visual check", async () => {
    const { chat, asset } = useOverlayFixture("shared-media");
    const catalog: SharedMediaCatalogItem = {
      id: asset.catalog!.id,
      designId: "audio",
      name: "Sound",
      group: "Audio",
      variant: "original",
      tags: [],
      kind: "audio",
      duration: 2,
      waveform: Array(64).fill(0.5),
      credits: 0,
      license: "platform-licensed",
      media: {
        ...asset.catalog!.media,
        file: `media/${asset.catalog!.media.sha256}.mp3`,
        contentType: "audio/mpeg",
      },
    };
    const audio = {
      ...sharedCatalogPlanningAssets([catalog])[0],
      id: asset.id,
      url: "/audio",
    };
    harness.resolveSharedCatalogAsset.mockResolvedValue(audio);
    savedMessage().plan!.actions[0] = {
      ...savedMessage().plan!.actions[0],
      kind: "shared-media",
      catalogId: catalog.id,
      catalog,
    } as EditorChatAction;
    await chat.resume("message");
    expect(harness.overlayPreflight).not.toHaveBeenCalled();
    expect(
      harness.workspace.projects[0].clips.find(
        clip => clip.id === "chat-clip-overlay"
      )
    ).toMatchObject({ assetId: asset.id, track: "audio" });
    expect(savedMessage().plan!.actions[0].status).toBe("completed");
  });
});

describe("quoted revision authorizations", () => {
  const prompt = "Lower only the selected audio";
  function useRevisionTest(externalBusy: boolean) {
    harness.specialist = true;
    harness.workspace.assets[0].status = "ready";
    const project = harness.workspace.projects[0];
    project.clips = [{
      id: "original", assetId: "video", track: "video", label: "Original",
      start: 0, duration: 10, inPoint: 0, outPoint: 10, locked: false, color: "#222222",
    }];
    project.editorChat!.maxCredits = 2;
    const chat = useEditorChat(project, { onSeek: vi.fn(), externalBusy });
    return { project, chat };
  }

  it("executes an exact level and a caption with zero planner calls and no paid AI",async()=>{
    const {chat}=useRevisionTest(false);
    expect(await chat.send("Set the selected clip volume to 50%",[],undefined,["original"],{},0)).toBe(true);
    let project=harness.workspace.projects[0];
    expect(project.clips[0].volume).toBe(.5);
    expect(project.editorChat!.messages.at(-1)).toMatchObject({status:"completed",usedCredits:0,creditReceipts:[]});
    const next=useEditorChat(project,{onSeek:vi.fn()});
    expect(await next.send('Aggiungi il sottotitolo "Questa è la prova."',[],{start:1,end:3},[],{},0)).toBe(true);
    project=harness.workspace.projects[0];
    expect(project.transcript).toMatchObject([{start:1,end:3,text:"Questa è la prova."}]);
    expect(harness.editorChat).not.toHaveBeenCalled();
  });
  it.each(["same","changed","locked","removed","lost price"])("checks the exact stored zero-cost target on resume · %s", async change=>{
    const {chat}=useRevisionTest(true);
    expect(await chat.send("Set the selected clip volume to 42%",[],undefined,["original"],{},0)).toBe(true);
    chat.stop();
    const project=harness.workspace.projects[0];
    project.editorChat=normalizeEditorChatState(JSON.parse(JSON.stringify(project.editorChat)));
    const saved=project.editorChat!.messages.at(-1)!;
    expect(saved).toMatchObject({planningAttempted:false,pendingAddition:true,usedCredits:0,request:{
      acceptedCredits:0,localEditBinding:expect.stringMatching(/^[a-f0-9]{64}$/)}});
    if(change==="changed") project.clips[0].volume=.63;
    if(change==="locked") project.clips[0].locked=true;
    if(change==="removed") project.clips=[];
    if(change==="lost price") delete saved.request!.acceptedCredits;
    const next=useEditorChat(project,{onSeek:vi.fn()});
    await next.resume(saved.id);
    const current=harness.workspace.projects[0];
    expect(harness.editorChat).not.toHaveBeenCalled();
    if(change==="same") {
      expect(current.clips[0].volume).toBe(.42);
      expect(current.editorChat!.messages.at(-1)).toMatchObject({status:"completed",usedCredits:0});
      expect(current.editorChat!.messages.at(-1)?.pendingAddition).toBeFalsy();
    } else {
      expect(current.clips[0]?.volume).toBe(change==="changed"?.63:undefined);
      expect(current.editorChat!.messages.at(-1)).toMatchObject({usedCredits:0,pendingAddition:true,planningAttempted:false});
      if (change === "locked" || change === "removed") {
        current.editorChat = normalizeEditorChatState(JSON.parse(JSON.stringify(current.editorChat)));
        const reopened = useEditorChat(current, { onSeek: vi.fn() });
        expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
          text: change === "locked" ? ORIGINAL_CLIP_LOCKED : exactProblems.volume,
          status: "stopped", creditReceipts: [], creditReceiptsComplete: true,
        });
        expect(harness.editorChat).not.toHaveBeenCalled();
        if (change === "locked") {
          harness.workspace.projects[0].clips[0].locked = false;
          await reopened.resume(saved.id);
          expect(harness.workspace.projects[0].clips[0].volume).toBe(.42);
          expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
            status: "completed", usedCredits: 0,
          });
          expect(harness.editorChat).not.toHaveBeenCalled();
        }
      }
    }
  });
  it("keeps plan-only outside the zero-credit path and never bills a stale local approval",async()=>{
    const {chat}=useRevisionTest(false);
    await expect(chat.send("Set the selected clip volume to 50%",[],undefined,["original"],{executionMode:"plan"},0)).rejects.toThrow(CREDIT_QUOTE_CHANGED);
    expect(harness.update).not.toHaveBeenCalled();
    expect(harness.editorChat).not.toHaveBeenCalled();
  });
  function rejectReference() {
    harness.editorChat.mockImplementationOnce(async (_input, options) => {
      options.onCreditReceipt(undefined);
      throw new PlatformApiError(REFERENCE_UNAVAILABLE, 404, [], undefined, "editor_reference_unavailable");
    });
  }

  it.each([false, true])("saves a definitive reference rejection with no recovery purchase (queued %s)", async queued => {
    const { chat, project } = useRevisionTest(queued);
    project.editorChat!.maxCredits = 5;
    rejectReference();
    await chat.send(prompt, [{ assetId: "video" }], undefined, ["original"], {}, 5);
    if (queued) {
      chat.stop();
      const p = harness.workspace.projects[0];
      await useEditorChat(p, { onSeek: vi.fn() }).resume(p.editorChat!.messages.at(-1)!.id);
    }
    const p = harness.workspace.projects[0];
    p.editorChat = normalizeEditorChatState(JSON.parse(JSON.stringify(p.editorChat)));
    const message = p.editorChat!.messages.at(-1)!;
    expect(message).toMatchObject({
      text: REFERENCE_UNAVAILABLE, status: "failed", request: { acceptedCredits: 5 },
      usedCredits: 0, creditReceipts: [], creditReceiptsComplete: true, planningAttempted: false,
    });
    expect(unplannedReference(message)).toBe(true);
    await useEditorChat(p, { onSeek: vi.fn() }).resume(message.id);
    expect(harness.editorChat).toHaveBeenCalledOnce();
  });

  it.each(["lost", "settled", "reserved"] as const)(
    "never erases an earlier %s result when the reference disappears on recovery", async status => {
      const { chat, project } = useRevisionTest(false);
      project.editorChat!.maxCredits = 5;
      const receipt = status === "lost" ? undefined : {
        id: "original-receipt", credits: status === "settled" ? 5 : 0, status,
      };
      harness.editorChat.mockImplementationOnce(async (_input, options) => {
        options.onCreditReceipt(receipt);
        // Even identical text cannot prove a reference preflight rejection.
        throw new Error(REFERENCE_UNAVAILABLE);
      });
      await chat.send(prompt, [{ assetId: "video" }], undefined, ["original"], {}, 5);
      const p = harness.workspace.projects[0];
      const saved = p.editorChat!.messages.at(-1)!;
      expect(unplannedReference(saved)).toBe(false);
      rejectReference();
      await useEditorChat(p, { onSeek: vi.fn() }).resume(saved.id);
      expect(harness.editorChat).toHaveBeenCalledTimes(2);
      expect(harness.editorChat.mock.calls[1][0].requestId).toBe(saved.request!.requestId);
      const after = normalizeEditorChatState(harness.workspace.projects[0].editorChat)!.messages.at(-1)!;
      expect(unplannedReference(after)).toBe(false);
      expect(after).toMatchObject({
        text: REFERENCE_UNAVAILABLE, status: "failed", usedCredits: 5, planningAttempted: true,
        creditReceipts: receipt ? [receipt] : [], creditReceiptsComplete: !!receipt,
      });
    }
  );

  it("preserves the two-credit quote and original target through Stop, normalization and explicit resume", async () => {
    const { chat } = useRevisionTest(true);
    await chat.send(prompt, [], undefined, ["original"], { executionMode: "plan" }, 2);
    chat.stop();
    const project = harness.workspace.projects[0];
    project.editorChat = normalizeEditorChatState(JSON.parse(JSON.stringify(project.editorChat)));
    const saved = project.editorChat!.messages.at(-1)!;
    expect(saved).toMatchObject({
      maxCredits: 2, usedCredits: 0, pendingAddition: true, planningAttempted: false,
      request: { acceptedCredits: 2, prompt, maxCredits: 2, selectedClipIds: ["original"] },
    });
    harness.editorChat.mockImplementationOnce(async (input, options) => {
      options.onCreditReceipt({ id: "received", status: "settled", credits: 2 });
      return {
        requestId: input.requestId, projectId: project.id, projectUpdatedAt: project.updatedAt,
        message: "Ready", actions: [], blockedReasons: [], planCredits: 2, totalCredits: 2,
      };
    });
    const reopened = useEditorChat(project, { onSeek: vi.fn() });
    expect(harness.editorChat).not.toHaveBeenCalled();
    await reopened.resume(saved.id);
    expect(harness.editorChat).toHaveBeenCalledOnce();
    expect(harness.editorChat.mock.calls[0][0]).toMatchObject({
      prompt, acceptedCredits: 2, requestId: saved.requestId, selectedClipIds: ["original"], maxCredits: 2,
    });
    const restored = normalizeEditorChatState(harness.workspace.projects[0].editorChat)!.messages.at(-1)!;
    expect(restored).toMatchObject({
      usedCredits: 2, maxCredits: 2, plan: { planCredits: 2, totalCredits: 2 },
      creditReceipts: [{ id: "received", status: "settled", credits: 2 }],
    });
  });
  it.each(["rollback", "locked"])("leaves an unattempted queue entry untouched after %s", async change => {
    const { chat } = useRevisionTest(true);
    await chat.send(prompt, [], undefined, ["original"], {}, 2);
    chat.stop();
    const project = harness.workspace.projects[0];
    const saved = structuredClone(project.editorChat!.messages.at(-1)!);
    if (change === "rollback") harness.specialist = false;
    else project.clips[0].locked = true;
    const reopened = useEditorChat(project, { onSeek: vi.fn() });
    await reopened.resume(saved.id);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
      request: saved.request, usedCredits: 0, pendingAddition: true, planningAttempted: false,
    });
  });
  it("refuses a stale 2-credit review on a broad request before a write, and leaves exact local mute free", async () => {
    const { chat } = useRevisionTest(false);
    await expect(chat.send("Rebuild the whole edit", [], undefined, ["original"], {}, 2)).rejects.toThrow(CREDIT_QUOTE_CHANGED);
    expect(harness.update).not.toHaveBeenCalled();
    await chat.send("Mute only the selected sound", [], undefined, ["original"], {}, 0);
    expect(harness.editorChat).not.toHaveBeenCalled();
    expect(harness.workspace.projects[0].editorChat!.messages.at(-1)).toMatchObject({
      usedCredits: 0, creditReceipts: [], creditReceiptsComplete: true,
    });
  });
});

describe("voice choice survives a saved plan", () => {
  function useSavedVoice() {
    harness.specialist = true;
    const project = harness.workspace.projects[0];
    const message = project.editorChat!.messages[0];
    message.request = {
      requestId:"request-0000000001",projectId:project.id,prompt:"Create narration",mode:"auto",maxCredits:30,
      executionMode:"plan",voiceReview:true,
    };
    message.mode = "auto";
    message.maxCredits = 30;
    message.plan!.planCredits = 5;
    message.plan!.totalCredits = 25;
    const action = {
      id:"voice-op",kind:"generate" as const,media:"speech" as const,voice:"selection-required",
      name:"Test",prompt:"A".repeat(1_000),status:"awaiting-approval" as const,credits:20,
      scope:"requested" as const,dependsOn:[],label:"Speech",reason:"Requested",requestExcerpt:"Create narration",
      voiceChoices:[{id:"sarah",credits:20},{id:"en_paul_neutral",credits:5}],
    };
    message.plan!.actions = [action];
    return {action,message,chat:useEditorChat(project,{onSeek:vi.fn()})};
  }

  it("saves the exact chosen amount and ID without starting the unapproved plan",async () => {
    const {action,message,chat} = useSavedVoice();
    await chat.chooseVoice(message.id,action,action.voiceChoices[1]);
    const current = normalizeEditorChatState(harness.workspace.projects[0].editorChat)!.messages[0];
    expect(current.plan).toMatchObject({
      totalCredits:10,actions:[{status:"pending",credits:5,voice:"en_paul_neutral",runtime:{approved:true}}],
    });
    expect(current.planApproved).toBeUndefined();
    expect(harness.editorChat).not.toHaveBeenCalled();
    await expect(chat.chooseVoice(message.id,action,action.voiceChoices[0])).rejects.toThrow(CREDIT_QUOTE_CHANGED);
  });

  it("never executes a choice when durable save fails or the quoted words changed",async () => {
    const {action,message,chat} = useSavedVoice();
    const before = structuredClone(harness.workspace);
    harness.update.mockRejectedValueOnce(new Error("Lost write"));
    await expect(chat.chooseVoice(message.id,action,action.voiceChoices[0])).rejects.toThrow("Lost write");
    await expect(chat.chooseVoice(message.id,{...action,prompt:"Different"},action.voiceChoices[0])).rejects.toThrow(CREDIT_QUOTE_CHANGED);
    expect(harness.workspace).toEqual(before);
    expect(harness.provider).not.toHaveBeenCalled();
    expect(harness.editorChat).not.toHaveBeenCalled();
  });
});

it("prevents a changed brand from receiving a voice selected in another project", async () => {
  harness.specialist = true;
  const project = harness.workspace.projects[0], message=project.editorChat!.messages[0];
  const action = {
    id:"choice",kind:"generate" as const,media:"speech" as const,voice:"selection-required",
    name:"Original",prompt:"Words",status:"awaiting-approval" as const,credits:1,
    scope:"requested" as const,dependsOn:[],label:"Speech",reason:"Requested",requestExcerpt:"Speak",
    voiceChoices:[{id:"sarah",credits:1}],
  };
  message.plan!.actions=[action];
  const chat=useEditorChat(project,{onSeek:vi.fn()});
  const before=structuredClone(harness.workspace);
  harness.brand="other";
  await expect(chat.chooseVoice(message.id,action,action.voiceChoices[0])).rejects.toThrow("workspace changed");
  expect(harness.workspace).toEqual(before);
  expect(harness.provider).not.toHaveBeenCalled();
});
