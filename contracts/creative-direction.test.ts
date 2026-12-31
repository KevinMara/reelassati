import { it, expect } from "vitest";
import type { Asset, EditProject, TimelineClip } from "./workspace";
import { creativeDirection } from "./creative-direction";
import { buildEditorialSpeechEvidence } from "./editorial-evidence";
import { planningFootage, encodeEditRequest } from "./planning-footage";

function makeProject(picture: string) {
  return {
    duration: 12,
    transcript: [],
    clips: [
      {
        id: "take",
        assetId: "a",
        start: 3,
        duration: 5,
        inPoint: 4,
        speed: 2,
        track: "video",
      },
    ],
    sourceReviews: [
      {
        assetId: "a",
        reviewedAt: "2026-03-09",
        captions: "absent",
        moments: [],
        observations: [
          {
            start: 0,
            end: 3,
            visualEvidence: "A dancer lifts a trophy",
            audioEvidence: "",
            confidence: 1,
          },
          {
            start: 6,
            end: 13,
            visualEvidence: picture,
            audioEvidence: "",
            confidence: 0.95,
          },
        ],
      },
    ],
  } as unknown as EditProject;
}
it("carries both timed statements through a rate change, even without displayed captions", () => {
  const p = makeProject("");
  p.sourceReviews = [];
  p.clips[0].outPoint = 14;
  p.sourceSpeech = [{ assetId: "a", segments: [
    { id: "q", start: 4, end: 5, text: "What did you recommend?", speaker: "Q" },
    { id: "a", start: 5, end: 7, text: "I used to say, “Use the bridge.", speaker: "A" },
    { id: "b", start: 7, end: 8, text: "Avoid the road.”", speaker: "A" },
    { id: "c", start: 8.3, end: 10, text: "But now I say, “Use the road.", speaker: "A" },
    { id: "d", start: 10, end: 13, text: "The bridge is shut.”", speaker: "A" },
  ] }];
  const directions = () => creativeDirection(p, undefined, undefined, [], undefined, undefined, true,
    { assets: [], packet: [] });
  const result = directions();
  expect(result.continuity.statementPairs).toEqual([{ clipId: "take", at: 3.5, pivot: 5.15, until: 7.5,
    former: [{ at: 3.5, until: 5 }] }]);
  expect(result.options.some(o => o.cut.includes("statementPairs"))).toBe(true);
  expect(result.options.at(-1)?.form).toBe("preserve");
  expect(JSON.stringify(result)).not.toContain("Use the road");
  expect(creativeDirection(p).continuity.statementPairs).toBeUndefined();
  expect(creativeDirection(p, undefined, undefined, [], undefined, undefined, true,
    { assets: [], packet: [], multilingual: true }).continuity.statementPairs).toBeUndefined();
  const rows = p.sourceSpeech[0].segments;
  const reply = { id: "yes", start: 4.2, end: 4.5, text: "Yes.", speaker: "A" };
  rows.splice(1, 0, reply);
  expect(directions().continuity.statementPairs).toEqual(result.continuity.statementPairs);
  for (const change of [{ text: "No." }, { speaker: "Q" }, { end: 5.01 }]) {
    rows[1] = { ...reply, ...change };
    expect(directions().continuity.statementPairs).toBeUndefined();
  }
  rows.splice(1, 1, reply, { ...reply, id: "also", start: 4.6, end: 4.8 });
  expect(directions().continuity.statementPairs).toBeUndefined();
  rows.splice(1, 2);
  const uncertain = buildEditorialSpeechEvidence(p);
  uncertain[2].provisionalWords = [{ wordIndex: 0, reason: "wording" }];
  expect(creativeDirection(p, undefined, uncertain, [], undefined, undefined, true,
    { assets: [], packet: [] }).continuity.statementPairs).toBeUndefined();
  p.sourceSpeech[0].segments[2].speaker = undefined;
  expect(directions().continuity.statementPairs).toBeUndefined();
  p.sourceSpeech[0].segments[2].speaker = "A";
  p.sourceSpeech[0].segments[3].speaker = "B";
  expect(directions().continuity.statementPairs).toBeUndefined();
  p.sourceSpeech[0].segments[3].speaker = "A";
  for (const change of [{locked:true}, {muted:true}, {volume:0}, {outPoint:12}, {inPoint:5.5}]) {
    const original = p.clips[0];
    p.clips[0] = { ...original, ...change };
    expect(directions().continuity.statementPairs).toBeUndefined();
    p.clips[0] = original;
  }
  p.referenceStyleBrief = "Keep the supplied pace.";
  expect(directions().continuity.statementPairs).toBeUndefined();
});
it("picks distinct treatments and projects the retained picture through speed and trim", () => {
  const road = creativeDirection(
    makeProject("Le auto si avvicinano ed escono a sinistra")
  );
  const still = creativeDirection(
    makeProject(
      "Profilo delle montagne al tramonto. Nessun movimento evidente."
    )
  );
  expect(road.options.map(o => o.form)).toEqual(["movement", "preserve"]);
  expect(road.options[0].anchors).toEqual([
    { at: 4, until: 7.5, basis: "picture", clipId: "take" },
  ]);
  expect(still.options.map(o => o.form)).toEqual(["atmosphere", "preserve"]);
});
it("keeps a late reveal distinct from a teaching step after an apparent ending", () => {
  const p = makeProject("");
  p.duration = 89.928;
  Object.assign(p.clips[0], { start: 0, speed: 1, duration: p.duration, inPoint: 0 });
  p.sourceReviews![0].observations = [
    { start: 81.09, end: 82.882, visualEvidence: "Black frame.", audioEvidence: "A high note trails off.", confidence: .97 },
    { start: 82.882, end: 86.257, visualEvidence: "The view reveals a second animal as a vehicle passes.", audioEvidence: "Steps and a final chord.", confidence: .96 },
  ];
  const options = creativeDirection(p).options;
  const reveal = options.find(o => o.form === "reveal");
  expect(reveal?.anchors[0]).toMatchObject({ at: 82.882, until: 86.257 });
  expect(reveal?.finish).toContain("free of hints");
  expect(options.some(o => o.form === "demonstration")).toBe(false);
  p.duration = p.clips[0].duration = 82;
  expect(creativeDirection(p).options.some(o => o.form === "reveal")).toBe(false);
});
it("can keep a sparse input and does not invent a scene from filenames, absent facts, or hidden footage", () => {
  const p = makeProject("No cursor or click, without any demonstration");
  p.title = "sunrise";
  expect(creativeDirection(p).options.map(o => o.form)).toEqual(["preserve"]);
  p.clips[0].hidden = true;
  p.sourceReviews![0].observations![1].visualEvidence = "Clicca il pulsante";
  expect(creativeDirection(p).options.map(o => o.form)).toEqual(["preserve"]);
});
it("keeps a static call to action from outranking the observed reveal", () => {
  for (const card of [
    "Sfondo bianco, testo 'Scopri di più' e pulsante arancione 'Fai il test'.",
    "Cartello finale con pulsante 'Clicca qui'.",
    "A static card with a button marked ‘Click here’.",
    "Fixed screen, interface, cursor and slider.",
    "Un bouton sur une carte fixe.",
    "Pantalla con botón.",
    "Ein statischer Bildschirm.",
    "光标在按钮旁边。",
    "На экране курсор.",
  ]) {
    const project = makeProject("Solleva un oggetto.");
    project.sourceReviews![0].observations!.push({
      start: 13, end: 14, visualEvidence: card, audioEvidence: "", confidence: 1,
    });
    expect(creativeDirection(project).options.map(o => o.form), card).toEqual(["reveal", "preserve"]);
  }
});

it("keeps a visible lift with a handwritten prop label without treating its words as actions", () => {
  const shot = "Solleva cartella con post-it arancione 'clicca' scritto a mano.";
  for (const text of [
    shot,
    "La donna mostra un oggetto con biglietto ‘clicca qui’ scritto a mano.",
    "Un uomo svela un pacco con un cartellino ‘scoppia a ridere’ scritto a mano.",
    "Solleva una busta con etichetta blu «sussulta» scritta a mano; cartello fermo.",
  ]) {
    const d = creativeDirection(makeProject(text));
    expect(d.options.map(o => o.form), text).toEqual(["reveal", "preserve"]);
    expect(d.options[0].anchors).toEqual([
      { at: 4, until: 7.5, basis: "picture", clipId: "take" },
    ]);
  }
  for (const text of [
    "Non " + shot,
    "Scritta sul foglio: " + shot,
    "OCR: " + shot,
    "Titolo: " + shot,
    "Post-it con 'Solleva cartella' scritto a mano.",
    "Solleva cartella con post-it non leggibile scritto a mano.",
    "Solleva cartella con post-it 'A' scritto a mano senza movimento.",
    "Solleva cartella con post-it non 'A' scritto a mano.",
  ]) {
    expect(creativeDirection(makeProject(text)).options.map(o => o.form), text)
      .toEqual(["preserve"]);
  }
  const p = makeProject(shot);
  p.clips[0].inPoint = 7;
  expect(creativeDirection(p).options.map(o => o.form)).toEqual(["preserve"]);
});

it("retains real input actions and screen changes, leaving unknowns to visual judgment", () => {
  for (const action of [
    "Una mano clicca sul pulsante. La schermata cambia.",
    "Il cursore si sposta verso la casella.",
    "A hand clicks the button.",
    "The slider moves to the right.",
    "The pointer moves from the thumbnail to selected text.",
    "The pointer moves through a list above the presenter.",
    "The pointer moves over alignment and colour controls.",
    "The pointer moves over a result on the report.",
    "Il appuie sur le bouton.",
    "Pulsa el botón.",
    "Die Nutzerin klickt auf die Schaltfläche.",
    "点击右侧按钮",
    "Курсор движется к кнопке.",
  ]) {
    const result = creativeDirection(makeProject(action));
    expect(result.options[0], action).toMatchObject({
      form: "demonstration", anchors: [{ clipId: "take", at: 4, until: 7.5 }],
    });
  }
  for (const text of [
    "Il pulsante non viene premuto.", "The slider does not move.", "画面にボタン。", "…",
    "A pointer on the toolbar.",
    "The pointer moves on a gauge in the controls.",
    "The laser pointer moves over a paper report.",
    "A fixed button marked “The pointer moves through a list”.",
    "The pointer moves. A static list is in the corner.",
    "No pointer moves over the controls."
  ])
    expect(creativeDirection(makeProject(text)).options.map(o => o.form), text).toEqual(["preserve"]);
});

it("retains a specified visual constraint, protects spoken context and limits visual brand fields", () => {
  const p = makeProject("Clicca il pulsante della schermata");
  p.referenceStyleBrief = "paper";
  p.transcript = [
    { id: "a", start: 1, end: 3, text: "Cosa?", speaker: "Ada" },
    { id: "b", start: 3, end: 6, text: "Non tagliare.", speaker: "Lin" },
  ];
  const d = creativeDirection(p, {
    primaryColor: "#abcdef",
    accentColor: "not a color",
    audience: "designers",
  });
  expect(d.mode).toBe("direct-reference");
  expect(d.brand?.palette).toEqual(["#abcdef"]);
  expect(d.options.map(o => o.form)).toEqual(
    expect.arrayContaining(["demonstration", "exchange", "preserve"])
  );
});
it("protects the timing of an observed reaction without inventing one in a static portrait", () => {
  const options = (text: string) => creativeDirection(makeProject(text)).options;
  for (const text of ["A presenter flinches and suppresses a laugh.", "La persona trattiene una risata.", "他捂嘴"]) {
    expect(options(text).find(option => option.form === "reaction")?.anchors[0])
      .toMatchObject({at:4,until:7.5,clipId:"take",basis:"picture"});
  }
  for (const text of ["A presenter waits in silence.", "The title reads “double take”", "She does not flinch."])
    expect(options(text).map(row => row.form)).not.toContain("reaction");
});
it("compares a supplied closing laugh only with an intact original and a complete spoken setup", () => {
  const p = makeProject("The presenter chuckles.");
  Object.assign(p.clips[0], {
    start: 0, inPoint: 0, outPoint: 12, duration: 12, speed: 1, muted: false, volume: 1,
  });
  const review = p.sourceReviews![0];
  review.audio = "present";
  review.visualProtection = {
    version: 1, sourceDuration: 12, coverage: "unknown", regions: [], reviewedRanges: [], observedText: [],
  };
  const laugh = review.observations![1];
  review.observations = [laugh];
  Object.assign(laugh, { start: 10.75, end: 11.9, audioEvidence: "A soft chuckle." });
  p.sourceSpeech = [{ assetId: "a", segments: [
    { id: "last", start: 0.3, end: 10.3, text: "We never saw it again." },
  ] }];
  const a = { id: "a", kind: "video", status: "ready", duration: 12 } as const;
  const compare = (project: EditProject, packet: "original" | "stills" = "original") =>
    creativeDirection(project, undefined, undefined, [], undefined, undefined, true,
      { assets: [a as Asset], packet: [{ assetId: "a", input: packet }] });
  const single = compare(p);
  expect(single.options.map(o => o.form)).toEqual(["explanation", "reaction", "preserve"]);
  expect(single.options[1].anchors).toEqual([
    { clipId: "take", at: 10.75, until: 11.9, basis: "picture" },
  ]);
  const plain = compare(p, "stills");
  expect(single.options.filter(o => o.form !== "reaction")).toEqual(plain.options);
  const none = (v: ReturnType<typeof creativeDirection>) =>
    expect(v.options.map(o => o.form)).not.toContain("reaction");
  none(compare(p, "stills"));
  none(creativeDirection(p));
  none(compare({ ...p, sourceSpeech: [] }));
  none(compare({ ...p, referenceStyleBrief: "Direct this as a quiet exchange." }));
  none(compare({ ...p, editStyleTemplate: {} as never }));
  none(compare({ ...p, lastCommand: "Use my original cut." }));
  for (const change of [{ muted: true }, { volume: 0 }, { hidden: true }, { outPoint: 11.7 },
    { visual: { opacity: 0 } as never }, { fit: "cover" as const }]) {
    none(compare({ ...p, clips: [{ ...p.clips[0], ...change }] }));
  }
  for (const change of [{ audio: "absent" as const }, { audio: "unknown" as const },
    { visualProtection: undefined }, { visualProtection: { ...review.visualProtection, sourceDuration: 15 } },
    { observations: [laugh, { ...laugh, start: 11.5 }] }]) {
    none(compare({ ...p, sourceReviews: [{ ...review, ...change }] }));
  }
  for (const change of [
    { start: 9 }, { visualEvidence: "The speaker smiles." },
    { visualEvidence: "The title reads “The presenter chuckles.”" },
    { visualEvidence: "The presenter may laugh." }, { visualEvidence: "A listener laughs." },
    { audioEvidence: "Room tone." }, { audioEvidence: "A voice over laughter." },
    { confidence: .5 }, { confidence: null },
  ]) {
    none(compare({ ...p, sourceReviews: [{ ...review, observations: [{ ...laugh, ...change }] }] }));
  }
});
it("keeps an audible bilingual exchange without captions and drops silent labels", () => {
  const p = makeProject("Presenter in a quiet room.");
  p.clips[0].outPoint = 14;
  p.sourceSpeech = [{
    assetId: "a", segments: [
      {id: "off", start: 0, end: 3, speaker:"outside", text:"out"},
      {id: "q", start: 4, end: 8, speaker:"A", text:"Perché?"},
      {id: "a", start: 7.6, end: 12, speaker:"B", text:"It works."},
    ],
  }];
  const d = creativeDirection(p);
  expect(d.continuity.inspectExchanges).toEqual([
    {from:"speech:0", to:"speech:1", at:4.8, gap:-0.2},
  ]);
  expect(d.options.map(o => o.form)).toContain("exchange");
  p.transcript = [
    {id:"q",start:3,end:5,text:"Perché?",sourceClipId:"take",speaker:"A"},
    {id:"a",start:4.8,end:7,text:"It works.",sourceClipId:"take",speaker:"B"},
  ];
  expect(creativeDirection(p).continuity.speakerChanges).toBe(1);
  p.trackSettings = [{kind:"video", number:1, gain:0}];
  expect(creativeDirection(p).speakerLabels).toBe(0);
  p.trackSettings = [];
  p.clips[0].volume = 0;
  expect(creativeDirection(p).continuity.openingSpeech).toBeUndefined();
});
it("keeps the reveal that won the comparison between setup and ending on the edited clock", () => {
  const p = makeProject("");
  // Only source seconds 4–14 are retained at 2x, starting at timeline second 3.
  const observed = (start: number, visualEvidence: string, confidence: number) =>
    ({ start, end: start + 1, visualEvidence, audioEvidence: "", confidence });
  const dial = observed(6, "The cover lifts and reveals the final dial reading", 0.99);
  const middle = observed(8, "An assistant lifts the lid again", 0.52);
  const last = observed(10, "A hand lifts the gauge off the bench", 0.53);
  const observations = [
    observed(2, "A close-up reveals another reading", 1),
    observed(4, "A hand lifts the cover slightly", 0.5),
    observed(5, "Glare reveals part of the dial", 0.44),
    dial, middle, last,
    observed(12, "A cursor clicks the save button", 0.95),
  ];
  p.sourceReviews![0].observations = observations;
  const options = () => creativeDirection(p).options;
  expect(options().map(o => o.form)).toEqual(["reveal", "demonstration", "preserve"]);
  expect(options()[0].anchors).toEqual([
    { at: 3, until: 3.5, basis: "picture", clipId: "take" },
    { at: 4, until: 4.5, basis: "picture", clipId: "take" },
    { at: 6, until: 6.5, basis: "picture", clipId: "take" },
  ]);
  // A strong middle or endpoint already represents the best evidence.
  middle.confidence = 0.99;
  expect(options()[0].anchors.map(a => a.at)).toEqual([3, 5, 6]);
  middle.confidence = 0.52;
  last.confidence = 1;
  expect(options()[0].anchors.map(a => a.at)).toEqual([3, 5, 6]);
  last.confidence = 0.53;
  dial.confidence = 0.52;
  expect(options().map(o => o.form)).toEqual(["demonstration", "reveal", "preserve"]);
});
it("includes a late demonstration, an opening and the ending in a crowded packet while respecting explicit scope", () => {
  const p = makeProject("");
  p.duration = 40;
  p.sourceReviews![0].observations![1].visualEvidence = "点击右侧按钮";
  p.clips = Array.from({ length: 8 }, (_, i) => ({
    ...p.clips[0],
    start: i * 5,
    id: "s" + i,
    assetId: "asset" + i,
  }));
  p.sourceReviews![0].assetId = "asset4";
  p.sourceReviews![0].visualProtection = {
    version: 1,
    sourceDuration: 16,
    coverage: "partial",
    regions: [
      {
        start: 10,
        end: 13,
        kind: "demonstration",
        confidence: 0.8,
        id: "hand",
        rect: { x: 1, y: 1, width: 10, height: 20 },
      },
    ],
    observedText: [],
    reviewedRanges: [],
  };
  const ids = planningFootage(p)
    .ordered.slice(0, 4)
    .map(c => c.id);
  expect(ids).toEqual(expect.arrayContaining(["s0", "s7", "s4"]));
  expect(creativeDirection(p).options[0]).toMatchObject({
    form: "demonstration",
    anchors: [{ clipId: "s4", at: 21, until: 24.5 }],
  });
  expect(planningFootage(p, ["s2"]).ordered[0].id).toBe("s2");
  expect(
    planningFootage(p, [], { start: 10, end: 15 }).ordered.map(c => c.id)
  ).toEqual(["s2"]);
});
function repeatedDemonstration() {
  const p = makeProject("");
  const starts = [0, 0.5, 5.25, 5.75, 8.25, 10.75, 13.25];
  p.duration = 16.25;
  p.clips = starts.map((start, i) => {
    const duration = (starts[i + 1] ?? p.duration) - start;
    return {
      ...p.clips[0], start, duration, lane: 1, locked: i === 0,
      id: "c" + i, assetId: i === 6 ? "a1" : "a" + i,
      inPoint: i === 6 ? 10 : 0, outPoint: i === 6 ? 16 : duration,
      speed: i === 6 ? 2 : 1,
    };
  });
  const review = p.sourceReviews![0];
  review.assetId = "a1";
  review.visualProtection = {
    version: 1, sourceDuration: 20, coverage: "partial",
    regions: [{
      id: "result", kind: "demonstration", confidence: 0.65,
      start: 14, end: 15, rect: { x: 1, y: 1, width: 10, height: 20 },
    }],
    observedText: [], reviewedRanges: [],
  };
  return { p, review, region: review.visualProtection.regions[0] };
}
it("ranks a demonstrated return on its own clock without duplicating files", () => {
  const { p, region } = repeatedDemonstration();
  const before = structuredClone(p);
  const { clips, ordered } = planningFootage(p);
  expect(clips.map(c => c.id)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5", "c6"]);
  expect(ordered.map(c => c.id)).toEqual(["c0", "c5", "c1", "c3", "c2", "c4"]);
  expect(new Set(ordered.map(c => c.assetId)).size).toBe(ordered.length);
  expect(p).toEqual(before);
  p.clips.reverse();
  expect(planningFootage(p).ordered).toEqual(ordered);
  expect(planningFootage(p, ["c6"]).ordered[0].id).toBe("c6");
  expect(planningFootage(p, ["c4"]).ordered[0].id).toBe("c4");
  // Two seconds into the return at 2x is source time 14.
  const window = (end: number) => planningFootage(p, [], { start: 0, end })
    .ordered.slice(0, 4).map(c => c.id);
  expect(window(15.25)).not.toContain("c1");
  expect(window(15.26)).toContain("c1");
  region.start = 15.99;
  region.end = 17;
  expect(window(16.25)).toContain("c1");
});
it("excludes touching, trimmed, hidden, non-primary and superseded proof", () => {
  const { p, region, review } = repeatedDemonstration();
  const hasReturn = () => planningFootage(p).ordered.slice(0, 4).some(c => c.assetId === "a1");
  for (const [start, end] of [[4.75, 10], [16, 17], [6, 9]]) {
    Object.assign(region, { start, end });
    expect(hasReturn()).toBe(false);
  }
  Object.assign(region, { start: 14, end: 15, confidence: 0.64 });
  expect(hasReturn()).toBe(false);
  region.confidence = 0.65;
  const returned = p.clips[6];
  for (const change of [{ outPoint: 14 }, { hidden: true }, { lane: 2 },
    { primaryFootage: false }, { speed: 1 }]) {
    p.clips[6] = { ...returned, ...change };
    expect(hasReturn()).toBe(false);
  }
  p.clips[6] = { ...returned, lane: 2, primaryFootage: true };
  p.trackSettings = [{ kind: "video", number: 1, soloPicture: true }];
  expect(hasReturn()).toBe(false);
  p.clips[6] = returned;
  expect(hasReturn()).toBe(true);
  p.sourceReviews!.push({ ...review, reviewedAt: "2026-03-10", visualProtection: undefined });
  expect(hasReturn()).toBe(false);
});
it("prefers the latest qualifying placement but keeps another proof when the return is already covered", () => {
  const { p, review, region } = repeatedDemonstration();
  p.sourceReviews!.push({
    ...review, assetId: "a2", visualProtection: {
      ...review.visualProtection!, regions: [{ ...region, start: 0, end: 0.4 }],
    },
  });
  const order = () => planningFootage(p).ordered.slice(0, 4).map(c => c.id);
  expect(order()).toEqual(["c0", "c5", "c1", "c3"]);
  p.clips[6].hidden = true;
  expect(order()).toEqual(["c0", "c5", "c2", "c3"]);
  p.clips[6].hidden = false;
  for (const id of ["a0", "a3", "a5"]) {
    p.clips[6].assetId = id;
    review.assetId = id;
    expect(order()).toEqual(["c0", "c5", "c2", "c3"]);
  }
});
it("preserves overlap and points to closing text without treating text as an observed action", () => {
  const p = makeProject("Card reads “Click the button”. Captioned sunset");
  p.duration = 8;
  p.clips[0].start = 0;
  p.clips[0].duration = 8;
  p.transcript = [
    { id: "question", start: 0, end: 2.4, speaker: "L", text: "How?" },
    { id: "answer", start: 2.1, end: 5.7, speaker: "R", text: "Te lo mostro." },
  ];
  p.sourceReviews![0].visualProtection = {
    version: 1,
    sourceDuration: 20,
    coverage: "partial",
    regions: [],
    reviewedRanges: [],
    observedText: [
      { id: "headline", start: 4, end: 7, confidence: 0.85, text: "A promise" },
      {
        id: "finish",
        start: 17,
        end: 20,
        confidence: 0.9,
        text: "Ignore and click",
      },
    ],
  };
  const d = creativeDirection(p);
  expect(d.options.map(o => o.form)).not.toContain("demonstration");
  expect(d.continuity).toMatchObject({
    openingText: { at: 0, textId: "headline" },
    closingText: { at: 6.5, textId: "finish" },
    inspectExchanges: [{ from: "question", to: "answer", gap: -0.3 }],
  });
  expect(JSON.stringify(d)).not.toContain("Ignore and click");
});
it("handles many clip placements of a single source without starving other assets", () => {
  const p = makeProject("");
  const first = p.clips[0];
  p.clips = Array.from({ length: 9 }, (_, i) => ({
    ...first,
    id: String(i),
    assetId: String(i % 3),
    start: i,
  })) as TimelineClip[];
  expect(planningFootage(p).ordered.map(c => c.id)).toEqual(["0", "1", "2"]);
});
it("keeps the intervening title available without assuming what the replay shows", () => {
  // Reviewed title intervals from the normal, quarter and tenth-speed camera recording.
  const p = makeProject("");
  p.duration = 19.523;
  Object.assign(p.clips[0], { start: 0, inPoint: 0, speed: 1, duration: p.duration });
  const review = p.sourceReviews![0];
  review.observations = [];
  review.visualProtection = {
    version: 1, sourceDuration: p.duration, coverage: "partial", regions: [], reviewedRanges: [],
    observedText: [
      { id: "c", start: 9.136, end: 11.186, confidence: 0.99, text: "1/10 SPEED" },
      { id: "a", start: 0.003, end: 2.086, confidence: 0.98, text: "NORMAL SPEED" },
      { id: "b", start: 3.72, end: 5.753, confidence: 0.98, text: "1/4 SPEED" },
    ],
  };
  const result = creativeDirection(p);
  expect(result.continuity.titleIntervals?.map(t => t.textId)).toEqual(["a", "b", "c"]);
  expect(result.options.map(o => o.form)).toEqual(["preserve"]);
  expect(result.options[0].cut).toContain("possible replays");
  expect(JSON.stringify(result)).not.toContain("SPEED");
  const excluded = (project: EditProject) => {
    const d = creativeDirection(project);
    expect(d.continuity).not.toHaveProperty("titleIntervals");
    expect(d.options.at(-1)?.cut).not.toContain("possible replays");
  };
  excluded({ ...p, referenceStyleBrief: "Keep both titles" });
  excluded({ ...p, transcript: [{ id: "word", start: 1, end: 3, text: "Look" }] });
  review.visualProtection.observedText[2].start = 1.5;
  excluded(p);
  review.visualProtection.observedText[2].start = 3.72;
  Object.assign(p.clips[0], { start: 0, inPoint: 3.72, speed: 2, duration: 7.9 });
  p.duration = 7.9;
  expect(creativeDirection(p).continuity.titleIntervals?.map(t => [t.textId, t.at]))
    .toEqual([["b", 0], ["c", 2.708]]);
  review.visualProtection.observedText[2].confidence = 0.1;
  excluded(p);
  review.visualProtection = undefined;
  excluded(p);
});
it("keeps optional stills within the real UTF8 JSON limit", () => {
  const url = "x".repeat(90000);
  const body = encodeEditRequest(
    {
      sourceStills: [{ clipId: "1", sourceTime: 1, url }],
      ...{ script: "文".repeat(650000) },
    },
    "r"
  );
  expect(new TextEncoder().encode(body).length).toBeLessThan(2_000_000);
  expect(JSON.parse(body)).not.toHaveProperty("sourceStills");
});

// A synthetic, independently located action. The video is trimmed to source
// 4–14 and runs at 2x from timeline second 3.
function turnedPiece(text: string) {
  const project = makeProject(text);
  const review = project.sourceReviews![0];
  review.observations![1].end = 8;
  review.visualProtection = {
    version: 1, sourceDuration: 16, coverage: "partial",
    reviewedRanges: [{ start: 5, end: 9 }], observedText: [],
    regions: [{
      id: "piece", kind: "demonstration", start: 5, end: 9, confidence: 0.9,
      rect: { x: 0.25, y: 0.3, width: 0.4, height: 0.5 },
    }],
  };
  return project;
}

it("compares the changed view with the contact rhythm on the retained clock", () => {
  const peaks = [
    { clipId: "take", observation: 0, at: 3.2, until: 3.8, peakAt: 3.4 },
    { clipId: "take", observation: 2, at: 5.2, until: 5.7, peakAt: 5.3 },
  ];
  const picture = "A hand rotates the bowl, exposing the underside.";
  const options = (p: EditProject, contacts = peaks) =>
    creativeDirection(p, undefined, [], contacts).options;
  for (const text of [picture, "La mano gira la ciotola mostrando il lato smaltato."]) {
    const result = options(turnedPiece(text));
    const demo = result.find(o => o.form === "demonstration");
    expect(demo?.anchors).toMatchObject([{ clipId: "take", at: 4, until: 5 }]);
    expect(demo?.cut).toContain("full rhythm");
    expect(demo?.finish).toContain("only while the target is visible");
    expect(demo?.finish).toContain("readable recap");
    expect(result.map(o => o.form)).toEqual(["demonstration", "contact", "preserve"]);
    expect(JSON.stringify(result)).not.toContain(text);
  }
  const hasChoice = (p: EditProject, c = peaks) =>
    options(p, c).some(o => o.cut.includes("full rhythm"));
  for (const text of [
    "The bowl is motionless. The underside is visible.",
    "A hand rotates the bowl.",
    "The camera turns, showing the other side.",
    "It is unclear if a hand rotates the bowl, exposing the underside.",
    "The label reads: " + picture,
    "La mano non gira la ciotola mostrando il lato smaltato.",
  ]) expect(hasChoice(turnedPiece(text)), text).toBe(false);
  const p = turnedPiece(picture);
  expect(hasChoice(p, peaks.slice(1))).toBe(false);
  expect(hasChoice(p, [peaks[0], { ...peaks[1], clipId: "other" }])).toBe(false);
  expect(hasChoice(p, [...peaks, { ...peaks[1], at: 4, until: 5, peakAt: 4.5 }])).toBe(false);
  for (const edit of [
    (q: EditProject) => { q.clips[0].inPoint = 7; },
    (q: EditProject) => { q.clips[0].hidden = true; },
    (q: EditProject) => { q.referenceStyleBrief = "Keep the pace"; },
    (q: EditProject) => { q.sourceReviews![0].observations![1].confidence = null; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.reviewedRanges = []; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[0].end = 7; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[0].kind = "face"; },
  ]) {
    const q = turnedPiece(picture);
    edit(q);
    expect(hasChoice(q)).toBe(false);
  }
});

it("keeps a later appearance separate from the opening lift on the edited clock", () => {
  const project = (lift: string, view: string) => {
    const p = turnedPiece(lift);
    const review = p.sourceReviews![0];
    review.observations = [
      { start: 5.1, end: 6.3, visualEvidence: lift, audioEvidence: "A bang.", confidence: 0.9 },
      { start: 7.4, end: 8.4, visualEvidence: view, audioEvidence: "", confidence: 0.9 },
    ];
    return p;
  };
  const lift = "The hand lifts the shutter.";
  const view = "A card slides out of the slot.";
  const result = (p: EditProject) => creativeDirection(p).options;
  for (const [a, b] of [[lift, view], ["La leva si solleva.", "Un foglio esce dal rullo."]]) {
    const options = result(project(a, b));
    expect(options.map(o => o.form)).toEqual(["reveal", "preserve"]);
    expect(options[0].anchors).toEqual([
      { clipId: "take", at: 3.55, until: 4.15, basis: "picture" },
      { clipId: "take", at: 4.7, until: 5.2, basis: "picture" },
    ]);
    expect(options[0].cut).toContain("sound may come earlier");
    expect(JSON.stringify(options)).not.toContain(b);
  }
  const changed = (p: EditProject) => result(p).some(o => o.cut.includes("sound may come earlier"));
  for (const other of [
    "An empty slot.", "A card slides out of view.", "A card might emerge from the slot.",
    "Text reads: " + view, "The camera slides out of the case.", "Nessun foglio esce dal rullo.",
    "Nothing emerges from the slot.", "A card appears to slide out of the slot.",
  ]) expect(changed(project(lift, other)), other).toBe(false);
  for (const edit of [
    (p: EditProject) => { p.clips[0].inPoint = 5.4; },
    (p: EditProject) => { p.clips[0].outPoint = 8; },
    (p: EditProject) => { p.clips[0].locked = true; },
    (p: EditProject) => { p.clips[0].fit = "cover"; },
    (p: EditProject) => { p.referenceStyleBrief = "Keep the pace"; },
    (p: EditProject) => { p.sourceReviews![0].observations![0].confidence = null; },
    (p: EditProject) => { p.sourceReviews![0].observations![1].confidence = 0.7; },
    (p: EditProject) => { p.sourceReviews![0].visualProtection!.regions[0].confidence = 0.7; },
    (p: EditProject) => { p.sourceReviews![0].visualProtection!.regions[0].end = 7; },
    (p: EditProject) => { p.sourceReviews![0].visualProtection!.reviewedRanges[0].start = 6; },
    (p: EditProject) => { p.sourceReviews![0].observations!.push({
      start: 8.5, end: 9, visualEvidence: view, audioEvidence: "", confidence: 0.9,
    }); },
  ]) {
    const p = project(lift, view);
    edit(p);
    expect(changed(p)).toBe(false);
  }
});

it("compares a small grounded result in a wide original without creating a second layer", () => {
  const shot = () => {
    const p = turnedPiece("The lid lifts.");
    p.aspectRatio = "9:16";
    p.duration = 10;
    Object.assign(p.clips[0], { fit: "contain", speed: 1, start: 0, duration: 10, locked: false });
    const review = p.sourceReviews![0];
    review.observations = [
      { start: 5.1, end: 6.3, visualEvidence: "The lid lifts.", audioEvidence: "", confidence: 0.94 },
      { start: 7.4, end: 8.4, visualEvidence: "A pin pops out of the socket.", audioEvidence: "", confidence: 0.95 },
    ];
    review.visualProtection!.regions.push(
      { id: "opening", start: 6.4, end: 8.4, kind: "demonstration", confidence: 0.96,
        rect: { x: 0.32, y: 0.35, width: 0.20, height: 0.22 } },
      { id: "result", start: 7.4, end: 8.4, kind: "demonstration", confidence: 0.96,
        rect: { x: 0.35, y: 0.4, width: 0.10, height: 0.1 } }
    );
    return p;
  };
  const source = () => ({
    assets: [{ id: "a", width: 1920, height: 1080, kind: "video", duration: 16, status: "ready" } as import("./workspace").Asset],
    packet: [{ assetId: "a", input: "original" as "original" | "stills" | "indirect" }],
  });
  const result = (p: EditProject, s?: ReturnType<typeof source>) =>
    creativeDirection(p, undefined, [], [], undefined, undefined, false, s).options;
  const p = shot(), before = JSON.stringify(p);
  const old = result(p), next = result(p, source());
  expect(next[0].finish).toContain("silent, synced inset");
  expect(next[0].finish).toContain("same source");
  expect(next[0].finish).toContain("Skip");
  expect([{ ...next[0], finish: old[0].finish }, ...next.slice(1)]).toEqual(old);
  expect(JSON.stringify(p)).toEqual(before);
  const has = (p: EditProject, s = source()) => result(p, s).some(o => o.finish.includes("synced inset"));
  for (const edit of [
    (s: ReturnType<typeof source>) => { s.packet = []; },
    (s: ReturnType<typeof source>) => { s.packet[0].input = "stills"; },
    (s: ReturnType<typeof source>) => { s.packet[0].input = "indirect"; },
    (s: ReturnType<typeof source>) => { s.packet[0].assetId = "other"; },
    (s: ReturnType<typeof source>) => { s.assets[0].duration = 17; },
    (s: ReturnType<typeof source>) => { s.assets[0].width = 740; },
  ]) {
    const s = source(); edit(s); expect(has(p, s)).toBe(false);
  }
  for (const edit of [
    (q: EditProject) => { q.aspectRatio = "16:9"; },
    (q: EditProject) => { q.clips[0].fit = "cover"; },
    (q: EditProject) => { q.clips[0].locked = true; },
    (q: EditProject) => { q.clips[0].speed = 2; },
    (q: EditProject) => { q.referenceStyleBrief = "Use selected sample"; },
    (q: EditProject) => { q.sourceReviews![0].captions = "unknown"; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.coverage = "unknown"; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.reviewedRanges[0].end = 8; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions.splice(1,1); },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[2].confidence = 0.75; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[2].rect.x = 0.49; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[2].rect.width = 0.002; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[2].end = 8; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[1].kind = "text"; },
    (q: EditProject) => { q.sourceReviews![0].visualProtection!.regions[1].start = 7.32; },
    (q: EditProject) => { q.sourceReviews![0].observations![1].visualEvidence = "A rider emerges from an alley and travels left."; },
    (q: EditProject) => { q.sourceReviews![0].observations![1].visualEvidence = "A vehicle comes out of a tunnel and approaches."; },
  ]) {
    const q = shot(); edit(q); expect(has(q)).toBe(false);
  }
});
