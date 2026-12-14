import { describe, expect, it } from "vitest";
import type { Asset, EditOperation, EditProject } from "./workspace";
import { buildEditPlanningContext } from "./edit-planning-context";
import { preflightAutonomousPlan } from "./autonomous-execution";
import { normalizeGraphic } from "./motion-graphics";
import {
  normalizeEditorialCoverage,
  preservedSourceScenes,
  reconcileEditorialCoverage,
  reviewAppliedEditorialCoverage,
  reviewEditorialCoverage,
} from "./editorial-coverage";

const asset = {
  id: "source",
  kind: "video",
  status: "ready",
  duration: 10,
} as Asset;
const project: EditProject = {
  id: "edit",
  title: "Test",
  template: "",
  status: "draft",
  platform: "instagram",
  playhead: 0,
  createdAt: "",
  updatedAt: "",
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
  duration: 10,
  aspectRatio: "9:16",
  transcript: [],
  clips: [0, 5].map((start, index) => ({
    id: `clip-${index}`,
    assetId: asset.id,
    track: "video" as const,
    label: "Speech",
    start,
    duration: 5,
    inPoint: start,
    outPoint: start + 5,
    locked: false,
    color: "#fff",
  })),
  sourceSpeech: [
    {
      assetId: asset.id,
      segments: [
        {
          id: "speech-a",
          start: 0,
          end: 4,
          text: "First demonstration",
          words: [],
        },
        { id: "speech-b", start: 5, end: 9, text: "The result", words: [] },
      ],
    },
  ],
  sourceReviews: [
    {
      assetId: asset.id,
      reviewedAt: "2026-11-11",
      summary: "",
      captions: "absent",
      audio: "present",
      captionNote: "",
      audioNote: "",
      moments: [],
      observations: [
        {
          start: 0,
          end: 5,
          visualEvidence: "Speaker demonstrates the first step with a red prop",
          audioEvidence: "First demonstration",
          confidence: 0.9,
        },
        {
          start: 5,
          end: 10,
          visualEvidence: "Speaker shows the result with a blue prop",
          audioEvidence: "The result",
          confidence: 0.9,
        },
      ],
    },
  ],
};
const context = buildEditPlanningContext(project, [asset]);
const preserve = () =>
  context.scenes.map((scene, index) => ({
    sceneId: scene.id,
    purpose: index
      ? "Deliver the demonstrated result"
      : "Establish the first step",
    decision: "preserve",
    reason: index
      ? "The blue prop and measured explanation show the result clearly."
      : "The red prop demonstrates the step during the speaker's complete explanation.",
    evidence: { speechIds: scene.speechIds, observationIndexes: [0] },
    operationIndexes: [] as number[],
  }));
const operation = (
  id: string,
  type: EditOperation["type"],
  patch: Partial<EditOperation> = {}
): EditOperation => ({
  id,
  type,
  start: 0,
  end: 5,
  label: id,
  reason: "A measured change",
  confidence: 0.9,
  intensity: "light",
  targetClipIds: ["clip-0"],
  status: "proposed",
  ...patch,
});
const cosmetic = [
  operation("grade", "style", { parameters: { contrast: 1.05 } }),
  operation("zoom", "style", { parameters: { visual: { scale: 1.1 } } }),
  ...Array.from({ length: 4 }, (_, index) =>
    operation(`sfx-${index}`, "sound", {
      parameters: { assetId: "catalog:cue", volume: 0.1 },
    })
  ),
];

describe("source-linked editorial coverage", () => {
  it("checks a take selection on the original scene clock, including the discarded tail", () => {
    const single = {
      ...project,
      clips: [{ ...project.clips[0], duration: 10, outPoint: 10 }],
    };
    const observed = buildEditPlanningContext(single, [asset]);
    expect(observed.scenes.map(s => s.start)).toEqual([0, 5]);
    const keep = (sourceIn: number) =>
      operation("keep", "trim", { parameters: { sourceIn } });
    const review = (index: number, change: EditOperation) => {
      const decisions = preserve();
      decisions[index] = {
        ...decisions[index],
        decision: "improve",
        reason: "Remove the abandoned take and keep its complete replacement.",
        operationIndexes: [0],
      };
      return reviewEditorialCoverage(decisions, single, observed, [change]);
    };
    for (const [sourceIn, discarded] of [[0, 1], [5, 0]]) {
      const change = keep(sourceIn);
      const report = review(discarded, change);
      expect(report.status).toBe("accounted");
      expect(reviewAppliedEditorialCoverage(report, single, observed, [change]).status)
        .toBe("accounted");
      expect(preflightAutonomousPlan(single, [change], [asset], undefined, "automatic",
        preservedSourceScenes(report, observed, [change])).changes).toEqual([change]);
      expect(reviewAppliedEditorialCoverage(report, single, observed, []).status)
        .toBe("partial");
    }
    // Dropping a later take cannot improve an unchanged earlier scene.
    expect(review(0, keep(0)).scenes[0].issues).toContain("unchanged-operation");
    expect(review(1, { ...keep(0), targetClipIds: ["elsewhere"] }).scenes[1].issues)
      .toContain("unrelated-operation");
    // A retained later take is now at the beginning of the program.
    expect(review(1, keep(5)).scenes[1].issues).toEqual([]);
  });

  it("prevents a preserved shot from becoming a one-frame flash without vetoing a directed removal", () => {
    const prepared = { ...project, proposedChanges: [] };
    const cut = operation("drop-outro", "silence", { start: 5 + 1 / 30, end: 10, targetClipIds: ["clip-1"] });
    const run = (decision: string, request: string) => {
      const decisions = preserve();
      decisions[1] = { ...decisions[1], decision, operationIndexes: decision === "improve" ? [0] : [] };
      const review = reviewEditorialCoverage(decisions, prepared, context, [cut]);
      return preflightAutonomousPlan(prepared, [cut], [asset], undefined, { request },
        preservedSourceScenes(review, context, [cut]));
    };
    for (const request of ["", "Fai tu!", "Preserve the outro"])
      expect(() => run("preserve", request)).toThrow(/only a flash/);
    expect(run("improve", "Cut the outro after the first frame").changes).toEqual([cut]);
  });

  it("checks actual unique exposure across splits, repeats, original short beats and speed changes", () => {
    const scene = { assetId: asset.id, start: 5, end: 10, sourceStart: 5, sourceEnd: 10 };
    const run = (pieces: [number, number, number?][], preserved = scene) => {
      let start = 5;
      const tail = pieces.map(([inPoint, outPoint, speed = 1], i) => {
        const duration = (outPoint - inPoint) / speed;
        const clip = { ...project.clips[1], id: `tail-${i}`, inPoint, outPoint, speed, start, duration };
        start += duration;
        return clip;
      });
      return preflightAutonomousPlan(
        { ...project, clips: [project.clips[0], ...tail], duration: start, proposedChanges: [] },
        [], [asset], undefined, "automatic", [preserved]
      );
    };
    expect(run([[5, 5.25], [5.25, 5.5]]).changes).toEqual([]);
    expect(() => run([[5, 5.3], [5.1, 5.4]])).toThrow(/only a flash/);
    expect(() => run([[5, 5.9, 2]])).toThrow(/only a flash/);
    expect(() => run([[5, 5.2, 0.25]])).toThrow(/only a flash/);
    expect(run([[5, 5.8, 2], [5.2, 5.4]]).changes).toEqual([]);
    expect(run([[5, 5.2]], { ...scene, end: 5.2, sourceEnd: 5.2 }).changes).toEqual([]);
    expect(run([[5, 5.4, 2]], { ...scene, end: 5.2, sourceEnd: 5.4 }).changes).toEqual([]);
  });

  it("checks a standalone speed-up against the combined lines of one preserved card", () => {
    const run = (speed: number, title: string, regionId = "card") => {
      const observed = { start: 6, end: 10, confidence: 0.95 };
      const prepared = {
        ...project, proposedChanges: [],
        sourceReviews: [{
          ...project.sourceReviews![0],
          visualProtection: {
            version: 1 as const, sourceDuration: 10, coverage: "partial" as const,
            reviewedRanges: [{ start: 5, end: 10 }], regions: [],
            observedText: [
              { ...observed, id: "title", text: title, regionId },
              { ...observed, id: "button", text: "Discover the full result here", regionId: "card" },
            ],
          },
        }],
      };
      const fast = operation("faster", "pacing", {
        start: 5, end: 10, targetClipIds: ["clip-1"], parameters: { speed },
      });
      const review = reviewEditorialCoverage(preserve(), prepared, context, [fast]);
      return preflightAutonomousPlan(prepared, [fast], [asset], undefined, { request: "" },
        preservedSourceScenes(review, context, [fast]));
    };
    const title = "The demonstration is now complete";
    expect(() => run(2, title)).toThrow(/on-screen text/);
    expect(run(1.5, title).changes).toHaveLength(1);
    expect(run(2, title, "another-region").changes).toHaveLength(1);
    expect(run(2, "Discover the full result here!").changes).toHaveLength(1);
  });

  it("counts reading time inside observed text, excluding the lead-in to an animated card", () => {
    const run = (start: number, confidence = 0.95, from = 6) => {
      const prepared = {
        ...project, proposedChanges: [],
        sourceReviews: [{
          ...project.sourceReviews![0],
          visualProtection: {
            version: 1 as const, sourceDuration: 10, coverage: "partial" as const,
            reviewedRanges: [{ start: 5, end: 10 }], regions: [],
            observedText: [{ id: "card", text: "Discover the full result here", start: from, end: 10, confidence }],
          },
        }],
      };
      const cut = operation("shorten-outro", "silence", { start, end: 10, targetClipIds: ["clip-1"] });
      return preflightAutonomousPlan(prepared, [cut], [asset], undefined, { request: "" },
        [{ assetId: asset.id, start: 5, end: 10, sourceStart: 5, sourceEnd: 10 }]);
    };
    expect(() => run(6)).toThrow(/on-screen text/);
    expect(() => run(7.2)).toThrow(/on-screen text/);
    expect(run(7.25).changes).toHaveLength(1);
    expect(run(6, 0.4).changes).toHaveLength(1);
    expect(run(6, 0.95, 4).changes).toHaveLength(1);
  });

  it("protects the source frames of a preserved ending even after the last spoken word", () => {
    const prepared = { ...project, proposedChanges: [] };
    const cut = operation("drop-outro", "silence", { start: 5, end: 10, targetClipIds: ["clip-1"] });
    const decisions = preserve();
    const preflight = (ops: EditOperation[], draft: EditProject = prepared) => {
      const observed = buildEditPlanningContext(draft, [asset]);
      const review = reviewEditorialCoverage(decisions, draft, observed, ops);
      return preflightAutonomousPlan(draft, ops, [asset], undefined, "automatic",
        preservedSourceScenes(review, observed, ops));
    };
    expect(() => preflight([cut])).toThrow(/removes the entire 5.00–10.00s scene/);
    expect(preflight([]).changes).toEqual([]);
    // Keeping part of the end card is a creative timing decision. A ripple
    // before it changes the program clock but leaves the source ending.
    for (const [start, end] of [[8, 10], [2, 3]]) {
      const partial = { ...cut, start, end, targetClipIds: [start < 5 ? "clip-0" : "clip-1"] };
      expect(preflight([partial]).changes).toEqual([partial]);
    }
    const sameEnding = {
      ...prepared, duration: 15,
      clips: [...project.clips, { ...project.clips[1], id: "repeated-ending", start: 10 }],
    };
    expect(preflight([cut], sameEnding).changes).toEqual([cut]);
    // A directed deletion classified as an improvement has no contradictory
    // preservation instruction. Explicit operation application remains available.
    decisions[1] = { ...decisions[1], decision: "improve", operationIndexes: [0] };
    expect(preflight([cut]).changes).toEqual([cut]);
    expect(preflightAutonomousPlan(prepared, [cut], [asset]).changes).toEqual([cut]);
  });

  it("does not call grade, zoom and four SFX a resolved content improvement", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      purpose: "Explain the missing step",
      operationIndexes: cosmetic.map((_, index) => index),
    };
    const result = reviewEditorialCoverage(
      decisions,
      project,
      context,
      cosmetic
    );
    expect(result.status).toBe("partial");
    expect(result.scenes[0].issues).toEqual(["cosmetic-only"]);
    expect(result.scenes[1].issues).toEqual([]);
  });

  it("accepts evidence-supported preservation without forcing any new effects", () => {
    const result = reviewEditorialCoverage(preserve(), project, context, []);
    expect(result.status).toBe("accounted");
    expect(result.scenes.every(scene => scene.decision === "preserve")).toBe(
      true
    );
    expect(
      reviewEditorialCoverage(preserve(), project, context, cosmetic).status
    ).toBe("accounted");
  });

  it("does not let decorative catalog broll stand in for a missing demonstration", () => {
    const imported = {
      ...asset,
      id: "imported-frame",
      catalog: { id: "stock-frame" },
    } as Asset;
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [0],
    };
    for (const assetId of ["shared:stock-frame", imported.id]) {
      const frame = operation("frame", "broll", { parameters: { assetId } });
      const checked = reviewEditorialCoverage(
        decisions,
        project,
        context,
        [frame],
        [imported]
      );
      expect(checked.status).toBe("partial");
      expect(checked.scenes[0].issues).toContain("cosmetic-only");
      expect(
        reviewAppliedEditorialCoverage(
          checked,
          project,
          context,
          [frame],
          [imported]
        ).status
      ).toBe("partial");
      expect(
        reviewEditorialCoverage(
          preserve(),
          project,
          context,
          [frame],
          [imported]
        ).status
      ).toBe("accounted");
    }
  });

  it("accepts a source-linked supporting shot and binds it to the stable operation ID", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [1],
    };
    const supporting = operation("support", "broll", {
      parameters: { assetId: "owned-detail" },
    });
    const result = reviewEditorialCoverage(decisions, project, context, [
      cosmetic[0],
      supporting,
    ]);
    expect(result.status).toBe("accounted");
    expect(result.scenes[0].operationIds).toEqual(["support"]);
    expect(
      reviewAppliedEditorialCoverage(result, project, context, [supporting])
        .status
    ).toBe("accounted");
  });

  it("retains missing speech or source limitations as unresolved, without inventing extra edits", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "blocked",
      reason:
        "The source does not contain the spoken explanation needed for this step.",
    };
    const result = reviewEditorialCoverage(
      decisions,
      project,
      context,
      cosmetic
    );
    expect(result.status).toBe("partial");
    expect(result.scenes[0].issues).toContain("unresolved-source");
    expect(result.scenes[0].reason).toContain("does not contain");
  });

  it("cannot preserve an unobserved source or pass an empty source review", () => {
    const unknown = { ...project, sourceReviews: [], sourceSpeech: [] };
    const unknownContext = buildEditPlanningContext(unknown, [asset]);
    const result = reviewEditorialCoverage(
      preserve(),
      unknown,
      unknownContext,
      []
    );
    expect(result.status).toBe("partial");
    expect(
      result.scenes.every(scene => scene.issues.includes("missing-evidence"))
    ).toBe(true);
    expect(
      reviewEditorialCoverage([], project, { scenes: [] }, []).status
    ).toBe("partial");
    const noPicture = buildEditPlanningContext(unknown, []);
    expect(reviewEditorialCoverage([], unknown, noPicture, []).status).toBe(
      "partial"
    );
  });

  it("makes omitted scene decisions, duplicate scenes and mismatched evidence visible", () => {
    expect(
      reviewEditorialCoverage(preserve().slice(0, 1), project, context, [])
        .scenes[1].issues
    ).toContain("missing-decision");
    const duplicate = preserve();
    duplicate.push(duplicate[0]);
    expect(
      reviewEditorialCoverage(duplicate, project, context, []).scenes[0].issues
    ).toContain("missing-decision");
    const invalid = preserve();
    invalid[0].evidence = {
      speechIds: ["speech:999"],
      observationIndexes: [77],
    };
    expect(
      reviewEditorialCoverage(invalid, project, context, []).scenes[0].issues
    ).toEqual(expect.arrayContaining(["missing-evidence", "invalid-evidence"]));
  });

  it("keeps an internal timeline gap unresolved when the surrounding scenes are preserved", () => {
    const gapped = {
      ...project,
      clips: [
        project.clips[0],
        { ...project.clips[1], start: 7, duration: 3, outPoint: 8 },
      ],
    };
    const gapContext = buildEditPlanningContext(gapped, [asset]);
    const decisions = gapContext.scenes
      .filter(scene => scene.pictureAvailable)
      .map(scene => ({
        sceneId: scene.id,
        purpose: "Keep the demonstrated source",
        decision: "preserve",
        reason:
          "The source shows the demonstration during its complete explanation.",
        evidence: { speechIds: scene.speechIds, observationIndexes: [0] },
        operationIndexes: [],
      }));
    const checked = reviewEditorialCoverage(decisions, gapped, gapContext, []);
    expect(checked.status).toBe("partial");
    expect(
      checked.scenes.find(scene => scene.start === 5 && scene.end === 7)?.issues
    ).toEqual(expect.arrayContaining(["missing-decision", "missing-evidence"]));
  });

  it("does not count duplicate source footage or already-present caption text as new content", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [0],
    };
    const captioned = {
      ...project,
      transcript: [
        {
          id: "caption",
          start: 0,
          end: 5,
          text: "First demonstration!",
          words: [],
        },
      ],
    };
    for (const unchanged of [
      operation("same-picture", "broll", {
        parameters: { assetId: asset.id, sourceIn: 0 },
      }),
      operation("same-caption", "caption", {
        parameters: { text: "first demonstration" },
      }),
    ]) {
      expect(
        reviewEditorialCoverage(decisions, captioned, context, [unchanged])
          .scenes[0].issues
      ).toContain("unchanged-operation");
    }
  });

  it("rejects generic preservation without a source-based reason", () => {
    const decisions = preserve();
    decisions[0].reason = "";
    expect(
      reviewEditorialCoverage(decisions, project, context, []).scenes[0].issues
    ).toContain("missing-reason");
  });

  it("does not count a content operation on another scene", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [0],
    };
    const elsewhere = operation("elsewhere", "broll", {
      start: 5,
      end: 10,
      parameters: { assetId: "detail" },
    });
    expect(
      reviewEditorialCoverage(decisions, project, context, [elsewhere])
        .scenes[0].issues
    ).toContain("unrelated-operation");
  });

  it("does not count a split, unchanged trim, move or playback speed as content improvement", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [0],
    };
    for (const unchanged of [
      operation("trim", "trim", { parameters: { sourceIn: 0 } }),
      operation("move", "move", { parameters: { destination: 0 } }),
      operation("speed", "pacing", { parameters: { speed: 1 } }),
    ])
      expect(
        reviewEditorialCoverage(decisions, project, context, [unchanged])
          .scenes[0].issues
      ).toContain("unchanged-operation");
    expect(
      reviewEditorialCoverage(decisions, project, context, [
        operation("split", "split"),
      ]).scenes[0].issues
    ).toContain("cosmetic-only");
  });

  it("does not count a color-only or identical graphic update as a new explanation", () => {
    const graphic = normalizeGraphic({
      kind: "text",
      text: "First demonstration",
      x: 35,
      color: "#ffffff",
    })!;
    const withGraphic = {
      ...project,
      clips: [...project.clips, { ...project.clips[0], id: "card", graphic }],
    };
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [0],
    };
    for (const replacement of [graphic, { ...graphic, color: "#ff0000" }]) {
      const update = operation("update", "graphic", {
        targetClipIds: ["card"],
        parameters: { graphicMode: "update", graphic: replacement },
      });
      expect(
        reviewEditorialCoverage(decisions, withGraphic, context, [update])
          .scenes[0].issues
      ).toContain("unchanged-operation");
    }
  });

  it("keeps an objective unresolved when graphic correction becomes color or withdrawal", () => {
    const decisions = preserve();
    decisions[0] = {
      ...decisions[0],
      decision: "improve",
      operationIndexes: [0],
    };
    const original = operation("card", "graphic", {
      parameters: {
        graphic: normalizeGraphic({
          kind: "text",
          text: "First demonstration",
        })!,
      },
    });
    const reviewed = reviewEditorialCoverage(decisions, project, context, [
      original,
    ]);
    expect(reviewed.status).toBe("accounted");
    expect(
      reconcileEditorialCoverage(reviewed, [{ ...cosmetic[0], id: "card" }])
        .scenes[0].issues
    ).toContain("cosmetic-only");
    expect(reconcileEditorialCoverage(reviewed, []).scenes[0].issues).toContain(
      "missing-operation"
    );
    expect(
      reviewAppliedEditorialCoverage(reviewed, project, context, []).status
    ).toBe("partial");
  });

  it("reconciles an older rationale that claims a withheld cue was delivered", () => {
    const original = reviewEditorialCoverage(preserve(), project, context, []);
    const reason = "The distinct confirmation cue now labels the corrected details.";
    const saved = { ...original, scenes: original.scenes.map((scene, index) =>
      index === 0 ? { ...scene, decision: "improve" as const, reason, operationIds: ["trim", "withheld-title"] } : scene
    ) };
    const retained = operation("trim", "trim", { start: 0, end: 3 });
    const reconciled = reconcileEditorialCoverage(saved, [retained]);
    expect(reconciled.scenes[0].reason).toBe(retained.label);
    expect(reconciled.scenes[0].retainedOperations).toEqual([{ id: "trim", label: retained.label }]);
    expect(reconciled.scenes[0].issues).toContain("missing-operation");
    expect(normalizeEditorialCoverage(reconciled)?.scenes[0].reason).toBe(reconciled.scenes[0].reason);
    expect(reconciled.scenes[1].reason).toBe(original.scenes[1].reason);
  });
  it("reports the final displayed cue copy when a retained operation was reworded", () => {
    const original = reviewEditorialCoverage(preserve(), project, context, []);
    const saved = { ...original, scenes: original.scenes.map((scene, index) =>
      index === 0 ? { ...scene, decision: "improve" as const, reason: "The screen says Old copy.", operationIds: ["title"] } : scene
    ) };
    const retained = operation("title", "graphic", { start: 0, end: 3 });
    const result = reconcileEditorialCoverage(saved, [retained], new Map([["title", "“first take”"]]));
    expect(result.scenes[0].reason).toBe("The proposed cue reads “first take”.");
    expect(result.scenes[1]).toEqual(original.scenes[1]);
  });
  it("does not turn missing or malformed persisted review data into complete coverage", () => {
    expect(
      reviewAppliedEditorialCoverage(undefined, project, context, cosmetic)
        .status
    ).toBe("partial");
    for (const value of [
      { version: 1, scenes: [] },
      { version: 1, status: "accounted", scenes: [] },
    ])
      expect(normalizeEditorialCoverage(value)?.status).toBe("partial");
    const complete = reviewEditorialCoverage(preserve(), project, context, []);
    expect(normalizeEditorialCoverage(complete)).toEqual(complete);
    expect(
      normalizeEditorialCoverage({ ...complete, status: "invented" })?.status
    ).toBe("partial");
    expect(
      normalizeEditorialCoverage({
        ...complete,
        scenes: [{ ...complete.scenes[0], issues: ["invented"] }],
      })?.status
    ).toBe("partial");
  });
});
