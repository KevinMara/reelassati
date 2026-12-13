import {
  resolveEditDurationTarget,
  type EditDurationTarget,
} from "./edit-duration-target";
import type { EditorChatMessage } from "@contracts/editor-chat";
import { uiLocales } from "@/lib/i18n/locales/ui";

type Detail = NonNullable<EditorChatMessage["inputDetails"]>[number];

// A stable label distinguishes submitted values (including a literal "Automatic")
// from legacy rows where localized display copy doubled as the input value.
const directionLabel = "Auto-edit direction";
const legacyLabel = "Describe the style and outcome";

const optionLabels = {
  ending: "Detect ending from content automatically",
  captions: "Transcribe and caption footage",
  stock: "Stock media",
} as const;
const dialogueLabel = "Reviewed dialogue (SRT/VTT)";
const keys = ["ending", "captions", "stock"] as const;
type Options = Record<(typeof keys)[number], boolean> & {
  duration: EditDurationTarget;
  reviewedDialogue?: boolean;
};

export function autoEditOptionInputs(options: Options): Detail[] {
  const d = options.duration;
  return [
    {
      label: "Auto-edit duration",
      value:
        d.mode === "range" ? `${d.minimumSeconds}–${d.maximumSeconds} s` : "",
    },
    ...keys.map(key => ({
      label: `Auto-edit ${key}`,
      value: options[key] ? "On" : "Off",
    })),
    // Keep only the presence of a reference. Never persist its words or filename.
    ...(options.reviewedDialogue ? [{ label: dialogueLabel, value: "On" }] : []),
  ];
}

// Only read choices attached to this Auto-edit turn. The active project remains
// authoritative for media, style, brand and spending permissions.
export function autoEditRetryOptions(details?: Detail[]): Partial<Options> {
  if (!details || autoEditRetryDirection(details[0]) === undefined) return {};
  const result: Partial<Options> = {};
  for (const { label, value } of details.slice(1)) {
    if (label === dialogueLabel && value === "On") {
      result.reviewedDialogue = true;
      continue;
    }
    const duration = label === "Auto-edit duration";
    const legacy = Object.values(uiLocales).filter(
      t => (t["Edit duration"] ?? "Edit duration") === label
    );
    if (duration || legacy.length) {
      if (
        duration
          ? value === ""
          : legacy.some(
              t => (t["No target duration"] ?? "No target duration") === value
            )
      ) {
        result.duration = { mode: "none" };
      } else {
        const parts = /^([^– ]+)–([^– ]+) s$/.exec(value);
        const range =
          parts && resolveEditDurationTarget("range", parts[1], parts[2]);
        if (range) result.duration = range;
      }
      continue;
    }
    for (const key of keys) {
      if (label === `Auto-edit ${key}`) {
        if (value === "On" || value === "Off") result[key] = value === "On";
        break;
      }
      // Older activity stored both halves in the language at submission.
      const source = optionLabels[key];
      const match = Object.values(uiLocales).find(
        t =>
          (t[source] ?? source) === label &&
          ((t.On ?? "On") === value || (t.Off ?? "Off") === value)
      );
      if (match) {
        result[key] = (match.On ?? "On") === value;
        break;
      }
    }
  }
  return result;
}

export function autoEditDirectionInput(style: string): Detail {
  return { label: directionLabel, value: style.trim() };
}

export function displayAutoEditInput(
  detail: Detail,
  ui: (key: string) => string
) {
  if (detail.label === dialogueLabel && detail.value === "On")
    return { label: ui(dialogueLabel), value: ui("On") };
  if (detail.label === "Captions from the same recording")
    return { label: ui(detail.label), value: detail.value };
  if (detail.label === "Auto-edit duration") {
    return {
      label: ui("Edit duration"),
      value: detail.value || ui("No target duration"),
    };
  }
  for (const key of keys) {
    if (
      detail.label === `Auto-edit ${key}` &&
      (detail.value === "On" || detail.value === "Off")
    )
      return { label: ui(optionLabels[key]), value: ui(detail.value) };
  }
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
