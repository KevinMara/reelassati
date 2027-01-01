import { describe, it, expect } from "vitest";
import { guidedPriceTopic } from "./support-guidance";

describe("sales confirmation after a supported price request", () => {
  it.each([
    ["en-GB", "Please forward the ticket to the sales team."],
    ["en", "Confirm and route this to the billing team."],
    ["it-IT", "Conferma e inoltra il ticket al team vendite."],
    ["it", "Invia al team fatturazione!"],
  ])(
    "recognizes an explicit %s confirmation, not a stand-alone support action",
    (locale, message) => {
      expect(guidedPriceTopic(message, locale, true)).toBe("plan");
      expect(guidedPriceTopic(message, locale, false)).toBeUndefined();
    }
  );
  it.each([
    ["en", "Do not route this to the billing team."],
    ["en", "Confirm and route this to the billing team. I was charged twice."],
    ["en", "My billing account was deleted."],
    ["it", "Non inoltrare al team vendite."],
    ["it", "Inoltra al team vendite. Ho perso il progetto."],
  ])(
    "preserves general support for %s mixed or negative messages",
    (locale, message) => {
      expect(guidedPriceTopic(message, locale, true)).toBeUndefined();
    }
  );
});
