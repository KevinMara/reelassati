import { describe, expect, it } from "vitest";
import type {
  Asset,
  EditOperation,
  EditProject,
  TimelineClip,
} from "@contracts/workspace";
import type { SourceVisualEvidence } from "@contracts/source-visual-evidence";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { normalizeVisual } from "@contracts/clip-visual";
import { requestedEditorialCueLabels } from "@contracts/editorial-cue-labels";
import {
  automaticGraphicIntent,
  automaticGraphicProblems,
  protectedSourceBounds,
} from "./automatic-graphic-protection";
import {
  autonomousGraphicReceipt,
  filterAutonomousGraphics,
  preflightAutonomousPlan,
} from "./autonomous-execution";

const asset = {
  id: "source",
  name: "Source",
  kind: "video",
  width: 1000,
  height: 1000,
  duration: 10,
} as Asset;
const source: TimelineClip = {
  id: "footage",
  assetId: asset.id,
  label: "Source",
  track: "video",
  start: 0,
  duration: 10,
  inPoint: 0,
  outPoint: 10,
  locked: false,
  color: "#000000",
};
const evidence = (
  patch: Partial<SourceVisualEvidence> = {}
): SourceVisualEvidence => ({
  version: 1,
  sourceDuration: 10,
  coverage: "complete",
  reviewedRanges: [{ start: 0, end: 10 }],
  regions: [],
  observedText: [],
  ...patch,
});
const region = (start = 0, end = 10) => ({
  id: "prop",
  start,
  end,
  kind: "text" as const,
  rect: { x: 0.4, y: 0.45, width: 0.2, height: 0.1 },
  confidence: 0.8,
});
const project = (
  protection: SourceVisualEvidence | undefined = evidence()
): EditProject =>
  ({
    id: "project",
    duration: 10,
    aspectRatio: "1:1",
    playhead: 0,
    clips: [source],
    transcript: [],
    proposedChanges: [],
    qualitySignals: [],
    revisions: [],
    sourceSpeech: [
      {
        assetId: asset.id,
        segments: [
          {
            id: "speech",
            start: 0,
            end: 10,
            text: "Short title A",
            words: [
              { text: "Short", start: 1.1, end: 1.4 },
              { text: "title", start: 1.4, end: 1.8 },
              { text: "A", start: 6.2, end: 6.4 },
            ],
          },
        ],
      },
    ],
    sourceReviews: [
      {
        assetId: asset.id,
        reviewedAt: "2026-10-26",
        summary: "Source",
        captions: "present",
        captionNote: "Labels",
        audio: "present",
        audioNote: "Speech",
        moments: [],
        visualProtection: protection,
      },
    ],
  }) as unknown as EditProject;
const graphic = (patch: Partial<TimelineClip> = {}): TimelineClip => ({
  id: "card",
  label: "Added card",
  start: 1,
  duration: 3,
  inPoint: 0,
  outPoint: 3,
  track: "overlay",
  locked: false,
  color: "#000000",
  graphic: normalizeGraphic({
    kind: "callout",
    text: "Short title",
    size: 5,
    x: 50,
    y: 50,
    animation: "none",
    color: "#FFFFFF",
    background: "#111111",
  })!,
  ...patch,
});
const operation = (clip = graphic()): EditOperation => ({
  id: clip.id,
  type: "graphic",
  label: clip.label,
  reason: "Automatic direction",
  start: clip.start,
  end: clip.start + clip.duration,
  parameters: { graphic: clip.graphic },
  targetClipIds: [],
  confidence: 0.9,
  intensity: "balanced",
  status: "proposed",
});
const reasons = (p: EditProject, g = graphic(), a = [asset]) =>
  automaticGraphicProblems(p, g, a).map(item => item.reason);

describe("meaning and repetition of automatic titles", () => {
  const cue = (text: string, start = 1) =>
    graphic({
      id: "cue-" + start, start, duration: 1.6, outPoint: 1.6,
      graphic: normalizeGraphic({ ...graphic().graphic, text, animation: "pop" }),
    });
  const scene = (text: string, starts = [1]) => {
    const p = project();
    p.sourceSpeech![0].segments = starts.map(start => ({
      id: "speech-" + start, start, end: start + 1.2, text,
    }));
    return p;
  };

  it.each([
    ["Not approved", "Approved"],
    ["It wasn't yet approved", "Approved"],
    ["Non è ancora confermato", "Confermato"],
    ["Ce produit n'est pas validé", "Validé"],
    ["No está confirmado", "Confirmado"],
    ["Nicht erlaubt", "Erlaubt"],
    ["Non dal binario 3", "Binario 3"],
    ["Non dalla porta 4", "Porta 4"],
    ["Non dall’uscita 2", "Uscita 2"],
    ["Not from the red entrance", "Red entrance"],
    ["Not from platform 3", "Platform 3"],
  ])("does not turn %s into %s", (sourceText, excerpt) => {
    const p = scene(sourceText);
    expect(reasons(p, cue(excerpt))).toContain("unsupported-source-copy");
    expect(reasons(p, cue(sourceText))).not.toContain("unsupported-source-copy");
  });

  it("checks a negated origin on the word clock without blocking the correction or an independent mention", () => {
    const p = scene("Non dal binario 3");
    p.sourceSpeech![0].segments[0].words = [
      { text: "Non", start: 1, end: 1.2 }, { text: "dal", start: 1.2, end: 1.4 },
      { text: "binario", start: 1.4, end: 1.8 }, { text: "3", start: 1.8, end: 2.2 },
    ];
    expect(reasons(p, cue("Binario 3", 1.41))).toContain("unsupported-source-copy");
    const correction = scene("Non dal binario 3, parte dal binario 7.");
    expect(reasons(correction, cue("Binario 3"))).toContain("unsupported-source-copy");
    expect(reasons(correction, cue("Binario 7"))).not.toContain("unsupported-source-copy");
    for (const text of [
      "Non dal binario 3. Ora parte dal binario 3.",
      "Non solo dal binario 3.", "Non dal molo. Binario 3.",
    ]) expect(reasons(scene(text), cue("Binario 3"))).not.toContain("unsupported-source-copy");
  });

  it("keeps speech, observed text and deliberate human wording separate for a negated origin", () => {
    const p = scene("Non dal binario 3");
    const card = cue("Binario 3");
    const review = (request: string) => filterAutonomousGraphics(p, [operation(card)], [asset], { request });
    expect(review("Add graphics").changes).toHaveLength(0);
    expect(review('Add the title "Binario 3"').changes).toHaveLength(1);
    const observed = (text: string) => evidence({
      observedText: [{ id: "board", start: 1, end: 2, text, confidence: 1 }],
    });
    p.sourceReviews![0].visualProtection = observed("Binario 3");
    expect(reasons(p, card)).not.toContain("unsupported-source-copy");
    expect(reasons(p, card)).toContain("repeated-source-text");
    p.sourceReviews![0].visualProtection = observed("Non dal binario 3");
    expect(reasons(p, card)).toContain("unsupported-source-copy");
    p.sourceSpeech![0].segments[0].text = "Parte dal binario 3";
    expect(reasons(p, card)).not.toContain("unsupported-source-copy");
  });

  it("uses an immediate lead-in only to veto, never to supply out-of-window words", () => {
    const p = scene("Not approved");
    p.sourceSpeech![0].segments[0].words = [
      { text: "Not", start: 1, end: 1.2 },
      { text: "approved", start: 1.3, end: 2.2 },
    ];
    expect(reasons(p, cue("Approved", 1.21))).toContain("unsupported-source-copy");
    expect(reasons(p, cue("Not approved", 1.21))).toContain("unsupported-source-copy");
    expect(reasons(p, cue("Not approved", 1.19))).not.toContain("unsupported-source-copy");
    p.clips[0] = { ...source, inPoint: 1.21, duration: 8.79 };
    expect(reasons(p, cue("Approved", 0))).not.toContain("unsupported-source-copy");
  });

  it("joins a split negation only for the same speaker, including at the title boundary", () => {
    const p = scene("Approved");
    p.sourceSpeech![0].segments = [
      { id: "a", start: 0.6, end: 1, speaker: "A", text: "Not" },
      { id: "b", start: 1, end: 2, speaker: "A", text: "approved" },
    ];
    expect(reasons(p, cue("Approved"))).toContain("unsupported-source-copy");
    expect(reasons(p, cue("Approved", 0.5))).toContain("unsupported-source-copy");
    expect(reasons(p, cue("Not approved", 0.5))).not.toContain("unsupported-source-copy");
    p.sourceSpeech![0].segments[1].speaker = "B";
    expect(reasons(p, cue("Approved"))).not.toContain("unsupported-source-copy");
    expect(reasons(p, cue("Not approved", 0.5))).toContain("unsupported-source-copy");
  });

  it("permits independent positive mentions and checks on-picture wording", () => {
    expect(reasons(scene("No. Approved."), cue("Approved"))).not.toContain("unsupported-source-copy");
    expect(reasons(scene("Not approved then, approved now."), cue("Approved")))
      .not.toContain("unsupported-source-copy");
    const p = project(evidence({
      observedText: [{ id: "a", start: 1, end: 2, text: "Not approved", confidence: 1 }],
    }));
    expect(automaticGraphicProblems(p, cue("Approved"), [asset], "source-design")
      .map(i => i.reason)).toContain("unsupported-source-copy");
  });

  it("distinguishes authored copy from a negative instruction and an open design brief", () => {
    const p = scene("Not approved");
    const review = (request: string, text = "Approved") =>
      filterAutonomousGraphics(p, [operation(cue(text))], [asset], { request });
    for (const request of ["", "Add graphics", "Don't add a title “Approved”", "Add the title “Not approved”"])
      expect(review(request).changes).toHaveLength(0);
    expect(review("Add the title “Approved”").changes).toHaveLength(1);
    expect(automaticGraphicIntent("Add the title “Not approved”", cue("Not approved").graphic))
      .toBe("requested");
  });

  const starts = [0.1, 2.3, 4.5, 6.7];
  const repeated = (times = starts) => ({
    p: scene("Check the size", times),
    ops: times.map(start => operation(cue("Check the size", start))),
  });

  it("keeps the first entrance in final timeline order, without mutating signed operations", () => {
    const { p, ops } = repeated();
    ops.reverse();
    const before = JSON.stringify(ops);
    const review = filterAutonomousGraphics(p, ops, [asset], { request: "" });
    expect(review.changes.map(op => op.start)).toEqual([0.1]);
    expect(review.omitted.map(d => d.issues[0].reason)).toEqual(Array(3).fill("repeated-source-text"));
    expect(JSON.stringify(ops)).toEqual(before);
  });

  it("keeps requested repeats and approved or saved graphics", () => {
    const { p, ops } = repeated();
    for (const request of [
      "Show the title “Check the size” for every mention.",
      "Repeat the graphic each time.",
      "Ripeti la grafica ogni volta.",
    ]) expect(filterAutonomousGraphics(p, ops, [asset], { request }).changes).toEqual(ops);
    expect(filterAutonomousGraphics(p, ops, [asset], { request: "Make the graphics elegant" }).changes)
      .toHaveLength(1);
    expect(filterAutonomousGraphics({ ...p, referenceStyleBrief: "Reuse the recurring pop" }, ops, [asset])
      .changes).toEqual(ops);
    const accepted = ops.map(op => ({ ...op, status: "accepted" as const }));
    expect(filterAutonomousGraphics(p, accepted, [asset]).changes).toEqual(accepted);
  });

  it("resets on a callback, changed treatment or a new shot, even with repeated source media", () => {
    const { p, ops } = repeated([0.1, 2.3, 5.2, 7.4]);
    expect(filterAutonomousGraphics(p, ops, [asset]).changes).toEqual(ops);
    const dense = repeated();
    dense.p.clips = [
      { ...source, outPoint: 4, duration: 4 },
      { ...source, id: "take-2", inPoint: 4, start: 4, duration: 6 },
    ];
    expect(filterAutonomousGraphics(dense.p, dense.ops, [asset]).changes).toEqual(dense.ops);
    dense.p.clips = [source];
    dense.ops[1].parameters!.graphic!.animation = "slide";
    expect(filterAutonomousGraphics(dense.p, dense.ops, [asset]).changes).toEqual(dense.ops);
  });

  it("removes an unsafe opening card before choosing the first usable entrance", () => {
    const { p, ops } = repeated();
    p.sourceReviews![0].visualProtection = evidence({ regions: [region(0, 1.8)] });
    const result = filterAutonomousGraphics(p, ops, [asset]);
    expect(result.changes.map(op => op.start)).toEqual([2.3]);
    expect(result.omitted.find(d => d.operationId === ops[0].id)?.issues[0].reason).toBe("source-overlap");
  });
});

describe("editorial roles explicitly named in a cue instruction", () => {
  const brief = "Use a short neutral cue for the first take and a distinct confirmation cue when the corrected details are spoken.";

  it("uses only the roles the user named and keeps source facts independently grounded", () => {
    expect(requestedEditorialCueLabels(brief)).toEqual(["first take", "confirmation"]);
    expect(requestedEditorialCueLabels("Aggiungi un segnale per la prima ripresa e un segnale di conferma."))
      .toEqual(["prima ripresa", "conferma"]);
    for (const [text, expected] of [["First take", "editorial-cue"], ["Confirmation", "editorial-cue"], ["Verified safe", "automatic"]]) {
      expect(automaticGraphicIntent(brief, { ...graphic().graphic!, text })).toBe(expected);
    }
    expect(automaticGraphicIntent(brief, { ...graphic().graphic!, text: "Confirmation", secondaryText: "Unverified fact" })).toBe("automatic");
    for (const instruction of [
      "Do not add a confirmation cue.",
      "Add no confirmation cue.",
      "Add a sound cue for the first take.",
      "Use a confirmation cue. No text.",
      'Use a confirmation cue with the exact words "Tuesday".',
      "Use the reference style. The first take was good.",
    ])
      expect(requestedEditorialCueLabels(instruction)).toEqual([]);
  });

  it("retains duplicate, occlusion and reading-time checks for an approved editorial role", () => {
    const g = graphic({ graphic: { ...graphic().graphic!, text: "Confirmation" } });
    const intent = automaticGraphicIntent(brief, g.graphic);
    const issues = (p: EditProject, clip = g) => automaticGraphicProblems(p, clip, [asset], intent).map(x => x.reason);
    expect(issues(project())).not.toContain("unsupported-source-copy");
    const duplicated = project(evidence({
      regions: [region()],
      observedText: [{ id: "card", text: "Confirmation", start: 0, end: 10, confidence: 1, regionId: "prop" }],
    }));
    expect(issues(duplicated)).toEqual(expect.arrayContaining(["repeated-source-text", "source-overlap"]));
    expect(issues(project(), { ...g, duration: 0.1, outPoint: 0.1 })).toContain("reading-time");
  });
});

describe("source-aware automatic graphic placement", () => {
  it("uses source fit, fitted-canvas crop, flip, rotation and translation", () => {
    const canvas = { width: 100, height: 100 },
      wide = { width: 200, height: 100 };
    expect(
      protectedSourceBounds(
        source,
        2,
        { x: 0, y: 0, width: 1, height: 1 },
        wide,
        canvas
      )
    ).toEqual({ x: 0, y: 25, width: 100, height: 50 });
    expect(
      protectedSourceBounds(
        { ...source, fit: "cover" },
        2,
        { x: 0, y: 0, width: 0.2, height: 1 },
        wide,
        canvas
      )
    ).toBeUndefined();
    const cropped = {
      ...source,
      visual: normalizeVisual({ crop: { left: 25 } }),
    };
    expect(
      protectedSourceBounds(
        cropped,
        2,
        { x: 0, y: 0, width: 0.2, height: 1 },
        wide,
        canvas
      )
    ).toBeUndefined();
    const posed = {
      ...source,
      visual: normalizeVisual({ x: 10, flipX: true, rotation: 90 }),
    };
    const bounds = protectedSourceBounds(
      posed,
      2,
      { x: 0.1, y: 0.2, width: 0.2, height: 0.1 },
      canvas,
      canvas
    )!;
    expect(bounds.x).toBeCloseTo(80);
    expect(bounds.y).toBeCloseTo(70);
    expect(bounds.width).toBeCloseTo(10);
    expect(bounds.height).toBeCloseTo(20);
  });

  it("clips post-transform transition reveals and ignores fully transparent footage", () => {
    const clip = {
      ...source,
      visual: normalizeVisual({ entrance: { kind: "wipe-left", duration: 1 } }),
    };
    const size = { width: 100, height: 100 };
    expect(
      protectedSourceBounds(
        clip,
        0.25,
        { x: 0.4, y: 0.4, width: 0.2, height: 0.2 },
        size,
        size
      )
    ).toBeUndefined();
    expect(
      protectedSourceBounds(
        { ...source, visual: normalizeVisual({ opacity: 0 }) },
        2,
        { x: 0, y: 0, width: 1, height: 1 },
        size,
        size
      )
    ).toBeUndefined();
  });

  it("detects prop occlusion but allows an evidenced clear placement", () => {
    const p = project(evidence({ regions: [region()] }));
    expect(reasons(p)).toContain("source-overlap");
    expect(
      reasons(
        p,
        graphic({ graphic: normalizeGraphic({ ...graphic().graphic, y: 15 })! })
      )
    ).toEqual([]);
  });

  it.each(["rectangle", "highlight"] as const)(
    "does not treat the empty interior of an outlined %s as source occlusion",
    kind => {
      const p = project(evidence({ regions: [region()] }));
      const g = graphic({
        graphic: normalizeGraphic({
          kind,
          text: "",
          x: 50,
          y: 50,
          width: 30,
          height: 30,
          strokeWidth: 0.4,
          animation: "none",
        })!,
      });
      expect(reasons(p, g)).not.toContain("source-overlap");
      if (kind === "rectangle") {
        g.graphic!.strokeWidth = 0;
        expect(reasons(p, g)).toContain("source-overlap");
      }
    }
  );

  it("maps protected source intervals through each trimmed and sped-up occurrence", () => {
    const p = project(evidence({ regions: [region(3, 4)] }));
    p.clips = [
      { ...source, start: 5, inPoint: 2, outPoint: 6, duration: 2, speed: 2 },
    ];
    expect(
      reasons(p, graphic({ start: 5.6, duration: 0.3, outPoint: 0.3 }))
    ).toContain("source-overlap");
    expect(
      reasons(
        p,
        graphic({
          start: 6.1,
          duration: 0.8,
          outPoint: 0.8,
          graphic: normalizeGraphic({ ...graphic().graphic, text: "A" })!,
        })
      )
    ).not.toContain("source-overlap");
  });

  it.each([
    { x: 32, y: 72, rect: { x: 0.14, y: 0.62, width: 0.3, height: 0.2 } },
    { x: 60, y: 70, rect: { x: 0.45, y: 0.58, width: 0.28, height: 0.2 } },
    { x: 60, y: 70, rect: { x: 0.38, y: 0.56, width: 0.32, height: 0.2 } },
  ])(
    "checks the actual portrait highlight strokes around a source label at $x,$y",
    ({ x, y, rect }) => {
      const p = project(evidence({ regions: [{ ...region(), rect }] }));
      p.aspectRatio = "9:16";
      const portrait = { ...asset, width: 720, height: 1280 };
      const outline = graphic({
        graphic: normalizeGraphic({
          kind: "highlight",
          text: "",
          x,
          y,
          animation: "pop",
        })!,
      });
      // These strokes cross the label's observed rectangle; the empty interior
      // is not the reason for rejection, even though the shape is hollow.
      expect(reasons(p, outline, [portrait])).toContain("source-overlap");
      p.sourceReviews![0].visualProtection!.regions[0].rect = {
        x: x / 100 - 0.03,
        y: y / 100 - 0.01,
        width: 0.06,
        height: 0.02,
      };
      expect(reasons(p, outline, [portrait])).not.toContain("source-overlap");
    }
  );

  it("uses painted edges for rotated outlines while still protecting actual edge collisions", () => {
    const p = project(
      evidence({
        regions: [
          {
            ...region(),
            kind: "face",
            rect: { x: 0.48, y: 0.48, width: 0.04, height: 0.04 },
          },
        ],
      })
    );
    const outline = graphic({
      graphic: normalizeGraphic({
        kind: "rectangle",
        text: "",
        x: 50,
        y: 50,
        width: 30,
        height: 30,
        strokeWidth: 0.4,
        rotation: 45,
        animation: "none",
      })!,
    });
    expect(reasons(p, outline)).not.toContain("source-overlap");
    p.sourceReviews![0].visualProtection!.regions[0].rect = {
      x: 0.59,
      y: 0.38,
      width: 0.04,
      height: 0.04,
    };
    expect(reasons(p, outline)).toContain("source-overlap");
    p.sourceReviews![0].visualProtection!.regions = [];
    const peer = graphic({
      id: "peer",
      graphic: normalizeGraphic({
        kind: "ellipse",
        text: "",
        width: 4,
        height: 4,
        x: 50,
        y: 50,
        animation: "none",
      })!,
    });
    p.clips.push(peer);
    expect(reasons(p, outline)).not.toContain("competing-text");
    peer.graphic!.x = 60;
    peer.graphic!.y = 39;
    expect(reasons(p, outline)).toContain("competing-text");
  });

  it("uses explicit highlight height and stroke without filling its hollow interior", () => {
    const p = project(
      evidence({
        regions: [
          {
            ...region(),
            rect: { x: 0.45, y: 0.48, width: 0.1, height: 0.04 },
          },
        ],
      })
    );
    p.aspectRatio = "9:16";
    const portrait = { ...asset, width: 720, height: 1280 };
    const outline = graphic({
      graphic: normalizeGraphic({
        kind: "highlight",
        text: "",
        x: 50,
        y: 50,
        width: 30,
        height: 10,
        strokeWidth: 0.4,
        animation: "none",
      })!,
    });
    expect(reasons(p, outline, [portrait])).not.toContain("source-overlap");
    outline.graphic!.height = 4;
    expect(reasons(p, outline, [portrait])).toContain("source-overlap");
    outline.graphic!.height = 10;
    outline.graphic!.strokeWidth = 4;
    expect(reasons(p, outline, [portrait])).toContain("source-overlap");
    outline.graphic!.strokeWidth = 0.4;
    expect(reasons(p, outline, [portrait])).not.toContain("source-overlap");
  });

  it("checks animated graphics between their safe entrance and exit positions", () => {
    const p = project(
      evidence({
        regions: [
          { ...region(), rect: { x: 0.75, y: 0.45, width: 0.15, height: 0.1 } },
        ],
      })
    );
    const g = graphic({
      graphic: normalizeGraphic({
        ...graphic().graphic,
        motion: [
          { at: 0, x: 20, y: 50, scale: 1, rotation: 0 },
          { at: 0.5, x: 80, y: 50, scale: 1, rotation: 0 },
          { at: 1, x: 20, y: 50, scale: 1, rotation: 0 },
        ],
      })!,
    });
    expect(reasons(p, g)).toContain("source-overlap");
  });

  it("tracks source visual motion, and preserves animation clock after a trim", () => {
    const p = project(
      evidence({
        regions: [
          { ...region(), rect: { x: 0.1, y: 0.45, width: 0.1, height: 0.1 } },
        ],
      })
    );
    p.clips = [
      {
        ...source,
        visual: normalizeVisual({
          keyframes: [
            { at: 0, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
            { at: 0.5, x: 35, y: 0, scale: 1, rotation: 0, opacity: 1 },
            { at: 1, x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 },
          ],
        }),
        visualStart: 0,
        visualDuration: 10,
        inPoint: 4,
        outPoint: 7,
        duration: 3,
      },
    ];
    expect(reasons(p)).toContain("source-overlap");
  });

  it("does not count incomplete review ranges or missing dimensions as a clear frame", () => {
    const p = project(
      evidence({
        coverage: "partial",
        reviewedRanges: [
          { start: 0, end: 2 },
          { start: 2.001, end: 10 },
        ],
      })
    );
    expect(reasons(p)).toContain("unknown-source-layout");
    expect(
      reasons(project(), graphic(), [{ ...asset, width: undefined }])
    ).toContain("unknown-source-layout");
    const legacy = project();
    legacy.sourceReviews![0].visualProtection = undefined;
    expect(reasons(legacy)).toContain("unknown-source-layout");
  });

  it("allows known empty letterboxing without inventing clear space over unknown footage", () => {
    const p = project();
    p.sourceReviews![0].visualProtection = undefined;
    expect(
      reasons(
        p,
        graphic({
          graphic: normalizeGraphic({ ...graphic().graphic, y: 10 })!,
        }),
        [{ ...asset, width: 2000, height: 1000 }]
      )
    ).toEqual([]);
  });

  it("detects exact repeated source text and short secondary commentary", () => {
    const p = project(
      evidence({
        observedText: [
          {
            id: "label",
            start: 0,
            end: 10,
            text: "Short title",
            confidence: 0.9,
          },
        ],
      })
    );
    expect(reasons(p)).toContain("repeated-source-text");
    const note = graphic({
      duration: 1.6,
      outPoint: 1.6,
      graphic: normalizeGraphic({
        ...graphic().graphic,
        text: "Note this extra point",
        secondaryText: "Four more words here",
      })!,
    });
    expect(reasons(project(), note)).toContain("reading-time");
  });

  it.each([
    ["queste 30 domande,", "30 domande", true],
    ["ECCO: 9–12 segnali", "9-12", true],
    ["40 domande", "4", false],
    ["brisk movement", "risk", false],
  ])(
    "checks complete phrases inside visible source captions: %s",
    (caption, label, repeated) => {
      const p = project(
        evidence({
          observedText: [
            {
              id: "caption",
              start: 1,
              end: 4,
              text: caption,
              confidence: 0.95,
            },
          ],
        })
      );
      const g = graphic({
        graphic: normalizeGraphic({ ...graphic().graphic, text: label })!,
      });
      expect(reasons(p, g).includes("repeated-source-text")).toBe(repeated);
      // An explicit human request may deliberately emphasize existing copy.
      expect(
        automaticGraphicProblems(p, g, [asset], "requested").map(x => x.reason)
      ).not.toContain("repeated-source-text");
    }
  );

  it("does not treat earlier source captions or speech-only phrases as visible duplicates", () => {
    const p = project(
      evidence({
        observedText: [
          {
            id: "past-caption",
            start: 0,
            end: 1,
            text: "A Short title here",
            confidence: 0.95,
          },
        ],
      })
    );
    expect(reasons(p)).not.toContain("repeated-source-text");
    expect(reasons(project())).not.toContain("repeated-source-text");
  });

  it("compares visible source copy on its trimmed, speed-adjusted clock", () => {
    const p = project(
      evidence({
        observedText: [
          {
            id: "caption",
            start: 6,
            end: 7,
            text: "A Short title here",
            confidence: 0.95,
          },
        ],
      })
    );
    p.clips = [
      { ...source, start: 1, inPoint: 5, outPoint: 9, duration: 2, speed: 2 },
    ];
    expect(reasons(p)).toContain("repeated-source-text");
  });

  it("omits invented commentary by source grounding rather than a topic blacklist", () => {
    const p = project(
      evidence({
        observedText: [
          { id: "range", start: 1, end: 4, text: "9–12", confidence: 0.9 },
        ],
      })
    );
    for (const text of [
      "Missing 5–8",
      "Non è una diagnosi",
      "Our product is certified",
      "A completely new headline",
    ]) {
      expect(
        reasons(
          p,
          graphic({
            graphic: normalizeGraphic({ ...graphic().graphic, text })!,
          })
        )
      ).toContain("unsupported-source-copy");
    }
    expect(reasons(p)).not.toContain("unsupported-source-copy");
    expect(
      automaticGraphicProblems(
        p,
        graphic({
          graphic: normalizeGraphic({
            ...graphic().graphic,
            text: "Requested new title",
          })!,
        }),
        [asset],
        "requested"
      )
    ).toEqual([]);
  });

  it("does not borrow words from a different source interval or hidden source", () => {
    const p = project();
    p.sourceSpeech![0].segments[0] = {
      id: "late",
      start: 8,
      end: 10,
      text: "Short title",
    };
    expect(reasons(p)).toContain("unsupported-source-copy");
    p.clips[0] = { ...source, hidden: true };
    p.sourceSpeech![0].segments[0] = {
      id: "hidden",
      start: 0,
      end: 10,
      text: "Short title",
    };
    expect(reasons(p)).toContain("unsupported-source-copy");
  });

  it("detects collisions with existing manually placed graphics without modifying them", () => {
    const p = project();
    p.clips.push(graphic({ id: "manual", locked: true }));
    const before = structuredClone(p);
    expect(reasons(p)).toContain("competing-text");
    expect(p).toEqual(before);
  });

  it("checks the caption shown in preview and export when a phrase break exposes a gap", () => {
    const p = project();
    p.captionAppearance = { position: "bottom", margin: 10, size: 6 };
    const segments = [
      { id: "a", start: 0, end: 3, text: "First step, then try", words: [
        { text: "First", start: 0, end: 0.4 },
        { text: "step,", start: 0.4, end: 1 },
        { text: "then", start: 2, end: 2.5 },
        { text: "try", start: 2.5, end: 3 },
      ] },
      { id: "b", start: 3, end: 3.4, text: "again.", words: [
        { text: "again.", start: 3, end: 3.4 },
      ] },
    ];
    p.sourceSpeech = [{ assetId: asset.id, segments }] as EditProject["sourceSpeech"];
    p.transcript = segments.map(s => ({
      ...s, sourceClipId: source.id, id: "chat-caption-footage-" + s.id,
    }));
    const placement = graphic({
      start: 1.1, duration: 0.8, outPoint: 0.8,
      graphic: normalizeGraphic({ ...graphic().graphic, y: 86 })!,
    });
    expect(reasons(p, placement)).not.toContain("competing-text");
    expect(reasons(p, { ...placement, start: 2.1 })).toContain("competing-text");
    p.transcript[1].id = "authored";
    expect(reasons(p, placement)).toContain("competing-text");
  });

  it("protects the actual editable caption layout and its changing position", () => {
    const p = project();
    p.transcript = [{ id: "caption", start: 1, end: 4, text: "Short title" }];
    p.captionAppearance = { position: "bottom", margin: 10, size: 6 };
    const g = graphic({
      graphic: normalizeGraphic({ ...graphic().graphic, y: 86 })!,
    });
    expect(reasons(p, g)).toContain("competing-text");
    p.captionAppearance.position = "top";
    expect(reasons(p, g)).not.toContain("competing-text");
  });

  it("protects motion-caption anchors, visible units and the static no-clock fallback", () => {
    const p = project();
    p.transcript = [
      {
        id: "caption",
        start: 1,
        end: 4,
        text: "Short title",
        words: [
          { text: "Short", start: 1.1, end: 1.4 },
          { text: "title", start: 1.4, end: 1.8 },
        ],
      },
    ];
    p.captionStyle = "motion-focus";
    p.captionAppearance = {
      size: 8,
      motion: {
        recipe: "focus",
        unit: "line",
        verticalAnchor: "center",
        anchor: "center",
        blur: 0,
      },
    };
    expect(reasons(p)).toContain("competing-text");
    expect(
      reasons(
        p,
        graphic({ graphic: normalizeGraphic({ ...graphic().graphic, y: 82 })! })
      )
    ).not.toContain("competing-text");
    p.transcript[0].words = undefined;
    expect(reasons(p)).toContain("competing-text");
    p.captionAppearance.motion = {
      recipe: "rise",
      unit: "letter",
      anchor: "left",
      verticalAnchor: "top",
    };
    const left = graphic({
      graphic: normalizeGraphic({
        kind: "rectangle",
        text: "",
        width: 3,
        height: 3,
        x: 10,
        y: 17,
        animation: "none",
      })!,
    });
    expect(reasons(p, left)).toContain("competing-text");
    // No glyph has appeared before the first measured word. The settled layout
    // must not invent an occupied caption region during that empty interval.
    p.transcript[0].words = [
      { text: "Short", start: 3, end: 3.3 },
      { text: "title", start: 3.3, end: 3.8 },
    ];
    expect(reasons(p, { ...left, duration: 1, outPoint: 1 })).not.toContain(
      "competing-text"
    );
  });

  it("grounds editable transcript copy only in measured words inside the graphic interval", () => {
    const p = project();
    p.sourceSpeech = [];
    p.transcript = [
      {
        id: "late",
        start: 0,
        end: 10,
        text: "Short title",
        words: [
          { text: "Short", start: 8, end: 8.5 },
          { text: "title", start: 8.5, end: 9 },
        ],
      },
    ];
    expect(reasons(p)).toContain("unsupported-source-copy");
    p.transcript[0].words = [
      { text: "Short", start: 1.1, end: 1.4 },
      { text: "title", start: 1.4, end: 1.8 },
    ];
    expect(reasons(p)).not.toContain("unsupported-source-copy");
    p.transcript[0].words = undefined;
    expect(reasons(p)).toContain("unsupported-source-copy");
    p.transcript[0].start = 1;
    p.transcript[0].end = 4;
    expect(reasons(p)).not.toContain("unsupported-source-copy");
  });

  it("grounds countdowns in their actual end-exclusive displayed values", () => {
    const p = project();
    p.sourceSpeech = [
      {
        assetId: asset.id,
        segments: [
          {
            id: "count",
            start: 1,
            end: 4,
            text: "3 2 1",
            words: [
              { text: "3", start: 1, end: 2 },
              { text: "2", start: 2, end: 3 },
              { text: "1", start: 3, end: 4 },
            ],
          },
        ],
      },
    ];
    const countdown = graphic({
      graphic: normalizeGraphic({
        kind: "countdown",
        prefix: "",
        suffix: "",
        x: 50,
        y: 50,
        size: 5,
        animation: "none",
      })!,
    });
    expect(reasons(p, countdown)).not.toContain("unsupported-source-copy");
    p.sourceSpeech[0].segments = [{ id: "wrong", start: 1, end: 4, text: "0" }];
    expect(reasons(p, countdown)).toContain("unsupported-source-copy");
    // Trimming the source clock removes 3 from the visible sequence; an unseen
    // original value must not be required for the retained 2,1 interval.
    p.sourceSpeech[0].segments = [
      { id: "trimmed", start: 1, end: 3, text: "2 1" },
    ];
    expect(
      reasons(p, {
        ...countdown,
        inPoint: 1,
        outPoint: 3,
        graphicDuration: 3,
        duration: 2,
      })
    ).not.toContain("unsupported-source-copy");
  });

  it("does not confuse decimal values with ranges or borrow words outside the measured interval", () => {
    const p = project(
      evidence({
        observedText: [
          { id: "decimal", start: 1, end: 4, text: "1.5", confidence: 1 },
        ],
      })
    );
    expect(
      reasons(
        p,
        graphic({
          graphic: normalizeGraphic({ ...graphic().graphic, text: "1–5" })!,
        })
      )
    ).toContain("unsupported-source-copy");
    p.sourceSpeech![0].segments[0].words = [
      { text: "Short", start: 8, end: 8.2 },
      { text: "title", start: 8.2, end: 8.4 },
      { text: "A", start: 8.4, end: 8.6 },
    ];
    expect(reasons(p)).toContain("unsupported-source-copy");
    p.sourceSpeech![0].segments[0].words = undefined;
    expect(reasons(p)).toContain("unsupported-source-copy");
  });

  it("preserves a contiguous source phrase split across adjacent measured segments", () => {
    const p = project();
    p.sourceSpeech![0].segments = [
      { id: "first", start: 1, end: 2, text: "How to" },
      { id: "second", start: 2, end: 3, text: "make coffee" },
    ];
    const g = graphic({
      graphic: normalizeGraphic({
        ...graphic().graphic,
        text: "How to make coffee",
      })!,
    });
    expect(reasons(p, g)).not.toContain("unsupported-source-copy");
    p.sourceSpeech![0].segments[1].start = 2.5;
    expect(reasons(p, g)).toContain("unsupported-source-copy");
  });

  it("grounds an overlay in overlapping measured words while retaining hard source trim boundaries", () => {
    const p = project();
    p.sourceSpeech![0].segments = [
      {
        id: "first",
        start: 1.1,
        end: 1.7,
        text: "Short",
        words: [{ text: "Short", start: 1.1, end: 1.7 }],
      },
      {
        id: "second",
        start: 1.7,
        end: 3.08,
        text: "title",
        words: [{ text: "title", start: 1.7, end: 3.08 }],
      },
    ];
    const g = graphic({ start: 1.15, duration: 1.85, outPoint: 1.85 });
    expect(reasons(p, g)).not.toContain("unsupported-source-copy");
    // Moving the first word wholly outside the visual interval does not grant
    // support merely because it is nearby in the same transcript.
    p.sourceSpeech![0].segments[0].words![0].end = 1.15;
    expect(reasons(p, g)).toContain("unsupported-source-copy");
    p.sourceSpeech![0].segments[0].words![0].end = 1.7;
    // Ending the source itself at 3.0 removes the end of the spoken word.
    p.clips[0] = { ...source, duration: 3, outPoint: 3 };
    expect(reasons(p, g)).toContain("unsupported-source-copy");
    p.clips[0] = { ...source, inPoint: 1.2, outPoint: 4.2, duration: 3 };
    expect(
      reasons(p, { ...g, start: 0, duration: 1.8, outPoint: 1.8 })
    ).toContain("unsupported-source-copy");
  });

  it("does not infer partial phrase words without measured word clocks", () => {
    const p = project();
    p.sourceSpeech![0].segments = [
      { id: "phrase", start: 1.1, end: 3.08, text: "Short title" },
    ];
    const g = graphic({ start: 1.15, duration: 1.85, outPoint: 1.85 });
    expect(reasons(p, g)).toContain("unsupported-source-copy");
  });
});

describe("bounded auto-edit graphic decisions", () => {
  const motionDesignBrief =
    "Create a polished, contemporary short from this footage. Make the comparison easy to follow with purposeful editable motion graphics and subtle sound where it helps. Keep the original Italian speech, existing captions and complete ending intact. Use our existing library when relevant; do not generate or buy new media. Tell me editorial concerns in chat.";

  it.each(["callout", "text", "highlight", "arrow", "rectangle"] as const)(
    "recognizes a broad motion design request for %s without authorizing invented copy",
    kind => {
      expect(
        automaticGraphicIntent(motionDesignBrief, normalizeGraphic({ kind })!)
      ).toBe("source-design");
    }
  );

  it.each([
    "Add motion graphics",
    "Design editable graphics for the comparison",
    "Crea grafiche animate per il confronto",
  ])("recognizes an explicit source design request %j", request => {
    expect(automaticGraphicIntent(request)).toBe("source-design");
  });

  it("keeps grounded source words when the human explicitly asks for motion design", () => {
    const p = project(
      evidence({
        regions: [region()],
        observedText: [
          {
            id: "range",
            start: 0,
            end: 10,
            text: "Short title",
            regionId: "prop",
            confidence: 1,
          },
        ],
      })
    );
    const g = graphic({
      graphic: normalizeGraphic({ ...graphic().graphic, y: 15 })!,
    });
    const policy = { request: motionDesignBrief };
    expect(
      filterAutonomousGraphics(
        p,
        [operation(g)],
        [asset]
      ).omitted[0].issues.map(issue => issue.reason)
    ).toContain("repeated-source-text");
    expect(
      filterAutonomousGraphics(p, [operation(g)], [asset], policy).changes
    ).toHaveLength(1);

    g.graphic!.text = "Clinically proven";
    expect(
      filterAutonomousGraphics(
        p,
        [operation(g)],
        [asset],
        policy
      ).omitted[0].issues.map(issue => issue.reason)
    ).toContain("unsupported-source-copy");
  });

  it("does not relax layout, coverage or reading time for a broad design request", () => {
    const policy = { request: motionDesignBrief };
    const overlap = filterAutonomousGraphics(
      project(evidence({ regions: [region()] })),
      [operation(graphic())],
      [asset],
      policy
    );
    expect(overlap.omitted[0].issues.map(issue => issue.reason)).toContain(
      "source-overlap"
    );
    const unknown = project();
    unknown.sourceReviews![0].visualProtection = undefined;
    const unreviewed = filterAutonomousGraphics(
      unknown,
      [operation(graphic())],
      [asset],
      policy
    );
    expect(unreviewed.changes).toHaveLength(0);
    expect(unreviewed.warnings).toHaveLength(0);
    expect(unreviewed.omitted[0].issues.map(issue => issue.reason)).toContain(
      "unknown-source-layout"
    );
    expect(
      automaticGraphicProblems(
        project(),
        graphic({ duration: 0.1, outPoint: 0.1 }),
        [asset],
        "source-design"
      ).map(issue => issue.reason)
    ).toContain("reading-time");
  });

  it.each([
    "",
    "cinematic",
    "Use a bold editorial style",
    "Non aggiungere testo",
    "Do not add a title",
    "Keep existing text clear",
    "Do not add motion graphics",
    "Make the cut without graphics",
    "Non usare grafiche",
  ])("does not invent a graphic request from %j", request => {
    expect(automaticGraphicIntent(request)).toBe("automatic");
  });
  it.each([
    "Add a title",
    "Inserisci un titolo leggibile",
    "Put an arrow by the product",
  ])(
    "recognizes a deliberate graphic request %j without authorizing source cover",
    request => {
      expect(automaticGraphicIntent(request)).toBe("requested");
    }
  );
  it("requires an explicit source replacement instruction for overlap permission", () => {
    expect(
      automaticGraphicIntent("Replace the existing label with this text")
    ).toBe("replace");
    expect(
      automaticGraphicIntent("Copri il testo originale con un titolo")
    ).toBe("replace");
  });

  it("requires both the requested handle and the exact CTA on a two-line profile", () => {
    const card = normalizeGraphic({
      kind: "text",
      text: "Follow along",
      secondaryText: "@reel.studio",
      native: { id: "motion-d6bd54f0d64c" },
    })!;
    expect(
      automaticGraphicIntent(
        'Add the TikTok profile @reel.studio with "Follow along"',
        card
      )
    ).toBe("requested");
    expect(
      automaticGraphicIntent("Add the TikTok profile @reel.studio", card)
    ).toBe("automatic");
    expect(
      automaticGraphicIntent(
        'Add the TikTok profile @reel.studio but never use "Follow along"',
        card
      )
    ).toBe("automatic");
  });
  it("honors an exact supplied social handle while preserving source protection", () => {
    const request =
      "Add the editable Instagram handle · left animation with the supplied handle @reel.studio for the first 4 seconds, placed in the clear top margin (x=50, y=8, size=6); verify it does not cover source text or face.";
    const g = normalizeGraphic({
      kind: "text",
      text: "@reel.studio",
      x: 50,
      y: 8,
      size: 6,
      animation: "none",
      native: { id: "motion-cbd957ec9c8c" },
    })!;
    expect(automaticGraphicIntent(request, g)).toBe("requested");
    expect(
      automaticGraphicIntent(
        "Add the Instagram handle @reel.studio without covering the face",
        g
      )
    ).toBe("requested");
    expect(
      automaticGraphicIntent("Don't add the Instagram handle @reel.studio", g)
    ).toBe("automatic");
    expect(
      automaticGraphicIntent(
        "Add Instagram handle @other but don't add @reel.studio",
        g
      )
    ).toBe("automatic");
    expect(automaticGraphicIntent("Add Instagram handle @réel.studio", g)).toBe(
      "automatic"
    );
    for (const candidate of [
      { ...g, text: "@reel_studio" },
      { ...g, text: "@other.account" },
      { ...g, secondaryText: "An invented endorsement" },
      { ...g, native: undefined },
    ])
      expect(automaticGraphicIntent(request, candidate)).toBe("automatic");
    expect(
      automaticGraphicIntent("Do not add the Instagram handle @reel.studio", g)
    ).toBe("automatic");
    expect(
      automaticGraphicIntent("Add the TikTok handle @reel.studio", g)
    ).toBe("automatic");
    const p = project(
      evidence({
        regions: [
          { ...region(), rect: { x: 0.2, y: 0, width: 0.6, height: 0.2 } },
        ],
      })
    );
    const proposed = graphic({
      start: 0,
      duration: 4,
      outPoint: 4,
      graphic: g,
    });
    const result = filterAutonomousGraphics(p, [operation(proposed)], [asset], {
      request,
    });
    expect(result.omitted[0]?.issues.map(issue => issue.reason)).toContain(
      "source-overlap"
    );
    expect(result.omitted[0]?.issues.map(issue => issue.reason)).not.toContain(
      "unsupported-source-copy"
    );
    p.sourceReviews![0].visualProtection!.regions = [];
    expect(
      filterAutonomousGraphics(p, [operation(proposed)], [asset], { request })
        .changes
    ).toHaveLength(1);
  });

  it.each(["Ajoute un titre", "Añade un título", "Füge einen Titel hinzu"])(
    "recognizes a specific title request in %j",
    request => {
      expect(
        automaticGraphicIntent(request, normalizeGraphic({ kind: "text" })!)
      ).toBe("requested");
    }
  );

  it("scopes a human arrow request to the arrow, not unrelated commentary in that plan", () => {
    const p = project();
    p.sourceReviews![0].visualProtection = undefined;
    const arrow = graphic({
      id: "arrow",
      graphic: normalizeGraphic({
        kind: "arrow",
        x: 20,
        y: 20,
        animation: "none",
      })!,
    });
    const text = graphic({
      id: "claim",
      graphic: normalizeGraphic({
        ...graphic().graphic,
        text: "This treatment is clinically proven",
      })!,
    });
    const result = filterAutonomousGraphics(
      p,
      [operation(arrow), operation(text)],
      [asset],
      { request: "Put an arrow by the product" }
    );
    expect(result.changes.map(op => op.id)).toEqual(["arrow"]);
    expect(result.omitted.map(op => op.operationId)).toEqual(["claim"]);
    expect(result.warnings.map(op => op.operationId)).toEqual(["arrow"]);
  });

  it.each(["text", "callout"] as const)(
    "honors the exact requested %s title without allowing an unrelated same-kind claim",
    kind => {
      const p = project();
      p.sourceReviews![0].visualProtection = undefined;
      const policy = { request: 'Add a title "Workshop"' };
      const title = graphic({
        graphic: normalizeGraphic({
          ...graphic().graphic,
          kind,
          text: "Workshop",
        })!,
      });
      expect(
        filterAutonomousGraphics(p, [operation(title)], [asset], policy).changes
      ).toHaveLength(1);
      title.graphic!.text = "This treatment is clinically proven";
      expect(
        filterAutonomousGraphics(p, [operation(title)], [asset], policy).changes
      ).toHaveLength(0);
      title.graphic!.text = "Workshop";
      title.graphic!.secondaryText = "An unsolicited subtitle";
      expect(
        filterAutonomousGraphics(p, [operation(title)], [asset], policy).changes
      ).toHaveLength(0);
    }
  );

  it("limits a named text replacement to the matching observed source label", () => {
    const p = project(
      evidence({
        regions: [
          region(),
          {
            ...region(),
            id: "other",
            rect: { x: 0.4, y: 0.7, width: 0.2, height: 0.1 },
          },
        ],
        observedText: [
          {
            id: "a",
            start: 0,
            end: 10,
            text: "Alpha",
            regionId: "prop",
            confidence: 1,
          },
          {
            id: "b",
            start: 0,
            end: 10,
            text: "Beta",
            regionId: "other",
            confidence: 1,
          },
        ],
      })
    );
    const policy = {
      request: "Replace the existing label Alpha with new text",
    };
    expect(
      filterAutonomousGraphics(p, [operation()], [asset], policy).changes
    ).toHaveLength(1);
    const wrong = graphic({
      graphic: normalizeGraphic({ ...graphic().graphic, y: 75 })!,
    });
    expect(
      filterAutonomousGraphics(p, [operation(wrong)], [asset], policy).changes
    ).toHaveLength(0);
  });

  it("omits an unknown unsolicited graphic, preserves sound and leaves signed inputs intact", () => {
    const p = project();
    p.sourceReviews![0].visualProtection = undefined;
    const soundAsset = { id: "sound", kind: "audio", duration: 1 } as Asset;
    const actions: EditOperation[] = [
      operation(),
      {
        ...operation(),
        id: "cue",
        type: "sound",
        start: 1,
        end: 2,
        parameters: { assetId: "sound" },
        targetClipIds: [source.id],
      },
    ];
    const before = structuredClone({ p, actions });
    const result = preflightAutonomousPlan(
      p,
      actions,
      [asset, soundAsset],
      undefined,
      "automatic"
    );
    expect(result.changes.map(op => op.id)).toEqual(["cue"]);
    expect(result.omitted[0].issues[0].reason).toBe("unknown-source-layout");
    expect(autonomousGraphicReceipt(result)).toContain("Skipped 1 graphic");
    expect({ p, actions }).toEqual(before);
  });

  it("keeps grounded timed accents beside imported sound while still omitting a duplicated obstructing title", () => {
    const p = project(
      evidence({
        regions: [region(1, 2.8)],
        observedText: [
          {
            id: "original-title",
            regionId: "prop",
            start: 1,
            end: 2.8,
            text: "First step",
            confidence: 1,
          },
        ],
      })
    );
    const titles = ["First step", "Second step", "Third step", "Fourth step"];
    p.sourceSpeech![0].segments = titles.map((text, index) => {
      const start = 1 + index * 2;
      return {
        id: `speech-${index}`,
        start,
        end: start + 1.88,
        text,
        words: [
          { text: text.split(" ")[0], start, end: start + 0.6 },
          { text: "step", start: start + 0.6, end: start + 1.88 },
        ],
      };
    });
    const sound = { id: "sound", kind: "audio", duration: 0.5 } as Asset;
    p.clips.push({
      ...source,
      id: "imported-sound",
      assetId: sound.id,
      track: "audio",
      start: 5.4,
      duration: 0.5,
      outPoint: 0.5,
    });
    const actions = titles.map((text, index) =>
      operation(
        graphic({
          id: `accent-${index}`,
          start: 1 + index * 2,
          duration: 1.8,
          outPoint: 1.8,
          graphic: normalizeGraphic({
            ...graphic().graphic,
            text,
            y: index === 0 ? 50 : 15,
          })!,
        })
      )
    );
    const before = structuredClone({ p, actions });
    const result = preflightAutonomousPlan(
      p,
      actions,
      [asset, sound],
      undefined,
      "automatic"
    );
    expect(result.changes.map(op => op.id)).toEqual([
      "accent-1",
      "accent-2",
      "accent-3",
    ]);
    expect(result.omitted).toHaveLength(1);
    expect(result.omitted[0].issues.map(issue => issue.reason)).toEqual([
      "source-overlap",
      "repeated-source-text",
    ]);
    expect({ p, actions }).toEqual(before);
  });

  it("keeps explicitly requested graphics with unknown coverage and reports uncertainty", () => {
    const p = project();
    p.sourceReviews![0].visualProtection = undefined;
    const result = filterAutonomousGraphics(
      p,
      [operation()],
      [asset],
      "requested"
    );
    expect(result.changes).toHaveLength(1);
    expect(result.omitted).toEqual([]);
    expect(result.warnings).toHaveLength(1);
    expect(autonomousGraphicReceipt(result)).toContain("could not be verified");
  });

  it("still omits known source occlusion for requested titles, but honors deliberate replacement", () => {
    const p = project(evidence({ regions: [region()] }));
    expect(
      filterAutonomousGraphics(p, [operation()], [asset], "requested").changes
    ).toEqual([]);
    expect(
      filterAutonomousGraphics(p, [operation()], [asset], "replace").changes
    ).toHaveLength(1);
    p.sourceReviews![0].visualProtection!.regions[0].kind = "face";
    expect(
      filterAutonomousGraphics(p, [operation()], [asset], "replace").changes
    ).toHaveLength(0);
  });

  it("checks final source/graphic timing after ripple cuts, without touching manual graphics", () => {
    const p = project(evidence({ regions: [region(5, 6)] }));
    p.clips.push(graphic({ id: "manual", start: 8, duration: 2, outPoint: 2 }));
    const cut: EditOperation = {
      ...operation(),
      id: "cut",
      type: "silence",
      start: 0,
      end: 2,
      parameters: {},
      targetClipIds: [source.id],
    };
    const result = filterAutonomousGraphics(
      p,
      [operation(graphic({ start: 5, duration: 2, outPoint: 2 })), cut],
      [asset]
    );
    expect(result.omitted.map(item => item.operationId)).toEqual(["card"]);
    expect(result.changes.map(item => item.id)).toEqual(["cut"]);
    expect(p.clips.some(clip => clip.id === "manual")).toBe(true);
  });

  it("rechecks retained graphics after an omitted update restores a manual graphic", () => {
    const p = project(evidence({ regions: [{ ...region(), kind: "face" }] }));
    const manual = graphic({
      id: "manual",
      graphic: normalizeGraphic({ ...graphic().graphic, y: 15 })!,
    });
    p.clips.push(manual);
    const update: EditOperation = {
      ...operation(),
      id: "move-manual",
      targetClipIds: ["manual"],
      parameters: { graphicMode: "update", graphic: graphic().graphic },
    };
    const title = operation(
      graphic({
        id: "new-title",
        graphic: normalizeGraphic({ ...graphic().graphic, y: 15 })!,
      })
    );
    const result = preflightAutonomousPlan(
      p,
      [update, title],
      [asset],
      undefined,
      "automatic"
    );
    expect(result.changes).toEqual([]);
    expect(result.omitted.map(item => item.operationId).sort()).toEqual([
      "move-manual",
      "new-title",
    ]);
    expect(p.clips.find(clip => clip.id === "manual")).toEqual(manual);
  });

  it("never reports a bounded scan as clear when the complete scan is too large", () => {
    const p = project();
    p.duration = 1000;
    p.clips = [];
    const result = filterAutonomousGraphics(
      p,
      [operation(graphic({ duration: 900, outPoint: 900 }))],
      []
    );
    expect(result.omitted[0].issues[0].reason).toBe("unknown-source-layout");
  });
});

describe("private and rejected wording stays out of automatic graphic operations", () => {
  const note = "Nota: manca 5-8";
  const tag = "Intervallo non mostrato nel video";
  const card = (text: string, secondaryText?: string) =>
    operation(graphic({ graphic: normalizeGraphic({
      ...graphic().graphic, text, secondaryText, size: 5, animation: "none",
    })! }));
  const review = (request: string, title = note, second?: string) =>
    filterAutonomousGraphics(project(), [card(title, second)], [asset], { request });
  for (const prompt of [
    'Add a title for this clip. Keep “Nota: manca 5–8” in chat only.',
    'Aggiungi un titolo. Lascia «Nota: manca 5-8» solo in chat.',
    'Add a title. Do not show "Nota: manca 5-8" on screen.',
    'Aggiungi un titolo. Non mostrare "Nota: manca 5-8".',
    "Add a title, but don't include 'Nota: manca 5-8'.",
  ]) {
    it(prompt, () => {
      const row = review(prompt);
      expect(row.changes).toHaveLength(0);
      expect(row.omitted[0].issues.map(issue => issue.reason)).toContain("unsupported-source-copy");
    });
  }
  it("protects the second field independently and even if the source contains those words", () => {
    const prompt = 'Add a title “Short title”. Keep “Short title” in chat only.';
    expect(review(prompt, "Short title").changes).toHaveLength(0);
    expect(review('Add a title “Short title”. Keep “'+tag+'” in chat.', "Short title", tag).changes).toHaveLength(0);
  });
  it("does not grant an unsigned editorial note a title exception", () => {
    expect(review("Add a title").changes).toHaveLength(0);
    expect(review("Aggiungi un titolo").changes).toHaveLength(0);
  });
  it("keeps explicit copy, an ordinary creative title and independent quoted instructions", () => {
    for (const [request, title] of [
      ['Add the title “Nota: manca 5-8”', note],
      ['Add the title “Not approved”', "Not approved"],
      ['Add the title “Keep in chat”', "Keep in chat"],
      ['Add a title', "A new beginning"],
      ['Aggiungi il titolo Nota: manca 5-8', note],
      ['Add the title “Approach” and keep “Landing” in chat only.', "Approach"],
      ['Aggiungi il titolo “Inizio”, lascia “Fine” solo in chat.', "Inizio"],
      ['Add the title “Good news”. Keep “No” in chat only.', "Good news"],
      ['Add the title “Approach”, but do not show “Landing”.', "Approach"],
    ]) expect(review(request, title).changes, request).toHaveLength(1);
  });
});

describe("separate quoted title requests and chat-only wording by command", () => {
  const authorize = (request: string, text: string, secondaryText?: string) =>
    filterAutonomousGraphics(project(), [
      operation(graphic({
        graphic: normalizeGraphic({
          ...graphic().graphic, text, secondaryText, size: 6, animation: "none",
        })!,
      })),
    ], [asset], { request });
  const allowed = (request: string, text = "Flight", second?: string) =>
    expect(authorize(request, text, second).changes, request).toHaveLength(1);
  const rejected = (request: string, text: string, second?: string) => {
    const row = authorize(request, text, second);
    expect(row.changes, request).toHaveLength(0);
    expect(row.omitted[0]?.issues[0]?.detail, request).toBe(
      "The request withheld this wording from the picture."
    );
  };

  it.each([
    "Use the title “Flight” we picked in chat.",
    "Use the title “Flight” we picked in the chat.",
    "As agreed in chat, add the title “Flight”.",
    "Usa il titolo «Flight» deciso in chat.",
    "Add the title “Flight” as discussed in our private notes.",
    "Use the title “Flight” as we said in chat yesterday.",
    "Come deciso in chat, usa il titolo «Flight»."
  ])("allows context in %s", request => allowed(request));
  it.each([
    "Use the title “Flight”, do not show “Landing”.",
    "Do not show “Landing”, use the title “Flight”.",
    "Use the title “Flight”, keep “Landing” in chat.",
    "Keep “Landing” in chat, use the title “Flight”.",
    "Keep “Landing” only in chat and use the title “Flight”.",
    "Don't show “Landing” but add the title “Flight”.",
    "Add the title “Flight” and don't include “Landing”.",
    "Use the title “Flight”, not “Landing”.",
    "Not “Landing”, use the title “Flight”.",
    "Use the title “Flight” we picked in chat, keep “Landing” in chat only.",
    "Keep “Landing” in chat, use the title “Flight” we picked in chat.",
    "Use the title “Flight” we picked in chat, please do not include “Landing”.",
    "Chat only: “Landing”. Use the title “Flight”.",
    "Usa il titolo «Flight», non mostrare «Landing».",
    "Non mostrare «Landing», usa il titolo «Flight».",
    "Lascia «Landing» solo in chat, aggiungi il titolo «Flight».",
    "Usa il titolo «Flight», lascia «Landing» solo in chat.",
    "Lascia «Landing» in chat e usa il titolo «Flight».",
    "Usa il titolo «Flight» scelto in chat, non aggiungere «Landing».",
    "Non usare «Landing», ma inserisci il titolo «Flight».",
    "Keep “Landing” in chat only, then use the title “Flight”.",
    "Use the title ‘Flight’, keep ‘Landing’ in chat only.",
    "Use the title “Flight”, don’t put “Landing” on screen.",
    "Don't display 'Landing', use the title 'Flight'.",
    "Use the title “Flight”, avoid writing “Landing”.",
    "Use the title “Flight”. Keep “Landing” and “Delay” in chat."
  ])("keeps the approved field alone in %s", request => {
    allowed(request);
    rejected(request, "Landing");
    rejected(request, "Flight", "Landing");
  });
  it.each([
    "Use the title “Flight” and subtitle “Landing” we picked in chat.",
    "Usa il titolo «Flight» e sottotitolo «Landing» come deciso in chat.",
    "Use the title “Flight” and subtitle “Landing”, keep “Delay” in chat only.",
    "Don't show “Delay”, use the title “Flight” and subtitle “Landing”."
  ])("allows both requested fields in %s", request =>
    allowed(request, "Flight", "Landing")
  );
  it.each([
    "Use the title “Flight”. Do not show the subtitle “Landing”.",
    "Use the title “Flight”, keep the subtitle “Landing” private.",
    "Use the title “Flight”, leave “Landing” in the chat.",
    "Usa il titolo «Flight». Tieni «Landing» nella chat.",
    "Use the title “Flight”. Never display “Landing”.",
    "Use the title “Flight”, keep “Landing” out of the video."
  ])("rejects a withheld secondary field in %s", request =>
    rejected(request, "Flight", "Landing")
  );
  it("keeps punctuation and commands inside the copy", () => {
    allowed('Use the title “Wait, do not go!”', "Wait, do not go!");
    allowed('Use the title “Chat only”', "Chat only");
    allowed('Use the title “Flight”. Keep “Flight plan” in chat.', "Flight");
    rejected('Use the title “Flight”. Keep “Short title” in chat.', "Flight", "Short title");
  });
  it("applies the same decision to an extra editable native text field", () => {
    const card = normalizeGraphic({
      kind: "text", text: "Flight", secondaryText: "Landing",
      native: { id: "motion-88060f541d96", values: { "text-3": "Delay" } },
    })!;
    expect(automaticGraphicIntent('Use the title “Flight” with “Landing” and “Delay”.', card)).toBe("requested");
    expect(automaticGraphicIntent('Use the title “Flight” with “Landing”, keep “Delay” in chat.', card)).toBe("withheld");
  });
  it("a chat-only CTA cannot borrow permission from a supplied profile", () => {
    const card = normalizeGraphic({
      kind: "text", text: "Follow along", secondaryText: "@reel.studio",
      native: { id: "motion-d6bd54f0d64c" },
    })!;
    expect(automaticGraphicIntent(
      'Add the TikTok profile @reel.studio. Keep “Follow along” in chat.', card
    )).toBe("withheld");
  });
});

describe("an automatic title repeating two adjacent burned-in captions", () => {
  function pair() {
    const rows = [
      { id: "a", start: 1, end: 2, text: "Choose your", regionId: "prop", confidence: .9 },
      { id: "b", start: 2, end: 3, text: "colour below.", regionId: "prop", confidence: .9 },
    ];
    const p = project(evidence({ regions: [region()], observedText: rows }));
    const line = p.sourceSpeech![0].segments[0];
    line.text = "Choose your colour below.";
    line.start = 1.1; line.end = 2.85;
    line.words = [
      { text: "Choose", start: 1.1, end: 1.5 },
      { text: "your", start: 1.5, end: 1.95 },
      { text: "colour", start: 1.95, end: 2.5 },
      { text: "below.", start: 2.5, end: 2.85 },
    ];
    const card = graphic();
    card.graphic = { ...card.graphic!, y: 20, text: "CHOOSE YOUR COLOUR BELOW" };
    return { p, rows, card, line };
  }

  it("uses both visible chunks and the audible source clock through a trim and speed change", () => {
    const { p, card } = pair();
    for (const request of ["", "Fai tu"]) {
      const review = preflightAutonomousPlan(p, [operation(card)], [asset], () => {}, { request });
      expect(review.changes).toEqual([]);
      expect(review.omitted[0].issues.map(i => i.reason)).toEqual(["repeated-source-text"]);
    }
    p.clips = [{ ...source, start: 2, inPoint: 1, outPoint: 5, speed: .5, duration: 8 }];
    card.start = 2;
    card.duration = card.outPoint = 4;
    card.graphic!.text = "your colour below";
    expect(reasons(p, card)).toContain("repeated-source-text");
    expect(automaticGraphicProblems(p, card, [asset], "requested")).toEqual([]);
  });

  it("does not assemble unrelated regions, simultaneous text, uncertain times or a later echo", () => {
    for (const alter of [
      ({ rows }) => { rows[1].regionId = "other"; },
      ({ rows }) => { rows[0].end = 1.7; },
      ({ rows }) => { rows[0].end = 2.1; },
      ({ rows }) => { rows[1].confidence = .3; },
      ({ rows }) => { rows[1].text = "number below."; },
      ({ p }) => { p.sourceReviews![0].captions = "unknown"; },
      ({ p }) => { p.sourceReviews![0].audio = "unknown"; },
      ({ p }) => { p.sourceSpeech![0].provenance = { humanReview: { status: "rejected" } } as never; },
      ({ p }) => { p.trackSettings = [{ kind: "video", number: 1, gain: 0 }]; },
      ({ p }) => { p.clips = [{ ...source, fit: "cover" }]; },
      ({ line }) => { line.end = 2.4; },
      ({ p }) => { p.clips = [{ ...source, muted: true }]; },
      ({ p }) => { p.sourceSpeech![0].assetId = "other"; },
      ({ line }) => { line.words = undefined; },
      ({ line }) => { line.words![3].text = "above"; },
      ({ line }) => { line.words!.forEach(w => { w.start += 2; w.end += 2; }); },
      ({ card }) => { card.start = 2; },
      ({ card }) => { card.duration = card.outPoint = 1; },
    ] satisfies Array<(f: ReturnType<typeof pair>) => void>) {
      const f = pair();
      alter(f);
      expect(reasons(f.p, f.card)).not.toContain("repeated-source-text");
    }
  });
});
