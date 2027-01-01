import { UNCONFIRMED_VOICE } from "./editor-voice-review";
import { readSelectionRanges } from "./editor-selection-ranges";
import { normalizeStyleExampleUse } from "./edit-style-template";
import { readDecisionEvidence } from "./edit-decision-evidence";
import { readGraphicSoundCue } from "./graphic-sound-cues";
import {
  catalogAudioPlacement,
  findCatalogAudio,
  validClipGain,
} from "./editor-catalog-audio";
import { visualTransitions } from "./clip-visual";
import { isNativeTransitionKind } from "./native-transitions";
import {
  normalizeSharedCatalogItem,
  sharedCatalogPlacement,
} from "./shared-media-catalog";
import { readCreditReceipt } from "./credit-receipt";
import {
  exportFrameRates,
  invalidFrameRateMessage,
  type ExportFrameRate,
} from "./export-settings";
import type {
  EditorChatAction,
  EditorChatMessage,
  EditorChatState,
  EditorChatRequest,
  EditorChatResponse,
  EditorChatReference,
} from "./editor-chat";
import type { EditOperation } from "./workspace";
import { normalizeEditorialNotes } from "./editorial-notes";
import { AUTO_EDIT_DETAIL_LIMIT, EDITOR_CHAT_CLIP_LIMIT, EDITOR_CHAT_PROMPT_LIMIT, isSupportingMediaRequest } from "./editor-chat";
import { normalizeEditorialCoverage } from "./editorial-coverage";
import {
  findCatalogEffect,
  catalogEffectPlacement,
} from "./editor-effect-catalog";

const operationTypes = new Set<EditOperation["type"]>([
  "trim",
  "split",
  "move",
  "delete",
  "silence",
  "pacing",
  "style",
  "transition",
  "audio",
  "sound",
  "caption",
  "graphic",
  "broll",
]);

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
const string = (value: unknown, limit = 160) =>
  typeof value === "string" ? value.slice(0, limit) : "";
const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
const range = (value: unknown) => {
  const row = record(value);
  return row &&
    finite(row.start) &&
    finite(row.end) &&
    row.start >= 0 &&
    row.end > row.start &&
    row.end <= 86400
    ? { start: row.start, end: row.end }
    : undefined;
};
/** A local editor message can carry the selection without a planner request.
 * Never display the outer envelope as a continuous edit across a gap. */
export function editorMessageSelection(source: { range?: unknown; ranges?: unknown }) {
  const outer = range(source.range);
  if (source.ranges === undefined) return outer ? { range: outer } : {};
  try {
    const ranges = readSelectionRanges(source.ranges);
    if (!ranges?.length) return {};
    const start = ranges[0].start, end = ranges[ranges.length - 1].end;
    if (source.range !== undefined && (!outer || start < outer.start || end > outer.end)) return {};
    return { range: { start, end }, ranges };
  } catch {
    return {};
  }
}

const ids = (value: unknown) =>
  Array.isArray(value)
    ? value
        .filter(
          (id): id is string => typeof id === "string" && id.length <= 160
        )
        .slice(0, 80)
    : [];
const actionStatuses = new Set([
  "pending",
  "awaiting-approval",
  "running",
  "completed",
  "skipped",
  "failed",
  "blocked",
  "interrupted",
]);

/** Bounded JSON copying avoids retaining arbitrary objects or unsafe property prototypes. */
function bounded(value: unknown, key = "", depth = 0): unknown {
  if (depth > 12) return undefined;
  if (typeof value === "string")
    return value.slice(
      0,
      key === "text" ? 16000 : key === "detail" ? 8000 : 6000
    );
  if (typeof value === "boolean" || value === null) return value;
  if (finite(value)) return value;
  if (Array.isArray(value))
    return value.slice(0, 200).map(item => bounded(item, key, depth + 1));
  const row = record(value);
  if (!row) return undefined;
  return Object.fromEntries(
    Object.entries(row)
      .slice(0, 80)
      .filter(
        ([name]) =>
          !["__proto__", "constructor", "prototype", "result", "replacementCue", "replacementLink", "answerCue", "answerPictureId", "numberReveal"].includes(name)
      )
      .map(([name, item]) => [name, bounded(item, name, depth + 1)])
  );
}

function actionValue(
  raw: unknown,
  selectedRange?: { start: number; end: number }
): EditorChatAction | undefined {
  const value = record(bounded(raw));
  const original = record(raw);
  if (
    !value ||
    !original ||
    !string(value.id) ||
    !string(value.label) ||
    !actionStatuses.has(String(value.status)) ||
    !["requested", "necessary", "extra"].includes(String(value.scope)) ||
    !finite(value.credits) ||
    !Number.isSafeInteger(value.credits) ||
    value.credits < 0 ||
    value.credits > 100000
  )
    return undefined;
  const kind = value.kind;
  if (kind === "edit") {
    const op = record(value.operation);
    if (
      !op ||
      !string(op.id) ||
      ![
        "trim",
        "split",
        "move",
        "delete",
        "caption",
        "silence",
        "pacing",
        "broll",
        "audio",
        "style",
        "graphic",
      ].includes(String(op.type)) ||
      !finite(op.start) ||
      !finite(op.end) ||
      op.start < 0 ||
      op.end < op.start ||
      op.end > 86400 ||
      !Array.isArray(op.targetClipIds)
    )
      return undefined;
  } else if (kind === "speech-zoom" || kind === "beat-cuts") {
    if (
      !Array.isArray(original.targetClipIds) ||
      !original.targetClipIds.length ||
      original.targetClipIds.length > 20 ||
      original.targetClipIds.some(id => typeof id !== "string" || !id.trim()) ||
      new Set(original.targetClipIds).size !== original.targetClipIds.length ||
      value.credits !== 0 ||
      selectedRange
    )
      return undefined;
    value.targetClipIds = ids(original.targetClipIds);
    if (kind === "speech-zoom") {
      if (
        !finite(original.amount) ||
        original.amount < 1.02 ||
        original.amount > 1.4 ||
        typeof original.replacePath !== "boolean"
      )
        return undefined;
    } else {
      if (
        !string(original.sourceClipId) ||
        !finite(original.every) ||
        !Number.isInteger(original.every) ||
        original.every < 1 ||
        original.every > 8 ||
        !finite(original.minimumGap) ||
        original.minimumGap < 0.2 ||
        original.minimumGap > 10 ||
        !finite(original.sensitivity) ||
        original.sensitivity < 0.5 ||
        original.sensitivity > 2
      )
        return undefined;
    }
  } else if (kind === "adjacent-transition") {
    if (
      !string(value.outgoingId) ||
      !string(value.incomingId) ||
      value.outgoingId === value.incomingId ||
      !finite(value.duration) ||
      value.duration < 0.05 ||
      value.duration > 5 ||
      !(
        isNativeTransitionKind(value.transition) ||
        visualTransitions.some(t => t.value === value.transition)
      ) ||
      value.credits !== 0
    )
      return undefined;
  } else if (kind === "transcribe") {
    if (!ids(value.assetIds).length) return undefined;
    value.assetIds = ids(value.assetIds);
    value.replace = value.replace === true;
  } else if (kind === "analyze") {
    if (
      !string(value.assetId) &&
      !(
        typeof value.publicUrl === "string" &&
        value.publicUrl.length <= 2000 &&
        /^https:\/\//.test(value.publicUrl)
      )
    )
      return undefined;
  } else if (kind === "catalog-audio") {
    try {
      const entry = findCatalogAudio(value.catalogId);
      value.catalogId = entry.id;
      value.credits = 0;
      if (original.insert !== undefined) {
        const insert = record(value.insert);
        if (!insert || !finite(insert.duration) || insert.duration <= 0)
          return undefined;
        value.insert = catalogAudioPlacement(
          entry,
          insert,
          86400,
          selectedRange,
          true
        );
      }
    } catch {
      return undefined;
    }
  } else if (kind === "catalog-effect") {
    try {
      const entry = findCatalogEffect(value.catalogId);
      value.catalogId = entry.id;
      value.credits = 0;
      if (original.insert !== undefined)
        value.insert = catalogEffectPlacement(
          entry,
          original.insert,
          86400,
          selectedRange
        );
    } catch {
      return undefined;
    }
  } else if (kind === "shared-media") {
    try {
      const item = normalizeSharedCatalogItem(value.catalog);
      if (item.id !== value.catalogId || item.kind === "lut") return undefined;
      value.catalog = item;
      value.credits = 0;
      if (original.insert !== undefined)
        value.insert = sharedCatalogPlacement(
          item,
          original.insert,
          86400,
          selectedRange
        );
    } catch {
      return undefined;
    }
  } else if (kind === "generate") {
    if (original.voiceChoices !== undefined || original.voice === UNCONFIRMED_VOICE) {
      if (value.media !== "speech" || value.voice !== UNCONFIRMED_VOICE ||
          !Array.isArray(value.voiceChoices) || value.voiceChoices.length < 1 ||
          value.voiceChoices.length > 12 || !["pending", "awaiting-approval", "skipped", "blocked"].includes(String(value.status)) ||
          !value.voiceChoices.every(option => {
            const row = record(option);
            return row && string(row.id,160) === row.id && row.id &&
              finite(row.credits) && Number.isSafeInteger(row.credits) && row.credits > 0;
          })) return;
    }
    if (
      !["image", "video", "speech", "music", "sfx"].includes(
        String(value.media)
      ) ||
      !string(value.prompt, 6000)
    )
      return undefined;
    const insert = record(value.insert);
    if (
      insert &&
      (!finite(insert.start) ||
        insert.start < 0 ||
        (insert.duration !== undefined &&
          (!finite(insert.duration) || insert.duration <= 0)))
    )
      return undefined;
  } else if (kind === "insert") {
    if (original.graphicCue !== undefined) {
      const cue = readGraphicSoundCue(original.graphicCue);
      if (!cue) return undefined;
      value.graphicCue = cue;
    }
    if (
      !string(value.assetId) ||
      !finite(value.start) ||
      value.start < 0 ||
      value.start > 86400 ||
      (original.volume !== undefined && !validClipGain(original.volume))
    )
      return undefined;
  } else if (kind === "settings") {
    // Check the original value: bounded copying omits nonfinite numbers, which
    // must not turn corrupt FPS into an apparently valid legacy absence.
    if (
      original.frameRate !== undefined &&
      !exportFrameRates.includes(original.frameRate as ExportFrameRate)
    )
      return undefined;
    if (
      value.aspectRatio !== undefined &&
      !["9:16", "16:9", "1:1"].includes(String(value.aspectRatio))
    )
      return undefined;
    if (
      value.duration !== undefined &&
      (!finite(value.duration) ||
        value.duration < 0.2 ||
        value.duration > 86400)
    )
      return undefined;
  } else if (kind === "history") {
    if (value.direction !== "undo" && value.direction !== "redo")
      return undefined;
  } else if (kind === "seek") {
    if (!finite(value.time) || value.time < 0 || value.time > 86400)
      return undefined;
  } else if (kind === "replan") {
    if (!string(value.prompt, 6000)) return undefined;
  } else if (kind === "story-beats") {
    if (!Array.isArray(value.beats)) return undefined;
    value.beats = value.beats
      .filter(rawBeat => {
        const beat = record(rawBeat);
        return (
          beat &&
          string(beat.id) &&
          finite(beat.start) &&
          finite(beat.end) &&
          beat.start >= 0 &&
          beat.end > beat.start &&
          beat.end <= 86400 &&
          ids(beat.evidenceIds).length
        );
      })
      .slice(0, 40);
  } else return undefined;
  value.id = string(value.id);
  value.label = string(value.label, 160);
  value.reason = string(value.reason, 1000);
  value.requestExcerpt = string(value.requestExcerpt, 1000);
  value.dependsOn = ids(value.dependsOn).slice(0, 24);
  const runtime = record(value.runtime) || {};
  for (const field of [
    "generationId",
    "jobId",
    "assetId",
    "startedAt",
  ] as const)
    if (runtime[field] !== undefined) runtime[field] = string(runtime[field]);
  const rawRuntime = record(original.runtime);
  if (typeof rawRuntime?.result === "string") {
    // Paid partial transcripts are opaque recovery payloads: preserve exactly or omit, never truncate JSON.
    if (new TextEncoder().encode(rawRuntime.result).byteLength <= 131072) {
      try {
        JSON.parse(rawRuntime.result);
        runtime.result = rawRuntime.result;
      } catch {
        /* invalid recovery payload */
      }
    }
    if (
      !runtime.result &&
      value.kind === "transcribe" &&
      value.status !== "completed"
    ) {
      value.status = "interrupted";
      runtime.detail =
        "The saved recovery payload is unavailable. Check the transcript before starting another paid transcription.";
    }
  }
  if (Object.keys(runtime).length) value.runtime = runtime;
  return value as unknown as EditorChatAction;
}

function references(raw: unknown): EditorChatReference[] {
  let remaining = 40000;
  return (Array.isArray(raw) ? raw : [])
    .slice(0, 8)
    .flatMap<EditorChatReference>(item => {
      const row = record(item);
      if (!row) return [];
      if (string(row.assetId)) return [{ assetId: string(row.assetId) }];
      if (typeof row.text === "string" && string(row.name)) {
        const text = row.text.slice(0, Math.min(16000, remaining));
        remaining -= text.length;
        return [{ name: string(row.name), text }];
      }
      if (
        typeof row.url === "string" &&
        row.url.length <= 2000 &&
        /^https:\/\//.test(row.url)
      )
        return [{ url: row.url }];
      return [];
    });
}

/** Bound finished history without discarding an accepted instruction or its run. */
export function retainEditorChatMessages(
  messages: EditorChatMessage[]
): EditorChatMessage[] {
  const protectedIds = new Set<string>();
  const protect = (message: EditorChatMessage) => {
    protectedIds.add(message.id);
    protectedIds.add(`${message.id}-input`);
    if (message.requestId) protectedIds.add(message.requestId);
    if (message.request?.requestId) protectedIds.add(message.request.requestId);
  };
  let previousRun: EditorChatMessage | undefined;
  for (const message of messages) {
    if (message.role !== "assistant") continue;
    // Keep the predecessor's final status until its additions are consumed.
    // Otherwise pruning a failed parent would make the queue treat it as absent.
    if (message.pendingAddition && previousRun) protect(previousRun);
    if (!message.pendingAddition) previousRun = message;
    if (!(
      message.pendingAddition ||
      ["planning", "running", "ready"].includes(message.status ?? "") ||
      (message.request && !message.plan && message.status !== "completed") ||
      message.plan?.actions.some(action =>
        ["pending", "running", "awaiting-approval", "interrupted"].includes(
          action.status
        )
      )
    ))
      continue;
    protect(message);
  }
  const protectedCount = messages.filter(message =>
    protectedIds.has(message.id)
  ).length;
  const historyCount = Math.max(0, 60 - protectedCount);
  const history = messages.filter(message => !protectedIds.has(message.id));
  const historyIds = new Set(
    (historyCount ? history.slice(-historyCount) : []).map(
      message => message.id
    )
  );
  const retained = messages.filter(
    message => protectedIds.has(message.id) || historyIds.has(message.id)
  );
  while (
    retained.length > 1 &&
    new TextEncoder().encode(JSON.stringify(retained)).byteLength > 400000
  ) {
    const completed = retained.findIndex(
      message => !protectedIds.has(message.id)
    );
    if (completed < 0) break;
    retained.splice(completed, 1);
  }
  return retained;
}

/** Workspace projection limits; this does not confer execution, asset ownership or billing authority. */
export function normalizeEditorChatState(
  raw: unknown
): EditorChatState | undefined {
  const value = record(raw);
  if (!value) return undefined;
  const messages: EditorChatMessage[] = [];
  for (const candidate of Array.isArray(value.messages) ? value.messages : []) {
    const row = record(candidate);
    if (
      !row ||
      !string(row.id) ||
      (row.role !== "user" && row.role !== "assistant") ||
      typeof row.createdAt !== "string" ||
      !Number.isFinite(Date.parse(row.createdAt))
    )
      continue;
    const receipts = Array.isArray(row.creditReceipts)
      ? row.creditReceipts.slice(-100).map(readCreditReceipt)
          .filter((receipt): receipt is NonNullable<typeof receipt> => Boolean(receipt))
      : undefined;
    const latestReceipt = receipts?.at(-1);
    const missingMediaReceipt = record(row.activity)?.missingMediaReceipt;
    const issuedRequests = record(row.activity)?.supportingMediaRequests;
    const supportingMediaRequests = row.role === "assistant" &&
      (row.status === "failed" || row.status === "stopped" || row.status === "running") &&
      Array.isArray(issuedRequests)
      ? [...new Set(issuedRequests.filter(isSupportingMediaRequest))]
      : [];
    const message: EditorChatMessage = {
      id: string(row.id),
      role: row.role,
      text: string(row.text, EDITOR_CHAT_PROMPT_LIMIT),
      createdAt: row.createdAt,
      ...(row.role === "assistant" && row.status === "failed" &&
        typeof row.rateLimitRetryAt === "number" && Number.isSafeInteger(row.rateLimitRetryAt) &&
        row.rateLimitRetryAt > 0 && row.rateLimitRetryAt <= 8640000000000000
        ? {
            rateLimitRetryAt: row.rateLimitRetryAt,
            ...(record(row.activity)?.kind === "auto-edit" && row.rateLimitAction !== undefined
              ? { rateLimitAction: row.rateLimitAction === "source-review" || row.rateLimitAction === "planning"
                  ? row.rateLimitAction : "other" as const }
              : {}),
          } : {}),
      ...(row.role === "assistant" && row.status === "failed" &&
        record(row.activity)?.kind === "auto-edit" &&
        row.creditReceiptsComplete === true && Array.isArray(row.creditReceipts) &&
        row.creditReceipts.length === 0 && row.rateLimitRetryAt === undefined &&
        row.releasedPlanTimeoutReceiptId === undefined &&
        typeof row.sampledRetryOf === "string" && row.sampledRetryOf &&
        row.sampledRetryOf.length <= 160 && row.sampledRetryOf !== row.id
        ? { sampledRetryOf: row.sampledRetryOf } : {}),
      ...(Array.isArray(row.inputDetails)
        ? {
            inputDetails: row.inputDetails.slice(0, 16).flatMap(item => {
              const detail = record(item);
              return detail &&
                string(detail.label, 100) &&
                typeof detail.value === "string"
                ? [
                    {
                      label: string(detail.label, 100),
                      value: string(detail.value, AUTO_EDIT_DETAIL_LIMIT),
                    },
                  ]
                : [];
            }),
          }
        : {}),
      ...(receipts ? { creditReceipts: receipts } : {}),
      ...(row.role === "assistant" && row.status === "failed" &&
        record(row.activity)?.kind === "auto-edit" &&
        latestReceipt?.status === "released" &&
        row.releasedPlanTimeoutReceiptId === latestReceipt.id
        ? { releasedPlanTimeoutReceiptId: latestReceipt.id }
        : {}),
      ...(typeof row.creditReceiptsComplete === "boolean"
        ? {
            // A filtered or truncated ledger can only establish a subtotal.
            creditReceiptsComplete:
              row.creditReceiptsComplete &&
              Array.isArray(row.creditReceipts) &&
              receipts?.length === row.creditReceipts.length,
          }
        : {}),
      ...(record(row.activity)?.kind === "auto-edit"
        ? {
            activity: {
              kind: "auto-edit" as const,
              ...(supportingMediaRequests.length ? { supportingMediaRequests } : {}),
              ...(isSupportingMediaRequest(missingMediaReceipt) && supportingMediaRequests.includes(missingMediaReceipt) &&
                row.creditReceiptsComplete === false && Array.isArray(row.creditReceipts) &&
                receipts?.length === row.creditReceipts.length ? { missingMediaReceipt } : {}),
              ...(record(row.activity)?.decisionEvidence ? {decisionEvidence: readDecisionEvidence(record(row.activity)?.decisionEvidence)} : {}),
              styleExampleUse: normalizeStyleExampleUse(record(row.activity)?.styleExampleUse),
              ...(normalizeEditorialCoverage(
                record(row.activity)?.editorialCoverage
              )
                ? {
                    editorialCoverage: normalizeEditorialCoverage(
                      record(row.activity)?.editorialCoverage
                    ),
                  }
                : {}),
              ...(Array.isArray(record(row.activity)?.editorialNotes)
                ? {
                    editorialNotes: normalizeEditorialNotes(
                      record(row.activity)!.editorialNotes
                    ),
                  }
                : {}),
              ...(Array.isArray(record(row.activity)?.notices)
                ? {
                    notices: [
                      ...new Set(
                        (record(row.activity)!.notices as unknown[])
                          .filter(
                            (notice): notice is string =>
                              typeof notice === "string"
                          )
                          .map(notice => notice.trim().slice(0, 1000))
                          .filter(Boolean)
                      ),
                    ].slice(0, 8),
                  }
                : {}),
              ...(typeof record(row.activity)?.planSummary === "string"
                ? {
                    planSummary: string(
                      record(row.activity)!.planSummary,
                      6000
                    ),
                  }
                : {}),
              steps: (Array.isArray(record(row.activity)?.steps)
                ? (record(row.activity)!.steps as unknown[])
                : []
              )
                .filter((step): step is string => typeof step === "string")
                .slice(-100)
                .map(step => step.slice(0, 500)),
              ...(Array.isArray(record(row.activity)?.appliedTypes)
                ? {
                    appliedTypes: [
                      ...new Set(
                        (
                          record(row.activity)!.appliedTypes as unknown[]
                        ).filter(
                          (type): type is EditOperation["type"] =>
                            typeof type === "string" &&
                            operationTypes.has(type as EditOperation["type"])
                        )
                      ),
                    ],
                  }
                : {}),
            },
          }
        : {}),
      ...(row.planApproved === true ? { planApproved: true } : {}),
      ...(row.pendingAddition === true ? { pendingAddition: true } : {}),
      ...(typeof row.planningAttempted === "boolean"
        ? { planningAttempted: row.planningAttempted }
        : {}),
      ...(string(row.requestId) ? { requestId: string(row.requestId) } : {}),
      ...(Array.isArray(row.references)
        ? { references: references(row.references) }
        : {}),
      ...(row.mode === "ask" || row.mode === "auto" ? { mode: row.mode } : {}),
      ...(finite(row.maxCredits)
        ? {
            maxCredits: Math.max(
              2,
              Math.min(100000, Math.floor(row.maxCredits))
            ),
          }
        : {}),
      ...(finite(row.usedCredits)
        ? {
            usedCredits: Math.max(
              0,
              Math.min(100000, Math.ceil(row.usedCredits))
            ),
          }
        : {}),
      ...editorMessageSelection(row),
      ...(Array.isArray(row.selectedClipIds)
        ? { selectedClipIds: ids(row.selectedClipIds).slice(0, EDITOR_CHAT_CLIP_LIMIT) }
        : {}),
    };
    if (
      [
        "planning",
        "ready",
        "running",
        "completed",
        "partial",
        "failed",
        "stopped",
      ].includes(String(row.status))
    )
      message.status = row.status as EditorChatMessage["status"];
    const plan = record(bounded(row.plan));
    const originalPlan = record(row.plan);
    if (
      plan &&
      originalPlan &&
      Array.isArray(originalPlan.actions) &&
      string(plan.requestId) &&
      string(plan.projectId)
    ) {
      plan.actions = originalPlan.actions
        .slice(0, 80)
        .map(action => actionValue(action, message.range))
        .filter(Boolean);
      plan.assistant = "Reel";
      plan.message = string(plan.message, 3000);
      plan.styleExampleUse = normalizeStyleExampleUse(originalPlan.styleExampleUse);
      if (originalPlan.editorialNotes !== undefined)
        plan.editorialNotes = normalizeEditorialNotes(
          originalPlan.editorialNotes
        );
      plan.blockedReasons = Array.isArray(plan.blockedReasons)
        ? plan.blockedReasons
            .filter(reason => typeof reason === "string")
            .slice(0, 24)
        : [];
      if (
        originalPlan.actions.some(rawAction => {
          const action = record(rawAction);
          return (
            action?.kind === "settings" &&
            action.frameRate !== undefined &&
            !exportFrameRates.includes(action.frameRate as ExportFrameRate)
          );
        })
      ) {
        const reasons = plan.blockedReasons as string[];
        if (!reasons.includes(invalidFrameRateMessage))
          reasons.push(invalidFrameRateMessage);
      }
      message.plan = plan as unknown as EditorChatResponse;
    }
    const request = record(bounded(row.request));
    if (
      request &&
      /^[a-zA-Z0-9-]{16,80}$/.test(string(request.requestId)) &&
      string(request.projectId) &&
      string(request.prompt, EDITOR_CHAT_PROMPT_LIMIT)
    ) {
      request.references = references(request.references);
      message.request = request as unknown as EditorChatRequest;
    }
    messages.push(message);
  }
  return {
    mode: value.mode === "auto" ? "auto" : "ask",
    preferencesVersion: 2,
    maxCredits:
      value.maxCredits === 100 && value.preferencesVersion !== 2
        ? 200
        : finite(value.maxCredits)
          ? Math.max(2, Math.min(100000, Math.floor(value.maxCredits)))
          : 200,
    messages: retainEditorChatMessages(messages),
  };
}
