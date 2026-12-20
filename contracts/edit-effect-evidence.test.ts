import { describe, expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { assertExecutableEditPlan, buildEditPlanningContext, resolveEditPlanningReferences } from "./edit-planning-context";
import { compileDeclaredScaleMotion, ungroundedGraphicSounds } from "./edit-effect-evidence";
import { buildRenderPlan } from "../src/lib/render-plan";
import { GRAPHIC_PRESETS } from "./editor-presets";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "./autonomous-execution";
import { editPlanQualityAssets } from "./edit-plan-quality";
import { normalizeGraphic } from "./motion-graphics";
import { normalizeVisual, visualFrame } from "./clip-visual";
import {
  autonomousReceiptReview,
  autonomousResultReceipt,
} from "../src/lib/autonomous-result-receipt";

const project = {
  id: "p",
  duration: 15.935,
  aspectRatio: "16:9",
  frameRate: 30,
  playhead: 0,
  clips: [
    {
      id: "picture",
      assetId: "source",
      track: "video",
      label: "Footage",
      start: 0,
      inPoint: 0,
      outPoint: 15.935,
      duration: 15.935,
      locked: false,
      volume: 1,
    },
  ],
  transcript: [],
  proposedChanges: [],
  revisions: [],
  qualitySignals: [],
} as unknown as EditProject;
const assets = editPlanQualityAssets(
  [
    {
      id: "source",
      name: "Footage",
      kind: "video",
      width: 1920,
      height: 1080,
      duration: project.duration,
      status: "ready",
    } as Asset,
  ],
  []
);
const car: EditOperation = {
  id: "look",
  type: "style",
  label: "Warm contrast lift and slow push-in",
  reason:
    "A subtle contrast/saturation lift supports the golden street light, and a slow 1.0→1.06 push-in over the locked-off shot adds gentle forward motion that matches the cars' approach.",
  start: 0,
  end: 15.935,
  targetClipIds: ["picture"],
  status: "proposed",
  intensity: "light",
  confidence: 0.72,
  parameters: {
    brightness: 0.01,
    contrast: 1.06,
    saturation: 1.05,
    visual: normalizeVisual(),
  },
};
const mountainRows = [
  [
    "Zen check: rail entrance",
    "Matches the saved sound envelope: a quiet zen-check marks the rail's first station.",
    0.44,
    0.70229,
  ],
  [
    "Zen check: second marker",
    "Quiet cue aligned with the ellipse's arrival at the second station (~4.1s), matching the saved style's per-station check.",
    4.08,
    4.34229,
  ],
  [
    "Zen check: third marker",
    "Quiet cue aligned with the ellipse's arrival at the third station (~7.6s), matching the saved style's per-station check.",
    7.51,
    7.77229,
  ],
  [
    "Closing chime",
    "The source has no verified spoken or visual ending, so the saved style's closing accent (zen-achievement at low volume) lands just before the fade-out to resolve the piece.",
    9.85,
    10.76,
  ],
] as const;
const cues = mountainRows.map(
  ([label, reason, start, end], i): EditOperation => ({
    ...car,
    id: "cue" + i,
    type: "sound",
    label,
    reason,
    start,
    end,
    targetClipIds: [],
    parameters: {
      assetId: i === 3 ? "catalog:zen-achievement" : "catalog:zen-check",
      volume: i === 3 ? 0.15 : 0.12,
    },
  })
);
const preflight = (p: EditProject, ops: EditOperation[]) =>
  preflightAutonomousPlan(p, ops, assets, undefined, "automatic");

describe("saved-style effect evidence", () => {
  it("compiles the quantified car move into exported poses and keeps its grade", () => {
    expect(() => assertExecutableEditPlan([car])).toThrow(/scale keyframes/);
    expect(() => preflight(project, [car])).toThrow(/scale keyframes/);
    const compiled = compileDeclaredScaleMotion(car, project.clips);
    expect(() => assertExecutableEditPlan([compiled])).not.toThrow();
    const [look] = preflight(project, [compiled]).changes;
    const final = executeAutonomousPlan(project, [look], assets);
    const clip = final.clips[0];
    expect(look.label).toBe(car.label);
    expect([clip.brightness, clip.contrast, clip.saturation]).toEqual([
      0.01, 1.06, 1.05,
    ]);
    expect(visualFrame(clip, 0).scale).toBe(1);
    expect(visualFrame(clip, project.duration / 2).scale).toBeCloseTo(1.03, 6);
    expect(visualFrame(clip, project.duration).scale).toBeCloseTo(1.06, 6);
    expect(
      visualFrame(clip, Math.floor((project.duration - 1e-6) * 30) / 30).scale
    ).toBeCloseTo(1.06, 3);
    expect(compileDeclaredScaleMotion(compiled, project.clips)).toBe(compiled);
  });
  it("preserves source motion, real authored zooms, static crops and user directions", () => {
    const keys = normalizeVisual({
      keyframes: [
        { at: 0, scale: 1 },
        { at: 1, scale: 1.13 },
      ],
    });
    const animated = {
      ...car,
      reason: "Move gradually toward the product",
      parameters: { visual: keys },
    };
    expect(() => assertExecutableEditPlan([animated])).not.toThrow();
    const typed = compileDeclaredScaleMotion(
      {
        ...car,
        label: "Avvicinamento",
        reason: "Movimento continuo",
        parameters: { ...car.parameters, scaleMove: { from: 1, to: 1.06 } },
      },
      project.clips
    );
    expect(typed.parameters?.visual?.keyframes?.map(k => k.scale)).toEqual([
      1, 1.06,
    ]);
    expect(() => assertExecutableEditPlan([{...typed, label:"Slow pull-out"}])).toThrow(/disagree/);
    expect(() =>
      assertExecutableEditPlan([
        {
          ...animated,
          parameters: { scaleMove: { from: 1, to: 1 }, visual: keys },
        },
      ])
    ).toThrow();
    const held = normalizeVisual({
      keyframes: [
        { at: 0, scale: 1, easing: "hold" },
        { at: 1, scale: 1.13 },
      ],
    });
    expect(() =>
      assertExecutableEditPlan([{ ...animated, parameters: { visual: held } }])
    ).toThrow();
    const intro = normalizeVisual({
        entrance: { kind: "zoom", duration: 0.5 },
      }),
      outro = normalizeVisual({ exit: { kind: "zoom", duration: 0.5 } });
    expect(
      visualFrame({ ...project.clips[0], visual: intro }, 0.1).scale
    ).toBeLessThan(
      visualFrame({ ...project.clips[0], visual: intro }, 0.4).scale
    );
    expect(
      visualFrame(
        { ...project.clips[0], visual: outro },
        project.duration - 0.4
      ).scale
    ).toBeGreaterThan(
      visualFrame(
        { ...project.clips[0], visual: outro },
        project.duration - 0.1
      ).scale
    );
    expect(() =>
      assertExecutableEditPlan([{ ...animated, parameters: { visual: intro } }])
    ).not.toThrow();
    expect(() =>
      assertExecutableEditPlan([{ ...animated, parameters: { visual: outro } }])
    ).toThrow();
    expect(() =>
      assertExecutableEditPlan([
        {
          ...animated,
          label: "Gentle pull-out",
          parameters: { visual: outro },
        },
      ])
    ).not.toThrow();
    expect(
      compileDeclaredScaleMotion(car, [{ ...project.clips[0], visual: keys }])
    ).toBe(car);
    expect(() =>
      compileDeclaredScaleMotion(
        car,
        project.clips,
        "Keep the original framing unchanged. No zoom."
      )
    ).toThrow(/fixed framing/);
    expect(() =>
      assertExecutableEditPlan([
        {
          ...animated,
          parameters: { visual: normalizeVisual({ scale: 1.13 }) },
        },
      ])
    ).toThrow();
    for (const label of [
      "Maintain original push-in",
      "Static crop",
      "Warm grade without a push-in",
    ]) {
      expect(() => assertExecutableEditPlan([{ ...car, label }])).not.toThrow();
    }
  });
  it("omits the three orphan mountain cues and retains the independent closing cue and its receipt", () => {
    const check = preflight(project, cues);
    expect(check.changes.map(c => c.label)).toEqual(["Closing chime"]);
    expect(
      check.omittedSounds?.map(c => [c.operationId, c.missingGraphic])
    ).toEqual([
      ["cue0", true],
      ["cue1", true],
      ["cue2", true],
    ]);
    const final = executeAutonomousPlan(project, check.changes, assets);
    expect(
      final.clips.filter(c => c.track === "audio").map(c => c.label)
    ).toEqual(["Closing chime"]);
    const signedResult = autonomousReceiptReview(
      preflight(project, check.changes),
      [],
      check.omittedSounds
    );
    const receipt = autonomousResultReceipt(
      "",
      check.changes,
      signedResult,
      text => text
    );
    expect(receipt.status).toBe("partial");
    expect(receipt.details.join(" ")).toContain("Zen check: third marker");
    const withheld = preflight(project, cues.slice(0, 3));
    const unchanged = executeAutonomousPlan(project, withheld.changes, assets);
    expect(unchanged.clips).toEqual(project.clips);
    const empty = autonomousResultReceipt(
      "Aligned the three markers",
      withheld.changes,
      withheld,
      t => t
    );
    expect(empty.summary).toBe("No changes made");
    expect(empty.planSummary).toBe("");
    expect(empty.details.join(" ")).not.toContain("Updated the sound");
  });
  it("keeps a named sound at an animated stat card's entrance through automatic preflight, execution and export", () => {
    const duration = 28.35;
    const portrait = assets.map(a => a.id === "source" ? { ...a, width: 1080, height: 1920, duration } : a);
    const p: EditProject = {
      ...project, duration, aspectRatio: "9:16",
      clips: [{ ...project.clips[0], duration, outPoint: duration }],
      sourceSpeech: [{ assetId: "source", segments: [
        { id: "speech", start: 3.2, end: 3.66, text: "10 anni" },
      ] }],
      sourceReviews: [{
        assetId: "source", reviewedAt: "", summary: "", captions: "present", captionNote: "",
        audio: "present", audioNote: "", moments: [],
        visualProtection: { version: 1, sourceDuration: duration, coverage: "complete",
          reviewedRanges: [{ start: 0, end: duration }], regions: [], observedText: [] },
      }],
    };
    const title: EditOperation = {
      ...cues[0], id: "title", label: "Enfasi 10 anni", type: "graphic", start: 3.2, end: 5.4,
      parameters: { graphicMode: "create", graphic: normalizeGraphic({ kind: "text", text: "10 ANNI", y: 28 }) },
    };
    const sound = { ...cues[0], label: "Cue sulla stat card", start: 3.2, end: 3.46,
      parameters: { ...cues[0].parameters, syncGraphicLabel: title.label } };
    const review = preflightAutonomousPlan(p, [title, sound], portrait, undefined, "automatic");
    expect(review.omittedSounds).toBeUndefined();
    expect(review.changes).toEqual([title, sound]);
    const final = executeAutonomousPlan(p, review.changes, portrait);
    expect(final.clips.find(c => c.id === sound.id)).toMatchObject({ track: "audio", start: 3.2, inPoint: 0 });
    const render = buildRenderPlan(final, portrait, new Set([sound.parameters.assetId!]));
    expect(render.args.join(" ")).toContain("adelay=153600S:all=1");
    const frames = render.ass.split("\n").filter(line => line.startsWith("Dialogue:"));
    expect(frames[0]).toMatch(/03\.19,0:00:03\.23,.*\\alpha&Hff&.*10 ANNI/);
    expect(frames[1]).toMatch(/03\.23,0:00:03\.26,.*\\alpha&Hd5&.*10 ANNI/);
  });

  it("keeps a short catalog hit whose tail includes the first painted frame", () => {
    const start = 3.232;
    const p: EditProject = {
      ...project, sourceSpeech: [{ assetId: "source", segments: [
        { id: "speech", start, end: start + .52, text: "Ten years", words: [
          { text: "Ten", start, end: start + .23 },
          { text: "years", start: start + .23, end: start + .52 },
        ] },
      ] }],
      sourceReviews: [{
        assetId: "source", reviewedAt: "", summary: "", captions: "absent", captionNote: "",
        audio: "present", audioNote: "", moments: [],
        visualProtection: { version: 1, sourceDuration: project.duration, coverage: "complete",
          reviewedRanges: [{ start: 0, end: project.duration }], regions: [], observedText: [] },
      }],
    };
    const title: EditOperation = {
      ...cues[0], id: "title", label: "Time card", type: "graphic", start, end: start + 2.2,
      parameters: { graphicMode: "create", graphic: normalizeGraphic({ kind: "text", text: "Ten years", y: 28, animation: "fade" }) },
    };
    const hit = resolveEditPlanningReferences([{
      type: "sound", id: "hit", label: "Card entrance", status: "proposed",
      reason: "Mark the spoken quantity", targetClipIds: [], intensity: "light", confidence: .9,
      cue: { speechId: "speech:0", wordIndex: 0, align: "peak" },
      parameters: { assetId: "catalog:swish-13", volume: .12, syncGraphicLabel: title.label },
    }], buildEditPlanningContext(p, assets), p.duration)[0] as EditOperation;
    expect(hit.start + hit.parameters!.syncGraphicSourceTime!).toBeCloseTo(start, 6);
    expect(hit.end).toBeGreaterThan(98 / 30);
    expect(hit.end).toBeLessThan(99 / 30);
    const review = preflight(p, [title, hit]);
    expect(review.changes).toEqual([title, hit]);
    const final = executeAutonomousPlan(p, review.changes, assets);
    const render = buildRenderPlan(final, assets, new Set(["catalog:swish-13"]));
    expect(render.ass).toMatch(/03\.26,0:00:03\.29,.*\\alpha&Hd5&.*Ten years/);
    expect(Math.round(hit.start * 1000)).toEqual(3209);
    expect(render.args.join(" ")).toContain(`adelay=${Math.round(hit.start * 48000)}S:all=1`);
    // At 24 fps the first painted frame is 3.29167, after the sound ends.
    expect(preflight({ ...p, frameRate: 24 }, [title, hit]).omittedSounds).toHaveLength(1);
  });

  it("only credits the first painted entrance frame inside the retained graphic, sound and output", () => {
    const start = 3.2, tick = start + 1 / 30;
    const title = { ...project.clips[0], id: "card", label: "Card", track: "overlay" as const,
      assetId: undefined, start, duration: 2, outPoint: 2,
      graphic: normalizeGraphic({ kind: "text", text: "Stat", animation: "fade" })! };
    const cue = { ...cues[0], start: start - .1, end: start + .15,
      parameters: { ...cues[0].parameters, syncGraphicLabel: title.label, syncGraphicSourceTime: .1 } };
    const audio = { ...project.clips[0], id: cue.id, assetId: cue.parameters.assetId, track: "audio" as const,
      start: cue.start, duration: .25, outPoint: .25 };
    const missing = (card = title, sound = audio, draft = project) =>
      ungroundedGraphicSounds({ ...draft, clips: [card, sound] }, [cue], assets).length > 0;
    expect(missing()).toBe(false);
    expect(missing({ ...title, graphic: { ...title.graphic, animation: "slide" } })).toBe(false);
    expect(missing({ ...title, hidden: true })).toBe(true);
    expect(missing({ ...title, start: start + .001 })).toBe(true);
    expect(missing({ ...title, label: "Other" })).toBe(true);
    expect(missing({ ...title, duration: tick - start })).toBe(true);
    // The 3.233333s presentation is inside this clip. An end exactly on that frame is excluded.
    expect(missing({ ...title, duration: .034 })).toBe(false);
    expect(missing({ ...title, outPoint: .02 })).toBe(true);
    expect(missing(title, { ...audio, duration: tick - audio.start })).toBe(true);
    expect(missing(title, { ...audio, outPoint: .12 })).toBe(true);
    expect(missing(title, audio, { ...project, duration: tick })).toBe(true);
    // At 24 fps the first available output frame is 3.25s.
    expect(missing(title, { ...audio, duration: .14 }, { ...project, frameRate: 24 })).toBe(true);
    expect(missing(title, audio, { ...project, frameRate: 24 })).toBe(false);
    const imperceptible = normalizeGraphic({ ...title.graphic, animation: "none", motion: [
      { at: 0, opacity: 0 }, { at: .01, opacity: .5 / 255 },
    ] })!;
    expect(missing({ ...title, graphic: imperceptible })).toBe(true);
    const delayed = normalizeGraphic({ ...title.graphic, motion: [
      { at: 0, opacity: 0, easing: "hold" }, { at: .04, opacity: 1 },
    ] })!;
    expect(missing({ ...title, graphic: delayed })).toBe(true);
    expect(missing({ ...title, graphic: delayed, inPoint: .05 })).toBe(true);
    expect(missing({ ...title, graphic: delayed, start: start - .05 })).toBe(true);
  });

  it("checks a named workshop cue at the compiled sound peak after ripple; unrelated names and absent events stay held", () => {
    const sample = GRAPHIC_PRESETS.find(p => p.graphic.native?.id === "motion-6933cb4e83a6")!.graphic;
    const graphic = { ...project.clips[0], id: "a47f1c4d-d3d5-4815-b15a-6f5ca86d45ea",
      track: "overlay" as const, label: "Confirmation cue", assetId: undefined, start: 11.92, duration: 3.2,
      inPoint: 0, outPoint: 3.2, graphic: { ...sample, text: "confirmation", secondaryText: "", x: 31.8229, y: 86.2963, size: 5 } };
    const held = { ...cues[0], label: "Confirmation tick", start: 11.82, end: 12.06,
      parameters: { ...cues[0].parameters, syncGraphicLabel: graphic.label } };
    const peak = { ...held, parameters: { ...held.parameters, syncGraphicSourceTime: .1 } };
    const p = { ...project, clips: [...project.clips, graphic] };
    const cut = { ...car, id: "cut", type: "silence" as const, start: 8.5, end: 9.36, parameters: {} };
    expect(preflight(p, [cut, held]).omittedSounds).toMatchObject([{ operationId: held.id,
      graphicDependency: { label: "Confirmation cue", alignment: "start", at: 10.96 } }]);
    expect(preflight(p, [cut, peak]).changes.map(op => op.id)).toContain(peak.id);
    expect(preflight(p, [cut, { ...peak, parameters: { ...peak.parameters, syncGraphicLabel: "A different cue" } }]).omittedSounds).toHaveLength(1);
    expect(preflight(p, [{ ...peak, parameters: { ...peak.parameters, syncGraphicSourceTime: 1 } }]).omittedSounds).toHaveLength(1);
  });

  it("recognizes source-clock marker events, and grounds an explicit dependency only in its named, active graphic", () => {
    const source = {
      ...project,
      clips: [
        {
          ...project.clips[0],
          inPoint: 2,
          outPoint: 12,
          duration: 5,
          speed: 2,
        },
      ],
      sourceReviews: [
        {
          assetId: "source",
          observations: [
            {
              start: 2.8,
              end: 3.2,
              visualEvidence: "The orange marker settles on the first station.",
              audioEvidence: "",
              confidence: 0.9,
            },
          ],
        },
      ],
    } as EditProject;
    expect(preflight(source, [cues[0]]).changes).toHaveLength(1);
    expect(
      preflight(
        {
          ...source,
          clips: source.clips.map(c => ({
            ...c,
            visual: normalizeVisual({ crop: { right: 40 } }),
          })),
        },
        [cues[0]]
      ).changes
    ).toHaveLength(0);
    expect(
      preflight(
        {
          ...source,
          clips: source.clips.map(c => ({
            ...c,
            visual: normalizeVisual({
              keyframes: [
                { at: 0, opacity: 0 },
                { at: 1, opacity: 0 },
              ],
            }),
          })),
        },
        [cues[0]]
      ).changes
    ).toHaveLength(0);
    const timed = { start: 2.8, end: 3.2, confidence: 1 };
    const sourceRegion = (x: number) => ({
      ...source,
      clips: source.clips.map(c => ({
        ...c,
        visual: normalizeVisual({ crop: { right: 40 } }),
      })),
      sourceReviews: [
        {
          ...source.sourceReviews![0],
          observations: [],
          visualProtection: {
            version: 1 as const,
            sourceDuration: project.duration,
            coverage: "partial" as const,
            reviewedRanges: [timed],
            regions: [
              {
                ...timed,
                id: "marker",
                kind: "text" as const,
                rect: { x, y: 0.1, width: 0.1, height: 0.1 },
              },
            ],
            observedText: [
              {
                ...timed,
                id: "words",
                regionId: "marker",
                text: "The marker reaches station 1.",
              },
            ],
          },
        },
      ],
    });
    expect(preflight(sourceRegion(0.1), [cues[0]]).changes).toHaveLength(1);
    expect(preflight(sourceRegion(0.8), [cues[0]]).changes).toHaveLength(0);
    const shape = {
      ...project.clips[0],
      id: "overlay",
      assetId: undefined,
      label: "Gold mark",
      track: "overlay" as const,
      start: 3,
      duration: 2,
      inPoint: 0,
      outPoint: 2,
      graphic: normalizeGraphic({ kind: "ellipse", text: "", x: 70, y: 20 })!,
    };
    const graphicProject = { ...project, clips: [...project.clips, shape] };
    const linked = {
      ...cues[1],
      parameters: { ...cues[1].parameters, syncGraphicLabel: "Gold mark" },
    };
    expect(preflight(graphicProject, [linked]).changes).toHaveLength(1);
    const graphicAtCue = (
      graphic: ReturnType<typeof normalizeGraphic>,
      start = shape.start,
      label = shape.label
    ) => ({
      ...project,
      clips: [...project.clips, { ...shape, graphic, start, label }],
    });
    expect(
      preflight(
        graphicAtCue(
          normalizeGraphic({
            ...shape.graphic,
            motion: [
              { at: 0, opacity: 0 },
              { at: 1, opacity: 0 },
            ],
          })
        ),
        [linked]
      ).changes
    ).toHaveLength(0);
    expect(
      preflight(
        graphicAtCue(
          normalizeGraphic({
            ...shape.graphic,
            animation: "slide",
            y: 100,
            width: 0.3,
            height: 0.3,
          }),
          4
        ),
        [linked]
      ).changes
    ).toHaveLength(0);
    expect(
      preflight(graphicAtCue(shape.graphic, 3, "Station 2 marker"), [cues[1]])
        .changes
    ).toHaveLength(0);
    expect(
      preflight(graphicProject, [{ ...linked, start: 5, end: 5.25 }]).changes
    ).toHaveLength(0);
    expect(
      preflight(graphicProject, [
        {
          ...linked,
          parameters: { ...linked.parameters, syncGraphicLabel: "Other mark" },
        },
      ]).changes
    ).toHaveLength(0);
    const independent = {
      ...cues[0],
      label: "Station ambience",
      reason: "The source opens in a railway station.",
    };
    expect(preflight(project, [independent]).changes).toEqual([independent]);
    const sameBeat = { ...independent, id: "independent" };
    expect(preflight(project, [cues[0], sameBeat]).changes).toEqual([sameBeat]);
  });
});
