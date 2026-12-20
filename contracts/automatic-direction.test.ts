import { describe, expect, it } from "vitest";
import { automaticCatalogQuery, delegatesEditChoices } from "./automatic-direction";
import { allowsAutomaticGraphicPlacement } from "./edit-plan-quality";

describe("choosing treatments for automatic and lightly briefed edits", () => {
  it.each([
    "", "  ", "Make it professional!", "Please, edit this video.",
    "make it great", "Please, make it great!", "Make it look great, please.",
    "make it look professional, please", "do   your best", "AUTO-EDIT",
    "Per favore, fai tu!", "RENDILO PROFESSIONALE", "Decidi tu…",
    "à toi de choisir", "Tú decides", "お任せします", "你决定。",
  ])("lets the footage guide %j", request => {
    expect(delegatesEditChoices(request)).toBe(true);
    expect(allowsAutomaticGraphicPlacement(request)).toBe(true);
    expect(automaticCatalogQuery(request, "resolved direction")).toBe("");
  });

  it.each([
    "Please", "!!!", "Automatic?", "No auto-edit", "Only captions",
    "Make it great?", "Make it great, but only add captions.",
    "Make it look great without music", "Make it great. Keep the first 3 s.",
    "Make it great for Instagram", "Put ‘make it great’ on the left",
    "Make it professional. Keep the colors.", "Fai tu, ma niente testo",
    "Do your best without any extras", "Fai tu\nNon cambiare la luce.",
    "Make it better except the last shot", "Use your judgment on the music",
    "Put ‘you decide’ on the left", '"Automatic"', "top left", "just a cut",
    "Do not move this title", "Edit the video, leave the first 3 s alone",
    "自动剪辑，只添加字幕", "Hazlo profesional sin efectos", "You decide the frame rate",
  ])("respects the wording of %j", request => {
    expect(delegatesEditChoices(request)).toBe(false);
    expect(allowsAutomaticGraphicPlacement(request)).toBe(false);
    expect(automaticCatalogQuery(request, "resolved direction")).toBe("resolved direction");
  });

  it("does not interpret missing fields as Auto-edit", () => {
    expect(automaticCatalogQuery(undefined, "resolved direction")).toBe("resolved direction");
    for (const value of [undefined, null, 0, ["auto"], {}, true])
      expect(delegatesEditChoices(value)).toBe(false);
  });
});
