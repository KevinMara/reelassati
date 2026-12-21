import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CaptionMotionFields } from "./CaptionMotionFields";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));

it.each([0.005, 0.025, 0.03, 0.115])("shows the exact letter stagger of %s seconds", stagger => {
  const html = renderToStaticMarkup(
    <CaptionMotionFields value={{ unit: "letter", stagger }} onChange={() => {}} />
  );
  expect(html).toContain('step="0.005"');
  expect(html).toContain(">" + stagger + "s<");
});
