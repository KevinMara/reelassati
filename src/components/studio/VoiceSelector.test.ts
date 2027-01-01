import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { speechCreditCost, ELEVENLABS_LAUNCH_END_MS } from "@contracts/billing";
import { VoiceSelector } from "./VoiceSelector";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (key: string) => key }));
vi.mock("./VoicePreview", () => ({ VoicePreview: () => null }));

function selectedVoice(value: string, specialist = true) {
  return renderToStaticMarkup(
    createElement(VoiceSelector, {
      value,
      specialist,
      onChange: () => undefined,
    })
  ).replace(/<[^>]+>/g, "");
}

describe("narration choices and quotes", () => {
  it.each([
    ["en_paul_neutral", "Voxtral", "English", [1, 1, 2, 5]],
    ["gb_jane_neutral", "Voxtral", "English", [1, 1, 2, 5]],
    ["gb_oliver_neutral", "Voxtral", "English", [1, 1, 2, 5]],
    ["fr_marie_neutral", "Voxtral", "French", [1, 1, 2, 5]],
    ["sarah", "ElevenLabs", "English", [1, 4, 5, 20]],
    ["Italian_Narrator", "MiniMax", "Italian", [1, 6, 7, 30]],
  ] as const)(
    "shows the sample language and the matching 1,000-character rate for %s",
    (id, provider, language, prices) => {
      const clock = vi
        .spyOn(Date, "now")
        .mockReturnValue(ELEVENLABS_LAUNCH_END_MS);
      try {
        const row = selectedVoice(id);
        expect(row).toContain("Sample language · " + language);
        expect(row).toContain(provider);
        expect(row).toContain("1,000 characters · " + prices[3] + " cr");
        expect(
          [1, 200, 201, 1000].map(n => speechCreditCost(n, id, undefined, true))
        ).toEqual(prices);
      } finally {
        clock.mockRestore();
      }
    }
  );

  it("uses the current quote on reopening a saved voice and preserves the previous rollout", () => {
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(ELEVENLABS_LAUNCH_END_MS - 1);
    try {
      expect(selectedVoice("sarah")).toContain("10 cr");
      clock.mockReturnValue(ELEVENLABS_LAUNCH_END_MS);
      expect(selectedVoice("sarah")).toContain("20 cr");
      expect(selectedVoice("sarah", false)).not.toContain("Voxtral");
    } finally {
      clock.mockRestore();
    }
  });
});
