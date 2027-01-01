import { describe, expect, it, vi } from "vitest";
import { exportRevision } from "@contracts/export-review";
import type { EditProject } from "@contracts/workspace";
import { seekReviewMoment } from "./ExportCheck";

vi.mock("@/lib/platform-api", () => ({}));
vi.mock("@/lib/i18n/ui", () => ({}));

const project = {
  id: "p",
  duration: 7,
  frameRate: 24,
  transcript: [{ start: 4, end: 5, text: "One" }],
  clips: [
    {
      id: "first",
      track: "video",
      start: 0,
      duration: 4,
      inPoint: 9,
      outPoint: 13,
    },
    {
      id: "second",
      track: "video",
      start: 4,
      duration: 3,
      inPoint: 20,
      outPoint: 26,
      speed: 2,
      locked: true,
    },
  ],
} as unknown as EditProject;

const target = () => ({
  current: (): EditProject | undefined => project,
  projectId: project.id,
  revision: exportRevision(project),
  onReviewSeek: vi.fn<(at: number) => boolean>(() => true),
});

describe("returning to a movie finding", () => {
  it.each([0, 0.125, 4, 4.169, 6.999])(
    "passes %s s exactly, without preview lead-in, source offsets or a timeline edit",
    at => {
      const expected = structuredClone(project);
      const view = target();
      expect(seekReviewMoment(view, at)).toBe(true);
      expect(view.onReviewSeek.mock.calls).toEqual([[at]]);
      expect(project).toEqual(expected);
    }
  );

  it("uses the current snapshot and keeps a seek separate from an edit", () => {
    const view = target();
    view.current = () => ({ ...project, playhead: 6, title: "Renamed" });
    expect(seekReviewMoment(view, 4)).toBe(true);
    for (const changed of [
      undefined,
      { ...project, id: "other" },
      { ...project, transcript: [] },
      { ...project, clips: project.clips.map(c => ({ ...c, muted: true })) },
    ]) {
      view.current = () => changed;
      expect(seekReviewMoment(view, 4)).toBe(false);
    }
    expect(view.onReviewSeek).toHaveBeenCalledTimes(1);
  });

  it("rejects a stale workspace and never clamps invalid times to a different shot", () => {
    const view = target();
    for (const at of [-0.001, 7, 7.01, NaN, Infinity])
      expect(seekReviewMoment(view, at)).toBe(false);
    expect(view.onReviewSeek).not.toHaveBeenCalled();
    view.onReviewSeek.mockReturnValue(false);
    expect(seekReviewMoment(view, 0)).toBe(false);
    expect(seekReviewMoment({ ...view, onReviewSeek: undefined }, 0)).toBe(
      false
    );
  });
});
