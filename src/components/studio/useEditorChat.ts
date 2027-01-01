import { reviewSpeech } from "@contracts/editor-voice-review";
import { gradeCorrectionInBuild, submitGradeCorrection } from "@/lib/grade-correction";
import { MUTE_SAVED, parseTimedMute } from "@contracts/timed-mute";
import { localEditorChange } from "@/lib/local-mute-edit";
import { exactProblems } from "@contracts/literal-command";
import { literalBinding, literalSummary, literalTarget } from "@/lib/local-literal-edit";
import {
  resolveSharedCatalogAsset,
  applySharedCatalogAction,
} from "@/lib/shared-media-catalog";
import { preflightEditColorLuts } from "@/lib/catalog-color-lut-preflight";
import { checkChatPause } from "@/lib/editor-pause-cuts";
import { mergeCreditReceipt } from "@contracts/credit-receipt";
import {
  EDITOR_CHAT_SAVE_LIMIT, ORIGINAL_CLIP_LOCKED, editorChatRetryAt,
  manualEditorRetryRequest, unplannedReference,
} from "@contracts/editor-errors";
import { nextReelAddition, reelAdditionKey, unstartedReelAddition, type ReelAddition } from "@/lib/reel-additions";
import { timelineFingerprint } from "@/lib/autonomous-live-publish";
import { translateUi } from "@/lib/i18n/ui";
import {
  activeEditorProjects as activeProjects,
  editorRunKey,
  whenEditorIdle,
} from "@/lib/editor-run-lock";
import {
  applyChatCatalogAudio,
  resolveChatCatalogAudio,
} from "@/lib/editor-chat-catalog-audio";
import {
  applyChatCatalogEffect,
  resolveChatCatalogEffect,
} from "@/lib/editor-chat-catalog-effect";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { chooseChatActions } from "@/lib/editor-chat-safety";
import {
  assertChatReplanTarget, assertChatTarget, savedChatTarget, missingClipSelection, muteSelectionOnly, needsClipSelection,
} from "@contracts/editor-chat-targets";
import { v4 as uuid } from "uuid";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";
import type {
  EditorChatAction,
  EditorChatMessage,
  EditorChatReference,
  EditorChatState,
} from "@contracts/editor-chat";
import { AI_CREDIT_COSTS, SMALL_REVISION_CREDITS, timedCreditCost } from "@contracts/billing";
import { editPlanningCredits } from "@contracts/revision-tariff";
import { CREDIT_QUOTE_CHANGED } from "@contracts/action-tariff";
import {
  editorChatRunStatus,
  EDITOR_PLANNING_PLACEHOLDER,
  EDITOR_CHAT_PROMPT_LIMIT,
  EDITOR_INPUT_LIMIT_HINT,
  editorChatCanExecute,
  type EditorChatRequest,
} from "@contracts/editor-chat";
import {
  normalizeEditorChatState,
  retainEditorChatMessages,
} from "@contracts/editor-chat-state";
import { editorialConversationText } from "@contracts/editorial-notes";
import { changedTimeline, editorReferenceLabel, editorReferenceProblem, textLimit } from "@/lib/editor-chat-draft";
import { editorChatClipDetails } from "@/lib/editor-chat-target";
import {
  normalizeReview,
  normalizeSourceObservations,
  sourceReviewFacts,
} from "@contracts/source-review";
import { selectedBrand } from "@/lib/workspace-scope";
import { useWorkspace } from "@/providers/workspace";
import {
  platformApi,
  PlatformApiError,
  captureUploadRequestScope,
  verifyUploadRequestScope,
} from "@/lib/platform-api";
import {
  applyChatAction,
  applyMeasuredBeatAction,
  canRunChatAction,
  insertChatAsset,
  mapChatTranscript,
  recordChatEdit,
} from "@/lib/editor-chat-execution";
import {
  applyVideoGenerationResult,
  completeEditorGeneration,
  failEditorGeneration,
  nextEditorGeneration,
  recoverSavedEditorResults,
} from "@/lib/editor-generations";
import { resolveMediaDuration } from "@/lib/media-metadata";
import { editorSpeechCutBoundaries } from "@/lib/editor-speech-cut-boundaries";
import { projectWithSavedSourceSpeech } from "@contracts/source-speech";
import { validateFileSelection } from "@/lib/file-validation";
import {
  applyChatCompletion,
  mergeChatTargetTranscript,
} from "@/lib/editor-chat-safety";

import {
  prepareChatReplanRequest,
  mergeChatReplan,
  recoverChatTranscripts,
} from "@/lib/editor-chat-recovery";

// Only unstarted additions can adopt tighter preferences. Attempted or
// legacy retries must retain their exact saved request and identity.
function additionLimits(request: EditorChatRequest, settings: EditorChatState) {
  return {
    mode: request.mode === "ask" ? request.mode : settings.mode,
    maxCredits: Math.min(request.maxCredits, settings.maxCredits),
  };
}

// An explicit preflight rejection can explain an absent receipt on this
// submission only. Never infer that a lost earlier response was free.
function referencePreflight(
  error: unknown, current: EditorChatMessage, prior?: EditorChatMessage
): Partial<EditorChatMessage> {
  if (!(error instanceof PlatformApiError) || error.status !== 404 ||
      error.reason !== "editor_reference_unavailable" || current.status !== "planning" ||
      !current.request?.references?.some(ref => "assetId" in ref)) return {};
  if (prior?.creditReceipts?.length && prior.creditReceiptsComplete &&
      JSON.stringify(prior.creditReceipts) === JSON.stringify(current.creditReceipts))
    return { creditReceiptsComplete: true, usedCredits: prior.usedCredits };
  if (current.creditReceipts?.length || (prior && (!prior.pendingAddition ||
      prior.planningAttempted !== false || prior.usedCredits !== 0 ||
      !prior.creditReceiptsComplete || prior.creditReceipts?.length !== 0))) return {};
  return { planningAttempted: false, usedCredits: 0, creditReceiptsComplete: true };
}

const continueAddition = "Your addition is saved. Resume it when you're ready.";
const unfinishedOnEntry = (m: EditorChatMessage) =>
  m.status === "planning" || m.status === "running" ||
  (m.pendingAddition && m.text !== continueAddition &&
    !(m.request?.localEditBinding && m.planningAttempted === false &&
      (m.text === ORIGINAL_CLIP_LOCKED || Object.values(exactProblems).some(reason => m.text === reason)))) ||
  m.plan?.actions.some(a => a.status === "running");

const DEFAULT_CHAT: EditorChatState = {
  mode: "ask",
  maxCredits: 200,
  preferencesVersion: 2,
  messages: [],
};

export function useEditorChat(
  project: EditProject,
  {
    onSeek,
    externalBusy = false,
    busyElsewhere = false,
  }: { onSeek: (time: number) => void; externalBusy?: boolean; busyElsewhere?: boolean }
) {
  const { workspace, updateWorkspace, getWorkspaceSnapshot, capabilities } = useWorkspace();
  const pricing = capabilities?.specialistModels === true;
  const owner = workspace.profile.email.toLowerCase();
  const brand = selectedBrand(owner);
  const runKey = editorRunKey(owner, brand, project.id);
  const stopRequested = useRef(false);
  const mountedScope = useRef(0);
  const mediaController = useRef<AbortController | null>(null);
  const attachmentController = useRef<AbortController | null>(null);
  const queuedMessages = useRef(new Set<string>());
  const pendingPlanner = useRef<string | undefined>(undefined);
  const additions = useRef<ReelAddition[]>([]);
  const [additionRevision, setAdditionRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const state = useMemo(
    () => normalizeEditorChatState(project.editorChat) ?? DEFAULT_CHAT,
    [project.editorChat]
  );
  const getProject = () => {
    const p = getWorkspaceSnapshot().projects.find(p => p.id === project.id);
    if (!p) throw new Error("This project is no longer available.");
    return p;
  };
  const getMessage = (id: string) => {
    const message = getWorkspaceSnapshot()
      .projects.find(p => p.id === project.id)
      ?.editorChat?.messages.find(m => m.id === id);
    if (!message) throw new Error("The saved chat action could not be found.");
    return message;
  };
  const ownsProject = (current: WorkspaceDocument) =>
    current.profile.email.toLowerCase() === owner &&
    selectedBrand(owner) === brand &&
    current.projects.some(p => p.id === project.id);
  const stillPlanning = (messageId: string, requestId: string) => {
    const snapshot = getWorkspaceSnapshot();
    if (!ownsProject(snapshot)) return false;
    const message = getProject().editorChat?.messages.find(m => m.id === messageId);
    return message?.status === "planning" && message.request?.requestId === requestId;
  };
  async function save(
    transform: (w: WorkspaceDocument) => WorkspaceDocument,
    undoRejected?: (current: WorkspaceDocument) => WorkspaceDocument
  ) {
    // The provider owns the only optimistic snapshot and mutation counter.
    // A returned durable response may be older than a concurrent manual edit.
    return updateWorkspace(current => {
      if (!ownsProject(current))
        throw new Error(
          "The chat workspace changed. Reopen the intended project before continuing."
        );
      return transform(current);
    }, undoRejected);
  }
  async function changeChat(
    transform: (state: EditorChatState) => EditorChatState,
    initialMessageIds?: string[]
  ) {
    let previous: EditorChatState | undefined;
    let applied: EditorChatState | undefined;
    return save(
      w => ({
        ...w,
        projects: w.projects.map(p => {
          if (p.id !== project.id) return p;
          const before = normalizeEditorChatState(p.editorChat) ?? DEFAULT_CHAT;
          const next = transform(before);
          const after = initialMessageIds
            ? { ...next, messages: retainInitialMessages(next.messages, initialMessageIds) }
            : next;
          previous = p.editorChat;
          applied = after;
          return { ...p, editorChat: after };
        }),
      }),
      initialMessageIds
        ? current => {
            if (!applied || !ownsProject(current)) return current;
            const ids = new Set(initialMessageIds);
            const before = new Map(previous?.messages.map(m => [m.id, m]));
            const retained = new Map(applied.messages.map(m => [m.id, m]));
            return {
              ...current,
              projects: current.projects.map(p => {
                if (p.id !== project.id || !p.editorChat) return p;
                if (p.editorChat === applied) return { ...p, editorChat: previous };
                const messages = p.editorChat.messages.flatMap(m => {
                  const ours = retained.get(m.id);
                  if (!ids.has(m.id)) return [ours === m ? before.get(m.id) ?? m : m];
                  if (!ours || m.status !== ours.status || m.text !== ours.text || m.plan !== ours.plan ||
                    (m.creditReceipts?.length ?? 0) !== (ours.creditReceipts?.length ?? 0))
                    return [m];
                  const old = before.get(m.id);
                  return old ? [old] : [];
                });
                // A failed append can also have evicted completed history.
                const present = new Set(messages.map(m => m.id));
                const evicted = [...before.values()].filter(m => !retained.has(m.id) && !present.has(m.id));
                return { ...p, editorChat: { ...p.editorChat, messages: [...evicted, ...messages] } };
              }),
            };
          }
        : undefined
    );
  }
  async function changeMessage(
    id: string,
    transform: (m: EditorChatMessage) => EditorChatMessage,
    initialMessageIds?: string[]
  ) {
    return changeChat(s => ({
      ...s,
      messages: s.messages.map(m => {
        if (m.id !== id) return m;
        const updated = transform(m);
        return updated.status === "stopped"
          ? updated
          : { ...updated, pendingAddition: undefined };
      }),
    }), initialMessageIds);
  }
  function retainInitialMessages(rows: EditorChatMessage[], ids: string[]) {
    const bytes = (items: EditorChatMessage[]) => new TextEncoder().encode(JSON.stringify(items)).byteLength;
    // A planning reply mirrors the same references already on its request.
    // Avoid a fourth copy when multibyte text alone would exceed storage.
    // Leave the user row, original request and every older receipt intact.
    const compact = bytes(rows) > 400000
      ? rows.map(row => row.role === "assistant" && ids.includes(row.id) &&
          row.references?.length && row.references === row.request?.references
          ? { ...row, references: undefined }
          : row)
      : rows;
    const messages = retainEditorChatMessages(compact);
    if (!ids.every(id => messages.some(row => row.id === id)) || bytes(messages) > 400000)
      throw new Error(EDITOR_CHAT_SAVE_LIMIT);
    return messages;
  }
  function planningReply(
    item: EditorChatMessage,
    request: EditorChatRequest,
    initial: boolean | undefined
  ): EditorChatMessage {
    return {
      ...item, request,
      ...(initial ? { mode: request.mode, maxCredits: request.maxCredits } : {}),
      text: EDITOR_PLANNING_PLACEHOLDER,
      status: "planning",
      pendingAddition: undefined,
      rateLimitRetryAt: undefined,
      planningAttempted: true,
      range: request.range,
      selectedClipIds: request.selectedClipIds,
      references: request.references,
      usedCredits: Math.max(request.acceptedCredits ?? AI_CREDIT_COSTS.editPlan, item.usedCredits ?? 0),
    };
  }
  function requestHistory(
    messages: EditorChatMessage[],
    requestId: string,
    assistantId: string
  ) {
    const pendingIds = new Set(
      messages
        .filter(message => message.pendingAddition)
        .flatMap(message => [
          message.id,
          message.requestId ?? message.request?.requestId,
        ])
    );
    return messages
      .filter(
        message =>
          message.text &&
          message.id !== requestId &&
          message.id !== assistantId &&
          !pendingIds.has(message.id)
      )
      .slice(-12)
      .map(message => ({
        role: message.role,
        text: editorialConversationText(message),
      }));
  }
  async function changeAction(
    messageId: string,
    actionId: string,
    transform: (action: EditorChatAction) => EditorChatAction
  ) {
    return changeMessage(messageId, m => ({
      ...m,
      plan: m.plan
        ? {
            ...m.plan,
            actions: m.plan.actions.map(a =>
              a.id === actionId ? transform(a) : a
            ),
          }
        : undefined,
    }));
  }
  const progress = (messageId: string, actionId: string, detail: string) =>
    changeAction(messageId, actionId, a => ({
      ...a,
      runtime: { ...a.runtime, detail },
    }));

  useEffect(() => {
    stopRequested.current = false;
    mountedScope.current += 1;
    const queue = queuedMessages.current;
    const pendingAdditions = additions.current;
    return () => {
      stopRequested.current = true;
      mountedScope.current += 1;
      mediaController.current?.abort();
      attachmentController.current?.abort();
      pendingPlanner.current = undefined;
      queue.clear();
      pendingAdditions.splice(0);
    };
  }, [project.id, owner, brand]);

  // Dispatch a queued addition only when its eligibility changes. A fresh
  // handler on an unrelated render must not start another paid request.
  const saveAddition = useEffectEvent(changeChat);
  const sendAddition = useEffectEvent(send);
  useEffect(() => {
    if (
      externalBusy ||
      busy ||
      activeProjects.has(runKey) ||
      stopRequested.current
    )
      return;
    const pending = additions.current[0];
    if (!pending) return;
    const request = unstartedReelAddition(
      state.messages, pending.id, project.id, pending.original
    );
    const parent = state.messages.find(
      message => message.id === pending.parentId
    );
    if (
      !request || (pending.parentId &&
        (!parent || ["failed", "stopped", "partial"].includes(parent.status ?? "")))
    ) {
      const ids = new Set(
        additions.current.splice(0).map(addition => `${addition.id}-reel`)
      );
      if (!state.messages.some(m => m.pendingAddition && ids.has(m.id) && m.text !== continueAddition)) return;
      void saveAddition(s => ({
        ...s,
        messages: s.messages.map(message =>
          message.pendingAddition && ids.has(message.id)
            ? {
                ...message,
                text: continueAddition,
              }
            : message
        ),
      })).catch(() => undefined);
      return;
    }
    const next = nextReelAddition(additions.current, state.messages);
    if (!next) return;
    // Later additions depend on this one, too. A failed addition must not launch
    // the rest using assumptions that were never applied.
    for (const addition of additions.current)
      addition.parentId = `${next.id}-reel`;
    void sendAddition(
      request.prompt, request.references, request.range, request.selectedClipIds, request
    )
      .then(accepted => {
        if (!accepted && !stopRequested.current)
          additions.current.unshift(next);
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : String(cause)));
  }, [externalBusy, busy, runKey, project.id, state.messages, additionRevision]);

  // A re-opened tab reads saved results; it never silently repeats a paid request.
  useEffect(() => {
    const interrupted = new Set(state.messages.filter(unfinishedOnEntry).map(m => m.id));
    if (!interrupted.size) return;
    return whenEditorIdle(runKey, () => {
      const current = getWorkspaceSnapshot();
      const stale = (m: EditorChatMessage) => interrupted.has(m.id) && unfinishedOnEntry(m);
      if (!ownsProject(current) || !getProject().editorChat?.messages.some(stale)) return;
      void changeChat(s => ({
        ...s,
        messages: s.messages.map(m => !stale(m) ? m : ({
          ...m,
          creditReceiptsComplete:
            ["planning", "running"].includes(m.status ?? "") ||
            m.plan?.actions.some(action => action.status === "running")
              ? false
              : m.creditReceiptsComplete,
          status: ["planning", "running"].includes(m.status ?? "")
            ? "stopped"
            : m.status,
          text: m.pendingAddition
            ? continueAddition
            : m.activity && m.status === "running"
              ? translateUi("Edit paused")
              : m.status === "planning"
                ? "Planning was interrupted. Resume to check the same saved request; it will not start a second paid plan."
                : m.text,
          plan: m.plan
            ? {
                ...m.plan,
                actions: m.plan.actions.map(a =>
                  a.status === "running"
                    ? {
                        ...a,
                        status: "interrupted",
                        runtime: {
                          ...a.runtime,
                          detail:
                            "Connection interrupted. Check saved results before continuing.",
                        },
                      }
                    : a
                ),
              }
            : undefined,
        })),
      })).catch(cause => setError(String(cause)));
    });
    // Inspect only the rows present on entry. New turns belong to this mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runKey]);

  async function finishAction(
    messageId: string,
    action: EditorChatAction,
    transform?: (p: EditProject, w: WorkspaceDocument) => EditProject,
    detail = "Saved",
    timelineMutation = Boolean(transform)
  ) {
    await save(w => ({
      ...w,
      projects: w.projects.map(p => {
        if (p.id !== project.id) return p;
        return applyChatCompletion(p, messageId, action.id, {
          detail,
          timelineMutation,
          transform: transform ? value => transform(value, w) : undefined,
        });
      }),
    }));
  }

  const receiptOptions = (
    messageId: string,
    signal = mediaController.current?.signal
  ) => ({
    signal,
    quotedFor: { ownerEmail: owner, brandId: brand },
    onCreditReceipt: (
      receipt: import("@contracts/credit-receipt").CreditReceipt | undefined
    ) => {
      void changeMessage(messageId, message => ({
        ...message,
        creditReceipts: receipt
          ? mergeCreditReceipt(message.creditReceipts, receipt)
          : message.creditReceipts,
        creditReceiptsComplete: receipt
          ? message.creditReceiptsComplete !== false
          : false,
      })).catch(cause => setError(String(cause)));
    },
  });

  async function finishCatalogOverlayAction(
    messageId: string,
    action: EditorChatAction,
    apply: (current: EditProject) => EditProject,
    signal: AbortSignal,
    detail: string
  ) {
    const unavailable =
      "This overlay could not be checked against the source content. The file is saved in Library; choose a different overlay or placement.";
    const stale =
      "The timeline changed while the overlay was checked. The file is saved in Library; ask Reel where to place it in your latest edit.";
    const block = (error: string) =>
      changeAction(messageId, action.id, current => ({
        ...current,
        status: "blocked",
        error,
        runtime: {
          ...current.runtime,
          detail: "File saved to Library. The timeline was kept.",
        },
      }));
    const guard = await import("@/lib/catalog-overlay-preflight").catch(
      () => undefined
    );
    signal.throwIfAborted();
    if (!guard) {
      await block(unavailable);
      return;
    }
    await progress(
      messageId,
      action.id,
      "Checking overlay placement against source content…"
    );
    signal.throwIfAborted();
    const snapshot = getWorkspaceSnapshot();
    const before = getProject();
    if (getMessage(messageId).plan?.projectUpdatedAt !== before.updatedAt) {
      await block(stale);
      return;
    }
    const identity = (current: EditProject) =>
      JSON.stringify([
        current.updatedAt,
        timelineFingerprint(current),
        current.revisionIndex,
        current.revisions.map(revision => revision.id),
      ]);
    const expectedProject = identity(before);
    const draft = apply(before);
    const operationClipIds = {
      [action.id]: draft.clips
        .filter(clip => clip.id === `chat-clip-${action.id}`)
        .map(clip => clip.id),
    };
    const options = {
      project: draft,
      assets: snapshot.assets,
      operationClipIds,
      signal,
    };
    const expectedBinding = guard.catalogOverlayDraftBinding(options);
    let checked: Awaited<ReturnType<typeof guard.preflightCatalogOverlays>>;
    try {
      checked = await guard.preflightCatalogOverlays(options);
    } catch {
      signal.throwIfAborted();
      await block(unavailable);
      return;
    }
    signal.throwIfAborted();
    if (checked.blockedOperationIds.includes(action.id)) {
      await block(
        "This overlay would cover important source content. The file is saved in Library; choose a different overlay or placement."
      );
      return;
    }
    if (
      checked.unverifiedOperationIds.includes(action.id) ||
      !checked.checkedOperationIds.includes(action.id) ||
      checked.draftBinding !== expectedBinding
    ) {
      await block(unavailable);
      return;
    }
    const checkedDraft = (
      current: EditProject,
      workspace: WorkspaceDocument
    ) => {
      signal.throwIfAborted();
      if (identity(current) !== expectedProject) throw new Error(stale);
      const next = apply(current);
      if (
        guard.catalogOverlayDraftBinding({
          ...options,
          project: next,
          assets: workspace.assets,
        }) !== expectedBinding
      )
        throw new Error(stale);
      return next;
    };
    try {
      checkedDraft(getProject(), getWorkspaceSnapshot());
    } catch {
      signal.throwIfAborted();
      await block(stale);
      return;
    }
    // Check again inside the canonical mutation: its save can be delayed after
    // the async pixel inspection and must never apply to a different timeline.
    await finishAction(messageId, action, checkedDraft, detail);
  }

  function transcriptionSources(action: Extract<EditorChatAction, { kind: "transcribe" }>) {
    const snapshot = getWorkspaceSnapshot();
    const sources = action.assetIds.map(id => {
      const asset = snapshot.assets.find(a => a.id === id);
      if (!asset) throw new Error("The source file is no longer available.");
      if (!asset.duration || !Number.isFinite(asset.duration) || asset.duration < 0)
        throw new Error(CREDIT_QUOTE_CHANGED);
      return asset;
    });
    const cost = sources.reduce((sum, asset) => sum +
      timedCreditCost(asset.duration, AI_CREDIT_COSTS.transcriptionPerMinute), 0);
    if (!sources.length || cost !== action.credits) throw new Error(CREDIT_QUOTE_CHANGED);
    return sources;
  }

  async function execute(
    messageId: string,
    action: EditorChatAction,
    signal: AbortSignal
  ) {
    signal.throwIfAborted();
    if (
      [
        "edit",
        "adjacent-transition",
        "speech-zoom",
        "insert",
        "settings",
        "history",
        "seek",
        "story-beats",
      ].includes(action.kind)
    ) {
      const verifyPause = action.kind === "edit" && (action.operation.type === "silence" || action.operation.type === "trim")
        ? await checkChatPause(
            getProject(),
            action,
            getWorkspaceSnapshot().assets,
            signal,
            getMessage(messageId).request?.prompt
          )
        : undefined;
      if (action.kind === "edit") {
        await preflightEditColorLuts([action.operation], signal);
        signal.throwIfAborted();
      }
      await finishAction(
        messageId,
        action,
        (p, w) => {
          verifyPause?.(p, w.assets);
          return applyChatAction(p, action, w.assets);
        },
        action.kind === "seek" ? "Playhead moved" : "Timeline updated"
      );
      if (action.kind === "seek") onSeek(action.time);
      return;
    }
    if (action.kind === "beat-cuts") {
      const snapshot = getWorkspaceSnapshot();
      const current = snapshot.projects.find(p => p.id === project.id);
      if (!current) throw new Error("This project is no longer available.");
      const source = current.clips.find(c => c.id === action.sourceClipId),
        asset = snapshot.assets.find(a => a.id === source?.assetId);
      if (!source || !asset)
        throw new Error("The beat source is no longer available.");
      const { timelineWaveform } = await import("@/lib/timeline-media");
      const { measuredAudioBeats, timelineBeatCuts, rhythmProjectIdentity } =
        await import("@/lib/rhythm-editing");
      const identity = rhythmProjectIdentity(current);
      const waveform = await timelineWaveform(asset, signal);
      const times = timelineBeatCuts(
        measuredAudioBeats(waveform, action.sensitivity),
        source,
        current.duration,
        action.every,
        action.minimumGap
      );
      await finishAction(
        messageId,
        action,
        p => {
          if (p.revisions.some(r => r.id === `chat-revision-${action.id}`))
            return p;
          if (rhythmProjectIdentity(p) !== identity)
            throw new Error(
              "The timeline changed while measuring beats. No clips were cut."
            );
          return applyMeasuredBeatAction(p, action, times);
        },
        "Measured beat cuts saved"
      );
      return;
    }
    if (action.kind === "analyze") {
      const assetId = action.assetId;
      const asset = assetId
        ? getWorkspaceSnapshot().assets.find(a => a.id === assetId)
        : undefined;
      if (assetId && !asset)
        throw new Error("The source video is no longer available.");
      if (!asset)
        throw new Error(
          "Import the final direct video link into private Library first, then ask Reel to analyze that saved video with its measured credit quote. Social pages need an authorized original upload."
        );
      const scope = await captureUploadRequestScope();
      signal.throwIfAborted();
      const result = await (
        await import("@/lib/analyze-media")
      ).analyzeMedia(
        asset,
        getProject().platform,
        action.focus,
        detail => {
          void progress(messageId, action.id, detail).catch(() => undefined);
        },
        signal,
        scope,
        undefined,
        false,
        receiptOptions(messageId, signal).onCreditReceipt
      );
      signal.throwIfAborted();
      await verifyUploadRequestScope(scope);
      await changeAction(messageId, action.id, a => ({
        ...a,
        runtime: { ...a.runtime, result: JSON.stringify(result) },
      }));
      await finishAction(
        messageId,
        action,
        assetId
          ? p => ({
              ...p,
              sourceReviews: [
                ...(p.sourceReviews ?? []).filter(r => r.assetId !== assetId),
                sourceReviewFacts({
                  assetId,
                  reviewedAt: new Date().toISOString(),
                  summary: result.summary,
                  ...normalizeReview(result.review, asset.duration),
                  observations: normalizeSourceObservations(
                    result.insights,
                    asset.duration
                  ),
                  moments: [],
                }),
              ],
            })
          : undefined,
        result.summary,
        false
      );
      return;
    }
    if (action.kind === "transcribe") {
      const { transcribeMedia } = await import("@/lib/transcribe-media");
      const results: Array<{
        assetId: string;
        segments: EditProject["transcript"];
        provenance?: EditProject["transcriptProvenance"];
      }> = [];
      const scope = await captureUploadRequestScope();
      if (scope.ownerEmail !== owner || scope.brandId !== brand)
        throw new Error(CREDIT_QUOTE_CHANGED);
      const language = action.language ?? getWorkspaceSnapshot().profile.contentLanguage;
      for (const asset of transcriptionSources(action)) {
        const assetId = asset.id;
        const result = await transcribeMedia(
          asset,
          language,
          project.id,
          detail => {
            void progress(messageId, action.id, detail).catch(() => undefined);
          },
          signal,
          scope,
          receiptOptions(messageId, signal).onCreditReceipt,
          { messageId, actionId: action.id }
        );
        signal.throwIfAborted();
        await verifyUploadRequestScope(scope);
        results.push({ assetId, ...result });
        await changeAction(messageId, action.id, a => ({
          ...a,
          runtime: { ...a.runtime, result: JSON.stringify(results) },
        }));
      }
      await changeAction(messageId, action.id, a => ({
        ...a,
        runtime: { ...a.runtime, result: JSON.stringify(results) },
      }));
      await finishAction(
        messageId,
        action,
        p => {
          const mapped = results.flatMap(r =>
            mapChatTranscript(p, r.assetId, r.segments)
          );
          const transcript = mergeChatTargetTranscript(p, messageId, mapped, action.replace);
          if (transcript === p.transcript) return p;
          const next = {
            ...p,
            transcript,
            transcriptProvenance:
              results.length === 1 ? results[0].provenance : undefined,
          };
          return recordChatEdit(p, next, action.id, action.label);
        },
        results.some(r => r.segments.length)
          ? "Captions added to the timeline"
          : "No speech was detected; no captions added"
      );
      return;
    }
    if (action.kind === "catalog-audio") {
      await progress(messageId, action.id, "Preparing the free catalog sound…");
      const asset = await resolveChatCatalogAudio(
        action.catalogId,
        getWorkspaceSnapshot().assets,
        file => platformApi.uploadAsset(file, "audio")
      );
      await save(w => ({
        ...w,
        assets: [asset, ...w.assets.filter(item => item.id !== asset.id)],
      }));
      await changeAction(messageId, action.id, a => ({
        ...a,
        runtime: { ...a.runtime, assetId: asset.id },
      }));
      if (
        action.insert &&
        getMessage(messageId).plan?.projectUpdatedAt !== getProject().updatedAt
      ) {
        await changeAction(messageId, action.id, a => ({
          ...a,
          status: "blocked",
          error:
            "The timeline changed while the sound loaded. It is saved in Library; ask Reel where to place it in your latest edit.",
        }));
        return;
      }
      await finishAction(
        messageId,
        action,
        action.insert
          ? p => applyChatCatalogAudio(p, asset, action)
          : undefined,
        action.insert
          ? "Free sound saved to Library and placed on the timeline · 0 audio credits"
          : "Free sound saved to Library · 0 audio credits"
      );
      return;
    }
    if (action.kind === "shared-media") {
      await progress(messageId, action.id, "Preparing the catalog media…");
      const asset = await resolveSharedCatalogAsset(
        action.catalogId,
        getWorkspaceSnapshot().assets,
        signal
      );
      signal.throwIfAborted();
      await save(w => ({
        ...w,
        assets: [asset, ...w.assets.filter(item => item.id !== asset.id)],
      }));
      await changeAction(messageId, action.id, a => ({
        ...a,
        runtime: { ...a.runtime, assetId: asset.id },
      }));
      if (
        action.insert &&
        getMessage(messageId).plan?.projectUpdatedAt !== getProject().updatedAt
      ) {
        await changeAction(messageId, action.id, a => ({
          ...a,
          status: "blocked",
          error:
            "The timeline changed while the media loaded. The file is saved in Library.",
        }));
        return;
      }
      if (action.insert && (asset.kind === "image" || asset.kind === "video")) {
        await finishCatalogOverlayAction(
          messageId,
          action,
          current => applySharedCatalogAction(current, asset, action),
          signal,
          "Catalog media saved to Library and placed on the timeline · 0 media credits"
        );
        return;
      }
      await finishAction(
        messageId,
        action,
        action.insert
          ? p => applySharedCatalogAction(p, asset, action)
          : undefined,
        action.insert
          ? "Catalog media saved to Library and placed on the timeline · 0 media credits"
          : "Catalog media saved to Library · 0 media credits"
      );
      return;
    }
    if (action.kind === "catalog-effect") {
      await progress(messageId, action.id, "Preparing the catalog effect…");
      const asset = await resolveChatCatalogEffect(
        action.catalogId,
        getWorkspaceSnapshot().assets,
        file =>
          platformApi.uploadAsset(file, "video", undefined, undefined, {
            signal,
          }),
        signal
      );
      signal.throwIfAborted();
      await save(w => ({
        ...w,
        assets: [asset, ...w.assets.filter(item => item.id !== asset.id)],
      }));
      await changeAction(messageId, action.id, a => ({
        ...a,
        runtime: { ...a.runtime, assetId: asset.id },
      }));
      if (
        action.insert &&
        getMessage(messageId).plan?.projectUpdatedAt !== getProject().updatedAt
      ) {
        await changeAction(messageId, action.id, a => ({
          ...a,
          status: "blocked",
          error:
            "The timeline changed while the effect loaded. The file is saved in Library.",
        }));
        return;
      }
      if (action.insert) {
        await finishCatalogOverlayAction(
          messageId,
          action,
          current => applyChatCatalogEffect(current, asset, action),
          signal,
          "Effect saved to Library and placed on the timeline · 0 media credits"
        );
        return;
      }
      await finishAction(
        messageId,
        action,
        action.insert
          ? p => applyChatCatalogEffect(p, asset, action)
          : undefined,
        action.insert
          ? "Effect saved to Library and placed on the timeline · 0 media credits"
          : "Effect saved to Library · 0 media credits"
      );
      return;
    }
    if (action.kind === "generate") {
      // The action identity survives reloads and is shared across open tabs.
      const id = action.id;
      const media = action.media === "speech" ? "voice" : action.media;
      await save(w => {
        const record =
          w.editorGenerations?.find(item => item.id === id) ??
          nextEditorGeneration(
            w,
            project.id,
            media,
            id,
            new Date().toISOString()
          );
        if (!w.editorGenerations?.some(item => item.id === id)) {
          record.name = action.name;
          record.outputName = `${action.name} ${id.slice(0, 8)}`;
          if (media === "video") record.jobId = id;
        }
        return {
          ...w,
          editorGenerations: [
            ...(w.editorGenerations ?? []).filter(item => item.id !== id),
            record,
          ],
          projects: w.projects.map(p =>
            p.id === project.id
              ? {
                  ...p,
                  editorChat: {
                    ...(p.editorChat ?? DEFAULT_CHAT),
                    messages: (p.editorChat?.messages ?? []).map(m =>
                      m.id === messageId && m.plan
                        ? {
                            ...m,
                            plan: {
                              ...m.plan,
                              actions: m.plan.actions.map(a =>
                                a.id === action.id
                                  ? {
                                      ...a,
                                      runtime: {
                                        ...a.runtime,
                                        generationId: id,
                                        ...(media === "video"
                                          ? { jobId: id }
                                          : {}),
                                      },
                                    }
                                  : a
                              ),
                            },
                          }
                        : m
                    ),
                  },
                }
              : p
          ),
        };
      });
      const record = getWorkspaceSnapshot().editorGenerations!.find(
        g => g.id === id
      )!;
      let asset: Asset;
      try {
        if (action.media === "video") {
          const created = await platformApi.createVideo(
            {
              requestId: id,
              acceptedCredits: action.credits,
              assetName: record.outputName,
              prompt: action.prompt,
              duration: action.seconds ?? 5,
              resolution: "720p",
              generateAudio: false,
              aspectRatio: getProject().aspectRatio,
              projectId: project.id,
              rightsConfirmed: true,
              referenceContainsRealPerson: false,
              realPersonConsentConfirmed: false,
            },
            receiptOptions(messageId, signal)
          );
          await save(w => applyVideoGenerationResult(w, id, created));
          await changeAction(messageId, action.id, a => ({
            ...a,
            runtime: {
              ...a.runtime,
              jobId: created.job.id,
              detail:
                "Video is generating. You can keep editing; check its saved result here or in Library.",
            },
          }));
          // Poll without blocking other independent requested edits or regenerating on reload.
          await changeAction(messageId, action.id, a => ({
            ...a,
            status: "interrupted",
          }));
          return;
        } else if (action.media === "image") {
          asset = await platformApi.generateImage(
            {
              requestId: id,
              acceptedCredits: action.credits,
              prompt: action.prompt,
              assetName: record.outputName,
              aspectRatio: getProject().aspectRatio,
              resolution: "1K",
              rightsConfirmed: true,
              referenceContainsRealPerson: false,
              realPersonConsentConfirmed: false,
            },
            receiptOptions(messageId, signal)
          );
        } else if (action.media === "speech") {
          asset = await platformApi.synthesizeSpeech(
            {
              requestId: id,
              acceptedCredits: action.credits,
              text: action.prompt,
              voice: action.voice ?? "sarah",
              assetName: record.outputName,
              projectId: project.id,
              rightsConfirmed: true,
            },
            receiptOptions(messageId, signal)
          );
        } else {
          const quote = await platformApi.quoteAudio(
            action.media,
            action.seconds ?? 15
          );
          if (quote.credits > action.credits)
            throw new Error(
              "The audio price changed. Request a fresh quote before generating."
            );
          asset = await platformApi.generateAudio(
            {
              kind: action.media,
              text: action.prompt,
              seconds: action.seconds ?? 15,
              acceptedCredits: quote.credits,
              requestId: id,
              assetName: record.outputName,
              projectId: project.id,
              rightsConfirmed: true,
            },
            receiptOptions(messageId, signal)
          );
        }
        if (asset.kind !== "image" && !asset.duration)
          asset = { ...asset, duration: await resolveMediaDuration(asset) };
        await save(w => completeEditorGeneration(w, id, asset));
        await changeAction(messageId, action.id, a => ({
          ...a,
          runtime: { ...a.runtime, assetId: asset.id },
        }));
        await finishAction(
          messageId,
          action,
          action.insert
            ? p =>
                recordChatEdit(
                  p,
                  insertChatAsset(
                    p,
                    asset,
                    action.id,
                    action.insert!.start,
                    action.insert!.duration
                  ),
                  action.id,
                  action.label
                )
            : undefined,
          action.insert
            ? "File saved to Library and placed on the timeline"
            : "File saved to Library. Drag it wherever you need it."
        );
      } catch (cause) {
        await save(w =>
          failEditorGeneration(
            w,
            id,
            cause instanceof Error ? cause.message : "Generation failed"
          )
        ).catch(() => undefined);
        throw cause;
      }
      return;
    }
    if (action.kind === "replan") {
      const parent = getMessage(messageId);
      const liveAction =
        parent.plan?.actions.find(step => step.id === action.id) || action;
      const savedRequest = prepareChatReplanRequest(
        parent,
        liveAction,
        project.id,
        uuid()
      );
      if (!liveAction.runtime?.request) {
        await changeAction(messageId, action.id, step => ({
          ...step,
          runtime: { ...step.runtime, request: savedRequest },
        }));
      }
      const response = await platformApi.editorChat(
        savedRequest,
        receiptOptions(messageId, signal)
      );
      await changeMessage(messageId, message =>
        mergeChatReplan(message, action.id, response)
      );
      return;
    }
    throw new Error("This action is not supported by the current editor.");
  }

  async function run(messageId: string) {
    if (activeProjects.has(runKey)) {
      queuedMessages.current.add(messageId);
      return;
    }
    const pendingPlan = getMessage(messageId);
    if (!editorChatCanExecute(pendingPlan)) return;
    activeProjects.add(runKey);
    const scopeVersion = mountedScope.current;
    stopRequested.current = false;
    const controller = new AbortController();
    mediaController.current = controller;
    setBusy(true);
    setError("");
    try {
      await changeMessage(messageId, m => ({ ...m, status: "running" }));
      for (let pass = 0; pass < 100; pass++) {
        if (stopRequested.current || mountedScope.current !== scopeVersion)
          break;
        const m = getMessage(messageId);
        const actions = m.plan?.actions ?? [];
        const remaining = (m.maxCredits ?? 200) - (m.usedCredits ?? m.plan?.planCredits ?? AI_CREDIT_COSTS.editPlan);
        const action = actions.find(a =>
          canRunChatAction(a, actions, m.mode ?? "ask", remaining)
        );
        if (!action) break;
        // A manual change made while Reel was thinking must not be overwritten.
        if (
          ([
            "edit",
            "insert",
            "settings",
            "history",
            "transcribe",
            "story-beats",
            "adjacent-transition",
          ].includes(action.kind) ||
            ((action.kind === "catalog-audio" ||
              action.kind === "catalog-effect" ||
              action.kind === "shared-media") &&
              action.insert)) &&
          m.plan?.projectUpdatedAt !== getProject().updatedAt
        ) {
          await changeAction(messageId, action.id, a => ({
            ...a,
            status: "blocked",
            error:
              "The timeline changed since this plan. Send a new instruction so Reel can use your latest edit.",
          }));
          continue;
        }
        // Old proposals and resumed plans must obey the same scope before
        // reserving any action credits or starting asynchronous work.
        try {
          assertChatTarget(getProject(), action, savedChatTarget(m));
          if (action.kind === "transcribe") transcriptionSources(action);
          if (action.kind === "replan" && action.runtime?.request)
            assertChatReplanTarget(m, action.runtime.request);
        } catch (cause) {
          await changeAction(messageId, action.id, a => ({
            ...a, status: "blocked",
            error: cause instanceof Error ? cause.message : "Your edit changed. Please try again with the current timeline.",
          }));
          continue;
        }
        let claimed = false;
        await changeMessage(messageId, item => {
          const currentActions = item.plan?.actions ?? [];
          const currentAction = currentActions.find(a => a.id === action.id);
          if (
            !currentAction ||
            !canRunChatAction(
              currentAction,
              currentActions,
              item.mode ?? "ask",
              (item.maxCredits ?? 200) - (item.usedCredits ?? item.plan?.planCredits ?? AI_CREDIT_COSTS.editPlan)
            )
          )
            return item;
          claimed = true;
          return {
            ...item,
            usedCredits: (item.usedCredits ?? item.plan?.planCredits ?? AI_CREDIT_COSTS.editPlan) + action.credits,
            plan: item.plan
              ? {
                  ...item.plan,
                  actions: item.plan.actions.map(a =>
                    a.id === action.id
                      ? {
                          ...a,
                          status: "running",
                          runtime: {
                            ...a.runtime,
                            startedAt: new Date().toISOString(),
                            detail: a.label,
                          },
                        }
                      : a
                  ),
                }
              : undefined,
          };
        });
        if (!claimed) continue;
        if (
          stopRequested.current ||
          mountedScope.current !== scopeVersion ||
          controller.signal.aborted
        ) {
          // Claim persistence can outlast Stop/navigation. No work was submitted,
          // so restore the pending action and its budget reservation before pausing.
          await changeMessage(messageId, m => ({
            ...m,
            usedCredits: Math.max(0, (m.usedCredits ?? m.plan?.planCredits ?? AI_CREDIT_COSTS.editPlan) - action.credits),
            plan: m.plan
              ? {
                  ...m.plan,
                  actions: m.plan.actions.map(a =>
                    a.id === action.id ? action : a
                  ),
                }
              : undefined,
          }));
          break;
        }
        try {
          await execute(messageId, action, controller.signal);
        } catch (cause) {
          await changeAction(messageId, action.id, a => ({
            ...a,
            status: "failed",
            error:
              cause instanceof Error ? cause.message : "This action failed.",
          }));
        }
      }
      await changeMessage(messageId, m => {
        const actions = (m.plan?.actions ?? []).map(a => {
          if (
            a.status === "pending" &&
            a.dependsOn.some(id =>
              m.plan?.actions.some(
                dep =>
                  dep.id === id &&
                  ["failed", "blocked", "skipped"].includes(dep.status)
              )
            )
          )
            return {
              ...a,
              status: "blocked" as const,
              error:
                "A prerequisite did not finish. Describe a new plan or recover its saved result.",
            };
          return a.status === "pending" &&
            a.scope === "extra" &&
            m.mode !== "auto" &&
            !a.runtime?.approved
            ? { ...a, status: "awaiting-approval" as const }
            : a;
        });
        return {
          ...m,
          status: editorChatRunStatus(
            actions,
            m.plan?.blockedReasons ?? [],
            stopRequested.current ||
              mountedScope.current !== scopeVersion ||
              controller.signal.aborted
          ),
          plan: m.plan ? { ...m.plan, actions } : undefined,
        };
      });
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Reel could not save this action."
      );
    } finally {
      activeProjects.delete(runKey);
      if (mountedScope.current === scopeVersion) {
        setBusy(false);
        queueMicrotask(drainDecisions);
      }
    }
  }

  function drainDecisions() {
    if (activeProjects.has(runKey) || stopRequested.current) return;
    while (queuedMessages.current.size) {
      const id = queuedMessages.current.values().next().value!;
      queuedMessages.current.delete(id);
      const message = getWorkspaceSnapshot()
        .projects.find(p => p.id === project.id)
        ?.editorChat?.messages.find(m => m.id === id);
      if (!message || !editorChatCanExecute(message)) continue;
      void run(id).catch(cause => setError(String(cause)));
      return;
    }
  }

  async function decide(
    messageId: string,
    decisions: Record<string, "approve" | "skip">
  ) {
    const scopeVersion = mountedScope.current;
    if (!activeProjects.has(runKey)) stopRequested.current = false;
    await changeMessage(messageId, m => ({
      ...m,
      plan: m.plan
        ? { ...m.plan, actions: chooseChatActions(m.plan.actions, decisions) }
        : undefined,
    }));
    if (mountedScope.current !== scopeVersion || stopRequested.current) return;
    queuedMessages.current.add(messageId);
    drainDecisions();
  }

  async function send(
    prompt: string,
    references: EditorChatReference[] = [],
    range?: { start: number; end: number },
    selectedClipIds: string[] = [],
    options: Pick<
      EditorChatRequest,
      "executionMode" | "taskPreset" | "effort" | "ranges"
    > | EditorChatRequest = {},
    reviewedCost?: number
  ) {
    const queued = "requestId" in options ? options : undefined;
    const original = queued && reelAdditionKey(queued);
    const existingId = queued?.requestId;
    if (!prompt.trim()) return false;
    if (prompt.trim().length > EDITOR_CHAT_PROMPT_LIMIT) {
      setError(
        translateUi(EDITOR_INPUT_LIMIT_HINT, {
          field: translateUi("Your instructions"),
          limit: EDITOR_CHAT_PROMPT_LIMIT,
        })
      );
      return false;
    }
    const problem = editorReferenceProblem(references);
    if (problem) {
      setError(translateUi(problem));
      return false;
    }
    if (!existingId) references = references.map(editorReferenceLabel);
    // Validate before queueing too. A malformed interval must not become
    // an open-ended planner request when the current build finishes.
    if (needsClipSelection({ prompt, selectedClipIds, range, ranges: options.ranges })) {
      setError(translateUi(missingClipSelection));
      return false;
    }
    const brief = { ...options, prompt, references, range, selectedClipIds };
    // Historical approvals retain their original price and execution mode.
    // A queued local command never becomes a paid retry after a reload.
    const exact = !queued || queued.acceptedCredits === 0
      ? literalTarget(queued ? getProject() : project, getWorkspaceSnapshot().assets, brief) : undefined;
    if (exact?.problem) {
      if (queued) {
        const reason = selectedClipIds.length === 1 &&
          getProject().clips.find(clip => clip.id === selectedClipIds[0])?.locked
          ? ORIGINAL_CLIP_LOCKED : exact.problem;
        // Keep the rejection on the original, still-unstarted turn. A later
        // unlock can resume it, but a reload must not erase the reason.
        if (queued.localEditBinding) {
          const replyId = queued.requestId + "-reel";
          await changeChat(state => {
            if (!unstartedReelAddition(state.messages, queued.requestId, project.id, original))
              throw new Error(changedTimeline);
            return {
              ...state,
              messages: state.messages.map(m => m.id === replyId && m.usedCredits === 0 &&
                m.creditReceiptsComplete && !m.creditReceipts?.length
                ? { ...m, text: reason } : m),
            };
          }, [replyId]);
        }
        throw new Error(reason);
      }
      setError(exact.problem);
      return false;
    }
    const literal = exact?.edit;
    if (queued?.localEditBinding && !literal) throw new Error(changedTimeline);
    const mute = !literal && options.executionMode !== "plan" && !options.taskPreset
      ? !range && !options.ranges?.length && selectedClipIds.length && muteSelectionOnly(prompt)
        ? "selection" : parseTimedMute(prompt)
      : undefined;
    if (!existingId && !literal) {
      const correction = submitGradeCorrection(runKey, getProject(), prompt.trim(),
        !references.length && !range && !options.ranges?.length && !options.taskPreset &&
          options.executionMode !== "plan", selectedClipIds, async row => {
          await changeChat(s => ({
            ...s, messages: [...s.messages, row],
          }), [row.id]);
        });
      if (correction) {
        const accepted = await correction;
        if (!accepted) setError(translateUi("Your edit changed. Please try again with the current timeline."));
        return accepted;
      }
    }
    const planPrice = literal ? 0 : editPlanningCredits(project, brief, pricing);
    const reviewed = queued ? queued.acceptedCredits ?? AI_CREDIT_COSTS.editPlan : reviewedCost ?? planPrice;
    const priceFields = literal ? { acceptedCredits: 0 } : !mute && (pricing || queued?.acceptedCredits !== undefined)
      ? { acceptedCredits: reviewed, ...(pricing ? {voiceReview: true as const} : {}) } : {};
    const verifyQuote = (limit: number) => {
      if (mute) return;
      if (literal && reviewed === 0) return;
      if (literal || reviewed === 0) throw new Error(CREDIT_QUOTE_CHANGED);
      if (reviewed !== editPlanningCredits(getProject(), brief, pricing))
        throw new Error(CREDIT_QUOTE_CHANGED);
      if (reviewed > limit)
        throw new Error(translateUi("Credit limit per request") + " · " + limit);
    };
    verifyQuote((normalizeEditorChatState(getProject().editorChat) ?? DEFAULT_CHAT).maxCredits);
    // Resolve the labels once, before source measurements or a queued edit
    // can rename, split or remove the selected clips.
    const inputDetails = existingId
      ? getProject().editorChat?.messages.find(m => m.id === existingId)?.inputDetails
      : editorChatClipDetails(project.clips, selectedClipIds, translateUi);
    if (activeProjects.has(runKey) || externalBusy) {
      if (existingId) return false;
      const id = uuid();
      const settings =
        normalizeEditorChatState(getProject().editorChat) ?? DEFAULT_CHAT;
      const parent = [...settings.messages]
        .reverse()
        .find(
          message =>
            message.role === "assistant" &&
            ["running", "planning"].includes(message.status ?? "")
        );
      const parentId = pendingPlanner.current ?? parent?.id;
      const scopeVersion = mountedScope.current;
      const binding = literal ? await literalBinding(project, literal) : undefined;
      if (mountedScope.current !== scopeVersion) return false;
      const request: EditorChatRequest = {
        ...options,
        ...priceFields,
        ...(binding ? { localEditBinding: binding } : {}),
        requestId: id,
        projectId: project.id,
        prompt: prompt.trim(),
        mode: settings.mode,
        maxCredits: settings.maxCredits,
        references,
        range,
        selectedClipIds,
      };
      // Save first: a failed save leaves the user's composer intact. The inbox is
      // scoped to this mounted editor and is consumed only after the active run.
      const original = reelAdditionKey(request);
      const replyId = `${id}-reel`;
      await changeChat(s => {
        const waiting: EditorChatMessage[] = [
          {
            id,
            requestId: id,
            role: "user",
            text: prompt.trim(),
            createdAt: new Date().toISOString(),
            references,
            request,
            ...(inputDetails ? { inputDetails } : {}),
          },
          {
            id: replyId,
            requestId: id,
            role: "assistant",
            text: busyElsewhere ? continueAddition : "Added to this edit. I'll include it after the current step.",
            createdAt: new Date().toISOString(),
            status: "stopped",
            pendingAddition: true,
            planningAttempted: false,
            mode: settings.mode,
            maxCredits: settings.maxCredits,
            usedCredits: 0,
            creditReceipts: [],
            creditReceiptsComplete: true,
            request,
          },
        ];
        // A stopped addition can fit while its first plan, with conversation
        // history, cannot. Reject that draft while it is still editable.
        // Recheck at dispatch since both history and the timeline may change.
        if (!mute && !literal) {
          const reply = planningReply(waiting[1], {
            ...request, history: requestHistory(s.messages, id, replyId),
          }, true);
          retainInitialMessages([...s.messages, waiting[0], reply], [id, replyId]);
        }
        return { ...s, messages: [...s.messages, ...waiting] };
      }, [id, replyId]);
      // Finishing A must never dispatch a message written in B.
      if (!busyElsewhere && mountedScope.current === scopeVersion && !stopRequested.current) {
        additions.current.push({ id, parentId, original });
        setAdditionRevision(value => value + 1);
      }
      return true;
    }
    activeProjects.add(runKey);
    const scopeVersion = mountedScope.current;
    setBusy(true);
    setError("");
    mediaController.current = new AbortController();
    stopRequested.current = false;
    const id = existingId ?? uuid();
    const assistantId = `${id}-reel`;
    let prior: EditorChatMessage | undefined;
    pendingPlanner.current = assistantId;
    let requestSaved = false;
    let planningAttempted = false;
    try {
      const settings =
        normalizeEditorChatState(getProject().editorChat) ?? DEFAULT_CHAT;
      const limits = queued ? additionLimits(queued, settings) : settings;
      const history = requestHistory(settings.messages, id, assistantId);
      const signal = mediaController.current.signal;
      const currentWorkspace = getWorkspaceSnapshot();
      if (mute || literal) {
        const base = existingId ? getProject() : project;
        if (literal && queued && (!queued.localEditBinding ||
            queued.localEditBinding !== await literalBinding(base, literal))) throw new Error(changedTimeline);
        const edit = localEditorChange({
          original: base, id, prompt,
          ...(literal ? { literal, summary: literalSummary(literal,translateUi) } : {
            interval: mute!, summary: mute === "selection" ? translateUi("Mute audio") : translateUi(MUTE_SAVED, mute!),
          }),
          chat: { range, ranges: options.ranges, selectedClipIds, inputDetails, references, priorKey: original },
        });
        await save(current => {
          signal.throwIfAborted();
          if (mountedScope.current !== scopeVersion || stopRequested.current)
            throw new DOMException("Stopped", "AbortError");
          return edit.update(current);
        }, edit.undoRejected);
        return true;
      }
      const speechCutBoundaries = await editorSpeechCutBoundaries(
        projectWithSavedSourceSpeech(
          getProject(), currentWorkspace.projects, currentWorkspace.assets, currentWorkspace.analyzerReports
        ),
        currentWorkspace.assets,
        selectedClipIds,
        signal
      );
      signal.throwIfAborted();
      if (mountedScope.current !== scopeVersion || stopRequested.current)
        return false;
      const request = {
        ...options,
        ...priceFields,
        requestId: id,
        projectId: project.id,
        prompt: prompt.trim(),
        mode: limits.mode,
        maxCredits: limits.maxCredits,
        references,
        history,
        ...(speechCutBoundaries.length ? { speechCutBoundaries } : {}),
        range,
        selectedClipIds,
      };
      await changeChat(s => {
        // Source measurements above can outlast a workspace refresh.
        if (existingId) {
          if (!unstartedReelAddition(s.messages, existingId, project.id, original))
            throw new Error(changedTimeline);
          prior = s.messages.find(m => m.id === assistantId);
          if (!prior || prior.usedCredits || prior.creditReceipts?.length || prior.creditReceiptsComplete === false)
            throw new Error(changedTimeline);
        }
        if (queued) Object.assign(request, additionLimits(request, s));
        verifyQuote(Math.min(s.maxCredits, request.maxCredits));
        const started: EditorChatMessage[] = [
          {
            id,
            requestId: id,
            role: "user",
            text: prompt.trim(),
            createdAt: new Date().toISOString(),
            references,
            request,
            ...(inputDetails ? { inputDetails } : {}),
          },
          {
            id: assistantId,
            requestId: id,
            role: "assistant",
            text: EDITOR_PLANNING_PLACEHOLDER,
            createdAt: new Date().toISOString(),
            status: "planning",
            planningAttempted: true,
            mode: request.mode,
            maxCredits: request.maxCredits,
            usedCredits: reviewed,
            creditReceipts: [],
            creditReceiptsComplete: true,
            range,
            selectedClipIds,
            references,
            request,
          },
        ];
        return {
          ...s,
          // Keep the submitted request as written. Only the planning reply
          // needs the freshly collected history, measurements and tighter cap.
          messages: existingId
            ? s.messages.map(message => message.id === assistantId
                ? { ...started[1], createdAt: message.createdAt }
                : message)
            : [...s.messages, ...started],
        };
      }, [id, assistantId]);
      if (!stillPlanning(assistantId, id))
        throw new Error("The chat workspace changed. Reopen the intended project before continuing.");
      requestSaved = true;
      signal.throwIfAborted();
      if (mountedScope.current !== scopeVersion || stopRequested.current)
        throw new DOMException("The edit was stopped.", "AbortError");
      planningAttempted = true;
      const response = await platformApi.editorChat(
        request,
        receiptOptions(assistantId)
      );
      await changeMessage(assistantId, m => ({
        ...m,
        text: response.message,
        plan: response,
        status: "ready",
      }));
    } catch (cause) {
      // The composer may only discard a submission after its request is durable.
      // A failed initial save must propagate to its input-restoration handler.
      if (!requestSaved) throw cause;
      const detail =
        cause instanceof Error ? cause.message : "Planning could not finish.";
      const stopped =
        stopRequested.current ||
        (cause instanceof Error && cause.name === "AbortError");
      setError(stopped ? "" : detail);
      await changeMessage(assistantId, m => ({
        ...m,
        text: stopped ? "Edit stopped. Your instructions are saved." : detail,
        status: stopped ? "stopped" : "failed",
        rateLimitRetryAt: stopped ? undefined : editorChatRetryAt(cause),
        ...(planningAttempted
          ? { creditReceiptsComplete: stopped ? false : m.creditReceiptsComplete,
              ...(!stopped && referencePreflight(cause, m, prior)) }
          : {
              planningAttempted: false,
              pendingAddition: existingId ? true : undefined,
              usedCredits: 0,
              creditReceiptsComplete: true,
            }),
      })).catch(() => undefined);
    } finally {
      if (pendingPlanner.current === assistantId) pendingPlanner.current = undefined;
      activeProjects.delete(runKey);
      if (mountedScope.current === scopeVersion) {
        setBusy(false);
        queueMicrotask(drainDecisions);
      }
    }
    if (
      getWorkspaceSnapshot()
        .projects.find(p => p.id === project.id)
        ?.editorChat?.messages.find(m => m.id === assistantId)?.plan &&
      !stopRequested.current &&
      mountedScope.current === scopeVersion &&
      options.executionMode !== "plan"
    )
      await run(assistantId);
    return true;
  }

  async function recover(messageId: string, actionId: string) {
    if (busy || activeProjects.has(runKey)) return;
    const scopeVersion = mountedScope.current;
    stopRequested.current = false;
    const freeSound = getMessage(messageId).plan?.actions.find(
      action => action.id === actionId
    );
    if (
      (freeSound?.kind === "catalog-audio" ||
        freeSound?.kind === "catalog-effect" ||
        freeSound?.kind === "shared-media") &&
      ["failed", "interrupted"].includes(freeSound.status)
    ) {
      activeProjects.add(runKey);
      setBusy(true);
      setError("");
      try {
        await changeAction(messageId, actionId, action => ({
          ...action,
          status: "pending",
          error: undefined,
        }));
        if (mountedScope.current === scopeVersion && !stopRequested.current)
          queuedMessages.current.add(messageId);
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : "Could not retry this free sound."
        );
      } finally {
        activeProjects.delete(runKey);
        if (mountedScope.current === scopeVersion) {
          setBusy(false);
          queueMicrotask(drainDecisions);
        }
      }
      return;
    }
    activeProjects.add(runKey);
    mediaController.current = new AbortController();
    setBusy(true);
    setError("");
    try {
      const action = getMessage(messageId).plan?.actions.find(
        a => a.id === actionId
      );
      if (action?.kind === "replan") {
        if (!action.runtime?.request)
          throw new Error(
            "The follow-up request was not saved. Send a new instruction; no paid plan was repeated."
          );
        assertChatReplanTarget(getMessage(messageId), action.runtime.request);
        const response = await platformApi.editorChat(
          action.runtime.request,
          receiptOptions(messageId)
        );
        await changeMessage(messageId, message => ({
          ...mergeChatReplan(message, action.id, response),
          status: "stopped",
        }));
        return;
      }
      if (action?.kind === "transcribe") {
        await save(workspace => ({
          ...workspace,
          projects: workspace.projects.map(projectValue =>
            projectValue.id === project.id
              ? recoverChatTranscripts(projectValue, messageId, actionId)
              : projectValue
          ),
        }));
        return;
      }
      if (
        !action ||
        action.kind !== "generate" ||
        !action.runtime?.generationId
      )
        throw new Error(
          "No saved generation to recover. This paid request will not be repeated automatically."
        );
      const id = action.runtime.generationId;
      const alreadyReady = getWorkspaceSnapshot().editorGenerations?.some(
        g => g.id === id && g.status === "completed"
      );
      if (action.runtime.jobId) {
        let result = await platformApi.videoJob(
          action.runtime.jobId,
          receiptOptions(messageId)
        );
        if (result.job.status === "failed" && result.job.canRecover)
          result = await platformApi.recoverVideoJob(
            action.runtime.jobId,
            receiptOptions(messageId)
          );
        await save(w => applyVideoGenerationResult(w, id, result));
      } else if (!alreadyReady) {
        const result = await platformApi.workspace();
        await save(w => recoverSavedEditorResults(w, result.workspace, id));
      }
      const record = getWorkspaceSnapshot().editorGenerations?.find(
        g => g.id === id
      );
      const asset = getWorkspaceSnapshot().assets.find(
        a => a.id === record?.assetId
      );
      if (!asset) {
        await progress(
          messageId,
          actionId,
          record?.error ||
            "No completed result yet. Checking does not start or charge another generation."
        );
        return;
      }
      await changeAction(messageId, actionId, a => ({
        ...a,
        runtime: { ...a.runtime, assetId: asset.id },
      }));
      // Placement is explicit, but the current timeline may have changed during generation.
      const unchanged =
        getMessage(messageId).plan?.projectUpdatedAt === getProject().updatedAt;
      await finishAction(
        messageId,
        action,
        action.insert && unchanged
          ? p =>
              recordChatEdit(
                p,
                insertChatAsset(
                  p,
                  asset,
                  action.id,
                  action.insert!.start,
                  action.insert!.duration
                ),
                action.id,
                action.label
              )
          : undefined,
        action.insert && unchanged
          ? "Generated file saved and added to the timeline"
          : "Generated file is ready in Library. Drag it onto the current timeline."
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not check the saved result."
      );
    } finally {
      activeProjects.delete(runKey);
      if (mountedScope.current === scopeVersion) {
        setBusy(false);
        queueMicrotask(drainDecisions);
      }
    }
  }

  async function resume(messageId: string, newCap?: number, applyPlan = false) {
    if (busy || busyElsewhere || activeProjects.has(runKey)) return;
    const saved = getMessage(messageId);
    if (unplannedReference(saved)) return;
    if (!ownsProject(getWorkspaceSnapshot()) ||
        (saved.request && saved.request.projectId !== project.id) ||
        (saved.plan && saved.plan.projectId !== project.id)) {
      setError("The chat workspace changed. Reopen the intended project before continuing.");
      return;
    }
    const scopeVersion = mountedScope.current;
    stopRequested.current = false;
    if (newCap !== undefined)
      await changeMessage(messageId, m => ({
        ...m,
        maxCredits: Math.max(m.plan?.planCredits === SMALL_REVISION_CREDITS
          ? SMALL_REVISION_CREDITS : AI_CREDIT_COSTS.editPlan, Math.min(100000, Math.floor(newCap))),
      }));
    if (
      mountedScope.current !== scopeVersion ||
      stopRequested.current ||
      activeProjects.has(runKey)
    )
      return;
    let m = getMessage(messageId);
    if (m.rateLimitRetryAt && Date.now() < m.rateLimitRetryAt) return;
    if (!m.plan) {
      if (!m.request) {
        setError(
          "The saved planning request is unavailable. Describe the edit again to request a new plan."
        );
        return;
      }
      // A paused, never-started local edit still belongs to the local path.
      // Reuse send's queue identity, scope, cancellation and rollback checks.
      // Attempted and legacy retries retain the original planner request.
      const initial = m.pendingAddition && m.planningAttempted === false;
      const queued = m.request;
      if (initial && !queued.task && !queued.taskPreset && queued.executionMode !== "plan") {
        try {
          if (queued.acceptedCredits === 0 || queued.localEditBinding ||
              parseTimedMute(queued.prompt) || (!queued.range && !queued.ranges?.length &&
              queued.selectedClipIds?.length && muteSelectionOnly(queued.prompt))) {
            if (messageId !== queued.requestId + "-reel" || queued.projectId !== project.id ||
                !saved.request || reelAdditionKey(saved.request) !== reelAdditionKey(queued))
              throw new Error(changedTimeline);
            await send(queued.prompt, queued.references, queued.range, queued.selectedClipIds, queued);
            return;
          }
        } catch (cause) {
          if (mountedScope.current === scopeVersion && !stopRequested.current)
            setError(cause instanceof Error ? cause.message : changedTimeline);
          return;
        }
      }
      activeProjects.add(runKey);
      mediaController.current = new AbortController();
      setBusy(true);
      setError("");
      let requestSaved = false;
      let planningAttempted = false;
      try {
        const request = initial
            ? {
                ...m.request,
                ...additionLimits(m.request, normalizeEditorChatState(getProject().editorChat) ?? DEFAULT_CHAT),
                history: requestHistory(
                  getProject().editorChat?.messages ?? [],
                  m.request.requestId,
                  messageId
                ),
              }
            : manualEditorRetryRequest(m.request, m.rateLimitRetryAt);
        // An addition can be resumed after Stop or a reload before it has ever
        // planned. Rehydrate the same scope as send(), and count that first plan
        // against its cap without changing the idempotent saved request body.
        if (initial) {
          const price = editPlanningCredits(getProject(), request, pricing);
          if ((request.acceptedCredits ?? AI_CREDIT_COSTS.editPlan) !== price || request.maxCredits < price)
            throw new Error(CREDIT_QUOTE_CHANGED);
        }
        await changeMessage(messageId, item => planningReply(item, request, initial), [messageId]);
        if (!stillPlanning(messageId, request.requestId))
          throw new Error("The chat workspace changed. Reopen the intended project before continuing.");
        requestSaved = true;
        if (mountedScope.current !== scopeVersion || stopRequested.current)
          throw new DOMException("The edit was stopped.", "AbortError");
        mediaController.current.signal.throwIfAborted();
        planningAttempted = true;
        const response = await platformApi.editorChat(
          request,
          receiptOptions(messageId)
        );
        await changeMessage(messageId, item => ({
          ...item,
          plan: response,
          text: response.message,
          status: "ready",
        }));
      } catch (cause) {
        const stopped =
          stopRequested.current ||
          mountedScope.current !== scopeVersion ||
          (cause instanceof Error && cause.name === "AbortError");
        const detail =
          cause instanceof Error
            ? cause.message
            : "The saved plan is unavailable.";
        setError(stopped ? "" : detail);
        if (!requestSaved) return;
        if (!planningAttempted) {
          // A stopped resume has no new receipt or retry ID to reconcile.
          await changeMessage(messageId, () => m).catch(() => undefined);
          return;
        }
        await changeMessage(messageId, item => ({
          ...item,
          status: stopped ? "stopped" : "failed",
          text: stopped ? "Edit stopped. Your instructions are saved." : detail,
          rateLimitRetryAt: stopped ? undefined : editorChatRetryAt(cause),
          ...(!stopped && referencePreflight(cause, item, m)),
        })).catch(() => undefined);
        return;
      } finally {
        activeProjects.delete(runKey);
        if (mountedScope.current === scopeVersion) {
          setBusy(false);
          queueMicrotask(drainDecisions);
        }
      }
    }
    if (mountedScope.current !== scopeVersion || stopRequested.current) return;
    m = getMessage(messageId);
    if (m.request?.executionMode === "plan" && !m.planApproved) {
      if (!applyPlan || !m.plan) return;
      await changeMessage(messageId, item => ({ ...item, planApproved: true }));
    }
    if (mountedScope.current !== scopeVersion || stopRequested.current) return;
    await run(messageId);
  }
  async function chooseVoice(
    messageId: string, ...choice: [Parameters<typeof reviewSpeech>[1], Parameters<typeof reviewSpeech>[2]]
  ) {
    const scopeVersion = mountedScope.current;
    if (activeProjects.has(runKey) || busy || busyElsewhere) return;
    stopRequested.current = false;
    await changeMessage(messageId, item => {
      if (item.plan?.projectId !== project.id ||
          (item.request && (item.request.projectId !== project.id || item.request.requestId !== item.plan.requestId)))
        throw new Error(CREDIT_QUOTE_CHANGED);
      return reviewSpeech(item, ...choice);
    }, [messageId]);
    if (mountedScope.current !== scopeVersion || stopRequested.current) return;
    queuedMessages.current.add(messageId);
    drainDecisions();
  }
  async function approve(messageId: string, actionId: string) {
    await decide(messageId, { [actionId]: "approve" });
  }
  async function skip(messageId: string, actionId: string) {
    await decide(messageId, { [actionId]: "skip" });
  }
  async function reviewSavedSuggestion(operationId: string, accept: boolean) {
    if (busy || activeProjects.has(runKey)) return;
    const expected = getProject().proposedChanges.find(
      item => item.id === operationId && item.status === "proposed"
    );
    if (!expected) return;
    const controller = new AbortController();
    const mounted = mountedScope.current;
    activeProjects.add(runKey);
    setBusy(true);
    mediaController.current = controller;
    try {
      const suggestion = {
        id: `saved-${expected.id}`,
        kind: "edit",
        operation: expected,
        label: expected.label,
        reason: expected.reason,
        requestExcerpt: "Apply saved suggestion",
        scope: "requested",
        credits: 0,
        dependsOn: [],
        status: "pending",
      } satisfies EditorChatAction;
      const verifyPause = accept && (expected.type === "silence" || expected.type === "trim")
        ? await checkChatPause(
            getProject(), suggestion, getWorkspaceSnapshot().assets, controller.signal
          )
        : undefined;
      if (accept) await preflightEditColorLuts([expected], controller.signal);
      controller.signal.throwIfAborted();
      if (mounted !== mountedScope.current)
        throw new DOMException("The editor changed.", "AbortError");
      await save(w => ({
        ...w,
        projects: w.projects.map(p => {
          if (p.id !== project.id) return p;
          const operation = p.proposedChanges.find(
            item => item.id === operationId && item.status === "proposed"
          );
          if (!operation) return p;
          controller.signal.throwIfAborted();
          if (JSON.stringify(operation) !== JSON.stringify(expected))
            throw new Error(
              "This saved suggestion changed. Review it again before applying it."
            );
          if (!accept)
            return {
              ...p,
              proposedChanges: p.proposedChanges.map(item =>
                item.id === operationId
                  ? {
                      ...item,
                      status: "rejected" as const,
                      reviewedAt: new Date().toISOString(),
                    }
                  : item
              ),
            };
          verifyPause?.(p, w.assets);
          return applyChatAction(p, suggestion, w.assets);
        }),
      }));
    } finally {
      activeProjects.delete(runKey);
      if (mediaController.current === controller)
        mediaController.current = null;
      setBusy(false);
    }
  }

  async function attachFiles(files: File[]): Promise<EditorChatReference[]> {
    attachmentController.current?.abort();
    const controller = new AbortController();
    attachmentController.current = controller;
    const scope = await captureUploadRequestScope();
    const references: EditorChatReference[] = [];
    if (files.length > 8) throw new Error("Attach up to 8 files at a time.");
    for (const file of files) {
      controller.signal.throwIfAborted();
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        const { readPdfReference } = await import("@/lib/pdf-reference");
        const reference = await readPdfReference(file);
        references.push({ name: reference.name, text: reference.text });
        continue;
      }
      if (/\.(txt|md|csv|json|srt|vtt)$/i.test(file.name)) {
        if (file.size > 200000) throw new Error(textLimit);
        const text = await file.text();
        if (text.length > 16000) throw new Error(textLimit);
        references.push({ name: file.name, text });
        continue;
      }
      const validation = validateFileSelection([file], { purpose: "media" });
      if (validation.error)
        throw new Error(
          `${file.name}: attach video, image, audio, PDF, or text.`
        );
      const kind = file.type.startsWith("audio/")
        ? "audio"
        : file.type.startsWith("image/")
          ? "image"
          : "video";
      let asset = await platformApi.uploadAsset(
        file,
        kind,
        undefined,
        undefined,
        { scope, signal: controller.signal }
      );
      if (kind !== "image")
        asset = { ...asset, duration: await resolveMediaDuration(asset) };
      controller.signal.throwIfAborted();
      await verifyUploadRequestScope(scope);
      await save(w => ({
        ...w,
        assets: [asset, ...w.assets.filter(a => a.id !== asset.id)],
      }));
      references.push({ assetId: asset.id });
    }
    controller.signal.throwIfAborted();
    await verifyUploadRequestScope(scope);
    const current = getWorkspaceSnapshot();
    if (
      current.profile.email.toLowerCase() !== owner ||
      selectedBrand(owner) !== brand ||
      !current.projects.some(p => p.id === project.id)
    )
      throw new Error(
        "The attachment project changed before the references were ready."
      );
    return references;
  }
  return {
    state,
    pricing,
    gradeCorrectionInBuild: (text: string) => gradeCorrectionInBuild(runKey, text),
    busy,
    error,
    send,
    chooseVoice,
    approve,
    decide,
    skip,
    resume,
    recover,
    attachFiles,
    reviewSavedSuggestion,
    stop: () => {
      stopRequested.current = true;
      mediaController.current?.abort();
      queuedMessages.current.clear();
      const pending = new Set(
        additions.current.splice(0).map(addition => `${addition.id}-reel`)
      );
      if (pending.size)
        void changeChat(s => ({
          ...s,
          messages: s.messages.map(message =>
            message.pendingAddition && pending.has(message.id)
              ? {
                  ...message,
                  text: continueAddition,
                }
              : message
          ),
        })).catch(() => undefined);
    },
    setPreferences: async (
      patch: Partial<Pick<EditorChatState, "mode" | "maxCredits">>
    ) => {
      await changeChat(s => ({ ...s, ...patch, preferencesVersion: 2 }));
    },
  };
}
