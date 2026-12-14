import { describe, expect, it, vi } from "vitest";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import type { EditorChatAction } from "@contracts/editor-chat";
import { editorFailureMessage, PAUSE_HELD } from "@contracts/editor-errors";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "./autonomous-execution";
import { autonomousResultReceipt } from "./autonomous-result-receipt";
import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";
import { buildRenderPlan } from "./render-plan";
import { assertExecutableEditPlan } from "@contracts/edit-planning-context";
import { assertPlannedAutonomousComposition } from "@contracts/autonomous-operation-order";
import {
  checkChatPause,
  exactRemoval,
  reviewPauseCuts,
} from "./editor-pause-cuts";

const signal = new AbortController().signal;
const original = {
  id: "original",
  kind: "video",
  duration: 28.350708,
  status: "ready",
} as Asset;
const source = {
  id: "clip",
  assetId: original.id,
  track: "video" as const,
  label: "Source",
  color: "#222222",
  start: 0,
  duration: original.duration!,
  inPoint: 0,
  outPoint: original.duration!,
  speed: 1,
  locked: false,
  muted: false,
  volume: 1,
};
const project = {
  id: "test",
  duration: original.duration,
  playhead: 0,
  clips: [source],
  proposedChanges: [],
  transcript: [],
  revisions: [],
  aspectRatio: "9:16",
} as unknown as EditProject;

function cut(start: number, end: number): EditOperation {
  return {
    id: String(start),
    start,
    end,
    type: "silence",
    label: "Tighten pause",
    targetClipIds: ["clip"],
    reason: "Gap between transcript words",
    confidence: 1,
    intensity: "light",
    status: "proposed",
  };
}

function action(
  operation: EditOperation
): Extract<EditorChatAction, { kind: "edit" }> {
  return {
    id: "step",
    label: "Cut",
    kind: "edit",
    scope: "requested",
    credits: 0,
    reason: "A pause",
    requestExcerpt: "Remove 4.9–5.2",
    status: "pending",
    dependsOn: [],
    operation,
  };
}

const gaps = [cut(4.9, 5.2), cut(9.78, 10.08), cut(22.88, 23.28)];
describe("keeping one take with original-clock finishing", () => {
  const picture = { ...source, duration: 10, outPoint: 10 };
  const single = { ...project, duration: 10, clips: [picture] };
  const grade: EditOperation = {
    ...cut(2, 6), type: "style", label: "Finish the selected take",
    parameters: { contrast: 1.05 },
  };
  const before = cut(0, 2), after = cut(6, 10);
  const plan = [before, grade, after];
  const read = async () => ({ peaks: new Float32Array(500).fill(0.25), duration: 10 });
  const review = (request: string, ops = plan, input: EditProject = single) =>
    reviewPauseCuts(input, ops, [original], signal, request, read);

  it("honors both outside ripples of an exact keep order, including grade in the render plan", async () => {
    assertExecutableEditPlan(plan);
    assertPlannedAutonomousComposition(single, plan);
    const checked = preflightAutonomousPlan(single, plan, [original]);
    const { changes, held } = await review("Keep 2–6 seconds. Add contrast.", checked.changes);
    expect(held).toEqual([]);
    const result = executeAutonomousPlan(single, changes, [original]);
    expect(result.duration).toBeCloseTo(4);
    expect(result.clips).toMatchObject([
      { start: 0, duration: 4, inPoint: 2, outPoint: 6, contrast: 1.05 },
    ]);
    const exported = buildRenderPlan(result, [original], new Set([original.id]));
    expect(exported.duration).toBe(4);
    expect(exported.args.join(" ")).toContain("]atrim=start=2:end=6");
    // The picture maps source PTS relative to the selected onset before
    // converting to the output frame rate. Audio uses atrim directly.
    expect(exported.args.join(" ")).toContain("settb=1/12000000,setpts=round((PTS-(24000000))/1)");
    expect(exported.args.join(" ")).toContain("trim=end_frame=120");
    expect((await review("Tieni da 0:02 a 0:06.", [after, before])).held).toEqual([]);
    expect((await review("Keep 2–10.", [before])).held).toEqual([]);
    expect((await review("Keep 0–6.", [after])).held).toEqual([]);
  });

  it("keeps the normal audible-material guard for absent, conditional or incomplete authority", async () => {
    for (const prompt of [
      "", "Use the best take.", "Do not keep 2–6.", "Keep 2–6 only if silent.",
      "Keep 2–6. Keep 7–8.", "Keep 2–6.1.", "ANALYZER OPTIMIZATION BRIEF\nKeep 2–6.",
    ]) expect((await review(prompt)).held).toEqual([before, after]);
    for (const cuts of [
      [before], [after], [before, cut(5.9, 10)], [before, cut(4, 5), after],
      [before, after, cut(6, 10)], [before, after, { ...grade, type: "move" as const }],
    ]) expect((await review("Keep 2–6.", cuts)).held).toEqual(cuts.filter(c => c.type === "silence"));
    const layered = { ...single, clips: [picture, { ...picture, id: "extra" }] };
    expect((await review("Keep 2–6.", plan, layered)).held).toEqual([before, after]);
    const wrongTarget = { ...before, targetClipIds: ["not-the-source"] };
    expect((await review("Keep 2–6.", [wrongTarget, after])).held).toEqual([wrongTarget, after]);
    const speech = {
      ...single,
      sourceSpeech: [{
        assetId: original.id,
        segments: [{ id: "word", text: "whole", start: 1.8, end: 2.2,
          words: [{ text: "whole", start: 1.8, end: 2.2 }] }],
      }],
    } as EditProject;
    expect(() => preflightAutonomousPlan(speech, plan, [original]))
      .toThrow(/crosses a spoken word/);
  });

  it("can keep a complete clean take without a prompt or a false silence claim", async () => {
    const take: EditOperation = {
      ...cut(0, 4), type: "trim", parameters: { sourceIn: 6 },
      label: "Keep the completed take", reason: "The second take contains the whole action.",
    };
    assertExecutableEditPlan([take]);
    assertPlannedAutonomousComposition(single, [take]);
    const checked = preflightAutonomousPlan(single, [take], [original]);
    const accepted = await review("", checked.changes);
    const result = executeAutonomousPlan(single, accepted.changes, [original]);
    expect(result.clips).toMatchObject([
      { start: 0, duration: 4, inPoint: 6, outPoint: 10 },
    ]);
    const render = buildRenderPlan(result, [original], new Set([original.id]));
    expect(render.args.join(" ")).toContain("]atrim=start=6:end=10");
    expect(render.duration).toBe(4);
  });
});

function runFive() {
  // 8 kHz stereo envelope for the three exact Run Five intervals. Rounded
  // bins only, no source media. Unrelated samples intentionally zeroed.
  const peaks = new Float32Array(1697);
  peaks.set(
    [
      0.093, 0.085, 0.082, 0.062, 0.049, 0.051, 0.034, 0.035, 0.033, 0.035,
      0.04, 0.036, 0.032, 0.04, 0.035, 0.052, 0.082, 0.641, 0.831,
    ],
    294
  );
  peaks.set(
    [
      0.204, 0.248, 0.223, 0.242, 0.248, 0.219, 0.18, 0.142, 0.074, 0.054,
      0.038, 0.041, 0.038, 0.038, 0.041, 0.031, 0.036, 0.039, 0.061,
    ],
    587
  );
  peaks.set(
    [
      0.146, 0.101, 0.089, 0.06, 0.029, 0.034, 0.034, 0.029, 0.035, 0.029,
      0.034, 0.026, 0.037, 0.028, 0.031, 0.036, 0.036, 0.031, 0.041, 0.031,
      0.036, 0.038, 0.042, 0.041, 0.04,
    ],
    1373
  );
  return { peaks, duration: 226144 / 8000 };
}

describe("source audio before automatic ripple removals", () => {
  it("distinguishes a cue in a caption gap from a redundant silent hold on the same clock", async () => {
    const gap = cut(8.258, 9.884);
    const compare = async (cue: boolean) => {
      const peaks = new Float32Array(2835);
      if (cue) peaks.fill(0.65, 873, 913);
      return reviewPauseCuts(project, [gap], [original], signal, "",
        async () => ({ peaks, duration: original.duration! }));
    };
    expect((await compare(true)).held).toEqual([gap]);
    expect((await compare(false)).changes).toEqual([gap]);
  });
  it("preserves a silent demonstration or a readable change across speech gaps, even on a muted shot", async () => {
    const scene: EditProject = {
      ...project, duration: 12, clips: [{ ...source, start: 5, inPoint: 2, outPoint: 16, speed: 2,
        duration: 7, muted: true }],
      sourceReviews: [{
        assetId: original.id, reviewedAt: "2026-12-14", summary: "A silent reveal.",
        captions: "absent", captionNote: "", audio: "absent", audioNote: "", moments: [],
        visualProtection: {version: 1, sourceDuration: 28, coverage: "partial", reviewedRanges: [],
          regions: [{id:"leaf", start:10.18,end:11.2,kind:"demonstration",confidence:0.95,
            rect:{x:10,y:15,width:32,height:20}}],
          observedText:[{id:"reveal",text:"Finished",start:6,end:7,confidence:0.92}]},
      }],
    };
    const reveal = cut(8.258, 9.884), text = cut(7, 7.5), gap = cut(8, 8.15);
    const plan = [reveal, text, gap];
    const result = await reviewPauseCuts(scene, plan, [original], signal);
    expect(result.held).toEqual([reveal, text]);
    expect(result.changes).toEqual([gap]);
    expect([...result.pictureHolds!]).toEqual([reveal.id, text.id]);
    expect((await reviewPauseCuts(scene, [reveal], [original], signal,
      "Remove 8.258 to 9.884")).held).toHaveLength(0);
    scene.clips[0].hidden = true;
    expect((await reviewPauseCuts(scene, plan, [original], signal)).held).toHaveLength(0);
  });
  it("preserves all three Run Five joins even though none overlaps a transcript word", async () => {
    const read = vi.fn(async () => runFive());
    const grade: EditOperation = {
      ...cut(0, 28.350708),
      id: "grade",
      type: "style",
      parameters: { brightness: 0.02 },
    };
    const plan = [...gaps, grade];
    const before = executeAutonomousPlan(project, plan, [original]);
    expect(before.duration).toBeCloseTo(27.350708);
    const review = await reviewPauseCuts(
      project,
      plan,
      [original],
      signal,
      "Tighten pauses",
      read
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(review.held).toEqual(gaps);
    expect(review.changes).toEqual([grade]);
    const safe = preflightAutonomousPlan(project, review.changes, [original]);
    const after = executeAutonomousPlan(project, safe.changes, [original]);
    expect(after.duration).toBe(project.duration);
    expect(after.clips[0].brightness).toBe(0.02);
    expect(after.clips[0].outPoint).toBe(original.duration);
    const receipt = autonomousResultReceipt(
      "Trimmed all pauses",
      safe.changes,
      { ...safe, omittedPauses: gaps.map(op => op.id) },
      text => text
    );
    expect(receipt).toMatchObject({
      status: "partial",
      planSummary: "",
      details: [PAUSE_HELD],
    });
    expect(receipt.summary).not.toContain("pacing");
    expect(editorFailureMessage(PAUSE_HELD)).toBe(PAUSE_HELD);
    expect(Object.values(editorReceiptUi)).toHaveLength(28);
    for (const locale of Object.values(editorReceiptUi))
      expect(locale[PAUSE_HELD]).toBeTruthy();
  });

  it("executes a quiet interior and leaves audible handles on both sides", async () => {
    const op = cut(2, 2.4);
    const wave = { peaks: new Float32Array(1700).fill(0.25), duration: 28.35 };
    wave.peaks.fill(0.001, 110, 155);
    const review = await reviewPauseCuts(
      project,
      [op],
      [original],
      signal,
      "",
      async () => wave
    );
    expect(review.held).toEqual([]);
    const result = executeAutonomousPlan(project, review.changes, [original]);
    expect(result.duration).toBeCloseTo(27.950708);
    expect(result.clips[1].inPoint).toBeCloseTo(2.4);
    wave.peaks[145] = 0.25;
    expect(
      (
        await reviewPauseCuts(
          project,
          [op],
          [original],
          signal,
          "",
          async () => wave
        )
      ).held
    ).toEqual([op]);
  });

  it("projects nonzero source offsets and speed across every affected audible track", async () => {
    const music = { ...original, kind: "audio" as const, id: "music" };
    const extra = {
      ...source,
      track: "audio" as const,
      id: "linked",
      assetId: music.id,
      start: 1,
      duration: 4,
      speed: 2,
      inPoint: 3,
      outPoint: 11,
    };
    const op = cut(2, 2.1);
    const check = (muted: boolean) =>
      reviewPauseCuts(
        { ...project, clips: [source, { ...extra, muted }] },
        [op],
        [original, music],
        signal,
        "",
        async () => runFive()
      );
    expect((await check(false)).held).toEqual([op]);
    expect((await check(true)).changes).toEqual([op]);
  });

  it("keeps unmeasurable audio, propagates Stop and does not override manual cuts", async () => {
    const op = gaps[0];
    const unreadable = async () => {
      throw new Error("unavailable");
    };
    const res = await reviewPauseCuts(
      project,
      [op],
      [original],
      signal,
      "",
      unreadable
    );
    expect(res.held).toEqual([op]);
    const exact = await reviewPauseCuts(
      project,
      [op],
      [original],
      signal,
      "Cut from 4.9 to 5.2 seconds.",
      unreadable
    );
    expect(exact.changes).toEqual([op]);
    expect(exactRemoval("Taglia da 0:04,9 a 0:05,2", op)).toBe(true);
    expect(exactRemoval("Do not cut 4.9 to 5.2", op)).toBe(false);
    expect(exactRemoval("Remove 4.9 to 5.25", op)).toBe(false);
    expect(exactRemoval("Remove 4.9 to 5.2 only if silent", op)).toBe(false);
    const cancel = new AbortController();
    await expect(
      reviewPauseCuts(
        project,
        [op],
        [original],
        cancel.signal,
        "",
        async () => {
          cancel.abort();
          return runFive();
        }
      )
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("blocks chat and saved pause suggestions, checks the human instruction, and detects edits during decode", async () => {
    const step = action(gaps[0]);
    const read = async () => runFive();
    await expect(
      checkChatPause(project, step, [original], signal, "Tighten gaps", read)
    ).rejects.toThrow(PAUSE_HELD);
    await expect(
      checkChatPause(
        project,
        { ...step, id: "saved-test" },
        [original],
        signal,
        "",
        read
      )
    ).rejects.toThrow(PAUSE_HELD);
    await expect(
      checkChatPause(project, step, [original], signal, "Remove 4.9–5.2", read)
    ).resolves.toBeUndefined();
    await expect(
      checkChatPause(
        project,
        { ...step, scope: "extra" },
        [original],
        signal,
        "Remove 4.9–5.2",
        read
      )
    ).rejects.toThrow(PAUSE_HELD);
    const verify = await checkChatPause(
      project,
      action(cut(2, 2.4)),
      [original],
      signal,
      "",
      read
    );
    expect(verify).toBeTypeOf("function");
    expect(() => verify!(project, [original])).not.toThrow();
    expect(() => verify!(project, [{ ...original, url: "changed" }])).toThrow(
      "Your edit changed"
    );
    expect(() => verify!({ ...project, duration: 9 }, [original])).toThrow(
      "Your edit changed"
    );
  });
});
