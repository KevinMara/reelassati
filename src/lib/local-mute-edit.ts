import { EDITOR_CHAT_SAVE_LIMIT } from "@contracts/editor-errors";
import type { EditorChatMessage, EditorChatRequest } from "@contracts/editor-chat";
import { normalizeEditorChatState, retainEditorChatMessages } from "@contracts/editor-chat-state";
import type { EditProject, WorkspaceDocument } from "@contracts/workspace";
import { rejectMute, type MuteRange } from "@contracts/timed-mute";
import { historyFingerprint, timelineFingerprint } from "./autonomous-live-publish";
import { recordChatEdit } from "./editor-chat-execution";
import { unstartedReelAddition } from "./reel-additions";
import { applyTimedMute, muteSelectedClips } from "./timed-mute";
import { changeLiteral, type LocalLiteral } from "./local-literal-edit";

const rejected = "Your edit changed. Please try again with the current timeline.";
const sameEdit = (a: EditProject, b: EditProject) =>
  historyFingerprint(a) === historyFingerprint(b) && timelineFingerprint(a) === timelineFingerprint(b);

type Input = {
  original: EditProject;
  id: string;
  prompt: string;
  summary: string;
  // Auto-edit uses timeline IDs only for a named selection. Chat retains
  // its own scope, including chips explicitly removed by the user.
  selectedClipIds?: string[];
  chat?: Pick<EditorChatRequest, "selectedClipIds" | "range" | "ranges" | "references"> & {
    priorKey?: string;
    inputDetails?: EditorChatMessage["inputDetails"];
  };
} & (
  | { interval: MuteRange | "selection"; literal?: never }
  | { literal: LocalLiteral; interval?: never }
);

/** One ordinary editor mutation. An unstarted addition keeps its place in
 * the chat. Undo and the receipt are persisted with the same change. */
export function localEditorChange({ original, id, prompt, summary, interval, literal, chat, selectedClipIds }: Input) {
  const requestId = chat ? id : id + "-input";
  const assistantId = chat ? id + "-reel" : id;
  let previous: EditProject | undefined;
  let applied: EditProject | undefined;
  function update(workspace: WorkspaceDocument) {
    const current = workspace.projects.find(p => p.id === original.id);
    if (!current || !sameEdit(current, original)) throw new Error(rejected);
    const state = normalizeEditorChatState(current.editorChat) ?? {
      mode: "ask" as const, preferencesVersion: 2, maxCredits: 200, messages: [],
    };
    const prior = state.messages;
    const queued = chat?.priorKey !== undefined;
    const paused = queued ? current.editorChat?.messages.find(m => m.id === assistantId) : undefined;
    // A credit or failed attempt recorded while the local save was pending
    // must not be overwritten with a new zero-credit receipt.
    if (paused?.usedCredits || paused?.creditReceipts?.length ||
        paused?.creditReceiptsComplete === false || paused?.rateLimitRetryAt !== undefined)
      throw new Error(rejected);
    if (queued
      ? !unstartedReelAddition(prior, id, original.id, chat?.priorKey)
      : prior.some(m => m.id === requestId || m.id === assistantId))
      throw new Error(rejected);
    if (interval === "selection" && (chat?.range || chat?.ranges?.length)) return rejectMute();
    const next = literal ? changeLiteral(current, workspace.assets, {
      prompt, selectedClipIds: chat ? chat.selectedClipIds : selectedClipIds,
      range: chat?.range, ranges: chat?.ranges, references: chat?.references,
    }, literal, requestId) : interval === "selection"
      ? muteSelectedClips(current, workspace.assets, (chat ? chat.selectedClipIds : selectedClipIds) ?? [])
      : applyTimedMute(current, workspace.assets, interval, chat);
    const createdAt = new Date().toISOString();
    const scope = chat ? {
      requestId, range: chat.range, ranges: chat.ranges, selectedClipIds: chat.selectedClipIds,
    } : interval === "selection" || literal ? { selectedClipIds } : {};
    const reply: EditorChatMessage = {
      id: assistantId, role: "assistant", status: "completed", createdAt, text: summary,
      ...scope, usedCredits: 0, creditReceipts: [], creditReceiptsComplete: true,
      ...(chat ? {} : { activity: { kind: "auto-edit", steps: [summary], appliedTypes: [
        literal?.kind === "label" ? "graphic" : literal?.kind === "caption" ? "caption" : "audio",
      ] } }),
    };
    const messages = retainEditorChatMessages(queued
      ? prior.map(m => m.id === assistantId ? { ...reply, createdAt: m.createdAt } : m)
      : [...prior, {
          id: requestId, role: "user", createdAt, text: prompt.trim(), ...scope,
          inputDetails: chat?.inputDetails, references: chat?.references,
        }, reply]);
    if (![requestId, assistantId].every(key => messages.some(m => m.id === key)) ||
        new TextEncoder().encode(JSON.stringify(messages)).byteLength > 400000)
      throw new Error(EDITOR_CHAT_SAVE_LIMIT);
    if (current.revisions.some(r => r.id === "chat-revision-" + id)) return rejectMute();
    previous = current;
    applied = {
      ...recordChatEdit(current, next, id, summary), editorChat: { ...state, messages },
    };
    const result = applied;
    return { ...workspace, projects: workspace.projects.map(p => p === current ? result : p) };
  }
  function undoRejected(workspace: WorkspaceDocument) {
    const before = previous, after = applied;
    if (!before || !after) return workspace;
    // Never rewind a later edit. The ordinary unsaved-workspace recovery
    // remains in charge when another revision already depends on this one.
    return { ...workspace, projects: workspace.projects.map(p => {
      if (p.id !== original.id || !sameEdit(p, after)) return p;
      if (p === after) return before;
      const beforeRows = new Map(before.editorChat?.messages.map(m => [m.id, m]));
      const messages = p.editorChat?.messages.flatMap(m =>
        m.id === assistantId || m.id === requestId ? beforeRows.get(m.id) ?? [] : m
      );
      return {
        ...p, clips: before.clips, revisions: before.revisions, revisionIndex: before.revisionIndex,
        ...(literal?.kind === "caption" ? {
          transcript: before.transcript,
          transcriptProvenance: before.transcriptProvenance,
        } : {}),
        editorChat: messages && p.editorChat ? { ...p.editorChat, messages } : before.editorChat,
      };
    }) };
  }
  return { update, undoRejected };
}

export const localMuteEdit = localEditorChange;
