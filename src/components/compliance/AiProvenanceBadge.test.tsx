import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ContentProvenance } from "@contracts/compliance";
import { AiProvenanceBadge } from "./AiProvenanceBadge";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (value: string) => value }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ i18n: { language: "en" } }) }));

function render(marking?: object | null) {
  const provenance = {
    operation: "video-analysis", origin: "ai-assisted", generatedAt: "2026-01-01T00:00:00Z", marking,
  } as unknown as ContentProvenance;
  return renderToStaticMarkup(<AiProvenanceBadge provenance={provenance} />);
}
describe("saved report provenance", () => {
  it.each([undefined, null, {}, {status: "old"}])("keeps the Analyzer readable on missing mark %j", marking => {
    const body = render(marking);
    expect(body).toContain("Video analysis");
    expect(body).toContain("Unavailable");
    expect(body).not.toContain("Provenance record sealed");
    expect(body).not.toContain("Inspect record");
  });
  it("preserves actual pending and verified states", () => {
    const pending = render({ status: "pending" });
    expect(pending).toContain(">Pending<");
    expect(pending).not.toContain("Provenance record sealed");
    const verified = render({ status: "verified", publicToken: "sample" });
    expect(verified).toContain("Provenance record sealed");
    expect(verified).toContain("provenance?token=sample");
  });
  it("does not render a blank origin or an invalid date on a partial record", () => {
    const body = renderToStaticMarkup(<AiProvenanceBadge provenance={{} as ContentProvenance} />);
    expect(body.match(/Unavailable/g)).toHaveLength(4);
    expect(body).not.toContain("Invalid Date");
    expect(body).not.toContain("Provenance record sealed");
  });
});
