import type { EditorChatMessage } from "@contracts/editor-chat";
import { uiLocales } from "@/lib/i18n/locales/ui";

type Detail = NonNullable<EditorChatMessage["inputDetails"]>[number];

// A stable label distinguishes submitted values (including a literal "Automatic")
// from legacy rows where localized display copy doubled as the input value.
const directionLabel = "Auto-edit direction";
const legacyLabel = "Describe the style and outcome";

export function autoEditDirectionInput(style: string): Detail {
  return { label: directionLabel, value: style.trim() };
}

export function displayAutoEditInput(
  detail: Detail,
  ui: (key: string) => string
) {
  return detail.label === directionLabel
    ? {
        label: ui("Describe the style and outcome"),
        value: detail.value || ui("Automatic"),
      }
    : detail;
}

export function autoEditRetryDirection(detail?: Detail) {
  if (!detail) return undefined;
  if (detail.label === directionLabel) return detail.value;

  // Recover the original interface language from the saved label. A fallback
  // from a different language may be the user's actual direction.
  const locale = Object.values(uiLocales).find(
    text => (text[legacyLabel] ?? legacyLabel) === detail.label
  );
  if (!locale) return undefined;
  return detail.value === (locale.Automatic ?? "Automatic") ? "" : detail.value;
}
