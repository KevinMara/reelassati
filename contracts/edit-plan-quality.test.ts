import { describe, expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { normalizeGraphic } from "./motion-graphics";
import { graphicCardLayout } from "./graphic-layout";
import { captureEditStyle } from "./edit-style-template";
import { GRAPHIC_PRESETS } from "./editor-presets";
import { instantiateGraphicPreset } from "./graphic-design-evidence";
import { requestedEditorialCueCopy } from "./editorial-cue-labels";
import { nativeGraphicTemplate, nativeGraphicTextProblems, nativeTextValue } from "./native-graphics";
import { visualFrame } from "./clip-visual";
import { auditAutomatedEdit } from "./automated-edit-audit";
import {
  graphicReadabilityProblems, improveNativeRoleBadgeContrast, nativeBadgeColorDirection,
  nativeRoleBadgeContrast, roleBadgeContrastWarning,
} from "./graphic-readability";
import {
  editPlanGraphicFeedback,
  changedNativeCuePresentation,
  reconcileNativeCueReasons,
  allowsAutomaticGraphicPlacement,
  editPlanQualityAssets,
  finalizeEditPlanGraphics,
  mergeGraphicRefinement,
  reviewEditPlanGraphics,
} from "./edit-plan-quality";
import { preflightAutonomousPlan as clientPreflight } from "../src/lib/autonomous-execution";
import { executeAutonomousPlan } from "./autonomous-execution";

const asset = {
  id: "source",
  kind: "video",
  width: 1000,
  height: 1000,
  duration: 10,
  status: "ready",
} as Asset;
const project = {
  id: "project",
  duration: 10,
  aspectRatio: "1:1",
  frameRate: 30,
  clips: [
    {
      id: "picture",
      assetId: "source",
      label: "Source",
      track: "video",
      start: 0,
      duration: 10,
      inPoint: 0,
      outPoint: 10,
      locked: false,
      volume: 1,
    },
  ],
  transcript: [],
  proposedChanges: [],
  sourceSpeech: [
    {
      assetId: "source",
      segments: [
        {
          id: "speech",
          start: 1,
          end: 3,
          text: "30 domande",
          words: [
            { text: "30", start: 1, end: 1.4 },
            { text: "domande", start: 1.4, end: 2 },
          ],
        },
      ],
    },
  ],
  sourceReviews: [
    {
      assetId: "source",
      visualProtection: {
        version: 1,
        sourceDuration: 10,
        coverage: "complete",
        reviewedRanges: [{ start: 0, end: 10 }],
        observedText: [],
        regions: [
          {
            id: "face",
            start: 0,
            end: 10,
            kind: "face",
            rect: { x: 0.3, y: 0.2, width: 0.4, height: 0.4 },
            confidence: 0.95,
          },
        ],
      },
    },
  ],
} as unknown as EditProject;
const operation = (
  id: string,
  type: EditOperation["type"],
  parameters: EditOperation["parameters"]
): EditOperation => ({
  id,
  type,
  label: id,
  reason: "Measured emphasis",
  start: 1,
  end: 4,
  targetClipIds: ["picture"],
  status: "proposed",
  confidence: 0.9,
  intensity: "light",
  parameters,
});
const grade = operation("grade", "style", { contrast: 1.03 });
const bad = operation("graphic", "graphic", {
  graphicMode: "create",
  graphic: normalizeGraphic({
    kind: "callout",
    text: "UNSUPPORTED CLAIM",
    x: 50,
    y: 40,
    size: 5,
    animation: "none",
  }),
});
const safe = {
  ...bad,
  parameters: {
    graphicMode: "create" as const,
    graphic: normalizeGraphic({
      kind: "callout",
      text: "30 domande",
      x: 50,
      y: 80,
      size: 4,
      animation: "none",
    }),
  },
};
const checkpoint = () => undefined;
const compile = (raw: unknown) => raw as EditOperation[];

describe("bounded graphic quality correction", () => {
  function savedSteps(interval = 11.4) {
    const footage = { ...asset, width: 960, height: 540, duration: 12 };
    const labels = ["Listen", "Drag", "Play back"];
    const cards = labels.map((text, i) => {
      const x = 25 + i * 25, delay = i * 0.015;
      const motion = [
        ...(delay ? [{ at: 0, scale: 0.7, opacity: 0, easing: "hold" }] : []),
        { at: delay, scale: 0.7, opacity: 0, easing: "ease-out" },
        { at: delay + 0.035, scale: 1, opacity: 1, easing: "hold" },
        { at: 0.95, scale: 1, opacity: 1, easing: "ease-in" },
        { at: 1, scale: 0.9, opacity: 0 },
      ].map(pose => ({ ...pose, x, y: 88, rotation: 0 }));
      return normalizeGraphic({ kind: "callout", text, x, y: 88, size: 5, animation: "none",
        padding: 1, cornerRadius: 3, color: "#FFFFFF", background: "#14141A", motion })!;
    });
    const layers = [
      normalizeGraphic({ kind: "ellipse", x: 25, y: 88, width: 22, height: 12, size: 7,
        animation: "none", motion: [25, 50, 75].map((x, i) =>
          ({ at: i / 2, x, y: 88, rotation: 0, scale: 1, opacity: 1 })) })!,
      normalizeGraphic({ kind: "line", x: 50, y: 88, width: 50, height: 0.4, size: 7, animation: "none" })!,
      ...cards,
    ];
    const changes = layers.map((graphic, i) => ({
      ...operation("layer-" + i, "graphic", {
        graphicMode: "create", graphic, styleSource: { exampleId: "steps", layerId: "layer-" + i },
      }),
      start: 0.08, end: interval,
    }));
    const blueprint = {
      version: 1 as const, aspectRatio: "9:16" as const, duration: 28.35, transcript: [],
      clips: layers.map((graphic, index) => ({
        ...project.clips[0], id: "original-" + index, track: "overlay" as const, assetId: undefined,
        start: 10.1, duration: 10.9, outPoint: 10.9, graphic: { ...graphic, text: "" },
      })),
    };
    const tutorial: EditProject = {
      ...project, duration: 12, aspectRatio: "9:16",
      clips: [{ ...project.clips[0], duration: 12, outPoint: 12, fit: "contain" }],
      editStyleTemplate: { id: "steps", source: "edit", name: "Progress",
        profile: captureEditStyle(project), blueprint },
      transcript: [{ id: "spoken", text: "Drag the right handle back to the marker", start: 3.86, end: 5.82 }],
      captionStyle: "classic", captionAppearance: { position: "top", maxCharacters: 30, margin: 12 },
      sourceSpeech: [{ assetId: "source", segments: labels.map((text, i) =>
        ({ id: String(i), text, start: (1 + 4 * i) * interval / 11.4, end: (2 + 4 * i) * interval / 11.4 })) }],
      sourceReviews: [{ ...project.sourceReviews![0], visualProtection: {
        version: 1, sourceDuration: 12, coverage: "complete", reviewedRanges: [{ start: 0, end: 12 }],
        observedText: [],
        regions: [{ id: "demo", start: 0, end: 12, confidence: 1, kind: "text",
          rect: { x: 0, y: 0, width: 1, height: 1 } }],
      } }],
    };
    return { tutorial, changes, footage, cards, blueprint };
  }

  it("keeps a delegated saved row together through marker review without admitting colliding layers", () => {
    const { tutorial, changes, footage, cards } = savedSteps();
    const originals = structuredClone(changes);
    const result = finalizeEditPlanGraphics(tutorial, changes, [footage], "", checkpoint);
    expect(changes).toEqual(originals);
    expect(result.changes.map(op => op.id)).toEqual(["layer-2", "layer-3", "layer-4"]);
    expect(result.qualityReview.repairedOperationIds).toEqual(result.changes.map(op => op.id));
    const y = result.changes[0].parameters!.graphic!.y;
    expect(y).toBeLessThan(85);
    result.changes.forEach((op, i) => {
      expect(op).toEqual({ ...changes[i + 2], parameters: {
        ...changes[i + 2].parameters, graphic: {
          ...cards[i], y, motion: cards[i].motion!.map(pose => ({ ...pose, y })),
        },
      } });
    });
    // The correction request puts both unresolved operations back. The row
    // must clear their actual motion as well as captions and source content.
    const restored = [...changes.slice(0, 2), ...result.changes];
    const check = reviewEditPlanGraphics(tutorial, restored, [footage], "", checkpoint);
    expect(check.omitted.map(item => item.operationId)).toEqual(["layer-0", "layer-1"]);
    const fixed = finalizeEditPlanGraphics(tutorial, changes, [footage], "Do not move the graphic.", checkpoint);
    expect(fixed.qualityReview.repairedOperationIds).toEqual([]);
  }, 60000);

  it("separates a saved moving indicator, its connector and the labels without changing their clocks", () => {
    const { tutorial, changes, footage, blueprint } = savedSteps();
    // The labels belonged to the original row. Only the copy was adapted.
    blueprint.clips.slice(2).forEach((clip, i) => { clip.graphic.text = String(i + 1); });
    const originals = structuredClone(changes);
    const placed = finalizeEditPlanGraphics(tutorial, changes, [footage], "", checkpoint);
    expect(placed.qualityReview.withdrawn).toEqual([]);
    expect(placed.changes.map(op => op.id)).toEqual(changes.map(op => op.id));
    const [marker, line, ...cards] = placed.changes;
    expect(marker).toEqual(changes[0]);
    expect(placed.qualityReview.repairedOperationIds).toEqual(changes.slice(1).map(op => op.id));
    const lineY = line.parameters!.graphic!.y;
    const rowY = cards[0].parameters!.graphic!.y;
    expect(88 - lineY).toBeGreaterThan((6 + 0.2) * 9 / 16);
    expect(lineY - rowY).toBeGreaterThan((4 + 0.2) * 9 / 16);
    cards.forEach((card, i) => {
      const source = changes[i + 2].parameters!.graphic!;
      expect(card.parameters!.graphic).toEqual({
        ...source, y: rowY, motion: source.motion!.map(pose => ({ ...pose, y: rowY })),
      });
    });
    expect(clientPreflight(tutorial, placed.changes, [footage], checkpoint, { request: "" }).omitted).toEqual([]);
    expect(changes).toEqual(originals);
  }, 60000);

  it("keeps explicit placement, protected content and unrelated shapes out of saved step repairs", () => {
    const { tutorial, changes, footage, blueprint } = savedSteps(1.8);
    blueprint.clips.slice(2).forEach((clip, i) => { clip.graphic.text = String(i + 1); });
    const repair = (project: EditProject, ops: EditOperation[], request = "") =>
      finalizeEditPlanGraphics(project, ops, [footage], request, checkpoint);
    const fixed = repair(tutorial, changes, "Do not move the graphic.");
    expect(fixed.qualityReview.repairedOperationIds).toEqual([]);
    // Both the intended connector and the marker are inside a full-frame
    // demonstration once the video fills the canvas.
    const filled: EditProject = { ...tutorial, clips: tutorial.clips.map(c => ({ ...c, fit: "cover" })) };
    expect(repair(filled, changes).changes).toEqual([]);
    const different = structuredClone(changes);
    different[1].parameters!.graphic!.width = 45;
    expect(repair(tutorial, different).changes.map(c => c.id)).toEqual(["layer-2", "layer-3", "layer-4"]);
  }, 60000);

  it.each(["motion-fbec20bd16cb", "motion-d7adadd8f400"])(
    "warns on the exact imported %s badge, and only corrects its separate ink with permission",
    id => {
      const preset = GRAPHIC_PRESETS.find(p => p.graphic.native?.id === id)!.graphic;
      const graphic = normalizeGraphic({ ...preset, text: "Sam Noor", secondaryText: "ED",
        x: 55.36, y: 81.85, size: 5.3 })!;
      const clip = { ...project.clips[0], graphic, duration: 4, outPoint: 4 };
      const source = structuredClone(graphic);
      expect(nativeRoleBadgeContrast(graphic)?.ratio).toBeCloseTo(1.3266, 4);
      expect(graphicReadabilityProblems(clip, "16:9")).toEqual([roleBadgeContrastWarning]);
      const corrected = improveNativeRoleBadgeContrast(graphic);
      expect(corrected).toEqual({ ...source, native: { ...source.native,
        values: { ...source.native!.values, "badge-lettering": "#000000" } } });
      expect(nativeRoleBadgeContrast(normalizeGraphic(corrected)!)?.ratio).toBeCloseTo(15.8299, 4);
      expect(graphicReadabilityProblems({ ...clip, graphic: corrected }, "16:9")).toEqual([]);
      expect(improveNativeRoleBadgeContrast(corrected)).toBe(corrected);
      const blank = { ...graphic, secondaryText: "" };
      expect(improveNativeRoleBadgeContrast(blank)).toBe(blank);
      expect(nativeGraphicTextProblems(blank, "16:9")).toEqual([]);
      expect(nativeGraphicTextProblems({ ...blank, text: "" }, "16:9")).not.toEqual([]);
      const make = operation("badge", "graphic", { graphicMode: "create", graphic });
      const at = { ...project, aspectRatio: "16:9" as const,
        sourceSpeech: [{ assetId: asset.id, segments: [{ id: "speaker-name", start: 1, end: 4, text: "Sam Noor ED",
          words: [{ text: "Sam", start: 1, end: 2 }, { text: "Noor", start: 2, end: 3 }, { text: "ED", start: 3, end: 4 }] }] }],
      };
      const request = 'Add a graphic reading "Sam Noor" with badge "ED". ';
      const keep = request + "Keep the exact original design.";
      const exact = finalizeEditPlanGraphics(at, [make], [asset], keep, checkpoint);
      expect(exact.changes, JSON.stringify(exact.qualityReview)).toEqual([make]);
      expect(exact.qualityReview.repairedOperationIds).toEqual([]);
      const review = clientPreflight(at, exact.changes, [asset], checkpoint, { request: keep });
      expect(review.warnings[0]?.issues).toContainEqual({ reason: "role-badge-contrast", detail: roleBadgeContrastWarning });
      const applied = executeAutonomousPlan(at, review.changes, [asset]);
      expect(auditAutomatedEdit(at, applied, [asset])).toContain(roleBadgeContrastWarning);
      expect(auditAutomatedEdit(at, applied, [asset], undefined, review.preservedRoleBadges)).toEqual([]);
      const editable = finalizeEditPlanGraphics(at, [make], [asset], request + "Improve the contrast of the role badge.", checkpoint);
      expect(editable.qualityReview.repairedOperationIds).toEqual(["badge"]);
      expect(editable.changes[0]?.parameters?.graphic?.native?.values["badge-lettering"]).toBe("#000000");
      expect(graphic).toEqual(source);
      expect(nativeBadgeColorDirection('Write "Improve the contrast of the role badge".')).toBeUndefined();
      expect(nativeBadgeColorDirection("Do not change the badge color. Improve contrast elsewhere.")).toBe("preserve");
    }
  );
  it.each(["motion-04fa5a546c86", "motion-0155c7d14f4e", "motion-fbec20bd16cb"])(
    "replaces the actual native title slots and preserves the source and time of %s",
    (nativeId) => {
      const template = nativeGraphicTemplate(nativeId)!;
      const textControls = template.controls.filter(
        (control) => control.type === "text" && !control.linkedCopy
      );
      const rawValues = Object.fromEntries(
        textControls
          .filter((control) => (control.textSlot ?? 0) <= 1)
          .map((control) => [
            control.key,
            control.textSlot === 1 ? "Old detail" : "Old title"
          ])
      );
      const graphic = {
        ...safe.parameters.graphic!,
        kind: "text" as const,
        text: "",
        secondaryText: "",
        native: { id: nativeId, values: rawValues, enter: 0.65, exit: 0.65 }
      };
      const source = { exampleId: "saved", layerId: "layer-2" };
      const before = {
        ...safe,
        parameters: { ...safe.parameters, graphic, styleSource: source }
      };
      const rejected = [
        {
          operationId: before.id,
          label: "Cue",
          issues: [
            { reason: "unsupported-source-copy" as const, detail: "Unobserved" }
          ]
        }
      ];
      const repaired = mergeGraphicRefinement(
        [grade, before],
        rejected,
        {
          summary: "Change the existing cue",
          corrections: [
            {
              operationId: before.id,
              nativeTitle: { text: "Tuesday", secondaryText: "", size: 9 }
            }
          ]
        },
        compile
      );
      const reopened: EditOperation = JSON.parse(
        JSON.stringify(repaired.changes[1])
      );
      expect(reopened).toMatchObject({
        start: before.start,
        end: before.end,
        targetClipIds: before.targetClipIds,
        parameters: {
          styleSource: source,
          graphic: { native: { id: nativeId }, text: "Tuesday", size: 9 }
        }
      });
      const actual = reopened.parameters!.graphic!;
      for (const control of textControls.filter(
        (control) => (control.textSlot ?? 0) <= 1
      )) {
        expect(nativeTextValue(control, actual)).toBe(
          control.textSlot === 1 ? "" : "Tuesday"
        );
        expect(actual.native?.values).not.toHaveProperty(control.key);
      }
      expect(repaired.changes[0]).toBe(grade);
    }
  );
  it("routes phone-illegible secondary copy through bounded repair while preserving the accepted grade", () => {
    const small = {
      ...safe,
      parameters: {
        ...safe.parameters,
        graphic: normalizeGraphic({
          ...safe.parameters.graphic!,
          text: "30",
          secondaryText: "domande",
          size: 4,
        }),
      },
    };
    const original = [grade, small];
    const review = reviewEditPlanGraphics(project, original, [asset], "", checkpoint);
    expect(review.omitted).toHaveLength(1);
    expect(review.omitted[0].issues.map(issue => issue.reason)).toContain("text-readability");
    const feedback = editPlanGraphicFeedback(project, original, [asset], review, checkpoint);
    expect(JSON.stringify(feedback)).toContain("too small for mobile delivery");
    const repaired = mergeGraphicRefinement(original, review.omitted, {
      summary: "Readable source-supported emphasis",
      corrections: [{ operationId: small.id, operation: safe }],
    }, compile);
    expect(repaired.changes[0]).toBe(grade);
    expect(reviewEditPlanGraphics(project, repaired.changes, [asset], "", checkpoint).omitted).toEqual([]);
  });

  it.each(["", "Place it in available space clear of her face."])("places a supported card clear of the face while preserving copy, timing and valid edits: %s", request => {
    const blocked = {
      ...safe,
      parameters: {
        ...safe.parameters,
        graphic: { ...safe.parameters.graphic!, y: 40 },
      },
    };
    const before = structuredClone(blocked);
    const result = finalizeEditPlanGraphics(
      project,
      [grade, blocked],
      [asset],
      request,
      checkpoint
    );
    expect(result.qualityReview).toEqual({
      repairedOperationIds: [blocked.id],
      withdrawn: [],
    });
    expect(result.changes[0]).toBe(grade);
    const moved = result.changes[1];
    expect(moved).toMatchObject({
      id: blocked.id,
      start: blocked.start,
      end: blocked.end,
      targetClipIds: blocked.targetClipIds,
    });
    expect(moved.parameters?.graphic).toMatchObject({
      text: "30 domande",
      size: 4,
      animation: "none",
    });
    expect(moved.parameters?.graphic?.y).not.toBe(40);
    expect(blocked).toEqual(before);
    expect(
      reviewEditPlanGraphics(project, result.changes, [asset], "", checkpoint)
        .omitted
    ).toEqual([]);
    const executed = executeAutonomousPlan(project, result.changes, [asset]);
    expect(executed.sourceSpeech).toEqual(project.sourceSpeech);
    expect(
      executed.clips
        .filter(clip => clip.assetId === asset.id)
        .every(clip => clip.volume === 1)
    ).toBe(true);
  });

  it("fits a delegated card inside a measured narrow slot and retains the original wording and target", () => {
    const graphic = normalizeGraphic({ ...safe.parameters.graphic!, size: 7.5, x: 50, y: 50 })!;
    const card = { ...safe, parameters: { ...safe.parameters, graphic } };
    const width = graphicCardLayout(graphic.text, graphic.size, graphic.padding).width;
    const blocked = (100 - width + 1) / 200;
    const at = structuredClone(project);
    const evidence = at.sourceReviews![0].visualProtection!;
    evidence.regions = [0, 1 - blocked].map((x, i) => ({
      ...evidence.regions[0], id: String(i), rect: { x, y: 0, width: blocked, height: 1 },
    }));
    const before = structuredClone(card);
    expect(reviewEditPlanGraphics(at, [card], [asset], "", checkpoint).omitted).toHaveLength(1);
    const result = finalizeEditPlanGraphics(at, [card], [asset], "Fai tu", checkpoint);
    expect(result.qualityReview.repairedOperationIds).toEqual([card.id]);
    const fitted = result.changes[0];
    expect(fitted).toMatchObject({ start: card.start, end: card.end, targetClipIds: card.targetClipIds,
      parameters: { graphic: { text: graphic.text } } });
    expect(fitted.parameters!.graphic!.size).toBeLessThan(graphic.size);
    expect(fitted.parameters!.graphic!.size).toBeGreaterThanOrEqual(graphic.size * 0.75);
    expect(clientPreflight(at, result.changes, [asset], checkpoint, "automatic").omitted).toEqual([]);
    expect(card).toEqual(before);
    for (const [source, request] of [
      [at, 'Keep the original size, place it in available space'],
      [{ ...at, referenceStyleBrief: "Match this example." }, ""],
    ] as const) {
      expect(finalizeEditPlanGraphics(source as EditProject, [card], [asset], request, checkpoint)
        .qualityReview.repairedOperationIds).toEqual([]);
    }
    const locked = { ...at, clips: [{ ...at.clips[0], locked: true }] };
    expect(() => finalizeEditPlanGraphics(locked, [card], [asset], "", checkpoint)).toThrow(/locked/);
  }, 20000);

  it("ends a movable automatic label before the frame fills, never retiming a linked cue or a direct request", () => {
    const at = structuredClone(project);
    const region = at.sourceReviews![0].visualProtection!.regions[0];
    Object.assign(region, { start: 2.75, rect: { x: 0, y: 0, width: 1, height: 1 } });
    const result = finalizeEditPlanGraphics(at, [safe], [asset], "", checkpoint);
    expect(result.qualityReview.repairedOperationIds).toEqual([safe.id]);
    expect(result.changes[0]).toMatchObject({ start: 1, end: 2.75, parameters: { graphic: { text: "30 domande" } } });
    expect(clientPreflight(at, result.changes, [asset], checkpoint, "automatic").omitted).toEqual([]);
    expect(finalizeEditPlanGraphics(at, [safe], [asset], "Place in available space", checkpoint).changes).toEqual([]);
    const cue = { ...operation("hit", "sound", { assetId: "cue", syncGraphicLabel: safe.label }), start: 3, end: 3.2 };
    const audio = { ...asset, kind: "audio" as const, id: "cue" };
    const together = finalizeEditPlanGraphics(at, [safe, cue], [asset, audio], "", checkpoint);
    expect(together.qualityReview.repairedOperationIds).toEqual([]);
    const verified = clientPreflight(at, together.changes, [asset, audio], checkpoint, "automatic");
    expect(verified.changes).toEqual([]);
    expect(verified.omittedSounds?.[0]?.missingGraphic).toBe(true);
    region.start = 1.15;
    expect(finalizeEditPlanGraphics(at, [safe], [asset], "", checkpoint).changes).toEqual([]);
  }, 20000);

  it("keeps valid work and records unsupported overlays instead of failing the entire edit", () => {
    const result = finalizeEditPlanGraphics(
      project,
      [grade, bad],
      [asset],
      "",
      checkpoint
    );
    expect(result.changes).toEqual([grade]);
    expect(result.changes[0]).toBe(grade);
    expect(result.qualityReview.repairedOperationIds).toEqual([]);
    expect(result.qualityReview.withdrawn).toEqual(
      reviewEditPlanGraphics(project, [grade, bad], [asset], "", checkpoint)
        .omitted
    );
  });

  it("never repositions an anchored highlight or a card with an explicit placement request", () => {
    expect(allowsAutomaticGraphicPlacement("Add the title 'Available space'.")).toBe(false);
    expect(allowsAutomaticGraphicPlacement("Use the title ‘Clear space’.")).toBe(false);
    expect(allowsAutomaticGraphicPlacement("Keep the card in place even if there is clear space elsewhere.")).toBe(false);
    expect(allowsAutomaticGraphicPlacement("Don’t reposition the title into available space.")).toBe(false);
    expect(allowsAutomaticGraphicPlacement("Non spostare il titolo nello spazio libero.")).toBe(false);
    expect(allowsAutomaticGraphicPlacement("Place 'Top tips' in available space without covering her face.")).toBe(true);
    expect(allowsAutomaticGraphicPlacement("Don't move the footage. Place the card in available space.")).toBe(true);
    expect(allowsAutomaticGraphicPlacement("Use the title ‘Today’s available space’.")).toBe(false);
    expect(allowsAutomaticGraphicPlacement("Find available space at the bottom left")).toBe(false);
    expect(allowsAutomaticGraphicPlacement('Add the title “Available space”')).toBe(false);
    for (const [graphic, request] of [
      [normalizeGraphic({ kind: "highlight", x: 50, y: 40, size: 15 }), ""],
      [{ ...safe.parameters.graphic!, y: 40 }, "Put the card over the face"],
    ] as const) {
      const blocked = { ...safe, parameters: { ...safe.parameters, graphic } };
      const result = finalizeEditPlanGraphics(
        project,
        [grade, blocked],
        [asset],
        request,
        checkpoint
      );
      expect(result.changes).toEqual([grade]);
      expect(result.qualityReview.repairedOperationIds).toEqual([]);
      expect(
        result.qualityReview.withdrawn.map(item => item.operationId)
      ).toEqual([blocked.id]);
    }
  });

  it("moves only the rejected card when the model supplies a position", () => {
    const feedback = [{ operationId: safe.id, label: safe.label, issues: [{ reason: "source-overlap" as const, detail: "face" }] }];
    const patch = (placement: unknown) => mergeGraphicRefinement([grade, safe], feedback, {
      summary: "Moved the card", corrections: [{ operationId: safe.id, placement }],
    }, () => { throw Error("A position repair must preserve the compiled operation"); });
    const result = patch({ x: 42, y: 79 });
    expect(result.changes[0]).toBe(grade);
    expect(result.changes[1]).toEqual({ ...safe, parameters: { ...safe.parameters, graphic: { ...safe.parameters.graphic, x: 42, y: 79 } } });
    expect(() => patch({ x: 42, y: 79, text: "Changed" })).toThrow();
    expect(() => patch({ x: -10, y: 79 })).toThrow();
  });

  it("finds the minimum legible size for four requested alert fields on a portrait edit", () => {
    const portrait: EditProject = { ...project, aspectRatio: "9:16" };
    const preset = GRAPHIC_PRESETS.find(item => item.name === "Phone alert · 06")!;
    const graphic = normalizeGraphic(instantiateGraphicPreset(preset.graphic, {
      x: 50, y: 40, size: 4,
      native: { values: { "text-1": "Promemoria", "text-2": "Rivedi il video", "text-3": "Chiudi", "text-4": "Salva" } },
    }))!;
    const alert = { ...safe, end: 6, parameters: { graphic, graphicMode: "create" as const } };
    const request = 'Add a small Phone alert · 06 with “Promemoria”, “Rivedi il video”, “Chiudi” and “Salva”. Place it in available space.';
    const { changes, qualityReview } = finalizeEditPlanGraphics(portrait, [grade, alert], [{ ...asset, width: 720, height: 1280 }], request, checkpoint);
    expect(qualityReview.withdrawn).toEqual([]);
    const saved = changes[1].parameters!.graphic!;
    expect(saved.native).toEqual(graphic.native);
    expect(saved.text).toEqual(graphic.text);
    expect(saved.secondaryText).toEqual(graphic.secondaryText);
    expect(nativeGraphicTextProblems(saved, "9:16")).toEqual([]);
    expect(nativeGraphicTextProblems({ ...saved, size: saved.size - 0.05 }, "9:16").length).toBeGreaterThan(0);
  });

  it.each([
    ["fixed size", "Let the selected examples guide their design. Keep the existing size.", true, "30 domande", 50, 80, 4],
    ["unverified native design", "Let the selected examples guide their design.", false, "30 domande", 50, 80, 4],
    ["unsupported copy", "Let the selected examples guide their design.", true, "Invented sponsor", 50, 80, 4],
    ["protected source overlap", "Let the selected examples guide their design.", true, "30 domande", 50, 40, 4],
    ["too little reading time", "Let the selected examples guide their design.", true, "30 domande", 50, 80, 1.12],
  ] as const)("holds a saved native cue for %s without moving it or changing another edit", (_case, request, realDesign, text, x, y, end) => {
    const binding = { exampleId: "example", layerId: "layer-1" };
    const nativeId = "motion-04fa5a546c86";
    const graphic = normalizeGraphic({ kind: "text", native: { id: nativeId, values: {} },
      text, size: 2, x, y, animation: "none" })!;
    const change = { ...safe, end, parameters: { graphicMode: "create" as const, styleSource: binding, graphic } };
    const before = structuredClone(change);
    const result = finalizeEditPlanGraphics(project, [grade, change], [asset], request, checkpoint, [
      { ...binding, nativeId: realDesign ? nativeId : "motion-0155c7d14f4e", palette: [] },
    ]);
    expect(result.changes).toEqual([grade]);
    expect(result.qualityReview.repairedOperationIds).toEqual([]);
    expect(result.qualityReview.withdrawn.map(item => item.operationId)).toEqual([change.id]);
    expect(change).toEqual(before);
  });

  it("fits a saved plate between a display and controls only on an undirected new title", { timeout: 20_000 }, () => {
    const binding = { exampleId: "chosen", layerId: "layer-3" };
    const nativeId = "motion-8fe360f467f8";
    const layer = { ...binding, nativeId, palette: [] };
    const footage = { ...asset, width: 270, height: 480 };
    const review = project.sourceReviews![0];
    const proof: EditProject = {
      ...project, captionStyle: "editorial-compact",
      transcript: [{ id: "speech", start: 1, end: 2, text: "Room 12", sourceClipId: "picture" }],
      sourceSpeech: [{ ...project.sourceSpeech![0], segments: [{
        id: "speech", start: 1, end: 3, text: "Room 12",
        words: [{ text: "Room", start: 1, end: 1.4 }, { text: "12", start: 1.4, end: 2 }],
      }] }],
      sourceReviews: [{ ...review, visualProtection: {
        ...review.visualProtection!, regions: [
          { id: "board", kind: "text", start: 0, end: 10, confidence: .95,
            rect: { x: .1, y: .09, width: .5, height: .55 } },
          { id: "control", kind: "demonstration", start: 0, end: 10, confidence: .95,
            rect: { x: .06, y: .76, width: .88, height: .1 } },
        ],
      } }],
    };
    const cue = { ...operation("title", "graphic", {
      graphicMode: "create", styleSource: binding,
      graphic: normalizeGraphic({ kind: "text", text: "Room", secondaryText: "12",
        native: { id: nativeId, values: {}, enter: 2 / 3, exit: .5 },
        x: 34, y: 82.5, size: 5.6, animation: "none" })!,
    }), end: 4 };
    const original = structuredClone(cue);
    const place = (request: string, id = nativeId) =>
      finalizeEditPlanGraphics(proof, [grade, cue], [footage], request, checkpoint, [], [{...layer, nativeId: id}]);
    const result = place("");
    expect(result.qualityReview.repairedOperationIds).toEqual(["title"]);
    expect(result.changes[0]).toBe(grade);
    const adjusted = result.changes[1];
    const {x, y, size} = adjusted.parameters!.graphic!;
    expect(size).toBeLessThan(5.6);
    expect(size).toBeGreaterThanOrEqual(4.9);
    expect(adjusted).toEqual({...cue, parameters:{...cue.parameters,
      graphic:{...cue.parameters!.graphic, x, y, size}}});
    expect(reviewEditPlanGraphics(proof, result.changes, [footage], "", checkpoint).omitted).toEqual([]);
    expect(changedNativeCuePresentation([cue], [adjusted]).get(cue.id)).toContain("size " + size);
    expect(place("Keep the title size unchanged.").changes).toEqual([grade]);
    expect(place("", "different-layer").changes).toEqual([grade]);
    const empty = { ...adjusted, parameters: { ...adjusted.parameters, graphic: {
      ...adjusted.parameters!.graphic!, text: "Room 12", secondaryText: "",
    } } };
    const emptyReview = reviewEditPlanGraphics(proof, [empty], [footage], "", checkpoint);
    expect(emptyReview.omitted[0]?.issues[0]?.detail).toContain("Both plates");
    expect(reviewEditPlanGraphics(proof, [empty], [footage], "Leave the second label blank.", checkpoint)
      .omitted.flatMap(d => d.issues).some(issue => issue.detail.includes("Both plates"))).toBe(false);
    // A taller display leaves no usable lane. A shorter one already fits.
    const board = proof.sourceReviews![0].visualProtection!.regions[0].rect;
    board.height = .56;
    expect(place("").changes).toEqual([grade]);
    board.height = .54;
    expect(place("").changes[1]?.parameters?.graphic?.size).toBe(5.6);
    expect(cue).toEqual(original);
  });

  it("translates an entire animated path and rechecks every frame without clamping its geometry", () => {
    const graphic = normalizeGraphic({
      ...safe.parameters.graphic!,
      y: 40,
      motion: [
        { at: 0, x: 48, y: 40, scale: 1, rotation: 0, easing: "ease-out" },
        { at: 1, x: 52, y: 40, scale: 1, rotation: 0 },
      ],
    })!;
    const blocked = { ...safe, parameters: { ...safe.parameters, graphic } };
    const result = finalizeEditPlanGraphics(
      project,
      [grade, blocked],
      [asset],
      "",
      checkpoint
    );
    expect(result.qualityReview.withdrawn).toEqual([]);
    const moved = result.changes[1].parameters!.graphic!;
    const dx = moved.x - graphic.x,
      dy = moved.y - graphic.y;
    expect(moved.motion).toEqual(
      graphic.motion!.map(frame => ({
        ...frame,
        x: frame.x + dx,
        y: frame.y + dy,
      }))
    );
    expect(
      reviewEditPlanGraphics(project, result.changes, [asset], "", checkpoint)
        .omitted
    ).toEqual([]);
  });

  it("jointly fits two verified native cues, avoids visible duplicate words and preserves their distinct editable slots", () => {
    const request = "Use a neutral cue for the first take and a distinct confirmation cue.";
    const frames: EditProject = { ...project, sourceReviews: project.sourceReviews!.map(review => ({
      ...review, visualProtection: { ...review.visualProtection!, observedText: [
        { id: "opening", start: 0, end: 4, text: "Friday", confidence: .9 },
        { id: "closing", start: 4, end: 8, text: "Tuesday", confidence: .9 },
      ] },
    })) };
    const sources = [
      { exampleId: "A", layerId: "layer-1", nativeId: "motion-04fa5a546c86", palette: [] },
      { exampleId: "B", layerId: "layer-2", nativeId: "motion-0155c7d14f4e", palette: [] },
    ];
    const cues = sources.map(({ exampleId, layerId, nativeId }, i) => ({
      ...safe, id: "cue-" + i, start: i ? 4 : 1, end: i ? 7 : 4,
      parameters: { graphicMode: "create" as const, styleSource: { exampleId, layerId },
        graphic: normalizeGraphic({ kind: "text", native: { id: nativeId, values: { "text-1": i ? "Tuesday" : "Friday" } },
          x: 50, y: 40, size: 2, secondaryText: "", animation: "none" })! },
    }));
    const input = [grade, ...cues];
    const initial = reviewEditPlanGraphics(frames, input, [asset], request, checkpoint, sources);
    const feedback = editPlanGraphicFeedback(frames, input, [asset], initial, checkpoint, request, sources);
    expect(feedback.rejected.map(item => item.requestedBeatLabel)).toEqual(["first take", "confirmation"]);
    expect(feedback.rejected.map(item => item.scene[0].visibleSourceText.map(line => line.text))).toEqual([["Friday"], ["Tuesday"]]);
    expect(feedback.rejected[0].scene[0].spokenSourcePhrases.map(phrase => phrase.text)).toContain("30 domande");
    const adjusted = finalizeEditPlanGraphics(frames, input, [asset], request, checkpoint, sources);
    expect(adjusted.qualityReview.withdrawn).toEqual([]);
    expect(adjusted.qualityReview.repairedOperationIds).toEqual(cues.map(c => c.id));
    expect(adjusted.changes[0]).toBe(grade);
    for (const [i, cue] of adjusted.changes.slice(1).entries()) {
      const saved = JSON.parse(JSON.stringify(cue.parameters!.graphic!));
      const controls = nativeGraphicTemplate(saved.native.id)!.controls.filter(control => control.type === "text");
      const primary = controls.find(field => (field.textSlot ?? 0) === 0)!;
      expect(primary.key).toBe("text-1");
      expect(nativeTextValue(primary, saved)).toBe(i ? "confirmation" : "first take");
      const badge = controls.find(field => field.textSlot === 1);
      if (badge) expect(nativeTextValue(badge, saved)).toBe("");
      expect(nativeGraphicTextProblems(saved, frames.aspectRatio)).toEqual([]);
      expect(cue).toMatchObject({ start: cues[i].start, end: cues[i].end, parameters: { styleSource: cues[i].parameters.styleSource } });
    }
    expect(reviewEditPlanGraphics(frames, adjusted.changes, [asset], request, checkpoint, sources).omitted).toEqual([]);
    const overlapping = [cues[0], { ...cues[1], start: 3.99 }];
    const overlappingReview = reviewEditPlanGraphics(frames, overlapping, [asset], request, checkpoint, sources);
    const conflicting = editPlanGraphicFeedback(frames, overlapping, [asset], overlappingReview, checkpoint, request, sources);
    expect(conflicting.rejected.every(item => item.requestedBeatLabel === undefined)).toBe(true);
    for (const direction of ['Do not add a cue for the first take or a confirmation cue.', 'Use a confirmation cue and a recap cue.', 'Use “The workshop” for the first take and a confirmation cue.']) {
      expect(editPlanGraphicFeedback(frames, input, [asset], initial, checkpoint, direction, sources).rejected.every(r => !r.requestedBeatLabel)).toBe(true);
    }
    for (const direction of [request + " Never move the title.", request + " Keep its existing size."]) {
      const fixed = finalizeEditPlanGraphics(frames, input, [asset], direction, checkpoint, sources);
      for (const cue of fixed.changes.filter(op => op.type === "graphic")) {
        expect(direction.includes("size") ? cue.parameters!.graphic!.size : cue.parameters!.graphic!.y).toBe(direction.includes("size") ? 2 : 40);
      }
    }
  });

  it("applies a compact joint copy, scale and anchor correction without changing quoted wording or a locked anchor", () => {
    const binding = { exampleId: "B", layerId: "layer-2" };
    const nativeId = "motion-fbec20bd16cb";
    const source = { ...binding, nativeId, palette: [] };
    const cue = { ...safe, parameters: { graphicMode: "create" as const, styleSource: binding, graphic: normalizeGraphic({
      kind: "text", native: { id: nativeId, values: { "text-2": "Old wording" } }, secondaryText: "", x: 40, y: 80, size: 2,
    })! } };
    const issue = [{ operationId: cue.id, label: cue.label, issues: [{ reason: "repeated-source-text" as const, detail: "Existing OCR" }] }];
    const correct = (request: string) => mergeGraphicRefinement([cue], issue, { summary: "Revise the same title", corrections: [
      { operationId: cue.id, nativeTitle: { text: "Fresh wording", size: 4, placement: { x: 50, y: 30 } } },
    ] }, compile, request, [source]);
    const fixed = correct("Add a new short cue.").changes[0];
    expect(fixed.parameters!.graphic).toMatchObject({ text: "Fresh wording", secondaryText: "", x: 50, y: 30, size: 4, native: { id: nativeId } });
    for (const locked of ['Keep the size.', 'Leave the title in place.', 'Use the exact text “Old wording”.'])
      expect(() => correct(locked)).toThrow();
    expect(() => mergeGraphicRefinement([cue], issue, { summary: "Change title", corrections: [
      { operationId: cue.id, nativeTitle: { text: "Fresh wording", secondaryText: "Badge" } },
    ] }, compile, "Leave the badge text empty.", [source])).toThrow();
  });

  it("reconciles the saved workshop cue reasons with their final lettering and keeps each design rationale", () => {
    const rows = [
      ["38fced2e-19dc-4d51-890b-b84bde058ece", "motion-0155c7d14f4e", "first take", "Grey lower thirds · two blocks",
        "A short neutral signpost for the original announcement, using the grey two-block lower-third layer from the second selected example with the brief's role label and the exact spoken detail 'Friday at 4'."],
      ["a47f1c4d-d3d5-4815-b15a-6f5ca86d45ea", "motion-6933cb4e83a6", "confirmation", "Blue lower thirds · opposing slide",
        "A visually distinct blue signpost that lands the moment the corrected day is spoken, using the blue opposing-slide lower-third layer from the first selected example with the role label and the exact spoken phrase 'Tuesday at 10'."],
    ];
    const cues = rows.map(([id, nativeId, text, , reason]) => ({
      ...operation(id, "graphic", { graphic: { ...GRAPHIC_PRESETS.find(p => p.graphic.native?.id === nativeId)!.graphic, text, secondaryText: "" } }), reason,
    }));
    const past = cues.map((op, i) => ({...op, parameters:{graphic:{...op.parameters!.graphic!, secondaryText: i ? "Tuesday at 10" : "Friday at 4"}}}));
    const fixed = reconcileNativeCueReasons([...cues, grade], changedNativeCuePresentation(past, cues));
    rows.forEach(([, , text, design], i) => {
      expect(fixed[i].reason).toContain(`The proposed cue reads “${text}”`);
      expect(fixed[i].reason).toContain(design);
      expect(fixed[i].reason).not.toMatch(/Friday at 4|Tuesday at 10/);
      expect(fixed[i].parameters).toBe(cues[i].parameters);
    });
    expect(fixed[2]).toBe(grade);
    const italian = cues.map(op => ({ ...op, reason: "In alto la seconda riga ripete l’orario del primo ciak." }));
    expect(reconcileNativeCueReasons(italian, changedNativeCuePresentation(past, italian)).map(op => op.reason))
      .toEqual(fixed.slice(0, 2).map(op => op.reason));
    expect(reconcileNativeCueReasons(cues, new Map())[0]).toBe(cues[0]);
  });

  it("prefers named signposts over a two-line duplicate of the concurrent captions while keeping the true native sources", () => {
    const request = "Use a neutral cue for the first take and a distinct confirmation cue. Let the selected examples guide their design.";
    const base: EditProject = { ...project, transcript: [
      { id: "c1", start: 1, end: 2, text: "The workshop starts" },
      { id: "c2", start: 2, end: 4, text: "Friday at 4, wait, wrong day." },
      { id: "c3", start: 4, end: 5.5, text: "The workshop starts Tuesday" },
      { id: "c4", start: 5.5, end: 7, text: "at 10 in the morning, bring a notebook." },
    ] };
    const sources = [
      { exampleId: "five", layerId: "layer-1", nativeId: "motion-04fa5a546c86", palette: [] },
      { exampleId: "five", layerId: "layer-2", nativeId: "motion-6933cb4e83a6", palette: [] },
      { exampleId: "six", layerId: "layer-2", nativeId: "motion-0155c7d14f4e", palette: [] },
    ];
    const titles = sources.slice(0, 2).map(({ exampleId, layerId, nativeId }, i) => ({
      ...safe, id: "cue" + i, start: i ? 4 : 1, end: i ? 7 : 4, parameters: {
        graphicMode: "create" as const, styleSource: { exampleId, layerId },
        graphic: normalizeGraphic({kind:"text", native:{id:nativeId,values:{}}, text:i?"starts Tuesday":"The workshop starts",
          secondaryText:i?"at 10 in the morning":"Friday at 4,", x:50,y:15,size:7,animation:"none"})!,
      },
    }));
    const result = finalizeEditPlanGraphics(base, titles, [asset], request, checkpoint, sources);
    expect(result.qualityReview.withdrawn).toEqual([]);
    expect(result.changes.map(op => op.parameters!.graphic!.text)).toEqual(["first take","confirmation"]);
    const qualifiedRequest = request.replace("confirmation cue.", "confirmation cue when the corrected details are spoken.");
    const fitted = finalizeEditPlanGraphics(base, result.changes, [asset], qualifiedRequest, checkpoint, sources);
    expect(fitted.changes[1].parameters!.graphic).toEqual({ ...result.changes[1].parameters!.graphic, text: "corrected" });
    expect(fitted.changes[0]).toEqual(result.changes[0]);
    expect(fitted.qualityReview.withdrawn).toEqual([]);
    expect(fitted.qualityReview.repairedOperationIds).toContain(result.changes[1].id);
    const wrongBeat = fitted.changes.map((op, i) => ({ ...op, parameters: { ...op.parameters,
      graphic: { ...op.parameters!.graphic!, text: i ? "first take" : "corrected" } } }));
    expect(reviewEditPlanGraphics(base, wrongBeat, [asset], qualifiedRequest, checkpoint, sources)
      .omitted.map(omission => omission.operationId)).toEqual(expect.arrayContaining(wrongBeat.map(op => op.id)));
    expect(reviewEditPlanGraphics(base, fitted.changes, [asset], qualifiedRequest, checkpoint, [])
      .omitted.map(omission => omission.operationId)).toContain(result.changes[1].id);
    const literal = qualifiedRequest + ' Use the exact title text "first take" and "confirmation" verbatim.';
    expect(finalizeEditPlanGraphics(base, result.changes, [asset], literal, checkpoint, sources)
      .changes.find(op => op.id === result.changes[1].id)?.parameters?.graphic).toEqual(result.changes[1].parameters!.graphic);
    expect(result.changes.every(op => !op.parameters!.graphic!.secondaryText)).toBe(true);
    expect(result.changes.map(op => op.parameters!.styleSource)).toEqual(titles.map(op => op.parameters.styleSource));
    expect([...changedNativeCuePresentation(titles, result.changes).values()]).toEqual([
      expect.stringMatching(/^“first take” \(x /), expect.stringMatching(/^“confirmation” \(x /),
    ]);
    const relocated = { ...titles[0], parameters: { ...titles[0].parameters, graphic: { ...titles[0].parameters.graphic, y: 78.9043 } } };
    expect(changedNativeCuePresentation(titles, [relocated]).get(relocated.id)).toBe("“The workshop starts” / “Friday at 4,” (x 50%, y 78.9%)");
    const verbatim = reviewEditPlanGraphics(base, titles, [asset], request + " Use the spoken words.", checkpoint, sources);
    expect(verbatim.omitted.flatMap(d => d.issues).some(issue => issue.detail.includes("editable captions"))).toBe(false);
    const earlierOnly = { ...base, transcript: base.transcript.map(c => ({...c,start:0,end:.9})) };
    expect(reviewEditPlanGraphics(earlierOnly, titles, [asset], request, checkpoint, sources).omitted
      .flatMap(d => d.issues).some(issue => issue.detail.includes("editable captions"))).toBe(false);
  });

  it("only offers a role modifier positively and directly tied to this cue in the human brief", () => {
    expect(requestedEditorialCueCopy("Add a comparison cue when the revised version is shown.").get("comparison"))
      .toEqual(["comparison", "revised"]);
    expect(requestedEditorialCueCopy("Usa un segnale di conferma quando vengono mostrati i dettagli aggiornati.").get("conferma"))
      .toEqual(["conferma", "aggiornati"]);
    expect(requestedEditorialCueCopy("Add a recap cue when the unconfirmed details are shown.").get("recap"))
      .toEqual(["recap"]);
    for (const instruction of ["Add a confirmation cue. The corrected details are spoken later.",
      "Add a confirmation cue when the corrected details are spoken if approved.",
      "Add a confirmation cue when the corrected details are spoken. Call it Confirmation."])
      expect(requestedEditorialCueCopy(instruction).get("confirmation")).toEqual(["confirmation"]);
    expect(requestedEditorialCueCopy("Add a comparison cue when the revised version is shown. Use the wording as written.").get("comparison"))
      .toEqual(["comparison"]);
    expect([...requestedEditorialCueCopy("Add a comparison cue when the revised version is shown. Add a correction cue when the revised version is shown.").values()])
      .toEqual([["comparison"], ["correction"]]);
  });

  it("preserves cancellation and source failures during finalization", () => {
    const canceled = new DOMException("Canceled", "AbortError");
    expect(() =>
      finalizeEditPlanGraphics(project, [grade, bad], [asset], "", () => {
        throw canceled;
      })
    ).toThrow(canceled);
    expect(() =>
      finalizeEditPlanGraphics(project, [grade, bad], [], "", checkpoint)
    ).toThrow(expect.objectContaining({ reason: "audit_missing_media" }));
  });

  it("preserves non-graphic execution failures and their original operation index", () => {
    const withCaptions = {
      ...project,
      transcript: [
        { id: "existing", start: 1, end: 4, text: "Already prepared" },
      ],
    } as EditProject;
    const caption = operation("duplicate", "caption", {
      text: "Different words",
    });
    expect(() =>
      reviewEditPlanGraphics(
        withCaptions,
        [grade, caption, safe],
        [asset],
        "",
        checkpoint
      )
    ).toThrow(
      expect.objectContaining({
        reason: "execution_caption_overlap",
        operationIndex: 1,
        operationType: "caption",
      })
    );
  });

  it("distinguishes missing source inventory from a graphic placement rejection", () => {
    expect(() =>
      reviewEditPlanGraphics(project, [grade], [], "", checkpoint)
    ).toThrow(expect.objectContaining({ reason: "audit_missing_media" }));
  });

  it("uses the same composed timeline and guard on client and server, then preserves voice and valid operation identity", () => {
    const assets = editPlanQualityAssets([asset], []);
    const original = [grade, bad];
    const review = reviewEditPlanGraphics(
      project,
      original,
      assets,
      "",
      checkpoint
    );
    expect(review).toEqual(
      clientPreflight(project, original, assets, checkpoint, { request: "" })
    );
    expect(review.omitted[0].issues.map(issue => issue.reason)).toEqual(
      expect.arrayContaining(["source-overlap", "unsupported-source-copy"])
    );
    const feedback = editPlanGraphicFeedback(
      project,
      original,
      assets,
      review,
      checkpoint
    );
    expect(feedback.geometry.protectedRegions[0]).toMatchObject({
      regionId: "face",
      samples: [
        { time: 0, canvasPercent: { x: 30, y: 20, width: 40, height: 40 } },
        expect.anything(),
        expect.anything(),
      ],
    });
    const repaired = mergeGraphicRefinement(
      original,
      review.omitted,
      {
        summary: "Source-supported emphasis and grade",
        corrections: [{ operationId: bad.id, operation: safe }],
      },
      compile
    );
    expect(repaired.changes[0]).toBe(grade);
    expect(repaired.changes[1].id).toBe(bad.id);
    expect(
      reviewEditPlanGraphics(project, repaired.changes, assets, "", checkpoint)
        .omitted
    ).toEqual([]);
    const result = executeAutonomousPlan(project, repaired.changes, assets);
    expect(
      result.clips
        .filter(clip => clip.assetId === asset.id)
        .every(clip => clip.volume === 1)
    ).toBe(true);
    expect(result.sourceSpeech).toEqual(project.sourceSpeech);
    expect(result.clips.find(clip => clip.graphic)?.graphic?.text).toBe(
      "30 domande"
    );
  });

  it("can replace an unsupported overlay with bounded color without changing speech, source clocks or accepted framing and grade", () => {
    const framing = operation("framing", "style", {
      visual: { scale: 1.04, x: 2 },
    });
    const original = [grade, framing, bad];
    const savedOriginal = structuredClone(original);
    const review = reviewEditPlanGraphics(
      project,
      original,
      [asset],
      "",
      checkpoint
    );
    const repaired = mergeGraphicRefinement(
      original,
      review.omitted,
      {
        summary: "Subtle local color with the original framing and grade",
        corrections: [
          {
            operationId: bad.id,
            operation: operation("temporary", "style", {
              saturation: 1.05,
            }),
          },
        ],
      },
      compile
    );
    expect(repaired.changes[0]).toBe(grade);
    expect(repaired.changes[1]).toBe(framing);
    expect(original).toEqual(savedOriginal);
    expect(repaired.changes[2]).toMatchObject({
      id: bad.id,
      type: "style",
      start: 1,
      end: 4,
    });
    expect(
      reviewEditPlanGraphics(project, repaired.changes, [asset], "", checkpoint)
        .omitted
    ).toEqual([]);
    const result = executeAutonomousPlan(project, repaired.changes, [asset]);
    expect(result.sourceSpeech).toEqual(project.sourceSpeech);
    expect(
      result.clips
        .filter(clip => clip.assetId === asset.id)
        .map(clip => [
          clip.start,
          clip.duration,
          clip.inPoint,
          clip.outPoint,
          clip.volume,
        ])
    ).toEqual([
      [0, 1, 0, 1, 1],
      [1, 3, 1, 4, 1],
      [4, 6, 4, 10, 1],
    ]);
    expect(result.clips.find(clip => clip.start === 1)).toMatchObject({
      contrast: 1.03,
      saturation: 1.05,
      visual: { scale: 1.04, x: 2, opacity: 1 },
    });
  });

  it("rejects the opacity-zero correction that otherwise passes graphic preflight and hides the source", () => {
    const invisible = operation("invisible", "style", {
      visual: { opacity: 0 },
    });
    // The general executor permits intentional opacity edits; a repair must
    // enforce its narrower scope before it reaches that executor.
    expect(
      reviewEditPlanGraphics(project, [invisible], [asset], "", checkpoint)
        .omitted
    ).toEqual([]);
    const unchecked = executeAutonomousPlan(project, [invisible], [asset]);
    const hiddenSource = unchecked.clips.find(clip => clip.start === 1)!;
    expect(visualFrame(hiddenSource, 2).opacity).toBe(0);
    const original = [grade, bad];
    const savedOriginal = structuredClone(original);
    const review = reviewEditPlanGraphics(
      project,
      original,
      [asset],
      "",
      checkpoint
    );
    expect(() =>
      mergeGraphicRefinement(
        original,
        review.omitted,
        {
          summary: "Claimed safe emphasis",
          corrections: [{ operationId: bad.id, operation: invisible }],
        },
        compile
      )
    ).toThrow(expect.objectContaining({ reason: "graphic_refinement_scope" }));
    expect(original).toEqual(savedOriginal);
  });

  it.each([
    { visual: { crop: { left: 40 } } },
    { visual: { x: 100 } },
    { visual: { y: -100 } },
    { visual: { scale: 1.04 } },
    { visual: { rotation: 90 } },
    { visual: { entrance: { kind: "dissolve", duration: 3 } } },
    { visual: { exit: { kind: "dissolve", duration: 3 } } },
    { visual: { keyframes: [{ time: 1, opacity: 0 }] } },
    { fit: "cover" },
    { fit: "contain" },
    { fadeIn: 3 },
    { fadeOut: 3 },
    { brightness: -1 },
    { exposure: 2 },
    { saturation: 0 },
    { temperature: Number.NaN },
    { highlights: Number.POSITIVE_INFINITY },
    { tint: "0.1" },
  ])(
    "rejects source-changing or unbounded style fallbacks without normalization: %j",
    parameters => {
      const review = reviewEditPlanGraphics(
        project,
        [bad],
        [asset],
        "",
        checkpoint
      );
      let compiled = false;
      expect(() =>
        mergeGraphicRefinement(
          [bad],
          review.omitted,
          {
            summary: "Claimed repair",
            corrections: [
              {
                operationId: bad.id,
                operation: { ...bad, type: "style", parameters },
              },
            ],
          },
          raw => {
            compiled = true;
            return compile(raw);
          }
        )
      ).toThrow(
        expect.objectContaining({ reason: "graphic_refinement_scope" })
      );
      expect(compiled).toBe(false);
    }
  );

  it("rejects unsafe controls introduced during compilation", () => {
    const review = reviewEditPlanGraphics(
      project,
      [bad],
      [asset],
      "",
      checkpoint
    );
    const correction = operation("temporary", "style", { saturation: 1.05 });
    expect(() =>
      mergeGraphicRefinement(
        [bad],
        review.omitted,
        {
          summary: "Subtle color",
          corrections: [{ operationId: bad.id, operation: correction }],
        },
        () => [
          {
            ...correction,
            parameters: { saturation: 1.05, visual: { opacity: 0 } },
          },
        ]
      )
    ).toThrow(expect.objectContaining({ reason: "graphic_refinement_scope" }));
  });

  it("records a deliberate withdrawal using an observed reason and keeps all other operations unchanged", () => {
    const review = reviewEditPlanGraphics(
      project,
      [grade, bad],
      [asset],
      "",
      checkpoint
    );
    const result = mergeGraphicRefinement(
      [grade, bad],
      review.omitted,
      {
        summary: "Retain the clear source; omit overlapping title",
        corrections: [
          { operationId: bad.id, withdraw: { reason: "source-overlap" } },
        ],
      },
      compile
    );
    expect(result.changes).toEqual([grade]);
    expect(result.changes[0]).toBe(grade);
    expect(result.qualityReview.withdrawn).toMatchObject([
      { operationId: bad.id, issues: [{ reason: "source-overlap" }] },
    ]);
  });

  it.each([
    { type: "sound", parameters: { assetId: "catalog:chill-lofi" } },
    {
      type: "broll",
      parameters: { prompt: "new generation", mediaKind: "image" },
    },
    { type: "caption", parameters: { text: "new speech" } },
    { type: "style", parameters: { volume: 0.1 } },
    { type: "style", parameters: { fadeIn: 1 } },
    { type: "style", parameters: { contrast: 2 } },
    { type: "style", parameters: { contrast: 1.05 } },
    { type: "graphic", targetClipIds: ["unrelated"] },
    { type: "graphic", start: 0 },
    { type: "graphic", end: 8 },
    {
      type: "graphic",
      parameters: { graphicMode: "update", graphic: safe.parameters!.graphic },
    },
  ])("rejects new scope or authorization: %j", patch => {
    const review = reviewEditPlanGraphics(
      project,
      [grade, bad],
      [asset],
      "",
      checkpoint
    );
    expect(() =>
      mergeGraphicRefinement(
        [grade, bad],
        review.omitted,
        {
          summary: "Changed",
          corrections: [
            { operationId: bad.id, operation: { ...safe, ...patch } },
          ],
        },
        compile
      )
    ).toThrow(expect.objectContaining({ reason: "graphic_refinement_scope" }));
  });

  it.each([
    { summary: "Claimed repair", corrections: [] },
    {
      summary: "Claimed repair",
      corrections: [{ operationId: "grade", operation: safe }],
    },
    {
      summary: "Claimed repair",
      corrections: [{ operationId: bad.id, withdraw: { reason: "invented" } }],
    },
    {
      summary: "Claimed repair",
      corrections: [{ operationId: bad.id, operation: safe }],
      changes: [],
    },
  ])(
    "rejects malformed, incomplete and immutable-operation rewrites: %j",
    response => {
      const review = reviewEditPlanGraphics(
        project,
        [grade, bad],
        [asset],
        "",
        checkpoint
      );
      expect(() =>
        mergeGraphicRefinement([grade, bad], review.omitted, response, compile)
      ).toThrow(
        expect.objectContaining({ reason: "graphic_refinement_invalid" })
      );
    }
  );

  it("does not turn cancellation into a repairable rejection", () => {
    const aborted = new DOMException("Canceled", "AbortError");
    expect(() =>
      reviewEditPlanGraphics(project, [bad], [asset], "", () => {
        throw aborted;
      })
    ).toThrow(aborted);
  });
});
