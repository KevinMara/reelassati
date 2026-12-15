import { expect, it } from "vitest";
import { exportFrameRates } from "@contracts/export-settings";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import type { EditProject, TimelineClip } from "@contracts/workspace";
import { graphicAssEvents } from "./graphic-ass";
import { buildRenderPlan } from "./render-plan";

function layer(start: number, duration: number, text = ""): TimelineClip {
  const graphic = normalizeGraphic(text
    ? { kind: "text", animation: "none", text }
    : { kind: "highlight", animation: "fade", width: 32, height: 22 })!;
  return {
    id: text || "box", track: "overlay", label: "Graphic", start, duration,
    inPoint: 0, outPoint: duration, color: graphic.background, locked: false, graphic,
  };
}

function presented(ass: string) {
  function ms(stamp: string) {
    const [h, m, s] = stamp.split(":").map(Number);
    return Math.round((h * 3600 + m * 60 + s) * 1000);
  }
  const lines = ass.split("\n").filter(l => l.startsWith("Dialogue:")).map(line => {
    const [, start, end] = line.split(",");
    return { start: ms(start), end: ms(end), line };
  });
  return (frame: number, rate: number) => {
    const now = Math.floor(frame * 1000 / rate);
    return lines.filter(l => l.start <= now && now < l.end).map(l => l.line);
  };
}

it.each(exportFrameRates)("presents the source fade at every %i fps sample", rate => {
  for (const [start, duration, offset, speed] of [[0.5, 2.5, 0, 1], [0.127, 0.62, 0.041, 1.5]]) {
    const sourceDuration = offset + speed * duration;
    const c = { ...layer(start, duration), inPoint: offset, speed, outPoint: sourceDuration };
    const active = presented(graphicAssEvents([c], 720, 1280, 4, rate));
    for (let i = 0; i <= 3 * rate; i++) {
      const t = i / rate, rows = active(i, rate);
      if (t < start || t >= start + duration) {
        expect(rows).toHaveLength(0);
        continue;
      }
      const elapsed = Math.floor((offset + (t - start) * speed) * 30 + 1e-8) / 30;
      const opacity = Math.min(1, elapsed / 0.2, (sourceDuration - elapsed) / 0.15);
      const alpha = Math.round((1 - opacity) * 255).toString(16).padStart(2, "0");
      expect(rows).toHaveLength(4);
      expect(rows.every(line => line.includes("\\alpha&H" + alpha + "&")), "frame " + i).toBe(true);
    }
  }
});

it.each(exportFrameRates)("assigns a shared cut to one sibling at %i fps", rate => {
  for (const join of [0.1 + 0.2, 0.501, 11 / rate, 11 / rate + 0.00001]) {
    const clips = [layer(0, join, "FIRST"), layer(join, 1 - join, "NEXT")];
    const active = presented(graphicAssEvents(clips, 720, 720, 0.913, rate));
    for (let n = 0; n <= rate; n++) {
      const rows = active(n, rate);
      expect(rows).toHaveLength(n / rate < 0.913 ? 1 : 0);
      if (rows.length) expect(rows[0]).toContain(n / rate + 1e-12 < join ? "FIRST" : "NEXT");
    }
    expect(graphicAssEvents([layer(0.001, 0.001, "SHORT")], 720, 720, 1, rate)).toBe("");
  }
});

it("keeps the previous free-time text format and samples spatial layers on the export grid", () => {
  const c = layer(0.107, 0.205, "ARCHIVE");
  expect(graphicAssEvents([c], 720, 720, 1)).toContain(",0:00:00.11,0:00:00.31,");
  const graphic = normalizeGraphic({ kind: "spatial-cube", animation: "none" })!;
  const active = presented(graphicAssEvents([{ ...c, graphic }], 720, 720, 1, 60));
  for (let i = 0; i < 22; i++)
    expect(active(i, 60).length > 0).toBe(i >= 7 && i < 19);
});

it("passes the selected rate to both the combined ASS and the separate native stack", () => {
  const c = layer(0.127, 0.7);
  const project = { clips: [c], transcript: [], proposedChanges: [], aspectRatio: "1:1",
    duration: 1, frameRate: 30 } as unknown as EditProject;
  const planned = () => buildRenderPlan(project, [], new Set(), { frameRate: 60 },
    undefined, undefined, undefined, true);
  const expected = graphicAssEvents([c], 720, 720, 1, 60);
  expect(planned().ass).toContain(expected);
  const native = layer(0, 1, "NATIVE");
  native.graphic = normalizeGraphic({
    ...native.graphic, native: { id: NATIVE_GRAPHIC_TEMPLATES[0].id },
  })!;
  project.clips.push(native);
  expect(planned().assFiles.some(f => f.data.includes(expected))).toBe(true);
});
