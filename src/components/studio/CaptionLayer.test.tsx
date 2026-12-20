import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { CaptionLayer } from "./CaptionLayer";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));

it("shows the same final frame after moving a caption by 96 frames", () => {
  const view = (frame: number, start: number, end: number) =>
    renderToStaticMarkup(
      <CaptionLayer time={frame / 30} frameRate={30} presetId="classic"
        segments={[{ id: "answer", text: "Answer", start, end }]} />
    );
  const end = 8.4;
  for (const by of [0, 3.2]) {
    const cut = 252 + Math.round(by * 30);
    expect(view(cut - 1, 7 + by, end + by)).toContain("Answer");
    expect(view(cut, 7 + by, end + by)).toBe("");
    expect(view(cut, 7 + by, end + by + 1e-9)).toContain("Answer");
  }
  expect(view(189, 4.94, 6.300000000000001)).toBe("");
  expect(view(189 - 3e-14, 4.94, 6.3)).toBe("");
  expect(view(189 - 3e-8, 4.94, 6.3)).toContain("Answer");
  expect(view(189, 6.300000000000001, 7)).toContain("Answer");
});
