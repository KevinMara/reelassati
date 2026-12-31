import { describe, expect, it } from "vitest";
import type { ScriptWritingPack } from "@contracts/script-writing-pack";
import { reviewScriptHooks } from "./script-hook-review";

function review(body: string, spoken: string, screenText = spoken) {
  const hook = { rank: 1, spoken, screenText, reason: "Editorial choice" };
  const fullScript = spoken + "\n\n" + body;
  const pack: ScriptWritingPack = {
    version: 1,
    clock: "planned",
    hooks: [hook],
    beats: [],
    scriptText: fullScript,
    alternateCtas: ["A", "B"],
  };
  return reviewScriptHooks(pack, spoken, fullScript);
}

describe("planned hook consistency", () => {
  it.each([
    ["Ana won gold. Kim won silver.", "Ana won silver."],
    ["Luca vive a Napoli. Sara vive a Torino.", "Luca vive a Torino."],
    [
      "Yo nací en los Estados Unidos, pero mi madre es boliviana, nacida en Totora, Bolivia.",
      "YO NACÍ EN TOTORA, BOLIVIA.",
    ],
  ])(
    "holds a recombined assertion in either channel against %s",
    (body, claim) => {
      for (const result of [review(body, claim), review(body, "Who?", claim)]) {
        expect(result.ranked).toHaveLength(0);
        expect(result.held[0].reason).toBe("splice");
        expect(result.selectedHeld).toBe(true);
      }
    }
  );

  it.each([
    ["Ana won gold. Kim won silver.", "Ana won gold."],
    ["Ana won gold. Kim won silver.", "Ana won silver?"],
    ["La traccia dura 7 secondi.", "Esempio 2"],
    [
      "Yo nací en los Estados Unidos, pero mi madre es boliviana.",
      "Nací en Estados Unidos.",
    ],
    [
      "Yo nací en los Estados Unidos, pero mi madre es boliviana.",
      "Mi madre es boliviana.",
    ],
    ["Sono scesi del 15,2%.", "15,2 %"],
    ["Prezzo €10.", "€ 10"],
  ])(
    "leaves supported wording, questions and creative labels available (%s)",
    (body, line) => {
      expect(review(body, line).ranked).toHaveLength(1);
    }
  );

  it("holds an omitted negation while keeping the exact qualified wording", () => {
    const source = "Noi non abbiamo vinto il premio.";
    expect(review(source, "Noi abbiamo vinto il premio.").held[0].reason).toBe(
      "negation"
    );
    expect(review(source, source).ranked).toHaveLength(1);
  });

  it("checks a measured result against the indicated beat and releases stale references after a rewrite", () => {
    const opening = "The change",
      spoken = "We saved 35%.";
    const pack: ScriptWritingPack = {
      version: 1,
      clock: "planned",
      alternateCtas: ["A", "B"],
      scriptText: "The change We saved 15%. They saved 35%.",
      hooks: [
        {
          rank: 1,
          spoken,
          screenText: "35%",
          reason: "Their result.",
          payoffBeat: 2,
        },
      ],
      beats: [opening, "We saved 15%.", "They saved 35%."].map((line, i) => ({
        start: i,
        end: i + 1,
        visual: "Show the report.",
        spoken: line,
        screenText: "",
      })),
    };
    expect(
      reviewScriptHooks(pack, opening, pack.scriptText).held[0].reason
    ).toBe("quantity");
    expect(
      reviewScriptHooks(pack, opening, opening + " " + spoken).ranked
    ).toHaveLength(1);
  });

  it.each([
    ["15%", "5%"],
    ["5%", "€5"],
    ["5%", "50%"],
    ["€50", "$50"],
    ["5%", "5x"],
  ])("does not accept %s as support for %s", (basis, claim) => {
    expect(
      review("The result was " + basis, "Result", claim).held[0].reason
    ).toBe("quantity");
  });
});
