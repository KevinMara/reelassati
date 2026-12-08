import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import { WorkspaceSaveRecovery } from "./workspace";

const conflictTitle = "A newer workspace copy exists.";
const conflictMessage =
  "Editing is paused to prevent an overwrite. Download a backup of your changes, then reload the server copy.";
const unsavedTitle = "Some visible changes are not saved.";
const unsavedMessage = "Download a backup or try saving again.";
const recoveryControls = ["Download local backup", "Reload server copy"];

describe("workspace save recovery", () => {
  it.each(INTERFACE_LANGUAGE_CODES)("renders both recovery states in %s", async code => {
    const catalog = await loadUiLocale(code);
    const language = createInstance();
    await language.init({
      lng: code,
      resources: { [code]: { ui: catalog } },
      keySeparator: false,
      nsSeparator: false,
      interpolation: { escapeValue: false },
    });
    const text = (key: string) => {
      if (code === "en") return key;
      expect(catalog[key]).toBeTruthy();
      expect(catalog[key]).not.toBe(key);
      return catalog[key];
    };
    const render = (saveConflict: boolean, saving = false, error: string | null = null) =>
      renderToStaticMarkup(
        <I18nextProvider i18n={language}>
          <WorkspaceSaveRecovery
            saveConflict={saveConflict}
            saving={saving}
            error={error}
            downloadBackup={() => {}}
            reloadServerCopy={() => {}}
            retrySave={() => {}}
          />
        </I18nextProvider>
      );
    // Let React escape the expected translation exactly as it escapes visible text.
    const visible = (s: string) => renderToStaticMarkup(s);
    const conflict = render(true);
    expect(conflict).toContain('role="alert"');
    for (const key of [conflictTitle, conflictMessage, ...recoveryControls]) {
      expect(conflict).toContain(visible(text(key)));
    }
    expect(conflict).not.toContain(visible(text("Retry save")));
    const unsaved = render(false);
    for (const key of [unsavedTitle, unsavedMessage, ...recoveryControls, "Retry save"]) {
      expect(unsaved).toContain(visible(text(key)));
    }
    expect(unsaved).not.toContain("disabled");
    const explicitError = text("Your changes are kept here. Check your connection and retry saving.");
    const saving = render(false, true, explicitError);
    expect(saving).toContain(visible(explicitError));
    expect(saving).not.toContain(visible(text(unsavedMessage)));
    expect(saving).toMatch(/<button[^>]+disabled=""[^>]*>/);
  });
});
