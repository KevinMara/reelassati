import { describe, expect, it } from "vitest";
import { exportName } from "./export-name";

describe("export name", () => {
  it.each([
    ["Lancaster in the cockpit.", "Lancaster in the cockpit.mp4"],
    ["Study v2.1. .  ", "Study v2.1.mp4"],
    ["  Flight. .MOV ", "Flight.mp4"],
    ["...Demo.MP4.mp4", "Demo.mp4"],
    ["...", "My video.mp4"],
    ["..\\dir/clip\nshot", "-dir-clip-shot.mp4"],
    ["CON", "_CON.mp4"],
    ["آسیا 📸", "آسیا 📸.mp4"],
  ])("keeps a safe basename for %s", (title, want) =>
    expect(exportName(title, "mp4")).toBe(want)
  );
  it("preserves complete clusters inside a filesystem segment", () => {
    for (const text of ["語", "नम", "👩🏼‍🎤", "e\u0301", "."]) {
      const name = exportName("My " + text.repeat(200), "webm");
      expect(new TextEncoder().encode(name).length).toBeLessThan(236);
      expect(name).toMatch(/\.webm$/);
      expect(name).not.toContain("..webm");
      expect(name).not.toContain("�");
      if (text === "👩🏼‍🎤") expect(name.slice(0, -5)).toMatch(/(?:👩🏼‍🎤)$/u);
    }
  });
});
