import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CAPTION_PRESETS } from "@contracts/editor-presets";
import { CaptionStyleFields } from "@/components/styles/CaptionStyleFields";
import { CaptionAppearanceEditor } from "./CaptionAppearanceEditor";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));

it.each(["editor", "styles"])("represents saved caption outlines exactly in %s", surface => {
  const appearance = { outline: 0.14 };
  const html = renderToStaticMarkup(
    surface === "editor" ? (
      <CaptionAppearanceEditor
        appearance={appearance}
        sample=""
        setDraft={() => {}}
        onApply={async () => {}}
      />
    ) : (
      <CaptionStyleFields preset="classic" appearance={appearance} onChange={() => {}} />
    )
  );
  // Browsers snap the live value to the step even when the value attribute is exact.
  const range = html.match(/<input [^>]*aria-label="Outline \/ label padding"[^>]*>/)?.[0];
  expect(range).toContain('type="range"');
  expect(range).toContain('value="0.14"');
  expect(range).toContain('min="0"');
  expect(range).toContain('max="2"');
  const step = Number(range?.match(/step="([^"]+)"/)?.[1]);
  expect(step).toBe(0.01);
  for (const { outline } of CAPTION_PRESETS) {
    expect(outline / step).toBeCloseTo(Math.round(outline / step), 8);
  }
});
