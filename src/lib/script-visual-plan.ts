import { withoutTextProvenanceMarker } from "@contracts/compliance";
import {
  normalizeScriptWritingPack,
  type ScriptWritingPack,
} from "@contracts/script-writing-pack";
import type { ScriptDraft } from "@contracts/workspace";
import { oneTakeGuide, scriptNarrationOutline } from "./one-take-guide";
import { reviewScriptHooks } from "./script-hook-review";

type Shot = ScriptWritingPack["beats"][number];
const words = (value: string) =>
  withoutTextProvenanceMarker(value).replace(/\s+/gu, " ").trim();

const outline = (script: ScriptDraft) =>
  normalizeScriptWritingPack(script.writingPack, script.duration);

// The editable fields can differ from the actual narration. A rename must
// preserve the words and line breaks while dropping the old projection marker.
export function updateScriptDraft(
  current: ScriptDraft,
  field: "title" | "hook" | "body" | "cta",
  value: string
): ScriptDraft {
  const next = { ...current, [field]: value };
  // An unused CTA may still be in the draft. Changing the opening or body
  // cannot opt into it. Keep the editable field for an explicit selection.
  const spoken = withoutTextProvenanceMarker(current.fullScript ?? "");
  const unspoken = field !== "cta" && !!current.cta &&
    words(spoken) === words([current.hook, current.body].join(" "));
  return {
    ...next,
    fullScript: field === "title"
      ? spoken
      : [next.hook, next.body, unspoken ? "" : next.cta].filter(Boolean).join("\n\n"),
    provenance: undefined,
  };
}

// The server can reseal edited narration. A matching ID alone is insufficient.
export function sameScriptSelection(draft: ScriptDraft, saved?: ScriptDraft) {
  return (
    !!saved &&
    draft.id === saved.id &&
    draft.language === saved.language &&
    draft.platform === saved.platform &&
    draft.duration === saved.duration &&
    draft.tone === saved.tone &&
    (["title", "hook", "body", "cta", "fullScript"] as const).every(
      key =>
        typeof draft[key] === "string" &&
        typeof saved[key] === "string" &&
        withoutTextProvenanceMarker(draft[key]).trim() ===
          withoutTextProvenanceMarker(saved[key]).trim()
    ) &&
    JSON.stringify(outline(draft)) === JSON.stringify(outline(saved))
  );
}

interface ScriptPlan {
  opening: string;
  edited: boolean;
  shots: Shot[];
  screenText?: string;
  guide?: ReturnType<typeof oneTakeGuide>;
}

export function scriptVisualPlan(script?: ScriptDraft): ScriptPlan | undefined {
  if (
    !script ||
    typeof script.hook !== "string" ||
    typeof script.fullScript !== "string"
  )
    return;
  const pack = outline(script);
  if (!pack) {
    const guide = oneTakeGuide(script);
    if (!guide || !scriptShotDirection(guide.shot, script.duration)) return;
    return {
      opening: guide.opening, edited: false,
      shots: [guide.shot], screenText: undefined, guide,
    };
  }
  return scriptBeatPlan(pack, script);
}

export function scriptOpeningNeedsReview(script?: ScriptDraft) {
  if (!script || typeof script.hook !== "string" || typeof script.fullScript !== "string")
    return false;
  const pack = outline(script);
  return !!pack && reviewScriptHooks(pack, script.hook, script.fullScript).selectedHeld;
}

// A changed body invalidates the old pictures. The saved spoken copy can
// still support a new timing estimate. Do not copy an unused ending into it.
export function scriptForVideo(script?: ScriptDraft) {
  const plan = scriptVisualPlan(script);
  const heldOpening = !plan && scriptOpeningNeedsReview(script);
  let narration: ReturnType<typeof scriptNarrationOutline>;
  let referenceText = "";
  if (script && !plan && !heldOpening) {
    const text = withoutTextProvenanceMarker(script.fullScript ?? "").trim();
    if (outline(script)) {
      const endingSpoken = words(text) !== words([script.hook, script.body].join(" "));
      narration = scriptNarrationOutline({
        ...script,
        writingPack: undefined,
        cta: endingSpoken ? script.cta : "",
      });
    } else {
      narration = scriptNarrationOutline(script);
    }
    // Keep an unstructured or overlong draft visible in full for selection.
    // Cutting the text at a character limit could drop a qualification.
    if (!narration && text) {
      if (text.length <= 1_200 && Number.isInteger(script.duration) &&
          script.duration >= 3 && script.duration <= 15) {
        narration = {
          narration: text,
          duration: script.duration,
          beats: [{ field: "body", start: 0, end: script.duration, spoken: text }],
        };
      } else {
        referenceText = text;
      }
    }
  }
  return { plan, heldOpening, outline: narration, referenceText };
}

export function scriptBeatPlan(
  pack: ScriptWritingPack,
  script: Pick<ScriptDraft, "hook" | "body" | "cta" | "fullScript">,
  review = reviewScriptHooks(pack, script.hook, script.fullScript)
) {
  if (review.selectedHeld) return;
  const opening = withoutTextProvenanceMarker(script.hook).trim();
  const current = words(script.fullScript);
  const target = words(opening);
  if (
    !target ||
    opening.length > 1200 ||
    !(current === target || current.startsWith(target + " "))
  )
    return;
  const original = words(pack.scriptText);
  const edited = original !== current;
  const chosen = pack.hooks.find(h => words(h.spoken) === target);
  let shots = pack.beats;
  if (edited) {
    // Reuse only whole downstream proposals after a known opening swap.
    // The editable CTA can be unused. Require the exact same spoken
    // ending after a ranked opening in both versions.
    const body = words(script.body ?? "");
    const tail = current === target + " " + body
      ? body
      : words([script.body, script.cta].join(" "));
    if (
      !chosen ||
      !tail ||
      current !== target + " " + tail ||
      !pack.hooks.some(h => original === words(h.spoken) + " " + tail)
    )
      return;
    let suffix = "";
    let start = shots.length;
    while (start > 0) {
      suffix = words(shots[start - 1].spoken + " " + suffix);
      if (tail !== suffix && !tail.endsWith(" " + suffix)) break;
      start--;
    }
    shots = shots.slice(start);
    // Only an isolated opening has a reliable replacement window. Older
    // packs can carry over a single shared setup, never a hook-specific shot.
    const first = pack.beats[0];
    const visual = chosen.visual ?? (
      pack.beats.every(beat => beat.visual === first.visual) ? first.visual : undefined
    );
    if (start === 1 && visual && words(first.spoken) + " " + tail === original) {
      shots.unshift({ ...first, spoken: opening, screenText: chosen.screenText, visual });
    }
  }
  return { opening, edited, shots, screenText: chosen?.screenText };
}

// A generator creates one clip. Never silently lengthen it or trim a proposal.
export function scriptShotDirection(shot: Shot, duration: number) {
  if (
    !Number.isInteger(duration) ||
    duration < 3 ||
    duration > 15 ||
    shot.end - shot.start > duration + 1e-6
  )
    return;
  return {
    action: withoutTextProvenanceMarker(shot.visual),
    dialogue: withoutTextProvenanceMarker(shot.spoken),
  };
}
