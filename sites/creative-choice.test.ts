import { describe, expect, it } from "vitest";
import {
  CREATIVE_SCHEMA,
  CREATIVE_INSTRUCTION,
  directorPacket,
  directionWindows,
  requestsCreativeChoice,
  readCreativeChoice,
} from "./creative-choice";
import { planningSelection } from "./planning-selection";
import { buildEditPlanningContext } from "../contracts/edit-planning-context";
import { editorPresetCatalog } from "../contracts/editor-preset-catalog";
import { plannerPresetPayload } from "./planner-preset-payload";
import type { EditProject } from "../contracts/workspace";

describe("creative treatment scope and evidence", () => {
  it("uses whole delegations only, across languages", () => {
    const full = {
      contentReview: true,
      range: { start: 0, end: 12 },
      graphicRequest: "",
    };
    for (const graphicRequest of [
      "",
      "Fai tu.",
      "Do your best",
      "お任せします",
      "tú decides",
      "你决定",
    ])
      expect(
        requestsCreativeChoice({ ...full, graphicRequest }, 12),
        graphicRequest
      ).toBe(true);
    for (const delta of [
      { localOnly: true },
      { selectedClipIds: ["v"] },
      { range: { start: 0, end: 11 } },
      { range: { start: 0.01, end: 12 } },
      { contentReview: false },
      { graphicRequest: undefined },
      { graphicRequest: "Fai tu, solo colore" },
      { graphicRequest: "Analyzer optimization brief" },
      { graphicRequest: "Keep the framing" },
      { graphicRequest: "只调颜色" },
    ])
      expect(requestsCreativeChoice({ ...full, ...delta }, 12)).toBe(false);
  });
  it("shows relevant source evidence and the chosen design without exposing unrelated media, links or chat", () => {
    const review = {
      assetId: "on-screen",
      observations: [{ start: 0, end: 8 }],
      visualProtection: { sourceDuration: 8 },
      audio: "absent",
      token: "private",
    };
    const active = {
      assetId: review.assetId,
      sourceIn: 1,
      sourceOut: 2,
      visualEvidence: "Red stroke",
      url: "private",
    };
    const graphic = {
      layerId: "one",
      exampleId: "selected",
      treatment: { layout: "Two plates" },
    };
    const context = {
      scenes: [
        {
          id: "s",
          sources: [{ assetId: review.assetId, sourceStart: 1, sourceEnd: 4 }],
        },
      ],
      clips: [
        {
          id: "c",
          muted: true,
          inPoint: 1,
          source: "private",
          assetId: review.assetId,
        },
      ],
      libraryMedia: [{ name: "private" }],
      sourceReviews: [review, { assetId: "private", summary: "private" }],
      mediaExcerpts: [
        active,
        { ...active, sourceIn: 4, visualEvidence: "private" },
        { ...active, assetId: "private" },
      ],
      editorChat: { messages: ["private"] },
      savedGraphicSources: [graphic],
      existingTransitions: [],
      scoreComparison: { recording: "Listen", zeroOffsetTest: ["private"] },
      speechTiming: "Review words",
      multilingualClips: ["c"],
      listeningPair: { listenOnTimeline: [0, 1] },
      measuredStrike: { replacementVisible: { start: 9.6 } },
      presetCatalog: { graphics: ["private"] },
    };
    const movie = {
      type: "video_url" as const,
      video_url: { url: "data:video/mp4;base64,AAAA" },
    };
    const [head, original] = directorPacket(
      context,
      "",
      "Choose for the audience.",
      [movie],
      false,
      { captions: true }
    );
    if (head.type !== "text") throw Error("No direction packet");
    const { project, evidence } = JSON.parse(head.text);
    expect(head.text).not.toContain("private");
    expect(evidence).toContain("Original movie");
    expect(original).toBe(movie);
    expect(project.sourceReviews).toHaveLength(1);
    expect(project.sourceReviews[0].visualProtection).toEqual(
      review.visualProtection
    );
    expect(project.mediaExcerpts).toEqual([
      {
        assetId: active.assetId,
        sourceIn: 1,
        sourceOut: 2,
        visualEvidence: "Red stroke",
      },
    ]);
    expect(project.savedGraphicSources).toEqual([graphic]);
    expect(project.multilingualClips).toEqual(["c"]);
    expect(project.clips[0]).toEqual({ id: "c", muted: true, inPoint: 1 });
    expect(project.scoreComparison).toEqual({ recording: "Listen" });
    expect(
      directorPacket(context, "", "", [], true, { captions: false })[0]
    ).toMatchObject({ text: expect.stringContaining("Sampled frames only") });
  });
  it("bounds each alternative independently and passes only the selected idea to execution", () => {
    const scenes = [
      { id: "s", start: 0.5, end: 5, pictureAvailable: true },
      { id: "no", start: 0, end: 10, pictureAvailable: false },
    ];
    const a = {
      opening: { sceneId: "s", at: 0.5, evidence: "Board" },
      payoff: { sceneId: "s", at: 4, evidence: "Correction" },
      arc: "Hold on the scene.",
      tempo: "Slow beat",
      look: "Readable text",
      mix: "Keep speech",
      reasonToShare: "Useful detail",
      chiefRisk: "Spoiler",
    };
    const b = { ...a, arc: "Open on the question." };
    const choice = {
      a,
      b,
      choice: "b",
      decision: "The question stays clear.",
      protect: "The qualifying words.",
      audience: "Travelers.",
    };
    const actual = readCreativeChoice(
      { ...choice, changes: [{ type: "delete" }] },
      scenes
    );
    expect(actual).toEqual({
      treatment: b,
      decision: choice.decision,
      protect: choice.protect,
      audience: choice.audience,
    });
    for (const value of [
      null,
      { ...choice, b: a },
      { ...choice, decision: " " },
      { ...choice, choice: "neither" },
      { ...choice, b: { ...a, opening: { ...a.opening, at: 0.8 } } },
      { ...choice, b: { ...a, arc: "HOLD ON THE SCENE!!" } },
      ...[
        { at: 0.49 },
        { at: 5 },
        { at: NaN },
        { sceneId: "no" },
        { evidence: " " },
        { sceneId: "missing" },
      ].map(delta => ({
        ...choice,
        a: { ...a, payoff: { ...a.payoff, ...delta } },
      })),
    ])
      expect(() => readCreativeChoice(value, scenes)).toThrow();
  });
  it("restricts the late visit to the recorded visual intervals and maps stills through actual speed", () => {
    const visit = (n: number, offset: number, speed = 1) => ({
      id: "s" + n,
      start: n * 2,
      end: n * 2 + 2,
      pictureAvailable: true,
      speechIds: [],
      observations: [],
      sources: [
        {
          clipId: "c" + n,
          assetId: "same",
          locked: false,
          sourceStart: offset,
          sourceEnd: offset + 2 * speed,
          speed,
        },
      ],
    });
    const sample = [visit(0, 0), visit(1, 8, 2), visit(2, 2)];
    const eligible = directionWindows(sample, [
      { assetId: "same", input: "stills", times: [0, 1.9, 8.5, 12] },
    ]);
    expect(eligible.map(b => b.sceneId)).toEqual(["s0", "s1"]);
    expect(eligible[1].stills).toEqual([
      { assetId: "same", at: 2.25, sourceTime: 8.5 },
    ]);
    expect(
      directionWindows(sample, [{ assetId: "same", input: "indirect" }])
    ).toEqual([]);
    expect(
      directionWindows(sample, [
        {
          assetId: "same",
          input: "indirect",
          reviewCopy: { clocks: "server", audio: true, fps: 25 },
        },
      ])[2]
    ).toEqual({ sceneId: "s2", compressed: ["same"] });
    const a = {
      opening: { sceneId: "s0", at: 0, evidence: "Box" },
      payoff: { sceneId: "s1", at: 2.25, evidence: "Opened" },
      arc: "Keep the scene in order",
      tempo: "One pause",
      look: "Hold wide",
      mix: "Protect room tone",
      reasonToShare: "How to identify the two parts",
      chiefRisk: "Moving too soon",
    };
    const b = { ...a, arc: "Follow the mechanism" };
    const decisions = {
      a,
      b,
      choice: "a",
      decision: "Keep chronology",
      protect: "Reveal",
      audience: "Makers",
    };
    expect(readCreativeChoice(decisions, sample, eligible).treatment).toEqual(
      a
    );
    for (const patch of [{ at: 2.5 }, { at: 4.1, sceneId: "s2" }])
      expect(() =>
        readCreativeChoice(
          { ...decisions, b: { ...b, payoff: { ...b.payoff, ...patch } } },
          sample,
          eligible
        )
      ).toThrow("unseen scene");
    const withNotes = [
      {
        ...sample[2],
        observations: [
          { clipId: "c2", start: 4, end: 6, visualEvidence: "Door open" },
        ],
      },
    ] as Parameters<typeof directionWindows>[0];
    expect(directionWindows(withNotes, [])).toEqual([
      { sceneId: "s2", notes: ["same"] },
    ]);
  });
});

describe("independent creative anchors on a composite shot", () => {
  const ground = {
    clipId: "main",
    assetId: "street",
    sourceStart: 2,
    sourceEnd: 6,
    speed: 1,
    locked: false,
  };
  const inset = {
    clipId: "overlay",
    assetId: "lift",
    sourceStart: 14,
    sourceEnd: 22,
    speed: 2,
    locked: false,
  };
  const scene = {
    id: "s",
    start: 11,
    end: 15,
    sources: [ground, inset],
    pictureAvailable: true,
    speechIds: [],
    observations: [],
  };
  const sources = [
    { assetId: "street", input: "original" as const },
    { assetId: "lift", input: "stills" as const, times: [15.25, 18.75] },
  ];
  const windows = directionWindows([scene], sources);
  const a = {
    opening: {
      sceneId: "s",
      clipId: "main",
      at: 11.5,
      evidence: "Street with railing",
    },
    payoff: {
      sceneId: "s",
      clipId: "overlay",
      at: 13.375,
      evidence: "Lift gate is open",
    },
    arc: "Show the street before the gate",
    tempo: "Allow the reveal to settle",
    look: "Clean frame",
    mix: "Keep the street sound",
    reasonToShare: "How to reach the station step free",
    chiefRisk: "Confusing the two entrances",
  };
  const b = { ...a, arc: "Open on the entrance, then give the route." };
  const answer = {
    a,
    b,
    choice: "a",
    decision: "Keep the route continuous",
    protect: "Both entrances",
    audience: "Visitors",
  };
  it("binds motion only to the same continuously supplied visit and the chosen treatment", () => {
    const proposed = {
      ...answer,
      a: {
        ...a,
        opening: { ...a.opening, hold: [11.1, 11.9] },
        payoff: { ...a.payoff, hold: [13, 14] },
      },
    };
    let receipt: unknown;
    const direct = readCreativeChoice(proposed, [scene], windows, pass => {
      receipt = pass;
    });
    expect(direct.treatment.opening).toMatchObject({ hold: [11.1, 11.9] });
    expect(direct.treatment.payoff).not.toHaveProperty("hold");
    expect(receipt).toMatchObject({
      a: {
        opening: { hold: [11.1, 11.9], sourceTime: 2.5, basis: "original" },
        payoff: { basis: "still", sourceTime: 18.75 },
      },
    });
    const copied = directionWindows(
      [scene],
      [
        sources[0],
        {
          assetId: "lift",
          input: "indirect",
          reviewCopy: { clocks: "browser", fps: 12, audio: false },
        },
      ]
    );
    const result = readCreativeChoice(proposed, [scene], copied, pass => {
      receipt = pass;
    });
    expect(result.treatment.payoff).toMatchObject({ hold: [13, 14] });
    expect(receipt).toMatchObject({
      a: { payoff: { hold: [13, 14], basis: "copy", sourceTime: 18.75 } },
    });
    const other = readCreativeChoice(
      { ...proposed, choice: "b" },
      [scene],
      copied
    );
    expect(other.treatment.opening).not.toHaveProperty("hold");
    expect(other.treatment.payoff).not.toHaveProperty("hold");
  });

  it("distinguishes a required picture from a sound-led beat without inferring one from prose", () => {
    expect(CREATIVE_INSTRUCTION).toContain("needsPicture");
    expect(JSON.stringify(CREATIVE_SCHEMA)).toContain('"needsPicture":{"type":"boolean"}');
    for (const value of [true, false, undefined, "true", 1]) {
      let receipt: unknown;
      const result = readCreativeChoice(
        { ...answer, a: { ...a, opening: { ...a.opening, needsPicture: value }, payoff: { ...a.payoff, needsPicture: false } } },
        [scene], windows, pass => { receipt = pass; }
      );
      if (value === true) {
        expect(result.treatment.opening).toMatchObject({ needsPicture: true });
        expect(receipt).toMatchObject({ a: { opening: { needsPicture: true } } });
      } else {
        expect(result.treatment.opening).not.toMatchObject({ needsPicture: true });
        expect(receipt).not.toMatchObject({ a: { opening: { needsPicture: true } } });
      }
      expect(receipt).not.toMatchObject({ a: { payoff: { needsPicture: true } } });
    }
  });
  it("does not widen the instant from malformed, out-of-scene, or legacy intervals", () => {
    for (const hold of [
      undefined,
      [],
      [11, 11.5],
      [11.51, 12],
      [10, 12],
      [11, 15.01],
      "11,12",
      [11, "12"],
      [11, 12, 13],
      [11, NaN],
      [11, Infinity],
      [null, 12],
    ]) {
      const proposed = {
        ...answer,
        a: { ...a, opening: { ...a.opening, hold } },
      };
      const r = readCreativeChoice(proposed, [scene], windows);
      expect(r.treatment.opening).toEqual(a.opening);
    }
    const withoutMedia = readCreativeChoice(
      {
        ...answer,
        a: { ...a, opening: { ...a.opening, hold: [11, 14] } },
      },
      [scene]
    );
    expect(withoutMedia.treatment.opening).toEqual(a.opening);
  });
  it("does not grant every layer the coverage of the bed", () => {
    expect(windows).toHaveLength(2);
    for (const delta of [
      { clipId: "not-here" },
      { clipId: undefined },
      { at: 13.34 },
      { at: 11.63 },
    ]) {
      expect(() =>
        readCreativeChoice(
          { ...answer, b: { ...b, payoff: { ...b.payoff, ...delta } } },
          [scene],
          windows
        )
      ).toThrow();
    }
    const without = directionWindows([scene], sources.slice(0, 1));
    expect(() => readCreativeChoice(answer, [scene], without)).toThrow();
  });
  it("derives clocks from the selected visit, not from invented source fields", () => {
    let observed: unknown;
    const fake = {
      ...a,
      payoff: {
        ...a.payoff,
        sourceTime: 2,
        assetId: "street",
        basis: "original",
      },
    };
    const chosen = readCreativeChoice(
      { ...answer, a: fake },
      [scene],
      windows,
      value => {
        observed = value;
      }
    );
    expect(chosen.treatment.payoff).toMatchObject({
      clipId: "overlay",
      at: 13.375,
    });
    expect(observed).toEqual({
      selected: "a",
      a: {
        opening: {
          sceneId: "s",
          clipId: "main",
          assetId: "street",
          at: 11.5,
          sourceTime: 2.5,
          basis: "original",
        },
        payoff: {
          sceneId: "s",
          clipId: "overlay",
          assetId: "lift",
          at: 13.375,
          sourceTime: 18.75,
          basis: "still",
        },
      },
      b: expect.anything(),
    });
    expect(JSON.stringify(observed)).not.toContain("gate");
    expect(JSON.stringify(chosen)).not.toContain("Open on the entrance");
  });
  it("does not transfer the reviewed action to another simultaneous visit to that same file", () => {
    const revisited = {
      ...scene,
      sources: [ground, { ...inset, assetId: "street" }],
      observations: [
        { clipId: "main", start: 11, end: 15, visualEvidence: "Door open" },
      ],
    } as Parameters<typeof directionWindows>[0][number];
    const notes = directionWindows(
      [revisited],
      [{ assetId: "street", input: "indirect" }]
    );
    expect(() => readCreativeChoice(answer, [revisited], notes)).toThrow();
  });
  it("rejects a cosmetic substitution presenting the same story and timing twice", () => {
    expect(() =>
      readCreativeChoice(
        { ...answer, b: { ...a, look: "New font", mix: "More bass" } },
        [scene],
        windows
      )
    ).toThrow();
  });
});

it("keeps all source-timed options, distinct audio families, named designs and measured beds when shrinking the catalog", () => {
  const project = {
    id: "p",
    duration: 4,
    aspectRatio: "9:16",
    clips: [],
    transcript: [],
    proposedChanges: [],
    qualitySignals: [],
  } as unknown as EditProject;
  const full = buildEditPlanningContext(project, []);
  const catalog = plannerPresetPayload(editorPresetCatalog([], [], ""));
  const prior = JSON.stringify(catalog);
  const last = catalog.graphics.at(-1)!;
  const marked = catalog.graphics.at(-3)!;
  const input = {
    strikeSounds: ["catalog:zen-close", "catalog:zen-collapse"],
    graphicIds: [marked.id],
  };
  const chosen = planningSelection(
    catalog,
    full,
    project,
    "Use " + last.id,
    "",
    true,
    input
  );
  const ids = new Set(chosen.freeSounds.map(x => x.assetId));
  for (const id of [
    ...input.strikeSounds,
    "catalog:zen-complete",
    "catalog:zen-check",
  ])
    expect(ids.has(id), id).toBe(true);
  for (const entry of full.freeSounds.filter(r => r.type === "music"))
    expect(ids.has(entry.assetId)).toBe(true);
  expect(new Set(chosen.freeSounds.map(s => s.category))).toEqual(
    new Set(full.freeSounds.map(s => s.category))
  );
  expect(chosen.presetCatalog.graphics).toEqual(
    expect.arrayContaining([last, marked])
  );
  expect(chosen.presetCatalog.graphics.length).toBeLessThan(
    catalog.graphics.length
  );
  expect(JSON.stringify(catalog)).toBe(prior);
  expect(
    planningSelection(catalog, full, project, "", "", false).presetCatalog
      .captions
  ).toEqual([]);
});
