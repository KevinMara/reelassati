import { describe, expect, it } from "vitest";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { uiLocales } from "@/lib/i18n/locales/ui";
import {
  autoEditDirectionInput,
  autoEditRetryDirection,
  displayAutoEditInput,
} from "./auto-edit-direction";

const ui = (language: string) => (key: string) =>
  uiLocales[language][key] ?? key;

function reopen(style: string) {
  const saved = {
    messages: [
      {
        id: "run-input",
        role: "user",
        text: "Auto-edit",
        createdAt: "2026-12-10T12:00:00Z",
        inputDetails: [autoEditDirectionInput(style)],
      },
    ],
  };
  return normalizeEditorChatState(JSON.parse(JSON.stringify(saved)))!
    .messages[0].inputDetails![0];
}

describe("Auto-edit direction in saved activity and retry", () => {
  it.each(INTERFACE_LANGUAGE_CODES)(
    "restores a legacy %s blank using its own label and fallback",
    language => {
      const t = ui(language);
      const label = t("Describe the style and outcome");
      const fallback = t("Automatic");
      expect(autoEditRetryDirection({ label, value: fallback })).toBe("");
      const literal = fallback === "Automatic" ? "Automatico" : "Automatic";
      expect(autoEditRetryDirection({ label, value: literal })).toBe(literal);
      const explicit = fallback + " — keep the whole interview";
      expect(autoEditRetryDirection({ label, value: explicit })).toBe(explicit);
    }
  );

  it("keeps a blank raw direction and localizes only the displayed fallback", () => {
    const detail = reopen("   ");
    expect(detail.value).toBe("");
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const t = ui(language);
      expect(displayAutoEditInput(detail, t)).toEqual({
        label: t("Describe the style and outcome"),
        value: t("Automatic"),
      });
      expect(autoEditRetryDirection(detail)).toBe("");
    }
  });

  it("preserves literal directions equal to the displayed fallback after language changes", () => {
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const explicit = ui(language)("Automatic");
      const detail = reopen(explicit);
      expect(displayAutoEditInput(detail, ui("it")).value).toBe(explicit);
      expect(autoEditRetryDirection(detail)).toBe(explicit);
    }
  });

  it("leaves missing and unrelated activity details alone", () => {
    const detail = { label: "Style", value: "Automatic" };
    expect(autoEditRetryDirection()).toBeUndefined();
    expect(autoEditRetryDirection(detail)).toBeUndefined();
    expect(displayAutoEditInput(detail, ui("fr"))).toBe(detail);
  });
});
