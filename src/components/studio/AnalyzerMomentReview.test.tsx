import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import type { VideoInsight } from "@contracts/video-analysis";
import { analyzerReturnEntries } from "@/lib/i18n/locales/ui-analyzer-return";
import { AnalyzerMomentReview } from "./AnalyzerMomentReview";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (key: string) => key }));
const row = (start: number, end: number, rationale: string) => ({
  start, end, rationale, label: "CTA", role: "cta", attention: 65, clarity: 85,
  stimulation: 25, processingLoad: 35, confidence: 0.75, visualEvidence: "Visible",
  audioEvidence: "Spoken", strength: "Readable", improvement: "Link",
} satisfies VideoInsight);
const comparison = {
  action: {
    id: "recommendation-1", start: 25, end: 28.245, label: "Allineare pulsante CTA",
    observation: "La promessa non coincide.", action: "Controlla", reason: "Chiarezza",
    priority: "high" as const, confidence: 0.8,
  },
  moment: { id: "key", start: 4, end: 7.245 },
  original: [row(25, 28.245, "Original assessment")],
  revised: [row(1, 4.1, "Overlaps the start"), row(4.1, 7.245, "Closing assessment")],
};

describe("Analyzer return", () => {
  it("shows original and mapped clocks with whole observation boundaries and no invented outcome", () => {
    const html = renderToStaticMarkup(<AnalyzerMomentReview comparisons={[comparison]} />);
    for (const text of [
      "Allineare pulsante CTA", "La promessa non coincide.", "25.000–28.245 s", "4.000–7.245 s",
      "1.000–4.100 s", "4.100–7.245 s", "Original assessment", "Overlaps the start",
      "Closing assessment", "Attention 65", "Processing load 35", "Clarity 85", "Stimulation 25",
      "They do not measure audience retention.",
    ]) expect(html).toContain(text);
    expect(html).toContain("<details open");
    expect(html).not.toContain("%");
    expect(html).not.toContain("credits");
  });

  it("translates all comparison labels without translating the user's recommendation", () => {
    const english = analyzerReturnEntries("en");
    expect(english.map(([key]) => key)).toContain("Review this export in Video Analyzer");
    for (const locale of INTERFACE_LANGUAGE_CODES) {
      const pairs = analyzerReturnEntries(locale);
      expect(pairs).toHaveLength(3);
      if (locale !== "en") for (const [key, value] of pairs) {
        expect(value.trim()).toBeTruthy();
        expect(value).not.toBe(key);
      }
    }
  });
});
