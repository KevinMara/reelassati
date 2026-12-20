import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { sideCaptionLayout, withCaptionSides } from "@contracts/caption-side";
import { getCaptionPreset } from "@contracts/editor-presets";
import type { TranscriptSegment, TimelineClip, EditProject } from "@contracts/workspace";
import { automaticGraphicProblems } from "@contracts/automatic-graphic-protection";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { captionAssEvents } from "@/lib/caption-rendering";
import { CaptionLayer } from "./CaptionLayer";
import { CaptionPosition } from "./CaptionPosition";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));

const row: TranscriptSegment = {
  id: "four", text: "We have engine ignition.", start: 5.2, end: 6.56,
};
const canvas = { width: 1280, height: 720, frameRate: 30 };
const classic = getCaptionPreset();
const side = { ...row, captionSide: "left" as const };
const ass = (cues: TranscriptSegment[], id = "classic") =>
  captionAssEvents(cues, id, 10, undefined, canvas);

describe("per-line caption placement", () => {
  it.each(["left", "right"] as const)("uses the same physical %s anchor in preview and ASS", captionSide => {
    const cue = { ...row, captionSide };
    const plan = sideCaptionLayout(cue, classic, [cue])!;
    expect(plan.text).toBe("We have\nengine\nignition.");
    const preview = renderToStaticMarkup(<CaptionLayer segments={[cue]} time={5.5} />);
    expect(preview).toContain(plan.text);
    expect(preview).toContain(captionSide + ":8.6%");
    expect(preview).toContain("top:58%");
    const event = ass([cue]);
    expect(event).toContain(captionSide === "left" ? "\\an4\\q2\\pos(110.08,417.60)" : "\\an6\\q2\\pos(1169.92,417.60)");
    expect(event).toContain("We have\\Nengine\\Nignition.");
    expect(ass([row])).not.toContain("\\pos(");
  });

  it("keeps overlapping, long, animated, held and unsupported lines on the track position", () => {
    const later = { ...row, id: "overlap", start: 6.5 };
    expect(ass([side, later])).toBe(ass([row, later]));
    expect(ass([side], "kinetic")).toBe(ass([row], "kinetic"));
    expect(sideCaptionLayout(side, { ...classic, size: 12 }, [side])).toBeUndefined();
    expect(sideCaptionLayout({ ...side, text: "wide".repeat(90) }, classic, [side])).toBeUndefined();
    expect(sideCaptionLayout({ ...side, numberReveal: { text: row.text, phase: 0.3 } }, classic, [side])).toBeUndefined();
    const reset = renderToStaticMarkup(<CaptionPosition row={side} rows={[side]} index={3}
      preset={getCaptionPreset("kinetic")} change={() => undefined} />);
    expect(reset).toContain("Reset");
    expect(reset.match(/disabled=/g)).toHaveLength(2);
  });

  it("accepts only a unique matching hint and leaves speech and other rows alone", () => {
    const next = { ...row, id: "five", start: 7, end: 8, text: "Lift off" };
    const saved = structuredClone(row);
    expect(withCaptionSides([row, next], [side, next])).toEqual([side, next]);
    expect(ass([side, next]).split("\n").at(-1)).toBe(ass([row, next]).split("\n").at(-1));
    for (const supplied of [[side, side], [{ ...side, text: "Other" }], [{ ...side, end: 9 }],
      [{ ...side, captionSide: "top" }], [{ ...side, sourceClipId: "other" }], []])
      expect(withCaptionSides([row], supplied)).toEqual([row]);
    expect(row).toEqual(saved);
  });

  it("protects the moved side against later graphics without moving the default zone", () => {
    const graphic = {
      id: "call", label: "X", track: "overlay", start: 5.25, duration: 0.5,
      inPoint: 0, outPoint: 0.5, locked: false,
      graphic: normalizeGraphic({ kind: "text", text: "X", animation: "none", x: 15, y: 58, size: 4 }),
    } as TimelineClip;
    const blocked = (caption: TranscriptSegment) => automaticGraphicProblems({
      aspectRatio: "16:9", frameRate: 30, duration: 8, clips: [graphic], transcript: [caption],
    } as EditProject, graphic, []).some(issue => issue.reason === "competing-text");
    expect(blocked(row)).toBe(false);
    expect(blocked(side)).toBe(true);
    expect(blocked({ ...side, captionSide: "right" })).toBe(false);
  });

  it("preserves reading order, RTL shaping and the user’s chosen physical side", () => {
    const rtl = { ...side, text: "مرحبا" };
    const preview = renderToStaticMarkup(<CaptionLayer segments={[rtl]} time={5.5} />);
    expect(preview).toContain('dir="auto"');
    expect(preview).toContain("left:8.6%");
    expect(preview).toContain(rtl.text);
    expect(ass([rtl])).toContain("CaptionBidi");
    expect(ass([rtl])).toContain("\\an4");
  });
});
