import { describe, expect, it, vi } from "vitest";
import { exportRevision } from "@contracts/export-review";
import type { EditProject } from "@contracts/workspace";
import { inspectExport, seekReviewMoment, reviewClock } from "./ExportCheck";
import { exportFileDigest } from "@/lib/analyzer-media";

const api = vi.hoisted(() => ({
  exportCheckAvailable: vi.fn(),
  reviewExport: vi.fn(),
}));
vi.mock("@/lib/platform-api", () => ({
  platformApi: api,
  verifyUploadRequestScope: vi.fn(),
}));
vi.mock("@/lib/i18n/ui", () => ({}));

describe("review clock", () => {
  it.each([
    [0.125, 3, 10, "0.125"],
    [0.88, 2, 60, "0:00.88"],
    [59.9998, 3, 190, "1:00.000"],
    [60.123, 3, 190, "1:00.123"],
    [179.833, 3, 180, "2:59.833"],
    [3602.75, 2, 7200, "60:02.75"],
  ] as const)(
    "shows %s at the precision of the review clock",
    (at, digits, duration, display) => {
      expect(reviewClock(at, digits, duration)).toBe(display);
    }
  );
});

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
  it("uses the exact silent delivery on a previously saved answer without resending the movie", async () => {
    const file = new File(["test"], "export.mp4", { type: "video/mp4" });
    const signal = new AbortController().signal;
    const digest = await exportFileDigest(file, signal);
    const issue = {
      area: "mix",
      observation: "Singing.",
      next: "Lower music.",
      start: 0.1,
      end: 0.2,
    };
    const visual = {
      ...issue,
      area: "framing",
      observation: "The border.",
      next: "Widen.",
    };
    const stored = {
      version: "movie-review-v1",
      mode: "direct",
      sampled: true,
      duration: 7,
      deliveredSha256: digest,
      reviewedSha256: digest,
      summary: "Music works.",
      issues: [issue, visual],
      unresolved: ["captions"],
    };
    api.exportCheckAvailable.mockResolvedValue({
      eligible: true,
      planId: "plan",
      credits: 0,
      closed: true,
      previous: [stored],
    });
    const run = (silentFile?: File) =>
      inspectExport(
        {
          file,
          silentFile,
          signal,
          projectId: project.id,
          planId: "plan",
          language: "en",
          revision: exportRevision(project),
          scope: {
            ownerId: "tester",
            ownerEmail: "tester@example.com",
            brandId: "brand",
          },
        },
        () => true
      );
    expect(await run()).toEqual(stored);
    expect(await run(new File(["text"], file.name))).toEqual(stored);
    for (const silent of [file, new File([file], "renamed")]) {
      expect(await run(silent)).toEqual({
        ...stored,
        issues: [visual],
        summary: visual.observation,
        unresolved: ["captions", "speech", "mix"],
      });
    }
    expect(stored.issues).toEqual([issue, visual]);
    expect(api.reviewExport).not.toHaveBeenCalled();
  });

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
