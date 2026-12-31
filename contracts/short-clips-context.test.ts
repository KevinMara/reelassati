import { describe, expect, it } from "vitest";
import { discoverShortClips, optionalClosingCard, reviewShortClips, statementIntervals, validShortClipRange } from "./short-clips";
import type { TranscriptSegment } from "./workspace";

function line(start: number, end: number, text: string, speaker = "host"): TranscriptSegment {
  return { id: String(start), speaker, start, end, text };
}

it("does not join a partly attributed sentence or conflicting duplicate across a pivot", () => {
  const rows = [
    line(1, 2, "I used to think"),
    line(2, 3, "the route was safe."),
    line(3.2, 6, "But now I think that bridge needs work."),
  ];
  const pair = [{ at: 1, pivot: 3.2, until: 6 }];
  expect(statementIntervals(rows, 7)).toEqual(pair);
  expect(statementIntervals(rows.map(r => ({ ...r, speaker: undefined })), 7)).toEqual(pair);
  expect(statementIntervals(rows.map((r, i) => i === 1 ? { ...r, speaker: undefined } : r), 7)).toEqual([]);
  expect(statementIntervals([...rows, { ...rows[0], speaker: "guest" }], 7)).toEqual([]);
});

describe("a repeated question and a later qualification", () => {
  const rows = [
    line(0, 4, "आप कहते हैं कि स्टेशन जाइए।"),
    line(4, 8, "बाकी लोग कहते हैं स्टेशन मत जाइए।"),
    line(8, 10, "आप ऐसा क्यों कहते हैं?"),
    line(10, 12, "मैं भी बोलता था मत जाइए।", "guide"),
    line(12, 14, "आप भी बोलते थे स्टेशन मत जाइए?"),
    line(14, 19, "पहले मैं यही कहता था, स्टेशन मत जाइए।", "guide"),
    line(19, 22, "यही सीखा था हमने।", "guide"),
    line(22, 30, "लेकिन अब मैं कहता हूँ जाइए।", "guide"),
    line(30, 52, "एक नई ट्रेन आ गई है।", "guide"),
    line(52, 56, "अब मैं ये नहीं कहता कि आज जाइए।", "guide"),
    line(56, 64, "मैं ये कहता हूँ पहले समय देखिए।", "guide"),
    line(64, 69, "साथ में ये भी कि टिकट खरीदिए।", "guide"),
  ];
  it.each(["interview", "general"] as const)("retains both views and the qualification for %s", preset => {
    for (const segments of [
      rows,
      rows.map(row => ({ ...row, speaker: undefined, text: row.text.replace("।", ".") })),
      [...rows.slice(0, 9), line(52, 64, rows[9].text + " " + rows[10].text, "guide"), rows[11]],
      [line(0, 10, rows.slice(0, 3).map(u => u.text).join(" ")), ...rows.slice(3)],
    ]) {
      const { suggestions, statements } = reviewShortClips({ duration: 95, segments, preset,
        observations: [{ start: 14, end: 19, text: "The speaker explains the previous route." }] });
      expect(suggestions.filter(s => !s.needsContext).map(s => [s.start, s.end]))
        .toEqual([[preset === "interview" ? 0 : 10, 69]]);
      expect(statements).toEqual([{ start: 10, end: 64 }]);
      expect(statementIntervals(segments, 95)).toEqual([{ at: 10, pivot: 22, until: 64 }]);
    }
    const fragment = discoverShortClips({ duration: 12, preset, segments: rows.slice(2, 4) });
    expect(fragment[0]).toMatchObject({ start: 8, end: 12, needsContext: true });
    expect(discoverShortClips({ duration: 95, preset, segments: rows.slice(3) }))
      .toMatchObject([{ start: 10, end: 69 }]);
    const grouped = [...rows.slice(0, 6), line(19, 30, rows[6].text + " " + rows[7].text, "guide"), ...rows.slice(8)];
    expect(statementIntervals(grouped, 95)).toEqual([{ at: 10, pivot: 19, until: 64 }]);
    for (const segments of [
      rows.slice(0, 10),
      [...rows.slice(0, 10), line(56, 61, "मैं ये कहता हूँ पहले", "guide")],
    ]) {
      expect(statementIntervals(segments, 95)).toEqual([]);
      const fragments = discoverShortClips({ duration: 95, segments, preset });
      expect(fragments.length).toBeGreaterThan(0);
      expect(fragments.some(c => c.end > 10 && !c.needsContext)).toBe(false);
    }
    const missing = [...rows.slice(0, 10), line(56, 61, "मैं ये कहता हूँ पहले", "guide"), rows[11]];
    expect(discoverShortClips({ duration: 95, segments: missing, preset })
      .some(c => c.start < 61 && c.end > 10 && !c.needsContext)).toBe(false);
  });
  it("keeps a nearby qualification but stops at a speaker change or new question", () => {
    const other = [
      line(0, 6, "I used to say go alone."),
      line(6, 8, "That's what I learned."),
      line(8, 16, "But now I say bring someone."),
      line(16, 23, "I'm not saying take the whole team."),
      line(23, 31, "I'm saying take someone who knows the route."),
    ];
    expect(statementIntervals(other, 50)).toEqual([{ at: 0, pivot: 8, until: 31 }]);
    const separate = [...other.slice(0, 3), line(16, 17, "Now, about school fees."),
      line(17, 20, "I'm not saying borrowing is wise."), line(20, 32, "I'm saying compare interest rates.")];
    expect(statementIntervals(separate, 50)).toEqual([{ at: 0, pivot: 8, until: 16 }]);
    for (const change of [{ speaker: "visitor" }, { text: "What route?" }]) {
      const input = other.map((s, i) => i === 3 ? { ...s, ...change } : s);
      expect(statementIntervals(input, 50)).toEqual([{ at: 0, pivot: 8, until: 16 }]);
    }
    expect(statementIntervals(rows.map((s, i) => i === 7 ? { ...s, speaker: "host" } : s), 95))
      .toEqual([]);
    expect(statementIntervals([line(0, 3, "मैं कहती थी कि चलो।"), line(8, 10, "लेकिन अब मैं कहती हूँ रुको।")], 11))
      .toEqual([]);
  });
});

describe("untimed conversation fragments", () => {
  const scenes = [
    { start: 5, end: 9, text: "The guest speaks to the host." },
    { start: 9.2, end: 11, text: "The interviewer nods." },
    { start: 11, end: 18, text: "The listener smiles as the speaker gestures." },
  ];
  it.each(["interview", "general"] as const)("keeps %s ranges editable and keeps separate actions selected", preset => {
    const observations = [...scenes, { start: 18, end: 21, text: "The guest opens the results panel." },
      { start: 21, end: 24, text: "The engine fires.", audioEvidence: "A spoken countdown." }];
    const input = { duration: 35, preset, observations };
    const cuts = discoverShortClips(input);
    expect(cuts.map(c => [c.start, c.end, !!c.needsContext])).toEqual([
      [5, 9, true], [9.2, 11, true], [11, 18, true], [18, 21, false], [21, 24, false],
    ]);
    expect(cuts.map(c => c.excerpt)).toEqual(observations.map(o => o.text));
    expect(discoverShortClips({ ...input, observations: observations.slice().reverse() })).toEqual(cuts);
    expect(discoverShortClips({ ...input, limit: 1 })[0]).toEqual(cuts[2]);
    const timed = discoverShortClips({ ...input, segments: [line(4, 18, "The complete answer.")] });
    expect(timed[0]).toMatchObject({ start: 4, end: 18 });
    expect(timed.every(c => !c.needsContext)).toBe(true);
  });
  it("stops at a new action, a gap or distant reactions and never relabels a manual range", () => {
    const input = { duration: 35, preset: "interview" as const };
    const observations = [scenes[0],
      { start: 9.1, end: 9.9, text: "The guest turns toward the open window." },
      { start: 10, end: 13, text: "The host smiles." },
      { start: 13, end: 14, text: "The host nods." }];
    const needs = (obs = observations) => discoverShortClips({ ...input, observations: obs }).map(c => !!c.needsContext);
    expect(needs()).toEqual([true, true, true, false]);
    expect(needs([scenes[0], observations[2]])).toEqual([true, false]);
    expect(needs([scenes[0], { start: 9, end: 9.1, text: "The door opens." }, observations[1]])).toEqual([true, false, false]);
    expect(needs([])).toEqual([false]);
  });
  it("only follows a nearby conversational reaction and respects silence and complete sources", () => {
    const cut = (text: string, audioEvidence = "") => discoverShortClips({
      preset: "general", duration: 30, observations: [scenes[0], { start: 9, end: 12, text, audioEvidence }],
    })[1];
    for (const text of ["A hand turns the metal.", "The guest clicks Save as she speaks.",
      "A quiet crowd smiles.", "The host silently nods.", "The speaker cable is unplugged.",
      "The guest is not talking.", "The host opens the menu."])
      expect(cut(text).needsContext).toBeUndefined();
    expect(cut("The host nods.", "Music only. No speech.").needsContext).toBeUndefined();
    const lone = (text: string, audioEvidence = "", duration = 20) => discoverShortClips({
      preset: "interview", duration, observations: [{ start: 0, end: 10, text, audioEvidence }],
    })[0];
    expect(lone("The interviewer nods.").needsContext).toBeUndefined();
    expect(lone("The speaker gestures to the listener.").needsContext).toBeUndefined();
    expect(lone("The interviewer nods.", "A spoken reply.").needsContext).toBe(true);
    expect(lone("The interviewer nods.", "No spoken reply.").needsContext).toBeUndefined();
    expect(lone("The guest speaks.", "", 10).needsContext).toBeUndefined();
    expect(lone("L'intervistata parla in camera.").needsContext).toBe(true);
    expect(lone("La invitada habla a cámara.").needsContext).toBe(true);
  });
});

const conditions = [
  line(0, 3.8, "Scegli il percorso in base al tempo."),
  line(4, 8, "Se hai a disposizione un'ora, visita il parco."),
  line(8.2, 13, "Se hai a disposizione due ore, visita la mostra."),
  line(13.3, 17, "E se hai a disposizione tre ore, aggiungi il museo."),
  line(17.2, 21, "La mappa completa è qui sotto."),
];
const scenes = [
  { start: 0, end: 4, text: "The map fills the screen." },
  { start: 4, end: 8, text: "Park." },
  { start: 8, end: 13, text: "Exhibition." },
  { start: 13, end: 17, text: "Museum." },
  { start: 17, end: 21.7, text: "Map legend." },
];
const card = { start: 21.7, end: 25, text: "Sfondo bianco, testo e pulsante rosso." };
const ranges = (clips: ReturnType<typeof discoverShortClips>) => clips.map(c => [c.start, c.end, c.evidence]);

describe("clip discovery with linked speech and a separate closing card", () => {
  const [last] = discoverShortClips({ duration: 25, preset: "general", segments: conditions });
  const closing = { start: card.start, end: card.end, visualEvidence: card.text };
  it.each(["interview", "general"] as const)("offers an independent %s end only after the measured word", preset => {
    const observed = [{ start: 17, end: closing.start, visualEvidence: "Speaker." }, closing];
    expect(optionalClosingCard(last, 21.24, 25, preset, observed)).toEqual({ speechEnd: 21.24, cardEnd: 25 });
    expect(last.end).toBe(21);
    for (const end of [21, 20, Number.NaN, Infinity, 21.8]) {
      expect(optionalClosingCard(last, end, 25, preset, observed)).toBeUndefined();
    }
    for (const evidence of ["observation", "time-range"] as const) {
      expect(optionalClosingCard({ ...last, evidence }, 21.24, 25, preset, observed)).toBeUndefined();
    }
  });

  it("requires one adjacent and unambiguous observed visual card", () => {
    for (const observed of [
      [], [closing, closing], [{ ...closing, visualEvidence: "" }],
      [{ ...closing, visualEvidence: "End card. The cursor clicks a button." }],
      [{ ...closing, visualEvidence: "The speaker waves." }],
      [{ ...closing, start: 23.5 }], [{ ...closing, end: 24.7 }],
      [{ ...closing, end: 25.01 }], [{ ...closing, start: 20.99 }],
      [{ ...closing, start: NaN }], [{ ...closing, end: Infinity }],
      [{ start: 21.3, end: 21.6, visualEvidence: "A new scene." }, closing],
      [{ start: 19, end: 23, visualEvidence: "A second shot." }, closing],
      [{ start: 20, end: 21.7, visualEvidence: "The cursor selects a control." }, closing],
    ]) expect(optionalClosingCard(last, 21.24, 25, "general", observed)).toBeUndefined();
    expect(optionalClosingCard(last, 21.24, 28, "general", [{ ...closing, end: 28 }])).toBeUndefined();
  });

  it.each([["general", 60], ["interview", 75]] as const)("applies the %s limit to the whole selected range", (preset, max) => {
    const clip = { ...last, start: 2, end: max - 2 };
    const offer = (end: number) => optionalClosingCard(clip, max - 1.8, end, preset,
      [{ ...closing, start: max - 1, end }]);
    expect(offer(max + 2)?.cardEnd).toBe(max + 2);
    expect(offer(max + 2.001)).toBeUndefined();
  });

  it.each(["interview", "general"] as const)("keeps the existing %s speech arc on the word clock", preset => {
    const input = { duration: 25, preset, segments: conditions, observations: [...scenes, card] };
    const clips = discoverShortClips(input);
    expect(ranges(clips)).toEqual([[0, 21, "speech"]]);
    expect(clips[0].excerpt).toContain("Scegli il percorso");
    expect(clips).toEqual(discoverShortClips({ ...input, observations: [...input.observations].reverse() }));
    expect(clips).toEqual(discoverShortClips({ ...input, observations: [] }));
    expect(validShortClipRange(card.start, card.end, input.duration)).toBe(true);
  });

  it.each([
    ["Here are two outcomes.", "First, the paint flakes.", "Second, the finish dulls."],
    ["Compare the two routes.", "For example, the path through the park.", "Another example is the river trail."],
  ])("keeps a short example with its setup and a separate distant tutorial", (setup, first, second) => {
    const segments = [line(3, 5, setup), line(5, 11, first), line(11, 17, second)];
    const observations = [
      { start: 5, end: 11, text: "First illustration." },
      { start: 38, end: 54, text: "The cursor selects the output and saves an image." },
    ];
    expect(ranges(discoverShortClips({ preset: "general", duration: 60, segments, observations })))
      .toEqual([[3, 17, "speech"], [38, 54, "observation"]]);
  });

  it("does not turn a single tutorial, speaker change or pause into a list", () => {
    for (const segments of [
      conditions.map((s, i) => i === 2 ? { ...s, speaker: "guest" } : s),
      conditions.map((s, i) => i === 2 ? { ...s, start: 9.2 } : s),
      conditions.map((s, i) => ({ ...s, text: "If you need tool " + i + ", click its icon." })),
      conditions.map((s, i) => i === 1 ? { ...s, text: "Se hai a disposizione un'ora, apri la mappa." } : s),
    ]) {
      const clips = discoverShortClips({ duration: 25, preset: "general", segments, observations: scenes });
      expect(clips.some(c => c.evidence === "observation" && c.start === 4 && c.end === 8)).toBe(true);
    }
  });

  it("keeps the final demonstrable action and unrelated silent sources available", () => {
    for (const text of [
      "The cursor clicks a button on the white background and saves the document.",
      "A button on the white background turns green when the export completes.",
      "The settings button opens the background text editor.",
      "A countdown ends and a complete chart appears.",
    ]) {
      const observations = [{ ...card, text }];
      expect(discoverShortClips({ duration: 25, preset: "interview", segments: conditions, observations }))
        .toContainEqual(expect.objectContaining({ start: card.start, end: card.end, excerpt: text, evidence: "observation" }));
    }
    expect(ranges(discoverShortClips({ duration: 25, preset: "general", observations: [card] })))
      .toEqual([[card.start, card.end, "observation"]]);
  });

  it("preserves an evidenced action inside a list and a distant silent ending", () => {
    const observations = [
      { start: 4, end: 8, text: "A cursor selects a destination." },
      { start: 34, end: 38, text: "End card." },
    ];
    const clips = discoverShortClips({ duration: 38, preset: "general", segments: conditions, observations });
    expect(ranges(clips)).toEqual([[4, 8, "observation"], [8.2, 21, "speech"], [34, 38, "observation"]]);
  });

  it("keeps separate speech over a card and holds an isolated static end slate out of automatic suggestions", () => {
    const input = { preset: "general" as const, duration: 25, observations: [{ ...card, text: "Static end card." }] };
    const segments = [line(1, 21, "The complete comparison.")];
    expect(ranges(discoverShortClips({ ...input, segments }))).toEqual([[1, 21, "speech"]]);
    const spoken = [...segments, line(21.8, 24.9, "A final correction.")];
    expect(discoverShortClips({ ...input, segments: spoken }).some(c => c.end === 25)).toBe(true);
    expect(discoverShortClips({ ...input, segments, limit: 0 })).toEqual([]);
  });
});

describe("a brief closing reaction after measured speech", () => {
  const spoken = line(2, 20, "That was the last time we met.", "speaker");
  const response = {
    start: 20.4, end: 21.5, text: "The speaker smiles, then laughs.",
    audioEvidence: "Brief laughter.", confidence: .96,
  };
  it.each(["interview", "general"] as const)(
    "keeps the final speaker response in the same %s suggestion and preserves the words",
    preset => {
      const input = { duration: 21.6, preset, segments: [spoken], observations: [response] };
      const before = structuredClone(input);
      const clips = discoverShortClips(input);
      expect(clips).toEqual([{
        id: "speech-2-21.5", evidence: "speech", start: 2, end: 21.5, excerpt: spoken.text,
      }]);
      expect(discoverShortClips({ ...input, limit: 1 })).toEqual(clips);
      expect(input).toEqual(before);
      const other = { ...response, text: "The presenter waves.", audioEvidence: "Room tone." };
      expect(discoverShortClips({ ...input, observations: [other] })).toEqual(clips);
    }
  );

  it.each([["general", 60], ["interview", 75]] as const)(
    "respects the %s limit and leaves an overlength response editable for review",
    (preset, maximum) => {
      const closing = { ...response, start: maximum - 1, end: maximum };
      const segments = [{ ...spoken, start: 0, end: maximum - 1.2 }];
      const exact = { preset, duration: maximum, segments, observations: [closing] };
      expect(discoverShortClips(exact)).toMatchObject([{ start: 0, end: maximum }]);
      expect(discoverShortClips({
        ...exact, duration: maximum + 0.1, observations: [{ ...closing, end: maximum + 0.1 }],
      })).toMatchObject([
        { start: 0, end: maximum - 1.2 },
        { start: maximum - 1, end: maximum + 0.1, needsContext: true },
      ]);
    }
  );

  it.each(["interview", "general"] as const)(
    "offers uncertain %s closing fragments only for explicit review",
    preset => {
      const input = { duration: 21.6, preset, segments: [spoken] };
      for (const change of [
        { confidence: .7 }, { confidence: undefined }, { confidence: null },
        { text: "The presenter chuckles.", audioEvidence: "No further audio." },
        { text: "The speaker nods.", audioEvidence: "" },
      ]) {
        const clips = discoverShortClips({ ...input, observations: [{ ...response, ...change }] });
        expect(clips).toMatchObject([
          { start: 2, end: 20, evidence: "speech" },
          { start: 20.4, end: 21.5, evidence: "observation", needsContext: true },
        ]);
        expect(clips[0].needsContext).toBeUndefined();
      }
      for (const text of ["The presenter opens the menu.", "The screen changes.", "The timer stops."]) {
        const clips = discoverShortClips({ ...input, observations: [{ ...response, text, confidence: null }] });
        expect(clips[1].needsContext).toBeUndefined();
      }
      expect(discoverShortClips({ ...input, segments: [], observations: [response] })[0].needsContext).toBeUndefined();
    }
  );

  it("does not attach a new speaker, an unrelated scene, uncertain audio, a tutorial or a distant reaction", () => {
    const input = { duration: 21.6, preset: "interview" as const, segments: [spoken] };
    for (const change of [
      { text: "The listener smiles." },
      { text: "A new speaker smiles." },
      { text: "The speaker smiles, then the host answers." },
      { text: "The speaker smiles as the cursor clicks Save." },
      { text: "The speaker smiles before an end card." },
      { text: "The speaker does not smile." },
      { text: "The speaker nods.", audioEvidence: "A second voice replies over laughter." },
      { text: "The speaker smiles while talking." },
      { text: "The speaker smiles. A guest gestures." },
      { audioEvidence: "Speech and laughter." },
      { audioEvidence: "No laughter." },
      { confidence: .79 }, { confidence: undefined }, { confidence: null },
      { confidence: NaN }, { confidence: 1.1 },
      { audioEvidence: "" },
      { start: 20.91 },
    ]) {
      const clips = discoverShortClips({ ...input, observations: [{ ...response, ...change }] });
      expect(clips.find(c => c.evidence === "speech")?.end).toBe(spoken.end);
    }
    const original = { ...input, observations: [response] };
    const separate = { ...response, start: 21.51, end: 21.59, text: "The counter changes." };
    for (const modified of [
      { audioAbsent: true }, { duration: 26 },
      { observations: [response, separate] },
      { segments: [spoken, { ...spoken, speaker: "guest" }] },
      { segments: [line(0, 1, "Over to you.", "guest"), spoken] },
      { segments: [{ ...spoken, text: "Did we ever meet?" }] },
      { segments: [{ ...spoken, text: "Gracias." }] },
      { segments: [{ ...spoken, words: [{ text: "here", start: 19, end: 20.25 }] }] },
      { segments: [spoken, line(20.3, 21.3, "Actually, no.", "guest")] },
    ]) {
      const clips = discoverShortClips({ ...original, ...modified });
      const without = discoverShortClips({ ...original, ...modified, observations: [] });
      expect(clips.filter(c => c.evidence === "speech")).toEqual(without.filter(c => c.evidence === "speech"));
    }
  });
});
