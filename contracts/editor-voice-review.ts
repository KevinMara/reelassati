import { speechCharacterCount, speechCreditCost } from "./billing";
import type { EditorChatAction, EditorChatMessage } from "./editor-chat";
import { findVoice } from "./voices";
import { CREDIT_QUOTE_CHANGED } from "./action-tariff";

export type VoicePrice = { id: string; credits: number };
export const VOICE_UNAVAILABLE = "Choose an available voice";
export const UNCONFIRMED_VOICE = "selection-required";

type Speech = Extract<EditorChatAction, { kind: "generate" }> & {
  media: "speech";
  voiceChoices: VoicePrice[];
};

/** A selection is never implied by Auto, by approving a plan, or by bulk
 * selection. An older client cannot buy the placeholder voice. */
export function pendingVoice(action: EditorChatAction): action is Speech {
  return (
    action.kind === "generate" &&
    action.media === "speech" &&
    (action.voice === UNCONFIRMED_VOICE || action.voiceChoices !== undefined)
  );
}

export function reviewSpeech(
  message: EditorChatMessage,
  shown: Speech,
  choice: VoicePrice | undefined
): EditorChatMessage {
  const { plan } = message;
  const action = plan?.actions.find(a => a.id === shown.id);
  if (
    !plan ||
    !action ||
    !pendingVoice(action) ||
    message.role !== "assistant" ||
    plan.actions.filter(a => a.id === shown.id).length !== 1 ||
    !Number.isSafeInteger(plan.totalCredits) ||
    plan.totalCredits < action.credits ||
    !Number.isSafeInteger(plan.planCredits) ||
    action.scope !== shown.scope ||
    JSON.stringify(action.dependsOn) !== JSON.stringify(shown.dependsOn) ||
    !["pending", "awaiting-approval"].includes(action.status) ||
    action.runtime?.startedAt ||
    action.runtime?.generationId ||
    action.runtime?.assetId ||
    action.prompt !== shown.prompt ||
    action.credits !== shown.credits ||
    action.voice !== UNCONFIRMED_VOICE ||
    action.name !== shown.name ||
    JSON.stringify(action.insert) !== JSON.stringify(shown.insert) ||
    !action.voiceChoices?.length ||
    !shown.voiceChoices?.length ||
    (choice && action.voiceChoices.length !== shown.voiceChoices.length) ||
    (choice &&
      (!findVoice(choice.id) ||
        !action.voiceChoices.some(
          v => v.id === choice.id && v.credits === choice.credits
        ) ||
        !shown.voiceChoices.some(
          v => v.id === choice.id && v.credits === choice.credits
        ) ||
        speechCreditCost(
          speechCharacterCount(action.prompt),
          choice.id,
          undefined,
          true
        ) !== choice.credits))
  )
    throw new Error(CREDIT_QUOTE_CHANGED);

  const revised: EditorChatAction = choice
    ? {
        ...action,
        voice: choice.id,
        credits: choice.credits,
        voiceChoices: undefined,
        status: "pending",
        runtime: { ...action.runtime, approved: true },
      }
    : { ...action, status: "skipped" };
  const totalCredits =
    plan.totalCredits - action.credits + (choice?.credits ?? 0);
  return {
    ...message,
    plan: {
      ...plan,
      totalCredits,
      budgetExceeded: totalCredits > (message.maxCredits ?? plan.maxCredits),
      actions: plan.actions.map(a => (a.id === shown.id ? revised : a)),
    },
  };
}
