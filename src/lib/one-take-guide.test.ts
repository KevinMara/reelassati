import { expect, it } from "vitest";
import { appendTextProvenanceMarker } from "@contracts/compliance";
import { normalizeScriptWritingPack, scriptTitleFallback } from "@contracts/script-writing-pack";
import type { ScriptDraft } from "@contracts/workspace";
import { oneTakeGuide, scriptNarrationOutline } from "./one-take-guide";
import { scriptShotDirection, scriptVisualPlan } from "./script-visual-plan";

function saved(it = true): ScriptDraft {
  const title = it ? "Una foglia gialla passa vicino alla finestra" : "A yellow leaf by the window";
  const hook = it ? "Ecco il risultato: piano unico, foglia gialla, senza tagli."
    : "Here is the result: one continuous take, yellow leaf, no cuts.";
  const body = it ? "Arriva dal bordo, attraversa il quadro ed esce di scena. Nessun montaggio."
    : "It crosses the window and leaves the frame.";
  const cta = it ? "Prova anche tu." : "Try this now.";
  return {
    id:"s", createdAt:"2026-12-01", title, platform:"instagram", tone:"energetic", duration:15,
    language: it ? "it" : "en", hook, body, cta,
    fullScript:appendTextProvenanceMarker([hook,body,cta].join("\n\n"),"sample_token_123456789"),
  };
}

it("turns proof first into three planned narration cues in one take, without altering the draft", () => {
  for (const script of [saved(), saved(false)]) {
    const before = JSON.stringify(script);
    const guide = oneTakeGuide(script)!;
    expect(guide.subject).toBe(script.language === "it" ? "foglia gialla" : "yellow leaf");
    expect(guide.beats.map(b => b.spoken)).toEqual([script.hook, script.body, script.cta]);
    expect(guide.beats[0].start).toBe(0);
    expect(guide.beats[0].end).toBe(guide.beats[1].start);
    expect(guide.beats[1].end).toBe(guide.beats[2].start);
    expect(guide.beats[2].end).toBe(15);
    const plan = scriptVisualPlan(script)!;
    expect(plan.shots).toEqual([guide.shot]);
    expect(scriptShotDirection(guide.shot,5)).toBeUndefined();
    const fields = scriptShotDirection(guide.shot,15)!;
    expect(fields.dialogue).toBe([script.hook,script.body,script.cta].join(" "));
    expect(fields.action).toContain(script.language === "it" ? "fino all’uscita" : "leave the frame");
    expect(guide.camera).toMatch(script.language === "it" ? /Camera fissa/ : /camera still/);
    expect(guide.beats[1].visual).toContain(guide.camera);
    expect(fields.action).not.toContain(guide.camera);
    expect(JSON.stringify(script)).toBe(before);
  }
});

it("keeps a payoff-only ending without inventing a final invitation or leaving unused time", () => {
  for (const draft of [saved(), saved(false)]) {
    const fullScript = [draft.hook, draft.body].join(" ");
    const script = { ...draft, cta: "", fullScript };
    const guide = oneTakeGuide(script)!;
    expect(guide.beats.map(beat => beat.field)).toEqual(["hook", "body"]);
    expect(guide.beats[1].start).toBe(guide.beats[0].end);
    expect(guide.beats[1].end).toBe(draft.duration);
    expect(guide.shot.spoken).toBe(fullScript);
    expect(guide.shot.visual).not.toMatch(/invitation|invito/);
    expect(scriptVisualPlan(script)?.shots).toEqual([guide.shot]);
    expect(scriptNarrationOutline({ ...script, cta: draft.cta })).toBeUndefined();
    expect(scriptNarrationOutline({ ...script, body: "", fullScript: draft.hook })).toBeUndefined();
  }
});

it("keeps unavailable, contradictory, stale, oversized and existing generated drafts separate", () => {
  const s = saved();
  expect(oneTakeGuide({...s,fullScript:s.hook})).toBeUndefined();
  expect(oneTakeGuide({...s,language:"fr"})).toBeUndefined();
  expect(oneTakeGuide({...s,writingPack:{} as ScriptDraft["writingPack"]})).toBeUndefined();
  expect(scriptVisualPlan({...s,duration:20})).toBeUndefined();
  const body = "Poi taglia e passa alla seconda ripresa.";
  expect(oneTakeGuide({...s,body,fullScript:[s.hook,body,s.cta].join(" ")})).toBeUndefined();
  for (const hook of ["Ecco il risultato.", "Non usare il piano unico.", "Un’altra apertura."]) {
    expect(oneTakeGuide({...s,hook,fullScript:[hook,s.body,s.cta].join(" ")})).toBeUndefined();
  }
  expect(oneTakeGuide({...s,title:"Una bozza"})!.title).toBe("");
  expect(normalizeScriptWritingPack({hooks:[]},s.duration,s.fullScript)).toBeUndefined();
});

it("respects a complete first sentence, word boundaries and short titles", () => {
  const sentence = "Una ripresa di 15,9 secondi.";
  expect(scriptTitleFallback(sentence + " Un soggetto attraversa la scena e poi si allontana, senza bisogno di stacchi.")).toBe(sentence);
  expect(scriptTitleFallback("Foglia")).toBe("Foglia");
  const long = "A quiet scene with a leaf near the window as the sunlight disappears beyond the trees";
  expect(scriptTitleFallback(long)).toBe("A quiet scene with a leaf near the window as the sunlight disappears…");
});

it("offers an editable narration outline without assuming proof, subject, style or shots", () => {
  const s = saved();
  for (const [language,hook,body,cta] of [
    ["fr", "Pourquoi ce bruit ?", "Écoutez le vent derrière le mur.", "Fermez la porte."],
    ["ja", "何の音？", "風の音を聞いてみよう。", "静かにして。"],
    ["it", "Una domanda.", "Qui ti spiego il perché.", "Scrivimi."],
  ]) {
    const fullScript = [hook,body,cta].join("\n");
    const current = {...s,language,hook,body,cta,fullScript};
    const outline = scriptNarrationOutline(current)!;
    expect(outline.beats.map(b => b.field)).toEqual(["hook","body","cta"]);
    expect(outline.beats.map(b => b.spoken)).toEqual([hook,body,cta]);
    expect(outline.beats[2].end).toBe(15);
    expect(oneTakeGuide(current)).toBeUndefined();
    expect(scriptVisualPlan(current)).toBeUndefined();
    expect(scriptNarrationOutline({...current, body:"Changed"})).toBeUndefined();
    const edited = {...current,body:"Changed",fullScript:[hook,"Changed",cta].join(" ")};
    expect(scriptNarrationOutline(edited)?.beats[1].spoken).toBe("Changed");
  }
});
