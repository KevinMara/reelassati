import { withoutTextProvenanceMarker } from "@contracts/compliance";
import type { ScriptWritingPack } from "@contracts/script-writing-pack";

type Hook = ScriptWritingPack["hooks"][number];
const clean = (line: string) =>
  withoutTextProvenanceMarker(line).replace(/\s+/gu, " ").trim();

const tokens = (line: string) =>
  line
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const phrase = (parts: string[]) => " " + parts.join(" ") + " ";

// A label like "Example 2" is not a measured result. Match a quantity
// together with its sign and unit, so 5%, 15% and €5 cannot stand in for one another.
function quantities(text: string) {
  const values = text
    .normalize("NFKC")
    .toLowerCase()
    .match(
      /(?<![\p{L}\p{N}])(?:[+-]?\p{Sc}\s*\p{N}+(?:[.,]\p{N}+)*|[+-]?\p{N}+(?:[.,]\p{N}+)*\s*(?:[%×\p{Sc}]|(?:x|usd|eur|gbp)(?![\p{L}\p{N}])))/gu
    );
  return new Set(values?.map(value => value.replace(/\s+/gu, "")));
}

/** A conservative consistency check on planned words only. An exact shared
 * pivot can expose a splice ("A won gold", "B won silver" -> "A won silver").
 * Do not infer that a paraphrase or a new question is false. */
function conflict(
  line: string,
  narration: string,
  withoutNegation: string,
  amounts: Set<string>
) {
  for (const amount of quantities(line)) {
    if (!amounts.has(amount)) return "quantity";
  }
  for (const sentence of line.split(/(?<=[.!?。！？])\s+/u)) {
    if (/[?？]\s*$/u.test(sentence)) continue;
    const parts = tokens(sentence);
    if (parts.length < 3 || narration.includes(phrase(parts))) continue;
    if (withoutNegation.includes(phrase(parts))) return "negation";
    for (let pivot = 1; pivot < parts.length - 1; pivot++) {
      if (
        narration.includes(phrase(parts.slice(0, pivot + 1))) &&
        narration.includes(phrase(parts.slice(pivot)))
      )
        return "splice";
    }
  }
}

/** Keep the original pack and creative order intact. Never let a selected
 * suggestion serve as its own evidence when the draft is reopened. */
export function reviewScriptHooks(
  pack: ScriptWritingPack,
  currentHook: string,
  fullScript: string
) {
  const opening = clean(currentHook);
  const current = clean(fullScript);
  const plannedTail = clean(
    pack.beats
      .slice(1)
      .map(beat => beat.spoken)
      .join(" ")
  );
  const tail =
    opening && current.startsWith(opening + " ")
      ? current.slice(opening.length + 1)
      : plannedTail;
  const narration = phrase(tokens(tail));
  const withoutNegation = narration.replace(
    / (?:never|not|non|no|nunca|jamás)(?= )/gu,
    ""
  );
  const amounts = quantities(tail);
  const ranked: Hook[] = [];
  const held: Array<{
    hook: Hook;
    reason: "quantity" | "splice" | "negation";
  }> = [];
  for (const hook of pack.hooks) {
    // A number from a different beat cannot substantiate the proposed payoff.
    // Once the body changes, the old beat references no longer apply.
    const payoff =
      hook.payoffBeat && tail === plannedTail
        ? pack.beats[hook.payoffBeat - 1]
        : undefined;
    const evidence = payoff ? quantities(payoff.spoken) : amounts;
    const reason =
      conflict(hook.spoken, narration, withoutNegation, evidence) ??
      conflict(hook.screenText, narration, withoutNegation, evidence);
    if (reason) held.push({ hook, reason });
    else ranked.push(hook);
  }
  return {
    ranked,
    held,
    selectedHeld: held.some(({ hook }) => clean(hook.spoken) === opening),
  };
}
