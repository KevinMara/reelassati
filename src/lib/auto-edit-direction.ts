import {
  resolveEditDurationTarget,
  type EditDurationTarget,
} from "./edit-duration-target";
import type { EditorChatMessage } from "@contracts/editor-chat";
import type { EditProject } from "@contracts/workspace";
import { uiLocales } from "@/lib/i18n/locales/ui";
import { GENERATION_LABEL } from "@contracts/auto-media-choice";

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
const styleCanvasLabel = "Auto-edit style canvas";
type CanvasProject = Pick<
  EditProject,
  "id" | "aspectRatio" | "frameRate" | "editStyleTemplate"
>;

/** A translated style name cannot identify the template. Bind the explicit
 * choice to the two canvases the editor offered at submission. */
export function autoEditStyleCanvasInput(
  project: CanvasProject
): Detail | undefined {
  const template = project.editStyleTemplate;
  const canvas = template?.blueprint;
  if (!project.id || !template?.id || template.source !== "edit" || !canvas)
    return;
  const rate = canvas.frameRate ?? 30;
  const originalRate = project.frameRate ?? 30;
  if (canvas.aspectRatio === project.aspectRatio && rate === originalRate)
    return;
  const identity = JSON.stringify([
    project.id,
    template.id,
    project.aspectRatio,
    originalRate,
  ]);
  return {
    label: styleCanvasLabel,
    value: `${canvas.aspectRatio} · ${rate} fps\n${identity}`,
  };
}

const keys = ["ending", "captions", "stock"] as const;
type Options = Record<(typeof keys)[number], boolean> & {
  duration: EditDurationTarget;
  reviewedDialogue?: boolean;
  generateMedia?: boolean;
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
    ...(options.generateMedia === undefined ? [] : [
      {label: GENERATION_LABEL, value: options.generateMedia ? "On" : "Off"},
    ]),
    // Keep only the presence of a reference. Never persist its words or filename.
    ...(options.reviewedDialogue
      ? [{ label: dialogueLabel, value: "On" }]
      : []),
  ];
}

// Only read choices attached to this Auto-edit turn. The active project remains
// authoritative for media, style, brand and spending permissions.
export function autoEditRetryOptions(
  details?: Detail[],
  project?: CanvasProject
) {
  const result: Partial<Options> & { useStyleCanvas?: true } = {};
  if (!details || autoEditRetryDirection(details[0]) === undefined)
    return result;
  const active = project && autoEditStyleCanvasInput(project);
  const saved = details.filter(d => d.label === styleCanvasLabel);
  if (active && saved.length === 1 && saved[0].value === active.value)
    result.useStyleCanvas = true;
  for (const { label, value } of details.slice(1)) {
    if (label === GENERATION_LABEL) {
      // Restoring an old activity must never broaden a newer permission.
      if (value === "Off") result.generateMedia = false;
      continue;
    }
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
  // Activity rows predate the current locale. Keep their saved evidence intact.
  const reference = Object.values(uiLocales).filter(
    text => (text.Reference ?? "Reference") === detail.label
  );
  if (reference.length)
    return {
      label: ui("Reference"),
      value: reference.some(text => (text.None ?? "None") === detail.value)
        ? ui("None")
        : detail.value,
    };
  if (detail.label === styleCanvasLabel)
    return {
      label: `${ui("Aspect ratio")} · ${ui("Frame rate")}`,
      value: `${ui("Style")} · ${detail.value.split("\n", 1)[0]}`,
    };
  if (detail.label === dialogueLabel && detail.value === "On")
    return { label: ui(dialogueLabel), value: ui("On") };
  if (detail.label === GENERATION_LABEL && (detail.value === "On" || detail.value === "Off"))
    return { label: ui(GENERATION_LABEL), value: ui(detail.value) };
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

/** Reopen a choice, never the consent. Only follow a zero-cost local failure
 * directly to its original failed Build, in this project's saved history. */
export function sampledRetryOrigin(
  messages: EditorChatMessage[] | undefined,
  retry: EditorChatMessage | undefined
) {
  if (!messages || !retry) return;
  const isFailedBuild = (activity: EditorChatMessage) => {
    const input = messages.find(
      m => m.role === "user" && m.id === activity.id + "-input"
    );
    return activity.role === "assistant" && activity.status === "failed" &&
      activity.activity?.kind === "auto-edit" && activity.creditReceiptsComplete === true &&
      autoEditRetryDirection(input?.inputDetails?.[0]) !== undefined &&
      Object.values(uiLocales).some(
        locale => (locale["AI auto-edit"] ?? "AI auto-edit") === input?.text
      );
  };
  if (!isFailedBuild(retry)) return;
  let origin = retry;
  if (retry.sampledRetryOf) {
    if (retry.creditReceipts?.length !== 0 || retry.rateLimitRetryAt ||
        retry.releasedPlanTimeoutReceiptId) return;
    const parent = messages.find(m => m.id === retry.sampledRetryOf);
    if (!parent || messages.indexOf(parent) >= messages.indexOf(retry) ||
        parent.sampledRetryOf || !isFailedBuild(parent)) return;
    origin = parent;
  }
  const receipt = origin.creditReceipts?.at(-1);
  if (receipt?.status !== "released" ||
      origin.creditReceipts?.some(r => r.status === "reserved")) return;
  // Earlier releases recorded no action. Retain their confirmed 429 recovery.
  const limited = origin.rateLimitRetryAt && origin.rateLimitAction !== "other";
  if (!limited && origin.releasedPlanTimeoutReceiptId !== receipt.id) return;
  return { id: origin.id, receiptId: receipt.id, retryAt: origin.rateLimitRetryAt };
}
