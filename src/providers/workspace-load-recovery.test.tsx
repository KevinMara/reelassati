import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { loadUiLocale } from "@/lib/i18n/load-ui-locale";
import { uiLocales } from "@/lib/i18n/locales/ui";
import { workspaceLoadIssue } from "@/lib/i18n/workspace-load-issue";
import { PlatformApiError } from "@/lib/platform-api";
import { STORED_WORKSPACE_UNREADABLE } from "@/lib/workspace-load";
import { WorkspaceLoadRecovery } from "./workspace";

const privateText = "internal-only detail";
const outage = "A server error occurred. Try again in a moment.";
const offline = "Check your connection and try again.";
const noAccess = "This workspace is unavailable to this account.";
const fallback = "Editing is paused to protect your saved work.";
const cases: [unknown, string][] = [
  [new PlatformApiError("Unexpected server error", 500), outage],
  [new PlatformApiError(privateText, 503), outage],
  [
    new PlatformApiError(STORED_WORKSPACE_UNREADABLE, 500),
    STORED_WORKSPACE_UNREADABLE,
  ],
  [
    new PlatformApiError(STORED_WORKSPACE_UNREADABLE + privateText, 500),
    outage,
  ],
  [new TypeError("Failed to fetch"), offline],
  [new PlatformApiError(privateText, 0), offline],
  [new PlatformApiError(privateText, 403), noAccess],
  [new PlatformApiError("Brand workspace not found", 404), noAccess],
  [
    new PlatformApiError(privateText, 409),
    "Your account or brand changed. Reopen the intended workspace.",
  ],
  [
    new PlatformApiError(privateText, 429),
    "Too many requests. Wait a moment and try again.",
  ],
  [new Error(privateText), fallback],
  [{ status: 401, message: privateText }, fallback],
  [undefined, fallback],
];

describe("workspace load recovery", () => {
  it.each(INTERFACE_LANGUAGE_CODES)(
    "renders safe recovery in %s",
    async code => {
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
        expect(catalog[key], key).toBeTruthy();
        expect(catalog[key], key).not.toBe(key);
        expect(uiLocales[code][key]).toBe(catalog[key]);
        return renderToStaticMarkup(catalog[key]);
      };
      const render = (cause: unknown, openingSignIn = false) =>
        renderToStaticMarkup(
          <I18nextProvider i18n={language}>
            <WorkspaceLoadRecovery
              issue={workspaceLoadIssue(cause)}
              openingSignIn={openingSignIn}
              openSignIn={() => {}}
              retry={() => {}}
            />
          </I18nextProvider>
        );
      for (const [cause, detail] of cases) {
        const panel = render(cause);
        expect(panel).toContain('role="alert"');
        expect(panel).toContain(text("Workspace protected"));
        expect(panel).toContain(text("Your studio did not load."));
        expect(panel).toContain(text(detail));
        expect(panel).toContain(text("Try again"));
        expect(panel.match(/<button/g)).toHaveLength(1);
        expect(panel).not.toContain('disabled=""');
        expect(panel).not.toContain(privateText);
        expect(panel).not.toContain("Unexpected server error");
      }
      const expired = new PlatformApiError(privateText, 401);
      const auth = render(expired);
      expect(auth).toContain(text("Sign-in required"));
      expect(auth).toContain(text("Your session has expired."));
      expect(auth).toContain(text("Sign in again to return to this page."));
      expect(auth).toContain(text("Sign in"));
      expect(auth).toContain(text("Try again"));
      expect(auth.match(/<button/g)).toHaveLength(2);
      expect(auth).not.toContain('disabled=""');
      expect(auth).not.toContain(privateText);
      const opening = render(expired, true);
      expect(opening).toContain(text("Opening sign in…"));
      expect(opening.match(/disabled=""/g)).toHaveLength(2);
    }
  );
});
