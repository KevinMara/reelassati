import { describe, expect, it } from "vitest";
import { appendTextProvenanceMarker } from "@contracts/compliance";
import type { ScriptDraft } from "@contracts/workspace";
import {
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

describe("saved script handoff", () => {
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
