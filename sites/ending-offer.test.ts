import { expect, it } from "vitest";
import { creativeDirection } from "../contracts/creative-direction";
import {
  confirmedEndingNotes,
  endingOfferCheck,
} from "../contracts/ending-offer";
import type { EditOperation, EditProject } from "../contracts/workspace";
import { guardEndingOffer } from "./ending-offer";

// Minimal, de-identified timings and visible labels from the 28.245 s
// creator edit. No account IDs, proprietary media, or medical judgments.
function fixture() {
  const duration = 28.245;
  const action = {
    id: "action",
    regionId: "card",
    start: 25.8,
    end: duration,
    text: "FAI IL TEST DEL QI",
    confidence: 0.95,
  };
  const headline = {
    ...action,
    id: "headline",
    text: "SCOPRI SE HAI SEGNALI PRECOCI",
  };
  const picture = {
    version: 1,
    sourceDuration: duration,
    coverage: "complete",
    reviewedRanges: [{ start: 0, end: duration }],
    regions: [
      {
        id: "card",
        start: 25.2,
        end: duration,
        kind: "text",
        confidence: 0.95,
        rect: { x: 0.15, y: 0.35, width: 0.7, height: 0.25 },
      },
    ],
    observedText: [headline, action],
  };
  const segments = [
    { id: "a", start: 8.22, end: 9.78, text: "Il tuo rischio è quasi zero." },
    {
      id: "b",
      start: 21.26,
      end: 22.88,
      text: "Controlla se hai segnali di allarme.",
    },
    { id: "c", start: 23.3, end: 24.26, text: "Fa il test qui sotto." },
  ];
  const ending = {
    time: 25.2,
    confidence: 0.8,
    completed: true,
    trailingContent: "meaningful",
    note: "CTA",
  };
  const project = {
    duration,
    transcript: [],
    clips: [
      {
        id: "take",
        assetId: "original",
        start: 0,
        duration,
        inPoint: 0,
        outPoint: duration,
        track: "video",
      },
    ],
    sourceSpeech: [{ assetId: "original", segments }],
    sourceReviews: [
      {
        assetId: "original",
        reviewedAt: "2026-12-14",
        ending,
        visualProtection: picture,
      },
    ],
  } as unknown as EditProject;
  return { project, picture, headline, action, ending, segments };
}

function cue(start: number, id = "zen-achievement"): EditOperation {
  return {
    id: String(start),
    label: "Accent",
    reason: "Mark this moment",
    type: "sound",
    start,
    end: start + 0.4,
    status: "proposed",
    confidence: 0.9,
    intensity: "light",
    targetClipIds: [],
    parameters: { assetId: "catalog:" + id },
  };
}

it("keeps all three earlier reveals and the actual card while excluding only its new accent", () => {
  const { project } = fixture();
  const changes = [10.3, 14, 17.5].map(t => cue(t, "zen-checkpoint"));
  const accent = { ...cue(25.8), end: 26.711 };
  const draft = {
    changes: [...changes, accent],
    summary: "Added a chime.",
    editorialNotes: [],
  };
  const before = structuredClone({ project, draft });
  const direction = creativeDirection(project);
  expect(direction.continuity.closingTextGroup?.map(t => t.textId)).toEqual([
    "headline",
    "action",
  ]);
  expect(JSON.stringify(direction)).not.toContain("FAI IL TEST");
  const review = guardEndingOffer(direction.continuity.offerCheck, "", draft);
  expect(review.changes).toEqual(changes);
  expect(review.qualityReview?.omittedSounds?.map(c => c.operationId)).toEqual([
    "25.8",
  ]);
  expect(review.summary).not.toContain("Added a chime");
  expect(review.editorialNotes[0].kind).toBe("limitation");
  expect(review.editorialNotes[0].text).toContain("Verifica");
  expect({ project, draft }).toEqual(before);
  const stale = {
    kind: "decision" as const,
    text: "I listened to every original.",
  };
  expect(
    confirmedEndingNotes(project, "", [...review.editorialNotes, stale])
  ).toEqual(review.editorialNotes);
  expect(confirmedEndingNotes(project, "", [stale])).toBeUndefined();
  project.sourceReviews = [];
  expect(
    confirmedEndingNotes(project, "", review.editorialNotes)
  ).toBeUndefined();
});

it("maps English alternate assessment evidence after trim and speed, independent of text order", () => {
  const { project, segments, headline, action, picture } = fixture();
  segments[0].text = "Find your risk factors.";
  segments[1].text = "Look for these early signs.";
  segments[2].text = "Take the test below.";
  headline.text = "CHECK FOR WARNING SIGNS";
  action.text = "TAKE OUR PERSONALITY QUIZ";
  picture.observedText.reverse();
  const clip = project.clips[0];
  clip.inPoint = 4;
  clip.speed = 2;
  clip.duration = project.duration = (project.duration - 4) / 2;
  const check = endingOfferCheck(project);
  expect(check?.at).toBe(10.9);
  expect(check?.language).toBe("en");
  const result = guardEndingOffer(check, "You decide", {
    changes: [cue(10.9, "zen-checkpoint")],
    summary: "Accent",
    editorialNotes: [],
  });
  expect(result.changes).toEqual([]);
  expect(result.editorialNotes[0].text).toContain("warning signs");
});

it("leaves ordinary sales, supported tests, qualifications and unexplained low overlap alone", () => {
  for (const text of [
    "GET THE APP",
    "FAI IL TEST",
    "ACQUISTA IL PACCHETTO",
    "TEST DEL QI",
    "NON FARE IL TEST DEL QI",
    "FAI IL TEST DEI SINTOMI",
    "ISCRIVITI AL CORSO DI INGLESE",
  ]) {
    const { project, action } = fixture();
    action.text = text;
    expect(endingOfferCheck(project)).toBeUndefined();
  }
  const { project, segments, headline } = fixture();
  segments[2].text = "Adesso ti spiego a cosa serve il test del QI.";
  expect(endingOfferCheck(project)).toBeUndefined();
  segments[2].text = "Provalo.";
  headline.text = "NUOVA PROMOZIONE";
  expect(endingOfferCheck(project)).toBeUndefined();
});

it("requires a visible, simultaneous, high-confidence original hold and matching speech", () => {
  for (const change of [
    (f: ReturnType<typeof fixture>) => {
      f.ending.completed = false;
    },
    (f: ReturnType<typeof fixture>) => {
      f.ending.trailingContent = "unknown";
    },
    (f: ReturnType<typeof fixture>) => {
      f.picture.coverage = "partial";
    },
    (f: ReturnType<typeof fixture>) => {
      f.action.confidence = 0.3;
    },
    (f: ReturnType<typeof fixture>) => {
      f.headline.end = 25.9;
    },
    (f: ReturnType<typeof fixture>) => {
      f.action.regionId = "other";
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.clips[0].hidden = true;
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.clips[0].locked = true;
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.clips[0].outPoint = 22;
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.trackSettings = [{ kind: "video", number: 1, gain: 0 }];
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.sourceSpeech = [];
    },
    (f: ReturnType<typeof fixture>) => {
      f.segments[0].text = "Guarda qui";
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.referenceStyleBrief = "My reference";
    },
    (f: ReturnType<typeof fixture>) => {
      f.project.editStyleTemplate = {} as never;
    },
  ]) {
    const f = fixture();
    change(f);
    expect(endingOfferCheck(f.project)).toBeUndefined();
  }
});

it("protects explicit directions, synced cues, owned audio, music, existing work and prior holds", () => {
  const { project } = fixture();
  const check = endingOfferCheck(project);
  const accent = cue(25.8);
  const plan = { summary: "Directed", editorialNotes: [], changes: [accent] };
  expect(guardEndingOffer(check, "Add a chime to the button", plan)).toBe(plan);
  expect(guardEndingOffer(undefined, "", plan)).toBe(plan);
  const changes = [
    cue(23.4),
    cue(26, "chill-lofi"),
    { ...cue(26.5), parameters: { assetId: "owned-audio" } },
    {
      ...cue(27),
      parameters: { ...accent.parameters, syncGraphicLabel: "arrow" },
    },
    { ...cue(27.5), status: "accepted" as const },
  ];
  expect(guardEndingOffer(check, "", { ...plan, changes }).changes).toEqual(
    changes
  );
});

it("keeps earlier omissions and revises any coverage that depended on the removed cue", () => {
  const { project } = fixture();
  const check = endingOfferCheck(project);
  const accent = cue(25.8);
  const result = guardEndingOffer(check, "Automatic", {
    summary: "Chime",
    changes: [accent],
    editorialNotes: [{ kind: "decision", text: "Add a chime" }],
    qualityReview: {
      repairedOperationIds: ["earlier", accent.id],
      withdrawn: [],
      omittedSounds: [
        { operationId: "other", label: "Other", reason: "Missing" },
      ],
    },
    editorialCoverage: {
      version: 1,
      status: "accounted",
      scenes: [
        {
          sceneId: "card",
          start: 25.8,
          end: 28.245,
          purpose: "Final offer",
          decision: "improve",
          reason: "Chime",
          speechIds: [],
          observationIndexes: [1],
          operationIds: [accent.id],
          issues: [],
        },
      ],
    },
  });
  expect(result.qualityReview?.repairedOperationIds).toEqual(["earlier"]);
  expect(
    result.qualityReview?.omittedSounds?.map(op => op.operationId)
  ).toEqual(["other", accent.id]);
  expect(result.editorialCoverage?.status).toBe("partial");
  expect(result.editorialCoverage?.scenes[0].issues).toContain(
    "missing-operation"
  );
  expect(JSON.stringify(result.editorialNotes)).not.toContain("chime");
});

function emphasis(id: string, kind = "arrow"): EditOperation {
  return {
    ...cue(25.8), id, type: "graphic", label: id, end: 28.245, targetClipIds: ["take"],
    parameters: { graphicMode: "create", graphic: { kind, text: "" } },
  } as EditOperation;
}

it.each(["", "Fai tu", "You decide"])("keeps the original disputed card without new visual emphasis (%s)", request => {
  const { project } = fixture();
  const shapes = ["arrow", "highlight", "rectangle", "ellipse", "star", "line"].map(k => emphasis(k, k));
  const zoom: EditOperation = { ...shapes[0], id: "zoom", type: "style", parameters: { visual: { scale: 1.05 } } };
  shapes[0].parameters!.graphic!.text = "Arrow";
  const keyframes = [1, 1.04].map((scale, at) =>
    ({ x: 0, y: 0, rotation: 0, opacity: 1, scale, at, easing: "linear" as const }));
  const push = { ...zoom, id: "move", parameters: { scaleMove: { from: 1, to: 1.04 }, visual: { keyframes } } };
  const before = { ...zoom, id: "before", start: 17, end: 19 };
  const grade = { ...zoom, id: "grade", parameters: { exposure: 0.1 } };
  const draft = { summary: "Added a pointer", editorialNotes: [], changes: [before, ...shapes, zoom, push, grade],
    qualityReview: { repairedOperationIds: ["arrow", "grade"], withdrawn: [] } };
  const saved = structuredClone(draft);
  const review = guardEndingOffer(endingOfferCheck(project), request, draft, project);
  expect(review.changes).toEqual([before, grade]);
  expect(review.qualityReview?.repairedOperationIds).toEqual(["grade"]);
  expect(review.qualityReview?.omittedSounds).toEqual([]);
  expect(review.summary).not.toContain("pointer");
  expect(review.editorialNotes[0].kind).toBe("limitation");
  expect(draft).toEqual(saved);
  const sound = cue(26);
  const both = guardEndingOffer(endingOfferCheck(project), request, { ...draft, changes: [zoom, sound] }, project);
  expect(both.changes).toEqual([]);
  expect(both.qualityReview?.omittedSounds?.map(c => c.operationId)).toEqual([sound.id]);
});

it("distinguishes direct, unrelated, linked and existing work from extra emphasis", () => {
  const { project } = fixture();
  const check = endingOfferCheck(project);
  const arrow = emphasis("arrow");
  const plan = { summary: "Original", editorialNotes: [], changes: [arrow] };
  expect(guardEndingOffer(check, "Aggiungi una freccia", plan, project)).toBe(plan);
  expect(guardEndingOffer(check, "", plan).changes).toEqual([arrow]);
  expect(guardEndingOffer(undefined, "", plan, project)).toBe(plan);
  for (const supplied of [
    { ...project, editStyleTemplate: {} as never },
    { ...project, referenceStyleBrief: "Reference" },
    { ...project, analyzerOptimization: {} as never },
    { ...project, clips: [{ ...project.clips[0], locked: true }] },
    { ...project, clips: [{ ...project.clips[0], visual: {} as never }] },
  ]) expect(guardEndingOffer(check, "", plan, supplied).changes).toEqual([arrow]);
  const zoom: EditOperation = { ...arrow, type: "style", parameters: { visual: { scale: 1.05 } } };
  const linked = { ...cue(26), parameters: { ...cue(26).parameters, syncGraphicLabel: "arrow" } };
  for (const changes of [
    [arrow, linked],
    [arrow, { ...arrow, id: "move", type: "move" }],
    [{ ...arrow, start: 25.19 }],
    [{ ...arrow, start: 25.79, end: 27 }],
    [{ ...arrow, end: 28.246 }],
    [{ ...arrow, targetClipIds: ["other"] }],
    [{ ...arrow, status: "accepted" }],
    [{ ...arrow, reviewedAt: "earlier" }],
    [{ ...arrow, provenance: {} }],
    [{ ...arrow, parameters: { ...arrow.parameters, graphicMode: "update" } }],
    [{ ...arrow, parameters: { ...arrow.parameters, styleSource: { exampleId: "x", layerId: "y" } } }],
    [{ ...arrow, parameters: { graphic: { kind: "callout", text: "Other" } } }],
    [{ ...zoom, parameters: { visual: { scale: 0.95 } } }],
    [{ ...zoom, parameters: { scaleMove: { from: 0.95, to: 1.05 } } }],
    [{ ...zoom, parameters: { visual: { scale: 1.05, opacity: 0.5 } } }],
    [{ ...zoom, parameters: { visual: { scale: 1.05, x: 2 } } }],
    [{ ...zoom, parameters: { ...zoom.parameters, exposure: 0.1 } }],
  ] as EditOperation[][]) {
    expect(guardEndingOffer(check, "", { ...plan, changes }, project).changes).toEqual(changes);
  }
});

it("distinguishes a full-card accent from a prior subject at the word entrance", () => {
  const { project, picture } = fixture();
  const clip = project.clips[0];
  clip.inPoint = 4;
  clip.speed = 2;
  clip.duration = project.duration = (project.duration - 4) / 2;
  const check = endingOfferCheck(project)!;
  const entry = (picture.regions[0].start - 4) / 2;
  const arrow = { ...emphasis("arrow"), start: entry, end: project.duration };
  const filter = (op: EditOperation) => guardEndingOffer(check, "", {
    summary: "Arrow", editorialNotes: [], changes: [op],
  }, project).changes;
  expect(entry).toBeLessThan(check.at);
  expect(filter(arrow)).toEqual([]);
  expect(filter({ ...arrow, start: entry - .01 })).toHaveLength(1);
  picture.regions.push({ ...picture.regions[0], id: "other", start: 25.1, end: 25.4 });
  expect(filter(arrow)).toEqual([arrow]);
});
