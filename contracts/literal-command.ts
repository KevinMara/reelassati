import type { EditorChatRequest } from "./editor-chat";

/** Only complete imperatives qualify. A request to change *by* an amount,
 * a comparison, a question or a second clause needs editorial judgment. */
export type LiteralCommand =
  | { kind: "label"; text: string }
  | { kind: "caption"; text: string; range?: { start: number; end: number } }
  | { kind: "volume"; volume: number };

export const exactProblems = {
  volume:
    "Select one unlocked clip with active audio and set its volume to 0–200%.",
  label: "Select one unlocked title and enter new text that fits its font.",
  caption: "Choose one empty caption range and enter the new text.",
} as const;

export type LiteralBrief = Pick<
  EditorChatRequest,
  | "prompt"
  | "selectedClipIds"
  | "range"
  | "ranges"
  | "references"
  | "taskPreset"
  | "task"
  | "executionMode"
>;

const level =
  /^(?:set (?:only )?(?:the )?(?:selected clip(?:['’]s)? volume|volume of (?:the )?selected clip) to|imposta (?:solo )?(?:il )?volume (?:della|del) clip selezionat[ao] (?:al|a))\s+(\d{1,4}(?:[.,]\d{1,2})?)\s*%[.!]?$/iu;
const heading =
  /^(?:change (?:only )?(?:the )?selected (?:label|title) to|cambia (?:solo )?(?:il titolo selezionato|l['’]etichetta selezionata) in)\s+["“«]([^"“”«»]+)["”»][.!]?$/iu;
const caption =
  /^(?:add (?:only )?(?:(?:the|a) )?caption|aggiungi (?:solo )?(?:(?:il|un) )?sottotitolo)\s+["“«]([^"“”«»]+)["”»](?:\s+(?:from|da)\s+(\d{1,6}(?:[.,]\d{1,3})?)\s*(?:s|seconds?|secondi)?\s+(?:to|a)\s+(\d{1,6}(?:[.,]\d{1,3})?)\s*(?:s|seconds?|secondi))?[.!]?$/iu;
const decimal = (n: string) => Number(n.replace(",", "."));

export function literalCommand(prompt: string): LiteralCommand | undefined {
  const clean = prompt.trim();
  if (!clean || clean.length > 1024 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(clean))
    return;
  const gain = level.exec(clean);
  if (gain)
    return {
      kind: "volume",
      volume: Number((decimal(gain[1]) / 100).toFixed(4)),
    };
  const title = heading.exec(clean);
  if (title) return { kind: "label", text: title[1] };
  const line = caption.exec(clean);
  if (line)
    return {
      kind: "caption",
      text: line[1],
      ...(line[2]
        ? { range: { start: decimal(line[2]), end: decimal(line[3]) } }
        : {}),
    };
}

export function exactCommand(brief: LiteralBrief) {
  if (
    brief.executionMode === "plan" ||
    brief.taskPreset ||
    brief.task ||
    brief.references?.length
  )
    return;
  return literalCommand(brief.prompt);
}
