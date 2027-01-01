import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import type { EditProject } from "@contracts/workspace";
import { editorChatNeedsApproval } from "@contracts/editor-chat";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import {
  pendingVoice,
  reviewSpeech,
  UNCONFIRMED_VOICE,
} from "@contracts/editor-voice-review";
import { canRunChatAction } from "./editor-chat-execution";
import { canChooseChatAction, chooseChatActions } from "./editor-chat-safety";
import { EditorChat } from "@/components/studio/EditorChat";

vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: { assets: [] } }),
}));
vi.mock("@/components/studio/useEditorChat", () => ({
  useEditorChat: (project: EditProject) => ({
    state: project.editorChat,
    pricing: true,
  }),
}));

const language = createInstance();
beforeAll(async () => {
  await language.init({
    lng: "en",
    fallbackLng: "en",
    keySeparator: false,
    nsSeparator: false,
    resources: { en: { ui: {} } },
    interpolation: { escapeValue: false },
  });
});
const options = [
  { id: "sarah", credits: 20 },
  { id: "en_paul_neutral", credits: 5 },
];
function saved() {
  const state = normalizeEditorChatState({
    mode: "auto",
    maxCredits: 10,
    messages: [
      {
        id: "m",
        role: "assistant",
        mode: "auto",
        text: "Your voice",
        maxCredits: 10,
        usedCredits: 5,
        createdAt: "2026-12-01T10:00:00Z",
        status: "ready",
        plan: {
          projectId: "p",
          requestId: "req",
          planCredits: 5,
          totalCredits: 25,
          maxCredits: 10,
          actions: [
            {
              id: "voice",
              kind: "generate",
              media: "speech",
              name: "Narration",
              prompt: "a".repeat(1_000),
              status: "awaiting-approval",
              credits: 20,
              scope: "extra",
              dependsOn: [],
              label: "Take",
              voice: UNCONFIRMED_VOICE,
              voiceChoices: options,
            },
          ],
        },
      },
    ],
  })!;
  const message = state.messages[0],
    action = message.plan!.actions[0];
  if (!pendingVoice(action)) throw Error("A required choice disappeared");
  return { state, message, action };
}
describe("narration choices are separate from bulk approval and budget", () => {
  it("displays the exact text and price for each unresolved ID before any action", () => {
    const { state } = saved();
    const project = {
      id: "p",
      duration: 20,
      clips: [],
      transcript: [],
      proposedChanges: [],
      editorChat: state,
    } as unknown as EditProject;
    const html = renderToStaticMarkup(
      <I18nextProvider i18n={language}>
        <EditorChat
          project={project}
          playhead={0}
          onSeek={vi.fn()}
          onAutoEdit={vi.fn()}
        />
      </I18nextProvider>
    );
    expect(html).toContain("sarah · Include it · 20 cr");
    expect(html).toContain("en_paul_neutral · Include it · 5 cr");
    expect(html).toContain("a".repeat(1_000));
    expect(html).not.toContain("Set limit to");
    expect(html).not.toContain("Select all / clear");
  });
  it("does not execute a held voice or let a batch approval pick one in Auto", () => {
    const { message, action } = saved();
    expect(editorChatNeedsApproval(action, "auto")).toBe(true);
    expect(canChooseChatAction(action)).toBe(false);
    expect(chooseChatActions([action], { voice: "approve" })).toEqual([action]);
    for (const mode of ["ask", "auto"] as const) {
      expect(
        canRunChatAction(
          { ...action, runtime: { approved: true } },
          [action],
          mode,
          100
        )
      ).toBe(false);
      for (const option of options) {
        const updated = reviewSpeech(message, action, option);
        const plan = updated.plan!,
          selected = plan.actions[0];
        expect(selected).toMatchObject({
          voice: option.id,
          status: "pending",
          credits: option.credits,
        });
        expect(plan.totalCredits).toBe(5 + option.credits);
        expect(plan.budgetExceeded).toBe(option.credits > 5);
        expect(canRunChatAction(selected, plan.actions, mode, 5)).toBe(
          option.credits === 5
        );
        expect(canRunChatAction(selected, plan.actions, mode, 20)).toBe(true);
        expect(() => reviewSpeech(updated, action, option)).toThrow();
      }
    }
  });
  it("allows skipping without another debit, rejects altered prices, words or unavailable voices", () => {
    const { message, action } = saved();
    expect(reviewSpeech(message, action, undefined).plan).toMatchObject({
      totalCredits: 5,
      actions: [{ status: "skipped" }],
    });
    for (const bad of [
      { id: "sarah", credits: 1 },
      { id: "not-a-voice", credits: 20 },
    ])
      expect(() => reviewSpeech(message, action, bad)).toThrow();
    expect(() =>
      reviewSpeech(message, { ...action, prompt: "Different" }, options[0])
    ).toThrow();
  });
});
