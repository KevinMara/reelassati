import { pendingVoice } from "@contracts/editor-voice-review";
import { mapTranscriptTime } from "@contracts/transcript-timing";
import type { EditProject } from "@contracts/workspace";
import { assertChatTarget, chatTargetIntervals, savedChatTarget } from "@contracts/editor-chat-targets";
import type {
  EditorChatAction,
  EditorChatMessage,
} from "@contracts/editor-chat";

/** Use inside the workspace updater, after any network call has returned. */
export function applyChatCompletion(
  current: EditProject,
  messageId: string,
  actionId: string,
  options: {
    detail: string;
    timelineMutation: boolean;
    transform?: (project: EditProject) => EditProject;
  }
): EditProject {
  const chat = current.editorChat;
  const message = chat?.messages.find(item => item.id === messageId);
  const action = message?.plan?.actions.find(item => item.id === actionId);
  if (!chat || !message?.plan || !action)
    throw new Error("The saved chat action no longer exists.");
  // A stale UI or duplicate recovery result must not run a completed edit again.
  if (action.status === "completed" || action.status === "skipped")
    return current;
  if (
    options.timelineMutation &&
    (message.plan.projectId !== current.id ||
      message.plan.projectUpdatedAt !== current.updatedAt)
  ) {
    return patchAction(current, messageId, actionId, {
      ...action,
      status: "blocked",
      error:
        "The timeline changed while this action was running. The current edit was kept.",
      runtime: {
        ...action.runtime,
        detail:
          "Any generated file remains in Library. Send a fresh instruction for the current timeline.",
      },
    });
  }
  if (options.timelineMutation) assertChatTarget(current, action, savedChatTarget(message));
  const next = options.transform ? options.transform(current) : current;
  return {
    ...next,
    editorChat: {
      ...chat,
      messages: chat.messages.map(item =>
        item.id !== messageId || !item.plan
          ? item
          : {
              ...item,
              plan: {
                ...item.plan,
                // Read-only results must not adopt a concurrent manual edit as their plan baseline.
                projectUpdatedAt: options.timelineMutation
                  ? next.updatedAt
                  : item.plan.projectUpdatedAt,
                actions: item.plan.actions.map(step =>
                  step.id !== actionId
                    ? step
                    : {
                        ...step,
                        status: "completed",
                        error: undefined,
                        runtime: { ...step.runtime, detail: options.detail },
                      }
                ),
              },
            }
      ),
    },
  };
}

function patchAction(
  project: EditProject,
  messageId: string,
  actionId: string,
  replacement: EditorChatAction
): EditProject {
  return {
    ...project,
    editorChat: {
      ...project.editorChat!,
      messages: project.editorChat!.messages.map(message =>
        message.id !== messageId || !message.plan
          ? message
          : {
              ...message,
              plan: {
                ...message.plan,
                actions: message.plan.actions.map(action =>
                  action.id === actionId ? replacement : action
                ),
              },
            }
      ),
    },
  };
}

/** Scope UI can only transition a not-yet-started action, even after a double click. */
export function changeChatScopeDecision(
  action: EditorChatAction,
  decision: "approve" | "skip"
): EditorChatAction {
  if (pendingVoice(action) || !(["pending", "awaiting-approval"] as string[]).includes(action.status))
    return action;
  if (
    action.runtime?.startedAt ||
    action.runtime?.generationId ||
    action.runtime?.jobId ||
    action.runtime?.assetId
  )
    return action;
  if (decision === "approve") {
    if (action.scope !== "extra") return action;
    return {
      ...action,
      status: "pending",
      runtime: { ...action.runtime, approved: true },
    };
  }
  return { ...action, status: "skipped" };
}

export function canChooseChatAction(action: EditorChatAction): boolean {
  return (
    !pendingVoice(action) && action.scope === "extra" &&
    ["pending", "awaiting-approval"].includes(action.status) &&
    !action.runtime?.startedAt &&
    !action.runtime?.generationId &&
    !action.runtime?.jobId &&
    !action.runtime?.assetId
  );
}

/** Captured eligible IDs are revalidated inside one canonical workspace mutation. */
export function chooseChatActions(
  actions: EditorChatAction[],
  decisions: Record<string, "approve" | "skip">
): EditorChatAction[] {
  return actions.map(action =>
    decisions[action.id] && canChooseChatAction(action)
      ? changeChatScopeDecision(action, decisions[action.id])
      : action
  );
}

/** Recovery and live transcription must apply the same disjoint sections. */
export function mergeChatTargetTranscript(
  project: EditProject,
  messageId: string,
  incoming: EditProject["transcript"],
  replace: boolean
) {
  const owner = project.editorChat?.messages.find(m => m.id === messageId);
  if (!owner) throw new Error("The saved chat action no longer exists.");
  const areas = chatTargetIntervals(savedChatTarget(owner));
  // An empty transcription is not a request to delete existing captions.
  // Check actual words inside each target. Manual clearing remains separate.
  if (!areas) return mergeChatTranscript(project, incoming, replace, undefined, true);
  return areas.reduce((transcript, range, index) => {
    const previousEnd = areas[index - 1]?.end ?? 0;
    // One source caption can intersect two disjoint sections. Give each
    // later piece a stable ID so editing the first cannot change both.
    const cues = incoming
      .filter(cue => cue.end > range.start && cue.start < range.end)
      .map(cue => cue.start < previousEnd
        ? { ...cue, id: `${cue.id}-section-${range.start}` }
        : cue);
    return mergeChatTranscript({ ...project, transcript }, cues, replace, range, true);
  }, project.transcript);
}

/** Clamp a mapped source transcript without replacing captions outside the requested range. */
export function mergeChatTranscript(
  project: EditProject,
  incoming: EditProject["transcript"],
  replace: boolean,
  range?: EditorChatMessage["range"],
  preserveIfEmpty = false
): EditProject["transcript"] {
  const start = range?.start ?? 0;
  const end = range?.end ?? project.duration;
  const mapped = incoming
    .map(segment => mapTranscriptTime(segment, t => t, { start, end }))
    .filter(segment => segment.end > segment.start && segment.text.trim());
  if (preserveIfEmpty && !mapped.length) return project.transcript;
  const ids = new Set(mapped.map(segment => segment.id));
  const kept = project.transcript.flatMap(segment => {
    if (!replace && !ids.has(segment.id)) return [segment];
    if (!range) return [];
    if (segment.end <= start || segment.start >= end) return [segment];
    // Preserve both outside portions if one existing segment crosses the selected range.
    return [
      ...(segment.start < start
        ? [
            {
              ...mapTranscriptTime(segment, t => t, {
                start: segment.start,
                end: start,
              }),
              id: `${segment.id}-before-${start}`,
            },
          ]
        : []),
      ...(segment.end > end
        ? [
            {
              ...mapTranscriptTime(segment, t => t, {
                start: end,
                end: segment.end,
              }),
              id: `${segment.id}-after-${end}`,
            },
          ]
        : []),
    ];
  });
  return [...kept, ...mapped]
    .filter(segment => segment.text.trim() && segment.end > segment.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);
}
