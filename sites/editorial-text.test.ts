import { describe, expect, it } from "vitest";
import { chosenScriptCopy } from "./editorial-text";

describe("spoken script consistency", () => {
  const draft = {
    hook: "Ascolta.",
    body: "Non vendo il libro.",
    cta: "Scrivimi.",
  };

  it.each([
    "Ascolta. Vendo il libro.",
    "Ascolta. Non vendo il libro. Compra ora.",
    "Un'altra apertura. Non vendo il libro.",
    "Ascolta. Non vendo il libro. Scrivimi. Scrivimi.",
    "Ascolta.",
  ])("holds a conflicting reading %s", fullScript => {
    expect(chosenScriptCopy({ ...draft, fullScript })).toBeUndefined();
  });

  it.each([
    ["3.2%", "32%"],
    ["−2", "+2"],
    ["€50", "$50"],
    ["No, salta.", "No salta."],
    ["मेरी माँ", "मेरी मा"],
    ["عَلِمَ", "علم"],
  ])("keeps facts, marks and qualifications in %s", (body, fullScript) => {
    expect(
      chosenScriptCopy({ hook: "", body, cta: "", fullScript })
    ).toBeUndefined();
  });

  it("preserves line breaks and keeps an unused invitation separate", () => {
    const fullScript = "Ascolta.\n\nNon vendo il libro.";
    expect(chosenScriptCopy({ ...draft, fullScript })).toEqual({
      ...draft,
      fullScript,
    });
    const closing = fullScript + " Scrivimi.";
    expect(
      chosenScriptCopy({ ...draft, fullScript: closing })?.fullScript
    ).toBe(closing);
    expect(chosenScriptCopy({ ...draft, fullScript: "" })?.fullScript).toBe(
      fullScript + "\n\nScrivimi."
    );
  });

  it("accepts an unambiguous single block or an explicitly separated opening", () => {
    const fullScript = "Ascolta.\n\nNon vendo il libro.";
    expect(
      chosenScriptCopy({ hook: "", body: "", cta: "", fullScript })?.body
    ).toBe(fullScript);
    expect(chosenScriptCopy({ ...draft, body: "", fullScript })?.body).toBe(
      draft.body
    );
    expect(
      chosenScriptCopy({ ...draft, body: "", fullScript: "Ascolta. Scrivimi." })
    ).toBeUndefined();
  });

  it("accepts simple typographic variations without treating a shot direction as speech", () => {
    const copy = chosenScriptCopy({
      hook: "Mira.",
      body: "[Visual: gira la cámara] Dice «sí».",
      cta: "Dime.",
      fullScript: "**Mira.**\nDice “sí”.",
    });
    expect(copy?.fullScript).toBe("Mira.\n\nDice «sí».");
    expect(
      chosenScriptCopy({
        hook: "見て。",
        body: "本です。",
        cta: "",
        fullScript: "見て。本です。",
      })?.body
    ).toBe("本です。");
  });
});
