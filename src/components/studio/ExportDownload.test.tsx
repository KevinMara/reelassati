import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ExportActions } from "./ExportDownload";

vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (text: string, args?: { name: string }) =>
    text.replace("{{name}}", args?.name ?? ""),
}));

const file = new File(["final"], "Review.mp4", { type: "video/mp4" });
const props = {
  file,
  completed: true,
  captionCount: 7,
  url: "blob:final",
  preview: "open" as const,
  onPreview: vi.fn(),
};

describe("completed export playback", () => {
  it("waits for the user to expand the preview", () => {
    const html = renderToStaticMarkup(
      <ExportActions {...props} preview="closed" />
    );
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('href="blob:final"');
    expect(html).not.toContain("<video");
  });

  it("shares the final download with one accessible, paused native player", () => {
    const html = renderToStaticMarkup(<ExportActions {...props} />);
    expect(html.match(/<video\b/g)).toHaveLength(1);
    expect(html).toContain('href="blob:final"');
    expect(html).toContain('src="blob:final"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-label="Preview of Review.mp4"');
    expect(html).toContain("Timeline · Captions · 7");
    expect(html).toContain('preload="metadata"');
    expect(html).toMatch(/controls=""[^>]*playsInline=""/i);
    expect(html).not.toMatch(/autoPlay|muted|loop=/i);
  });

  it("does not offer playback for a retry fallback or an empty delivery", () => {
    for (const change of [
      { completed: false },
      { file: new File([], "empty.mp4") },
    ]) {
      const html = renderToStaticMarkup(
        <ExportActions {...props} {...change} />
      );
      expect(html).not.toContain("<button");
      expect(html).not.toContain("<video");
    }
  });

  it("keeps the WebM download when the browser cannot preview the file", () => {
    const webm = new File(["final"], "Review.webm", { type: "video/webm" });
    const html = renderToStaticMarkup(
      <ExportActions {...props} file={webm} preview="failed" />
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Preview unavailable");
    expect(html).toContain("Download WebM");
    expect(html).toContain('download="Review.webm"');
    expect(html).not.toContain("<video");
  });
});
