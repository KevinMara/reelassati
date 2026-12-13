import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { GraphicComposer } from "./GraphicComposer";

describe("graphic preset drafts", () => {
  it("preserves fractional height and stroke of a legacy portrait highlight", () => {
    const initial = normalizeGraphic({ kind: "highlight" })!;
    const html = renderToStaticMarkup(
      createElement(GraphicComposer, {
        initial,
        aspectRatio: "9:16",
        onSave: async () => undefined,
      })
    );
    expect(html).toContain(`value="${15 * (16 / 9)}"`);
    expect(html).toContain('value="0.42"');
    const dimensions = html.match(/<input [^>]+type="number"[^>]+>/g) ?? [];
    expect(dimensions).toHaveLength(3);
    for (const control of dimensions) expect(control).toContain('step="any"');
  });
  it("uses the saved path and canvas for a trimmed portrait graphic", () => {
    const initial = normalizeGraphic({
      kind: "text",
      animation: "none",
      text: "Timing",
      motion: [
        { at: 0, x: 20, y: 50 },
        { at: 1, x: 80, y: 50 },
      ],
    })!;
    const html = renderToStaticMarkup(
      createElement(GraphicComposer, {
        initial,
        duration: 2,
        aspectRatio: "9:16",
        source: { inPoint: 1, outPoint: 3, graphicDuration: 4 + 1 / 30 },
        onSave: async () => undefined,
      })
    );
    expect(html).toContain("aspect-ratio:9/16");
    expect(html).toContain("Source time");
    expect(html).toContain("translate(495 ");
  });
  it("allows interpolated positions to be submitted without rounding the key", () => {
    const initial = normalizeGraphic({
      kind: "text",
      text: "Timing",
      motion: [{ at: 0.5, x: 47.4785, y: 23.625, scale: 1.367 }],
    })!;
    const html = renderToStaticMarkup(
      createElement(GraphicComposer, { initial, onSave: async () => undefined })
    );
    const controls = html.match(/<input aria-label="Keyframe [^>]+>/g) ?? [];
    expect(controls).toHaveLength(5);
    for (const control of controls) expect(control).toContain('step="any"');
    expect(html).toContain('value="47.4785"');
  });
  it("keeps new presets editable until an explicit insertion", () => {
    const draft = normalizeGraphic({
      kind: "callout",
      text: "Review this draft",
    })!;
    let saves = 0;
    const html = renderToStaticMarkup(
      createElement(GraphicComposer, {
        draft,
        duration: 5,
        onSave: async () => {
          saves++;
        },
      })
    );
    expect(html).toContain("Review this draft");
    expect(html).toContain("Duration · 5.0s");
    expect(html).toContain("Add at playhead");
    expect(html).not.toContain("Save graphic");
    expect(saves).toBe(0);
  });
  it("preserves the existing-clip save action and its timeline duration", () => {
    const initial = normalizeGraphic({ kind: "text", text: "Existing title" })!;
    const html = renderToStaticMarkup(
      createElement(GraphicComposer, {
        initial,
        duration: 4,
        onSave: async () => undefined,
      })
    );
    expect(html).toContain("Save graphic");
    expect(html).not.toContain("Add at playhead");
    expect(html).not.toContain("Duration ·");
  });
});
