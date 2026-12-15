import { describe, expect, it } from "vitest";
import { appendTextProvenanceMarker } from "@contracts/compliance";
import type { ScriptDraft } from "@contracts/workspace";
import {
  updateScriptDraft,
  sameScriptSelection,
  scriptVisualPlan,
  scriptShotDirection,
} from "./script-visual-plan";

function example(): ScriptDraft {
  const opening = "Quanto ci vuole?";
  const body = "Premi il tasto.";
  const cta = "Guarda il risultato.";
  const fullScript = [opening, body, cta].join("\n\n");
  return {
    id: "s",
    title: "Prova",
    platform: "instagram",
    tone: "educational",
    duration: 15,
    createdAt: "2026-12-01",
    language: "it",
    hook: opening,
    body,
    cta,
    fullScript,
    writingPack: {
      version: 1,
      clock: "planned",
      scriptText: fullScript,
      hooks: Array.from({ length: 10 }, (_, i) => ({
        rank: i + 1,
        spoken: i ? "Esempio " + i : opening,
        screenText: "Domanda " + i,
        reason: "Visuale",
      })),
      beats: [
        {
          start: 0,
          end: 3,
          spoken: opening,
          visual: "Cronometro",
          screenText: "Tempo",
        },
        {
          start: 3,
          end: 7,
          spoken: body,
          visual: "Primo piano del tasto",
          screenText: "",
        },
        {
          start: 7,
          end: 15,
          spoken: cta,
          visual: "Mani libere",
          screenText: "Ecco",
        },
      ],
      alternateCtas: ["Prova", "Confronta"],
    },
  };
}

describe("script field edits", () => {
  it("renames a draft without inserting an unspoken offer or losing the shot plan", () => {
    const draft = example();
    const marked = appendTextProvenanceMarker(draft.fullScript, "sample_token_123456789");
    const saved = { ...draft, cta: "Commenta e riceverai un messaggio.", fullScript: marked };
    const renamed = updateScriptDraft(saved, "title", "Prova due");
    expect(renamed.title).toBe("Prova due");
    expect(renamed.fullScript).toBe(draft.fullScript);
    expect(renamed.cta).toBe(saved.cta);
    expect(renamed.provenance).toBeUndefined();
    expect(scriptVisualPlan(renamed)?.shots).toEqual(draft.writingPack!.beats);
    expect(saved.fullScript).toBe(marked);
  });

  it("keeps an unused CTA out of successive hook and body edits until chosen", () => {
    const draft = example();
    const unspoken = appendTextProvenanceMarker(
      [draft.hook, draft.body].join(" "), "sample_token_123456789"
    );
    const initial = { ...draft, fullScript: unspoken };
    const hook = updateScriptDraft(initial, "hook", "Come si fa?");
    const cleared = updateScriptDraft(hook, "body", "");
    const changed = updateScriptDraft(cleared, "body", "Conta i secondi.");
    expect(hook.fullScript).toBe([hook.hook, draft.body].join("\n\n"));
    expect(changed.fullScript).toBe([hook.hook, changed.body].join("\n\n"));
    expect(changed.cta).toBe(initial.cta);
    expect(updateScriptDraft(changed, "cta", "Prova.").fullScript)
      .toBe(changed.fullScript + "\n\nProva.");
    expect(updateScriptDraft(draft, "body", "Conta.").fullScript)
      .toBe([draft.hook, "Conta.", draft.cta].join("\n\n"));
  });

  it("retains a legacy narration exactly and still applies explicit spoken edits", () => {
    const narration = "Una prova sola.\nCon queste condizioni, forse.";
    const draft = { ...example(), fullScript: narration, writingPack: undefined };
    const renamed = updateScriptDraft(draft, "title", "Condizioni");
    expect(renamed.fullScript).toBe(narration);
    const changed = updateScriptDraft(renamed, "cta", "");
    expect(changed.fullScript).toBe([draft.hook, draft.body].join("\n\n"));
    expect(updateScriptDraft(changed, "title", "Nuovo").fullScript).toBe(changed.fullScript);
  });
});

describe("saved script handoff", () => {
  it.each([
    ["it", "Premi il tasto.", "Esempio 2", "Condividi il risultato."],
    ["ja", "もう一度。", "どうやって？", "もう一度。"],
  ])("keeps repeated proof lines when an unused CTA stays silent (%s)", (language, line, hook, cta) => {
    const draft = example();
    const pack = draft.writingPack!;
    draft.language = language;
    draft.body = line + " " + line;
    draft.cta = cta;
    pack.hooks[2].spoken = hook;
    pack.beats[1].spoken = line;
    pack.beats[2].spoken = line;
    pack.scriptText = draft.hook + " " + draft.body;
    draft.fullScript = appendTextProvenanceMarker(pack.scriptText, "sample_token_123456789");
    const changed = updateScriptDraft(draft, "hook", hook);
    expect(changed.fullScript).toBe(hook + "\n\n" + draft.body);
    const reopened: ScriptDraft = JSON.parse(JSON.stringify(changed));
    reopened.fullScript = appendTextProvenanceMarker(changed.fullScript, "sample_token_123456789");
    expect(sameScriptSelection(changed, reopened)).toBe(true);
    expect(scriptVisualPlan(reopened)).toEqual({
      opening: hook, edited: true, screenText: "Domanda 2", shots: pack.beats.slice(1),
    });
    expect(scriptVisualPlan(updateScriptDraft(changed, "body", line))).toBeUndefined();
    expect(scriptVisualPlan(updateScriptDraft(changed, "hook", "Unranked"))).toBeUndefined();
    reopened.writingPack!.hooks[0].spoken = "Different original";
    expect(scriptVisualPlan(reopened)).toBeUndefined();
  });

  it("does not reuse a plan after dropping a previously spoken CTA", () => {
    const draft = example();
    draft.fullScript = draft.hook + " " + draft.body;
    expect(scriptVisualPlan(updateScriptDraft(draft, "hook", "Esempio 2"))).toBeUndefined();
  });

  it("accepts a resealed draft, never an old opening or missing outline", () => {
    const draft = example();
    const saved = {
      ...draft,
      fullScript: appendTextProvenanceMarker(
        draft.fullScript,
        "sample_token_123456789"
      ),
    };
    expect(sameScriptSelection(draft, saved)).toBe(true);
    expect(scriptVisualPlan(saved)?.shots).toEqual(draft.writingPack!.beats);
    expect(sameScriptSelection(draft)).toBe(false);
    for (const patch of [
      { hook: "Old" },
      { fullScript: "Old" },
      { language: "en" },
      { id: "x" },
      { writingPack: undefined },
    ]) {
      expect(sameScriptSelection(draft, { ...saved, ...patch })).toBe(false);
    }
  });

  it("keeps a selected opening and the original proof shots, without the prior hook", () => {
    const draft = example();
    const original = JSON.stringify(draft);
    const hook = "Esempio 2";
    const plan = scriptVisualPlan({
      ...draft,
      hook,
      fullScript: [hook, draft.body, draft.cta].join(" "),
    });
    expect(plan).toEqual({
      opening: hook,
      edited: true,
      screenText: "Domanda 2",
      shots: draft.writingPack!.beats.slice(1),
    });
    expect(JSON.stringify(draft)).toBe(original);
    expect(scriptShotDirection(plan!.shots[0], 5)).toEqual({
      action: "Primo piano del tasto",
      dialogue: draft.body,
    });
    expect(scriptShotDirection(plan!.shots[1], 5)).toBeUndefined();
    expect(scriptShotDirection(plan!.shots[1], 8)?.dialogue).toBe(draft.cta);
  });

  it("drops the entire beat when it straddles the previous opening", () => {
    const draft = example();
    const beats = draft.writingPack!.beats;
    beats.splice(0, 2, {
      ...beats[0],
      end: 7,
      spoken: draft.hook + " " + draft.body,
    });
    const hook = "Esempio 3";
    const plan = scriptVisualPlan({
      ...draft,
      hook,
      fullScript: [hook, draft.body, draft.cta].join(" "),
    });
    expect(plan?.shots).toEqual([beats[1]]);
  });

  it("makes very long shots available for review only, with no silent cost change", () => {
    const draft = example();
    const shot = { ...draft.writingPack!.beats[0], end: 16 };
    expect(scriptShotDirection(shot, 15)).toBeUndefined();
    expect(scriptShotDirection(shot, 16)).toBeUndefined();
    expect(scriptShotDirection(shot, NaN)).toBeUndefined();
  });

  it("keeps legacy drafts, edited bodies and malformed plans on the dialogue fallback", () => {
    const draft = example();
    expect(scriptVisualPlan()).toBeUndefined();
    expect(
      scriptVisualPlan({ ...draft, writingPack: undefined })
    ).toBeUndefined();
    expect(
      scriptVisualPlan({
        ...draft,
        body: "Altro",
        fullScript: [draft.hook, "Altro", draft.cta].join(" "),
      })
    ).toBeUndefined();
    draft.writingPack!.beats[1].start = 4;
    expect(scriptVisualPlan(draft)).toBeUndefined();
  });
});
