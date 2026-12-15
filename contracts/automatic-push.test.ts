import { encodeReferenceBrief } from "./reference-brief";
import { describe, expect, it } from "vitest";
import { settleAutomaticPush } from "./automatic-push";
import { AI_COMPLIANCE_POLICY_VERSION, AI_PROVENANCE_SCHEME } from "./compliance";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import { rippleRemove } from "./edit-timeline";
import { normalizeVisual, visualFrame } from "./clip-visual";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "./autonomous-execution";
import { assertExecutableEditPlan } from "./edit-planning-context";
import { assertPlannedAutonomousComposition } from "./autonomous-operation-order";
import { compileDeclaredScaleMotion } from "./edit-effect-evidence";
import { editPlanQualityAssets } from "./edit-plan-quality";
import { visualRenderFilter } from "../src/lib/visual-rendering";
import type { Asset, EditOperation, EditProject } from "./workspace";

const duration = 28.351;
const project = {
  id: "p",
  duration,
  aspectRatio: "9:16",
  frameRate: 30,
  playhead: 0,
  clips: [
    {
      id: "camera",
      track: "video",
      assetId: "take",
      start: 0,
      inPoint: 0,
      duration,
      outPoint: duration,
      volume: 1,
      locked: false,
      label: "Presenter",
    },
  ],
  transcript: [],
  proposedChanges: [],
  revisions: [],
  qualitySignals: [],
} as unknown as EditProject;
const assets = [
  {
    id: "take",
    name: "Footage",
    kind: "video",
    width: 720,
    height: 1280,
    duration,
    status: "ready",
  },
] as Asset[];
const push = compileDeclaredScaleMotion(
  {
    type: "style",
    id: "hook",
    start: 0,
    end: 4.3,
    label: "Gentle push-in",
    reason: "Emphasize the opening words",
    targetClipIds: ["camera"],
    intensity: "light",
    confidence: 0.9,
    status: "proposed",
    parameters: { scaleMove: { from: 1, to: 1.05 } },
  },
  project.clips
);
const grade: EditOperation = {
  ...push,
  id: "color",
  label: "Full grade",
  end: duration,
  parameters: { contrast: 1.02 },
};
// Recreate the two unsigned proposals from the same 28.245 s portrait.
// The accepted timeline and its provenance must never be rewritten.
const portrait = {
  ...project,
  duration: 28.245,
  clips: [{ ...project.clips[0], duration: 28.245, outPoint: 28.245 }],
};
const portraitGrade: EditOperation = {
  ...grade,
  end: portrait.duration,
  parameters: { brightness: 0.025, contrast: 1.04, saturation: 1.03 },
};
const holds: EditOperation[] = [
  { id: "hook", label: "Settling push-in on the hook", start: 0, end: 4.5 },
  {
    id: "payoff",
    label: "Settling push-in on the payoff balloon",
    start: 17,
    end: 21,
  },
].map(range => ({
  ...push,
  ...range,
  confidence: 0.6,
  parameters: {
    scaleMove: { from: 1, to: 1.05 },
    visual: {
      keyframes: [
        {
          at: 0,
          scale: 1,
          x: 0,
          y: 0,
          rotation: 0,
          opacity: 1,
          easing: "ease-out",
        },
        {
          at: 0.25,
          scale: 1.05,
          x: 0,
          y: 0,
          rotation: 0,
          opacity: 1,
          easing: "hold",
        },
        {
          at: 1,
          scale: 1.05,
          x: 0,
          y: 0,
          rotation: 0,
          opacity: 1,
          easing: "hold",
        },
      ],
    },
  },
}));
const run = (ops: EditOperation[], source = project) => {
  assertExecutableEditPlan(ops);
  assertPlannedAutonomousComposition(source, ops);
  const review = preflightAutonomousPlan(source, ops, assets, undefined, {
    request: "",
  });
  expect(review.omitted).toEqual([]);
  return executeAutonomousPlan(source, review.changes, assets).clips.sort(
    (a, b) => a.start - b.start
  );
};

describe("automatic motion across a proposed pause cut", () => {
  // Unsigned recreation of a sampled two-card plan after a repeated take was removed.
  const length = 13.000333, join = 7.606;
  const video: EditProject = {
    ...project, duration: length, aspectRatio: "16:9",
    clips: [
      { ...project.clips[0], duration: join, outPoint: join },
      { ...project.clips[0], id: "follow", start: join, duration: length - join,
        inPoint: 10.439, outPoint: 15.833333 },
    ],
  };
  const pause: EditOperation = {
    ...grade, type: "silence", id: "gap", start: 3.05, end: 4.75,
    label: "Tighten dead hold after the hook", parameters: undefined,
  };
  const opening: EditOperation = {
    ...push, label: "Slow push and grade on first card", end: join,
    parameters: { ...push.parameters, brightness: 0.01, contrast: 1.05, saturation: 1.04 },
  };
  const next: EditOperation = {
    ...opening, id: "close", targetClipIds: ["follow"], start: join, end: length,
    label: "Continuing push, grade and closing fade",
    parameters: {
      ...opening.parameters, scaleMove: { from: 1.05, to: 1.1 },
      visual: {
        keyframes: [1.05, 1.1].map((scale, at) =>
          ({ scale, at, x: 0, y: 0, rotation: 0, opacity: 1, easing: "linear" as const })),
        exit: { kind: "dissolve", duration: 0.6 },
      },
    },
  };
  it("uses the retained clock through preflight and execution without changing sound, grade or tail", () => {
    const ops: EditOperation[] = [
      pause, opening, next,
      { ...grade, type: "sound", id: "bed", label: "Quiet lo-fi bed", end: length,
        targetClipIds: ["camera", "follow"],
        parameters: { volume: 0.1, fadeIn: 0.5, fadeOut: 0.75, assetId: "catalog:chill-lofi" } },
      { ...grade, type: "sound", id: "cue", label: "Soft step cue at second instruction",
        start: 5.022187, end: 5.284477,
        parameters: { sourceIn: 0, volume: 0.1, assetId: "catalog:zen-check" } },
    ];
    const media = editPlanQualityAssets([{ ...assets[0], width: 640, height: 360, duration: 15.833333 }], []);
    const replay = (plan: EditOperation[]) => {
      assertExecutableEditPlan(plan);
      assertPlannedAutonomousComposition(video, plan);
      const review = preflightAutonomousPlan(video, plan, media, undefined, { request: "" }, [], true);
      expect(review.omitted).toEqual([]);
      expect(review.omittedSounds ?? []).toEqual([]);
      expect(review.changes.map(op => op.id)).toEqual(ops.map(op => op.id));
      return executeAutonomousPlan(video, review.changes, media);
    };
    const original = JSON.stringify(ops);
    const before = replay(ops);
    const result = settleAutomaticPush(video, ops, "")!;
    expect(result).toBeDefined();
    expect(JSON.stringify(ops)).toBe(original);
    expect(result.filter((op, i) => op !== ops[i]).map(op => op.id)).toEqual([opening.id]);
    expect(settleAutomaticPush(video, result, "")).toBeUndefined();
    const after = replay(JSON.parse(JSON.stringify(result)));
    const videos = (p: EditProject) => p.clips.filter(c => c.track === "video")
      .sort((a, b) => a.start - b.start);
    const step = ([a, b]: EditProject["clips"]) => visualFrame(b, 92 / 30).scale - visualFrame(a, 91 / 30).scale;
    const retained = join - pause.end + pause.start;
    const [a, b, tail] = videos(after);
    expect(step(videos(before))).toBeGreaterThan(0.01);
    expect(step(videos(after))).toBeCloseTo(0.05 / (30 * retained), 7);
    expect(visualFrame(a, pause.start).scale).toBeCloseTo(visualFrame(b, pause.start).scale, 9);
    expect(visualFrame(b, retained).scale).toBeCloseTo(visualFrame(tail, retained).scale, 9);
    expect(visualFrame(tail, retained).scale).toBe(1.05);
    expect(after.duration).toBeCloseTo(11.300333);
    expect(after.clips.filter(c => ![a.id, b.id].includes(c.id)))
      .toEqual(before.clips.filter(c => ![a.id, b.id].includes(c.id)));
    expect(a).toMatchObject({ brightness: 0.01, contrast: 1.05, saturation: 1.04 });
    expect(b).toMatchObject({ brightness: 0.01, contrast: 1.05, saturation: 1.04 });
    expect(visualRenderFilter(b, { width: 1280, height: 720 })).toContain("eval=frame");
  });

  it("handles unordered gaps and holds during a withheld pause on the original clock", () => {
    const motion = { ...push, end: duration };
    const late = { ...pause, id: "late", start: 17, end: 19 };
    const result = settleAutomaticPush(project, [late, motion, pause], "fai tu")!;
    expect(result[0]).toBe(late);
    expect(result[2]).toBe(pause);
    const [first, middle, last] = run(result);
    for (const [a, b] of [[first, middle], [middle, last]])
      expect(visualFrame(a, b.start).scale).toBeCloseTo(visualFrame(b, b.start).scale, 9);
    const [uncut] = run([result[1]]);
    for (const cut of [late, pause])
      expect(visualFrame(uncut, cut.start).scale).toBeCloseTo(visualFrame(uncut, cut.end).scale, 9);
    expect(visualFrame(uncut, duration).scale).toBe(1.05);
  });

  it("never retimes a directed, authored, locked, overlapping or ambiguous move", () => {
    const ops = [pause, opening, next];
    for (const request of ["Keep the jump zoom", "Solo colore", "Zoom from 1 to 1.05"])
      expect(settleAutomaticPush(video, ops, request)).toBeUndefined();
    const [a, b] = video.clips;
    for (const change of [
      { locked: true }, { linkId: "linked" }, { groupId: "group" }, { speed: 0.5 },
      { visual: normalizeVisual(push.parameters?.visual) }, { visualStart: 0 },
    ])
      expect(settleAutomaticPush({ ...video, clips: [{ ...a, ...change }, b] }, ops, "")).toBeUndefined();
    expect(settleAutomaticPush({ ...video, clips: [...video.clips, { ...a, id: "extra" }] }, ops, "")).toBeUndefined();
    for (const blocked of [
      { ...pause, status: "accepted" as const }, { ...opening, provenance: {} as never },
      { ...pause, targetClipIds: ["follow"] }, { ...pause, end: join },
      { ...pause, start: 0.01 }, { ...pause, start: 1, end: 6 },
      { ...opening, label: "Punch in" }, { ...opening, label: "Hold this camera position" },
      { ...holds[0], id: opening.id, end: join },
    ]) {
      const plan = ops.map(op => op.id === blocked.id ? blocked : op);
      expect(settleAutomaticPush(video, plan, "")).toBeUndefined();
    }
    expect(settleAutomaticPush(video, [...ops, { ...pause, id: "overlap" }], "")).toBeUndefined();
  });
});

describe("matching pushes on either side of a removed take", () => {
  const phrase = (start: number) => ({
    id: String(start), text: "Turn the handle all the way.", start, end: start + 1.8,
    words: "Turn the handle all the way.".split(" ").map((text, i) => ({
      text, start: start + i * .3, end: start + (i + 1) * .3,
    })),
  });
  const source: EditProject = {
    ...project, duration: 16,
    clips: [{ ...project.clips[0], duration: 16, outPoint: 16 }],
    sourceSpeech: [{
      assetId: "take",
      segments: [
        { id: "intro", text: "How do you open it?", start: .1, end: 2 },
        phrase(4), phrase(6.6),
        { id: "tip", text: "Then pull it towards you.", start: 9.6, end: 12 },
      ],
      provenance: {
        recordId: "words", model: LOCAL_SPEECH_MODEL.id, provider: "Local browser",
        operation: "transcription", origin: "ai-assisted", generatedAt: "2026-01-02T00:00:00Z",
        policyVersion: AI_COMPLIANCE_POLICY_VERSION,
        marking: { scheme: AI_PROVENANCE_SCHEME, method: "signed-record+sha256-fingerprint", status: "verified" },
      },
    }],
  };
  const cut = rippleRemove(source, 6.2, 8.8);
  const pause: EditOperation = {
    ...grade, type: "silence", id: "gap", start: 2.5, end: 3.5,
    label: "Tighten pause", parameters: undefined,
  };
  const moves = cut.clips.map((clip, i): EditOperation => ({
    ...push, id: "move" + i, targetClipIds: [clip.id], start: clip.start,
    end: clip.start + clip.duration, parameters: {
      ...push.parameters, contrast: 1.03, visual: { ...push.parameters?.visual,
        ...(i ? { exit: { kind: "dissolve", duration: .6 } }
              : { entrance: { kind: "dissolve", duration: .3 } }),
      },
    },
  }));
  const [a, b] = moves;
  it("uses a single retained clock and preserves both outer dissolves through execution", () => {
    const ops = [pause, b, a];
    const original = JSON.stringify(ops);
    const [oldLeft, oldMiddle, oldRight] = run(ops, cut);
    expect(visualFrame(oldMiddle, 5.2).scale).toBeCloseTo(1.05);
    expect(visualFrame(oldRight, 5.2).scale).toBeCloseTo(1);
    const fixed = settleAutomaticPush(cut, ops, "")!;
    expect(fixed[0]).toBe(pause);
    expect(JSON.stringify(ops)).toEqual(original);
    expect(settleAutomaticPush(cut, fixed, "")).toBeUndefined();
    const [left, middle, right] = run(JSON.parse(JSON.stringify(fixed)), cut);
    for (const [clip, old] of [[left, oldLeft], [middle, oldMiddle], [right, oldRight]]) {
      expect({ ...clip, visual: undefined }).toEqual({ ...old, visual: undefined });
      expect(clip.visual?.entrance).toEqual(old.visual?.entrance);
      expect(clip.visual?.exit).toEqual(old.visual?.exit);
      for (let t = clip.start; t < clip.start + clip.duration; t += 1 / 30) {
        const pose = visualFrame(clip, t);
        expect(pose.scale).toBeCloseTo(1 + .05 * t / (cut.duration - 1), 8);
        expect(pose.opacity).toBe(visualFrame(old, t).opacity);
      }
    }
    expect(visualFrame(right, cut.duration - 1).scale).toBeCloseTo(1.05);
    const noPause = settleAutomaticPush(cut, [a, b], "fai tu")!;
    expect(noPause[0].parameters?.scaleMove?.to).toBeCloseTo(1 + .05 * 6.2 / cut.duration);
    expect(noPause[1].parameters?.scaleMove?.from).toBe(noPause[0].parameters?.scaleMove?.to);
  });

  it("keeps the original join for an unrelated cut, directed reset, protected motion or uncertain speech", () => {
    const [first, second] = cut.clips;
    const speech = cut.sourceSpeech![0];
    for (const variant of [
      { ...cut, sourceSpeech: [] }, { ...cut, sourceSpeech: [speech, speech] },
      { ...cut, sourceSpeech: [{ ...speech, segments: speech.segments.map((s, i) =>
        i === 2 ? { ...s, text: "Do not turn the handle." } : s) }] },
      { ...cut, clips: [first, { ...second, assetId: "another" }] },
      { ...cut, clips: [first, { ...second, locked: true }] },
      { ...cut, clips: [first, { ...second, visualStart: 1 }] },
      { ...cut, clips: [first, { ...second, visual: normalizeVisual() }] },
    ]) expect(settleAutomaticPush(variant, [a, b], "")).toBeUndefined();
    expect(settleAutomaticPush(cut, [a, b], "Restart the zoom")).toBeUndefined();
    for (const patch of [
      { label: "Jump zoom" }, { reason: "Reset at the change" }, { provenance: speech.provenance },
      { reviewedAt: "2026-01-02T00:00:00Z" }, { status: "accepted" as const },
      { parameters: { ...b.parameters, scaleMove: { from: 1, to: 1.1 } } },
      { parameters: { ...b.parameters, visual: { ...b.parameters?.visual,
        entrance: { kind: "dissolve" as const, duration: .3 } } } },
    ]) expect(settleAutomaticPush(cut, [a, { ...b, ...patch }], "")).toBeUndefined();
    for (const entrance of [
      { kind: "zoom" as const, duration: .3 },
      { kind: "dissolve" as const, duration: 2.6 },
      { kind: "dissolve" as const, duration: .3, at: 1 },
    ]) expect(settleAutomaticPush(cut, [pause, b, { ...a, parameters: {
      ...a.parameters, visual: { ...a.parameters?.visual, entrance },
    } }], "")).toBeUndefined();
  });
});

describe("automatic emphasis within a continuous shot", () => {
  it("settles the opening before a separate closing hold and a trailing ripple", () => {
    const length = 15.833333;
    const video = {
      ...project, duration: length, aspectRatio: "16:9" as const,
      clips: [{ ...project.clips[0], duration: length, outPoint: length }],
    };
    const opening: EditOperation = {
      ...push, label: "Push-in on opening card", end: 3.28,
      parameters: {
        scaleMove: { from: 1, to: 1.05 },
        visual: { scale: 1, keyframes: [1, 1.05].map((scale, at) => ({
          x: 0, y: 0, rotation: 0, scale, at, opacity: 1, easing: "ease-in-out" as const,
        })) },
      },
    };
    const close = {
      ...opening, id: "closer", label: "Push-in on closing card hold", start: 11.06, end: 15.26,
    };
    const tail: EditOperation = {
      ...grade, id: "tail", type: "silence", start: 15.26, end: length,
      label: "Trim trailing dead air after final word", parameters: undefined,
    };
    const mix: EditOperation = {
      ...grade, id: "mix", type: "sound", start: 0, end: tail.start,
      targetClipIds: [], label: "Quiet lofi bed under tutorial",
      parameters: { volume: 0.12, fadeIn: 0.25, fadeOut: 0.75, assetId: "catalog:chill-lofi" },
    };
    const color = { ...grade, end: length,
      parameters: { brightness: 0.02, contrast: 1.04, saturation: 1.03 } };
    const ops = [tail, color, opening, close, mix];
    const original = JSON.stringify(ops);
    const media = editPlanQualityAssets(assets, []);
    const replay = (plan: EditOperation[]) => {
      assertExecutableEditPlan(plan);
      assertPlannedAutonomousComposition(video, plan);
      const checked = preflightAutonomousPlan(video, plan, media, undefined, { request: "" }, [], true);
      expect(checked.omitted).toEqual([]);
      expect(checked.omittedSounds ?? []).toEqual([]);
      expect(checked.changes.map(op => op.id)).toEqual(ops.map(op => op.id));
      return executeAutonomousPlan(video, checked.changes, media);
    };
    const before = replay(ops);
    const result = settleAutomaticPush(video, ops, "")!;
    expect(result).toBeDefined();
    expect(JSON.stringify(ops)).toEqual(original);
    expect(result.filter((op, i) => op !== ops[i]).map(op => op.id)).toEqual([opening.id]);
    expect(settleAutomaticPush(video, result, "")).toBeUndefined();
    const after = replay(JSON.parse(JSON.stringify(result)));
    expect(after.duration).toBeCloseTo(15.26);
    const pictures = (p: EditProject) => p.clips.filter(c => c.track === "video")
      .sort((a, b) => a.start - b.start);
    const [first, middle, last] = pictures(after);
    expect(visualFrame(pictures(before)[0], 98 / 30).scale).toBeGreaterThan(1.049);
    expect(visualFrame(first, 98 / 30).scale).toBeCloseTo(1, 4);
    expect(visualFrame(first, 3.28).scale).toBe(visualFrame(middle, 3.28).scale);
    expect(visualFrame(last, 15.25).scale).toBeGreaterThan(1.049);
    expect(after.clips.filter(c => c.id !== first.id))
      .toEqual(before.clips.filter(c => c.id !== first.id));
    for (const blocked of [
      { ...tail, start: 3.28 }, { ...tail, end: length - 0.01 },
      { ...tail, provenance: {} as never }, { ...tail, status: "accepted" as const },
      { ...close, provenance: {} as never }, { ...close, status: "accepted" as const },
      { ...close, start: 3.29 }, { ...close, end: 15.27 },
      { ...close, label: "Snap zoom" },
    ]) {
      const copy = ops.map(op => op.id === blocked.id ? blocked : op);
      expect(settleAutomaticPush(video, copy, "")).toBeUndefined();
    }
    expect(settleAutomaticPush(video, ops, "hold all pushes")).toBeUndefined();
  });

  it("keeps a full frame between an automatic move and any ripple", () => {
    const motion = { ...push, start: 2, end: 6 };
    const cut = (start: number, end: number): EditOperation =>
      ({ ...grade, id: "cut", type: "silence", parameters: undefined, start, end });
    for (const op of [cut(1, 2), cut(1, 1.99), cut(2, 4), cut(5, 6), cut(6, 8), cut(6.01, 8)])
      expect(settleAutomaticPush(project, [motion, op], "")).toBeUndefined();
    for (const op of [cut(0.5, 1), cut(7, 8), cut(9, duration)]) {
      const result = settleAutomaticPush(project, [motion, op], "")!;
      expect(result?.[1]).toBe(op);
      const clip = run(result).find(c => c.inPoint === motion.start)!;
      expect(clip.start).toBe(motion.start - (op.end < motion.start ? op.end - op.start : 0));
      expect(visualFrame(clip, clip.start + clip.duration).scale).toBe(1);
    }
    const early = cut(0.5, 1);
    const late = { ...cut(7, 8), id: "later" };
    const plateau = { ...holds[0], start: 2, end: 6 };
    const settled = settleAutomaticPush(project, [early, plateau, late], "")!;
    const [opening, selected] = run(settled).filter(c => c.inPoint >= 1);
    expect(opening.outPoint).toBe(2);
    expect(selected).toMatchObject({ start: 1.5, inPoint: 2, duration: 4, outPoint: 6 });
    expect(visualFrame(selected, 3.5).scale).toBe(1.05);
    expect(visualFrame(selected, 5.5 - 1 / 30).scale).toBeCloseTo(1, 8);
  });

  it("settles both separated portrait pushes without changing their rise, plateau, grade or source clock", () => {
    const original = [portraitGrade, ...holds];
    const snapshot = JSON.stringify(original);
    const before = run(original, portrait);
    const settled = settleAutomaticPush(portrait, original, "")!;
    expect(JSON.stringify(original)).toBe(snapshot);
    expect(settled.map(o => o.id)).toEqual(original.map(o => o.id));
    expect(settled[0]).toBe(portraitGrade);
    expect(settleAutomaticPush(portrait, settled, "")).toBeUndefined();
    const after = run(JSON.parse(JSON.stringify(settled)), portrait);
    expect(after.map(c => [c.start, c.inPoint, c.outPoint])).toEqual([
      [0, 0, 4.5],
      [4.5, 4.5, 17],
      [17, 17, 21],
      [21, 21, 28.245],
    ]);
    for (const clip of after)
      expect(clip).toMatchObject(portraitGrade.parameters!);
    for (const [i, op] of holds.entries()) {
      const { start, end } = op;
      const clip = after[i * 2],
        tail = after[i * 2 + 1];
      const repaired = settled[i + 1];
      expect(repaired).toMatchObject({
        start,
        end,
        targetClipIds: op.targetClipIds,
      });
      expect(repaired.parameters?.scaleMove).toBeUndefined();
      const keys = repaired.parameters!.visual!.keyframes!;
      expect(keys).toHaveLength(4);
      expect(keys.slice(0, 2)).toEqual(
        op.parameters!.visual!.keyframes!.slice(0, 2)
      );
      expect(keys[2].easing).toBe("ease-in-out");
      expect(keys[3].at).toBeLessThan(1);
      expect(visualFrame(before[i * 2], end - 1 / 30).scale).toBe(1.05);
      for (const fraction of [0, 0.125, 0.25, 0.5, 0.65]) {
        const time = start + (end - start) * fraction;
        expect(visualFrame(clip, time).scale).toBe(
          visualFrame(before[i * 2], time).scale
        );
      }
      const mid = visualFrame(clip, end - 0.6).scale;
      expect(mid).toBeGreaterThan(1);
      expect(mid).toBeLessThan(1.05);
      expect(visualFrame(clip, end - 1 / 30).scale).toBeCloseTo(1, 8);
      expect(visualFrame(clip, end).scale).toBe(visualFrame(tail, end).scale);
      expect(visualRenderFilter(clip, { width: 720, height: 1280 })).toContain(
        "eval=frame"
      );
    }
  });

  it("does not settle touching or overlapping moves, authored edits or incompatible compositions", () => {
    const [a, b] = holds;
    for (const start of [3.5, 4.5, 4.51]) {
      const neighbor = { ...b, start, end: start + 4 };
      for (const ops of [
        [a, neighbor],
        [neighbor, a],
      ])
        expect(settleAutomaticPush(portrait, ops, "")).toBeUndefined();
    }
    for (const other of [
      { ...b, status: "accepted" as const },
      { ...b, provenance: {} as never },
      {
        ...b,
        parameters: {
          ...b.parameters,
          styleSource: { exampleId: "s", layerId: "l" },
        },
      },
      { ...b, parameters: { fit: "cover" as const } },
      { ...b, type: "split" as const },
      { ...b, type: "graphic" as const, start: 1, end: 2 },
    ])
      expect(settleAutomaticPush(portrait, [a, other], "")).toBeUndefined();
    for (const patch of [
      { locked: true },
      { linkId: "av" },
      { groupId: "pair" },
      { hidden: true },
      { graphic: {} as never },
    ])
      expect(
        settleAutomaticPush(
          { ...portrait, clips: [{ ...portrait.clips[0], ...patch }] },
          holds,
          ""
        )
      ).toBeUndefined();
    expect(
      settleAutomaticPush(
        { ...portrait, referenceStyleBrief: "Use the supplied example" },
        holds,
        ""
      )
    ).toBeUndefined();
    expect(settleAutomaticPush(portrait, holds, "solo colore")).toBeUndefined();
    expect(
      settleAutomaticPush(portrait, [{ ...b, end: portrait.duration }], "")
    ).toBeUndefined();
  });

  it("rejects a moving, inconsistent or too brief plateau and a conflicting declared zoom", () => {
    const op = holds[0],
      [a, b, c] = op.parameters!.visual!.keyframes!;
    for (const change of [
      { x: 2 },
      { y: -3 },
      { rotation: 2 },
      { opacity: 0.9 },
      { scale: 1.04 },
      { at: 0.98 },
      { at: 0 },
      { easing: "linear" as const },
    ]) {
      const visual = { keyframes: [a, { ...b, ...change }, c] };
      expect(
        settleAutomaticPush(portrait, [{ ...op, parameters: { visual } }], "")
      ).toBeUndefined();
    }
    const parameters = { ...op.parameters, scaleMove: { from: 1, to: 1.08 } };
    expect(
      settleAutomaticPush(portrait, [{ ...op, parameters }], "")
    ).toBeUndefined();
  });

  it("preserves the peak and original clock while easing back before untreated footage", () => {
    const original = [grade, push];
    const [before] = run(original);
    expect(visualFrame(before, 128 / 30).scale).toBeGreaterThan(1.049);
    const settled = settleAutomaticPush(project, original, "")!;
    expect(settled[0]).toBe(grade);
    expect(settled[1].id).toBe(push.id);
    expect(settled[1].parameters?.scaleMove).toBeUndefined();
    expect(push.parameters?.scaleMove).toEqual({ from: 1, to: 1.05 });
    expect(settleAutomaticPush(project, settled, "")).toBeUndefined();
    const clips = run(JSON.parse(JSON.stringify(settled)));
    expect(clips).toHaveLength(2);
    const [first, tail] = clips;
    expect(first.contrast).toBe(1.02);
    expect(tail.contrast).toBe(1.02);
    expect(first.outPoint).toBeCloseTo(4.3);
    expect(tail.inPoint).toBeCloseTo(first.outPoint);
    expect(visualFrame(first, 3.1).scale).toBeCloseTo(1.05, 6);
    expect(visualFrame(first, 4.3).scale).toBe(visualFrame(tail, 4.3).scale);
    expect(visualRenderFilter(first, { width: 720, height: 1280 })).toContain(
      "eval=frame"
    );
    for (const rate of [24, 25, 30, 50, 60]) {
      const t = (Math.ceil(rate * 4.3) - 1) / rate;
      expect(Math.abs(visualFrame(first, t).scale - 1)).toBeLessThan(0.0002);
    }
  });

  it("also handles an unnamed scale path and a later start", () => {
    const op = {
      ...push,
      start: 1,
      label: "Enfasi",
      parameters: { visual: push.parameters!.visual },
    };
    const next = settleAutomaticPush(project, [op], "fai tu")!;
    expect(next[0]).toMatchObject({ start: 1, end: 4.3 });
    const clips = run(next);
    expect(clips).toHaveLength(3);
    expect(visualFrame(clips[1], 1).scale).toBe(1);
    expect(visualFrame(clips[1], 4.3).scale).toBe(1);
  });

  it("respects directed edits, saved styles, signed moves and true cut boundaries", () => {
    for (const request of [undefined, "hold the closer framing", "solo zoom"]) {
      expect(settleAutomaticPush(project, [push], request)).toBeUndefined();
    }
    expect(
      settleAutomaticPush(
        { ...project, editStyleTemplate: {} as never },
        [push],
        ""
      )
    ).toBeUndefined();
    for (const patch of [
      { end: duration },
      { end: 0.2 },
      { label: "Snap zoom" },
      { provenance: {} as never },
      { status: "accepted" as const },
    ])
      expect(
        settleAutomaticPush(
          project,
          [{ ...push, ...patch } as EditOperation],
          ""
        )
      ).toBeUndefined();
    const cut = {
      ...project,
      clips: [{ ...project.clips[0], duration: 4.3, outPoint: 4.3 }],
    };
    expect(settleAutomaticPush(cut, [push], "")).toBeUndefined();
    expect(
      settleAutomaticPush(project, [push, { ...grade, type: "trim" }], "")
    ).toBeUndefined();
  });

  it("leaves an existing camera path, hold, pan or conflicting pose alone", () => {
    const visual = normalizeVisual(push.parameters?.visual);
    const camera = { ...project.clips[0], visual };
    expect(
      settleAutomaticPush({ ...project, clips: [camera] }, [push], "")
    ).toBeUndefined();
    const [a, b] = visual.keyframes;
    for (const keys of [
      [a, { ...b, x: 1 }],
      [{ ...a, easing: "hold" }, b],
      [a, { ...b, at: 0.7 }, b],
    ]) {
      const op = {
        ...push,
        parameters: { visual: normalizeVisual({ keyframes: keys }) },
      };
      expect(settleAutomaticPush(project, [op], "")).toBeUndefined();
    }
    expect(
      settleAutomaticPush(
        project,
        [push, { ...grade, parameters: { visual } }],
        ""
      )
    ).toBeUndefined();
  });
});

describe("active direct reference on a continuous original", () => {
  const brief = (aspects: string[] = ["Framing and color"]) =>
    encodeReferenceBrief({
      version: 1, source: { assetId: "donor", duration: 12, clock: "source" },
      selectedAspects: aspects,
    });
  const scene = { ...project, referenceStyleBrief: brief() };
  const proposal: EditOperation = {
    ...push, parameters: { ...push.parameters, visual: { ...push.parameters!.visual,
      keyframes: push.parameters!.visual!.keyframes!.map(k => ({ ...k, easing: "linear" as const })),
    } },
  };
  const gap = (start: number): EditOperation =>
    ({ ...push, type: "silence", id: "gap-" + start, parameters: undefined, start, end: start + 0.6 });

  it("distinguishes gentle opening emphasis from authored holds through a cut", () => {
    for (const reason of ["Mantieni lo zoom finale fino al taglio", "Halte den Zoom bis zum Schnitt",
      "Maintenir le cadre resserré jusqu’à la coupe", "Opening, stay close until the answer",
      "Apertura, mantén el zoom hasta el corte", "Keep close after the opening",
      "Unknown intent"]) {
      expect(settleAutomaticPush(scene, [{ ...proposal, reason }, grade], "", true), reason).toBeUndefined();
    }
    const opening = { ...proposal, label: "Gentle push-in on the opening question",
      reason: "The opening is a fully static card; a slow 1.0→1.05 push gives the question beat orientation motion without touching speech." };
    expect(settleAutomaticPush(scene, [opening, grade], "", true)?.[0].parameters?.visual?.keyframes)
      .toHaveLength(3);
  });

  it("keeps the peak, grade, two later removals and original framing at the join", () => {
    const ops = [proposal, grade, gap(5), gap(9)];
    const original = structuredClone(ops);
    expect(settleAutomaticPush(scene, ops, "")).toBeUndefined();
    const settled = settleAutomaticPush(scene, ops, "auto", true)!;
    expect(settled.slice(1)).toEqual(ops.slice(1));
    expect(settled[0].parameters?.visual?.keyframes?.map(k => k.scale)).toEqual([1, 1.05, 1]);
    expect(settled[0].parameters?.scaleMove).toBeUndefined();
    const result = run(settled, scene);
    expect(visualFrame(result[0], proposal.end - 1 / 30).scale).toBeCloseTo(1, 3);
    expect(visualFrame(result[1], proposal.end).scale).toBe(1);
    expect(ops).toEqual(original);
  });

  it("does not override a qualified request, template, unselected aspect or altered shot", () => {
    for (const other of [
      { ...scene, referenceStyleBrief: "Unknown reference" },
      { ...scene, referenceStyleBrief: brief(["Caption treatment"]) },
      { ...scene, editStyleTemplate: {} as never },
      { ...scene, clips: [{ ...scene.clips[0], speed: 2 }] },
      { ...scene, clips: [{ ...scene.clips[0], assetId: "donor" }] },
      { ...scene, clips: [{ ...scene.clips[0], locked: true }] },
      { ...scene, clips: [{ ...scene.clips[0], visual: normalizeVisual() }] },
      { ...scene, clips: [...scene.clips, { ...scene.clips[0], id: "other" }] },
    ]) expect(settleAutomaticPush(other, [proposal], "", true)).toBeUndefined();
    expect(settleAutomaticPush(scene, [proposal], "Keep the punch", true)).toBeUndefined();
    for (const change of [
      { ...proposal, status: "accepted" as const },
      { ...proposal, reason: "reset the move" },
      { ...proposal, start: 0.3 },
      { ...proposal, parameters: { ...proposal.parameters, styleSource: {} as never } },
    ]) expect(settleAutomaticPush(scene, [change], "", true)).toBeUndefined();
    expect(settleAutomaticPush(scene, [proposal, gap(2)], "", true)).toBeUndefined();
    expect(settleAutomaticPush(scene, [proposal, { ...proposal, id: "b" }], "", true)).toBeUndefined();
  });
});
