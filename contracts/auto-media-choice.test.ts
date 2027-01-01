import { describe, it, expect } from "vitest";
import {
  excludesNewMedia,
  needsSupportingGeneration,
} from "./auto-media-choice";
describe("paid insert scope", () => {
  it.each([
    "No new assets.",
    "Fai tu. Non generare immagini o video.",
    "Don't generate anything!",
    "Keep the exact audio. Use only my clips.",
    "No AI-generated media.",
    "Usa solo le mie riprese originali.",
    "Please avoid paid media.",
    "Non generare niente.",
  ])("keeps a clear prohibition · %s", input => {
    expect(excludesNewMedia(input)).toBe(true);
  });
  it.each([
    "",
    "Fai tu",
    "No stock.",
    "No new images in the first shot.",
    "Generate only a blue background.",
    "No new footage unless the detail is missing.",
    'Show the text "No new footage".',
    "Only footage from my shoot in the intro.",
  ])("does not generalize a conditional or unrelated brief · %s", input => {
    expect(excludesNewMedia(input)).toBe(false);
  });
  it("uses the same generated request predicate across quoting, admission and dispatch", () => {
    expect(
      needsSupportingGeneration({
        type: "broll",
        parameters: { prompt: "sign", mediaKind: "image" },
      })
    ).toBe(true);
    expect(
      needsSupportingGeneration({
        type: "broll",
        parameters: { prompt: "sign", assetId: "owned" },
      })
    ).toBe(false);
    expect(
      needsSupportingGeneration({
        type: "broll",
        parameters: { prompt: "   " },
      })
    ).toBe(false);
    expect(
      needsSupportingGeneration({
        type: "graphic",
        parameters: { prompt: "sign" },
      })
    ).toBe(false);
  });
});
