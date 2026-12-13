import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CaptionStylePreview } from "./CaptionStylePreview";

const preference = vi.hoisted(() => ({ allow: true }));
vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));
vi.mock("@/hooks/usePreviewMotion", () => ({
  usePreviewMotion: () => preference.allow,
}));

describe("caption style preview controls", () => {
  it.each([false, true])(
    "offers a static step when reduced, playing = %s",
    animate => {
      preference.allow = false;
      const html = renderToStaticMarkup(
        <CaptionStylePreview animate={animate} onToggle={() => {}} />
      );
      expect(html).toContain("Next frame");
      expect(html).not.toContain("aria-pressed");
      expect(html).not.toContain("Pause style sample");
      expect(html).not.toContain("Play style sample");
    }
  );

  it.each([false, true])(
    "keeps normal playback and noninteractive grid samples, playing = %s",
    animate => {
      preference.allow = true;
      const html = renderToStaticMarkup(
        <CaptionStylePreview animate={animate} onToggle={() => {}} showIcon />
      );
      expect(html).toContain(
        animate ? "Pause style sample" : "Play style sample"
      );
      expect(html).toContain('aria-pressed="' + animate + '"');
      expect(
        renderToStaticMarkup(<CaptionStylePreview animate={animate} compact />)
      ).not.toContain("<button");
    }
  );
});
