import { expect, it } from "vitest";
import { createInstance } from "i18next";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";
import type {
  EditorChatMessage,
  EditorChatAction,
} from "@contracts/editor-chat";
import { editorChatReceipt, editorCreditReceipt } from "./editor-chat-receipt";
const ui = (text: string) => text;

const review = { id: "review", credits: 10, status: "settled" };
const release = { id: "plan", credits: 5, status: "released" };
const reserve = { ...release, status: "reserved" };

function reopen(creditReceipts: unknown, creditReceiptsComplete: boolean) {
  return normalizeEditorChatState({
    mode: "auto",
    messages: [{
      id: "edit", role: "assistant", createdAt: new Date(0).toISOString(),
      text: "Something went wrong", activity: { kind: "auto-edit", steps: [] },
      status: "failed", usedCredits: 99, creditReceipts, creditReceiptsComplete,
    }],
  })!.messages[0];
}

it("distinguishes confirmed partial costs from final totals after reload", async () => {
  const instance = createInstance();
  await instance.init({ lng: "en", fallbackLng: false, resources: {} });
  const t = instance.getFixedT(null, "ui");
  const label = (receipts: unknown, complete = true) =>
    editorCreditReceipt(reopen(receipts, complete), t);
  const partial = "10 cr confirmed · total unavailable";
  expect(label([review], false)).toBe(partial);
  expect(label([review, reserve])).toBe(partial);
  expect(label([review, release])).toBe("10 cr");
  expect(label([review, review, reserve, { ...release, status: "settled" }])).toBe("15 cr");
  expect(label([release])).toBe("0 cr");
  expect(label([])).toBe("0 cr");
  expect(label([], false)).toBe("Credit total unavailable");
  expect(label([release], false)).toBe("Credit total unavailable");
  expect(label([reserve])).toBe("Credit total unavailable");
  expect(label(undefined)).toBe("Credit total unavailable");
  expect(label([{ ...review, status: ["settled"] }])).toBe("Credit total unavailable");
  expect(label([review, { ...release, credits: -1 }])).toBe(partial);
  expect(label([review, ...Array(100).fill(release)])).toBe("Credit total unavailable");
  const incomplete = reopen([review], false);
  for (const status of ["stopped", "failed", "partial", "ready", "completed"] as const)
    expect(editorCreditReceipt({ ...incomplete, status }, t)).toBe(partial);
  for (const status of ["planning", "running"] as const)
    expect(editorCreditReceipt({ ...incomplete, status }, t)).toBe("… cr");
});

it("localizes missing and partial receipts in every interface language", async () => {
  const instance = createInstance();
  await instance.init({
    lng: "en", fallbackLng: "en", defaultNS: "ui", keySeparator: false, nsSeparator: false,
    resources: Object.fromEntries(INTERFACE_LANGUAGE_CODES.map(code =>
      [code, { ui: code === "en" ? {} : editorReceiptUi[code] }]
    )),
  });
  const t = instance.getFixedT(null, "ui");
  const failed = reopen([review], false);
  const missing = reopen([], false);
  for (const language of INTERFACE_LANGUAGE_CODES) {
    await instance.changeLanguage(language);
    const confirmed = editorCreditReceipt(failed, t);
    const unavailable = editorCreditReceipt(missing, t);
    expect(confirmed, language).toContain("10");
    expect(unavailable, language).toBeTruthy();
    expect(confirmed + unavailable, language).not.toMatch(/…|\{\{|99|review|plan/);
    if (language !== "en")
      expect(confirmed + unavailable, language).not.toContain("unavailable");
    if (language === "it") {
      expect(confirmed).toBe("Confermati 10 cr · totale non disponibile");
      expect(unavailable).toBe("Totale crediti non disponibile");
    }
  }
});

const message = (actions: Partial<EditorChatAction>[], status = "completed") =>
  ({
    text: "Add an impressive callout",
    status,
    plan: { actions },
  }) as unknown as EditorChatMessage;
it("reports executed graphics instead of displaying an imperative proposal", () => {
  expect(
    editorChatReceipt(
      message([
        {
          kind: "edit",
          status: "completed",
          operation: { type: "graphic" },
        } as EditorChatAction,
      ]),
      ui
    )
  ).toBe("Updated the graphics.");
});
it("does not describe pending work as completed", () => {
  expect(
    editorChatReceipt(
      message([{ kind: "edit", status: "running" }], "running"),
      ui
    )
  ).toBe("I'm working on your edit…");
});
it("reports repositioned audio cues as sound work, without claiming picture cuts", () => {
  expect(
    editorChatReceipt(
      message([
        {
          kind: "edit",
          status: "completed",
          operation: { type: "move", targetClipIds: ["cue"] },
        } as EditorChatAction,
      ]),
      ui,
      [{ id: "cue", track: "audio" }] as never
    )
  ).toBe("Updated the sound.");
});
it("discloses a partial result and asks only for pending extras", () => {
  const done = { kind: "transcribe", status: "completed" } as const;
  expect(
    editorChatReceipt(message([done, { status: "blocked" }]), ui)
  ).toContain("Some steps could not finish");
  expect(
    editorChatReceipt(message([done, { status: "awaiting-approval" }]), ui)
  ).toContain("Would you like me");
});
it("leaves advice without an execution plan alone", () => {
  expect(
    editorChatReceipt(
      { text: "Try a stronger opening" } as EditorChatMessage,
      ui
    )
  ).toBeUndefined();
});
it("does not invent picture cuts from removed graphics or cues", () => {
  expect(
    editorChatReceipt(
      message([
        {
          kind: "edit",
          status: "completed",
          operation: { type: "delete", targetClipIds: ["old-card"] },
        } as EditorChatAction,
        {
          kind: "edit",
          status: "completed",
          operation: { type: "graphic" },
        } as EditorChatAction,
        {
          kind: "shared-media",
          status: "completed",
          insert: {},
          catalog: { kind: "audio" },
        } as EditorChatAction,
      ]),
      ui,
      []
    )
  ).toBe("Updated the graphics. Updated the sound.");
});
it("reports positioned text as graphics and keeps unfinished execution visible", () => {
  expect(
    editorChatReceipt(
      message(
        [
          {
            kind: "edit",
            status: "completed",
            operation: { type: "move", targetClipIds: ["card"] },
          } as EditorChatAction,
          { kind: "edit", status: "pending" },
        ],
        "running"
      ),
      ui,
      [{ id: "card", track: "overlay", graphic: {} }] as never
    )
  ).toBe("I'm working on your edit… Updated the graphics.");
});
