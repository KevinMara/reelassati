import { describe, expect, it } from "vitest";
import { automaticCatalogQuery } from "../contracts/automatic-direction";
import { catalogIntent } from "./catalog-retrieval";

describe("shared catalog query for Auto-edit", () => {
  const mountain = {
    sourceText: ["Montagne e nuvole"],
    observationCount: 1,
    styleText: ["warm"],
    aspectRatio: "16:9" as const,
  };

  it.each(["auto", "AUTO!", "Per favore, auto.", "fai tu", "you decide"])(
    "keeps %j out of stock search and preserves the source and style",
    request => {
      const query = automaticCatalogQuery(request, request.trim());
      expect(query).toBe("");
      const intent = catalogIntent(query, mountain);
      expect(intent).toEqual(catalogIntent("", mountain));
      expect(intent.hints.lut.has("nature")).toBe(true);
      expect(intent.color.temperature).toBe(1);
      expect(intent.hints.audio.has("engine")).toBe(false);
    }
  );

  it.each(["auto rossa", "Segui l'auto in strada", "Fai tu, ma mostra l'auto"])(
    "preserves a specific direction such as %j",
    request => {
      const query = automaticCatalogQuery(request, request);
      expect(query).toBe(request);
      expect(catalogIntent(query, mountain).hints.audio.has("engine")).toBe(true);
    }
  );

  it("keeps cars from observations and ordinary searches", () => {
    const source = { ...mountain, sourceText: ["Tre auto in strada"] };
    expect(catalogIntent(automaticCatalogQuery("auto", "auto"), source)
      .hints.audio.has("engine")).toBe(true);
    expect(catalogIntent("auto").hints.audio.has("engine")).toBe(true);
  });

  it("preserves exclusions, named assets and the missing-field fallback", () => {
    for (const request of ["Senza auto", "Film grain 023", "Only grade seconds 7 to 10"])
      expect(automaticCatalogQuery(request, request)).toBe(request);
    expect(automaticCatalogQuery(undefined, "auto")).toBe("auto");
    expect(automaticCatalogQuery("", "")).toBe("");
  });
});
