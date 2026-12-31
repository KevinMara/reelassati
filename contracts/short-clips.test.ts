import { describe, expect, it } from "vitest";
import { discoverShortClips, reviewShortClips, statementIntervals, validShortClipRange } from "./short-clips";
import type { TranscriptSegment } from "./workspace";

function speech(
  start: number,
  end: number,
  text: string,
  speaker?: string
): TranscriptSegment {
  return { id: `speech-${start}`, start, end, text, speaker };
}
const interview = [
  speech(31, 35, "Why did the bus stop?", "Interviewer"),
  speech(35.3, 46, "The red warning light came on,", "Guest"),
  speech(46.1, 54, "so we stopped to check the engine.", "Guest"),
  speech(54.5, 58, "What happened next?", "Interviewer"),
  speech(58.1, 65, "A mechanic found the leak.", "Guest"),
];

describe("source-clock clip candidates", () => {
  it.each(["interview", "general"] as const)("keeps the explained reversal before an uncertain qualification in %s", preset => {
    const segments = [
      speech(0, 1, "Who are you?", "H"), speech(1.2, 5, "I teach navigation.", "G"),
      speech(5.2, 10, "You recommend the glacier route.", "H"),
      speech(10.2, 14, "Others avoid the glacier.", "H"), speech(14.3, 16, "Why do you say that?", "H"),
      speech(16.5, 18, "I used to say avoid it.", "G"), speech(18.2, 21, "You used to say avoid the glacier?", "H"),
      speech(21.1, 25, "I used to say avoid it.", "G"), speech(25.2, 32, "But now I say take a guide.", "G"),
      speech(32.3, 42, "Guides know the safe routes.", "G"), speech(42.2, 54, "They test the ice first.", "G"),
      speech(54.2, 57, "I'm not saying rush out.", "G"), speech(59.2, 62, "And from there check the map.", "G"),
      speech(62.3, 65, "I'd also add, bring boots.", "G"),
    ];
    const input = { duration: 70, preset, segments };
    const { suggestions, statements } = reviewShortClips(input);
    const start = preset === "interview" ? 5.2 : 16.5;
    // The short introductory Q&A is complete on its own. Only an intro
    // that trails into the next question would split the exchange.
    if (preset === "interview") expect(suggestions[0]).toMatchObject({ start: 0, end: 5 });
    expect(suggestions.slice(-3).map(c => [c.start, c.end, !!c.needsContext])).toEqual([
      [start, 54, false], [54.2, 57, true], [59.2, 65, true],
    ]);
    expect(suggestions.some(c => c.end > 5 && c.end < 54 && !c.needsContext)).toBe(false);
    expect(discoverShortClips({ ...input, limit: 1 })).toEqual([suggestions.at(-3)]);
    expect(statements).toEqual([{ start: 21.1, end: 32 }]);
    expect(statementIntervals(segments, 70)).toEqual([{ at: 21.1, pivot: 25.2, until: 32 }]);
    // The guest can acknowledge the echoed question while it is still
    // being asked. Both the admission and the later qualification matter.
    const withReplies = (...replies: TranscriptSegment[]) =>
      [...segments.slice(0, 7), ...replies, ...segments.slice(7)];
    for (const text of ["Yes.", "हाँ।", "Sì!"]) {
      const interruption = withReplies(speech(19, 19.5, text, "G"));
      const snapshot = structuredClone(interruption);
      const checked = reviewShortClips({ ...input, segments: interruption });
      expect(checked.suggestions.map(c => [c.start, c.end, !!c.needsContext])).toEqual(
        suggestions.map(c => [c.start, c.end, !!c.needsContext]));
      expect(checked.statements).toEqual(statements);
      expect(interruption).toEqual(snapshot);
    }
    for (const other of [
      withReplies(speech(19, 19.5, "No.", "G")),
      withReplies(speech(19, 19.5, "Yes.", "H")),
      withReplies(speech(19, 19.5, "Yes.", "X")),
      withReplies(speech(19, 19.5, "Yes.", "G"), speech(19.6, 20, "No.", "X")),
      withReplies(speech(19, 20.5, "Yes.", "G")),
      withReplies(speech(20.8, 21.01, "Yes.", "G")),
    ]) expect(discoverShortClips({ ...input, segments: other }).some(c =>
      c.start === start && c.end === 54 && !c.needsContext)).toBe(false);
    for (const other of [
      segments.map((s, i) => i === 4 ? { ...s, text: "When did it open?" } : s),
      segments.map((s, i) => i === 5 ? { ...s, speaker: "B" } : s),
      segments.map((s, i) => i === 10 ? { ...s, text: "Now, about our next course." } : s),
    ]) expect(discoverShortClips({ ...input, segments: other }).some(c =>
      c.start === start && c.end === 54 && !c.needsContext)).toBe(false);
  });
  it.each([
    ["Try the glacier route.", "I hope more guides like you will use the glacier route.", "Thanks."],
    ["Provate il sentiero.", "Spero che altre guide come te scelgano il sentiero.", "Grazie."],
    ["बच्चों को पढ़ाइए।", "चलिए आशा है आपके जैसे और लोग बच्चों को पढ़ाएँगे।", "बहुत बहुत धन्यवाद मैम।"],
  ])("offers an addressed recap for review while preserving a standalone close after %s", (prior, recap, thanks) => {
    for (const preset of ["interview", "general"] as const) {
      const last = (line: string, before = prior, reply = "Thank you.") => discoverShortClips({
        duration: 72, preset, segments: [speech(0, 57, before, "G"), speech(58, 68, line, "H"),
          speech(68.1, 69, thanks, "H"), speech(69.1, 70, reply, "G")],
      }).at(-1)!;
      expect(last(recap)).toMatchObject({ start: 58, end: 70, needsContext: true });
      expect(last(prior)).toMatchObject({ start: 58, end: 70 });
      expect(last(prior).needsContext).toBeUndefined();
      expect(last(recap, "Spring begins tomorrow.").needsContext).toBeUndefined();
      expect(last(recap, prior, "We start tomorrow.").needsContext).toBeUndefined();
    }
  });
  it.each([
    ["Try the glacier route.", "I hope more guides like you will use the glacier route", "Thanks."],
    ["Provate il sentiero.", "Spero che altre guide come te scelgano il sentiero", "Grazie."],
    ["बच्चों को पढ़ाइए।", "आशा है आपके जैसे और लोग बच्चों को पढ़ाएँगे", "धन्यवाद।"],
  ])("holds an open addressed recap separated from its farewells after %s", (prior, recap, thanks) => {
    for (const preset of ["interview", "general"] as const) {
      const base = [
        speech(0, 57, prior, "G"), speech(58, 68, recap, "H"),
        speech(72, 73, thanks, "H"), speech(73.1, 74, "Thank you.", "G"),
      ];
      const clip = (segments: TranscriptSegment[]) => discoverShortClips({ duration: 85, preset, segments })
        .find(c => c.start === 58);
      for (const segments of [base, base.map(s => ({ ...s, speaker: undefined }))])
        expect(clip(segments)).toMatchObject({ start: 58, end: 68, excerpt: recap, needsContext: true });
      for (const segments of [
        [base[0], speech(58, 68, recap + ".", "H"), ...base.slice(2)],
        [base[0], speech(58, 68, prior, "H"), ...base.slice(2)],
        [speech(0, 57, "Spring begins tomorrow.", "G"), ...base.slice(1)],
        [...base.slice(0, 2), speech(72, 73, thanks, "B"), base[3]],
        [...base.slice(0, 3), speech(73.1, 74, "We start tomorrow.", "G")],
        [...base.slice(0, 2), speech(78, 79, thanks, "H"), speech(79.1, 80, "Thank you.", "G")],
        [...base.slice(0, 2), speech(72, 76, thanks, "H"), speech(76.1, 79, "Thank you.", "G")],
        base.slice(0, 3),
      ]) {
        expect(clip(segments)).toMatchObject({ start: 58, end: 68 });
        expect(clip(segments)?.needsContext).toBeUndefined();
      }
      const answer = discoverShortClips({ duration: 85, preset,
        segments: [speech(0, 57, prior + "?", "G"), ...base.slice(1)] });
      expect(answer.find(c => c.end === 68)).toBeDefined();
      expect(answer.find(c => c.end === 68)?.needsContext).toBeUndefined();
    }
  });
  it.each([
    ["I used to say follow the path.", "But now I say stay near the sign.",
      "I am not saying ignore the map.", "And from there look for the lantern.", "I'd also add, bring boots."],
    ["Prima dicevo di seguire il sentiero.", "Ma ora dico di cercare il cartello.",
      "Non dico che devi ignorare la mappa.", "E da lì cerca la lanterna.", "Aggiungerei anche che serve acqua."],
    ["मैं कहती थी रास्ते पर रहिए।", "लेकिन अब मैं कहती हूँ कि संकेत देखिए।",
      "तो अब मैं नहीं कहती कि नक्शा भूल जाइए।", "और वहाँ से लालटेन ढूँढिए।", "साथ में ये भी कि पानी ले जाइए।"],
  ])("offers both sides of a separated qualification for review: %s", (prior, now, first, last, extra) => {
    const segments = [
      speech(0, 20, prior, "A"), speech(20.1, 38, now, "A"),
      speech(38.2, 46, first, "A"), speech(48.4, 81, last, "A"), speech(81.2, 86, extra, "A"),
    ];
    for (const preset of ["general", "interview"] as const) {
      const { suggestions, statements } = reviewShortClips({ duration: 95, preset, segments });
      expect(suggestions.map(c => [c.start, c.end, c.needsContext])).toEqual([[0, 46, true], [48.4, 86, true]]);
      expect(statements).toEqual([{ start: 0, end: 38 }]);
      expect(statementIntervals(segments, 95)).toEqual([{ at: 0, pivot: 20.1, until: 38 }]);
      expect(validShortClipRange(38.2, 48.4, 95)).toBe(true);
      for (const tail of [
        speech(48.4, 81, last, "B"), speech(48.4, 81, last + "?", "A"),
        speech(49.5, 81, last, "A"),
      ]) {
        const independent = discoverShortClips({ duration: 95, preset, segments: [...segments.slice(0, 3), tail, segments[4]] });
        expect(independent.some(c => c.needsContext)).toBe(false);
      }
      const shortPause = discoverShortClips({ duration: 95, preset, segments:
        [...segments.slice(0, 3), speech(46.1, 81, last, "A"), segments[4]] });
      expect(shortPause.find(c => c.start === 46.1)).toBeDefined();
      expect(shortPause.find(c => c.start === 46.1)?.needsContext).toBeUndefined();
      const noAddendum = discoverShortClips({ duration: 95, preset, segments: segments.slice(0, 4) });
      expect(noAddendum.some(c => c.needsContext)).toBe(false);
    }
  });

  it("leaves a complete qualification, new subject and an independent silent action available", () => {
    const pair = [speech(0, 20, "I used to say go alone."), speech(20.1, 38, "But now I say take a guide.")];
    const a = "I am not saying stay home.", b = "And from there look for a map.";
    for (const [first, last] of [
      [a + " I am saying book ahead.", b], [a, "And the office opens at noon."],
      [a, "And from there, now let's talk about books."], ["The office opens at noon.", b],
    ]) {
      const clips = discoverShortClips({ duration: 95, preset: "general",
        segments: [...pair, speech(38.2, 46, first), speech(48.4, 81, last), speech(81.2, 86, "I'd also add, bring boots.")] });
      expect(clips.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[0, 46, false], [48.4, 86, false]]);
    }
    const clips = discoverShortClips({ duration: 95, preset: "interview",
      segments: [speech(0, 8, pair[0].text), speech(8.1, 23, pair[1].text), speech(23.2, 34, a),
        speech(36.4, 39, b), speech(39.1, 42, "I'd also add, bring boots.")],
      observations: [{ start: 82, end: 90, text: "A hand lifts the finished piece." }] });
    expect(clips.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[0, 42, false], [82, 90, false]]);
  });
  it.each(["interview", "general"] as const)("keeps a revised statement intact in %s", preset => {
    const segments = [
      speech(0, 3, "What did you tell hikers?", "Host"),
      speech(3.2, 6, "Last season I used to say, “Take the bridge.", "Guide"),
      speech(6, 9, "Don't use the road.”", "Guide"),
      speech(9.3, 12, "But now I would say, “Use the road.", "Guide"),
      speech(12, 16, "The bridge is closed.”", "Guide"),
      speech(16.2, 17.1, "Thanks.", "Host"),
      speech(24, 28, "Where are the lockers?", "Host"),
      speech(28, 31, "Below the café.", "Guide"),
    ];
    const observations = [
      { start: 4, end: 8, text: "The guide holds up a map." },
      { start: 9.2, end: 11, text: "The map turns." },
      { start: 11, end: 17.3, text: "A hand points at the road." },
    ];
    const clips = discoverShortClips({ duration: 35, preset, segments, observations });
    expect(clips.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[0,17.1,false],[24,31,false]]);
    expect(validShortClipRange(6, 9, 35)).toBe(true);
  });
  it.each(["interview", "general"] as const)("leaves separated over-limit advice editable in %s", preset => {
    const cap = preset === "general" ? 60 : 75;
    const segments = [
      speech(0, 38, "We used to recommend the east trail."),
      speech(38.1, cap + 1, "But now we recommend the west trail."),
    ];
    const clips = discoverShortClips({ duration: 90, preset, segments,
      observations: [{ start: 12, end: 19, text: "The eastern trail." }] });
    expect(clips.map(c => [c.start, c.end, c.needsContext])).toEqual([[0,38,true],[38.1,cap+1,true]]);
    expect(clips.every(c => c.end - c.start <= cap)).toBe(true);
  });
  it("does not infer a revision from a speaker change, long gap, new topic or question", () => {
    for (const [b, start, speaker] of [
      ["But now I say stay home.", 8.3, "B"],
      ["But now I say stay home.", 12, "A"],
      ["But now we say stay home.", 8.3, "A"],
      ["But now I teach photography.", 8.3, "A"],
      ["But now I say what?", 8.3, "A"],
      ["But now the door is closed.", 8.3, "A"],
    ] as const) {
      const clips = discoverShortClips({duration: 20, preset: "general", segments: [
        speech(0, 8, "I used to say leave early.", "A"), speech(start, 15, b, speaker),
      ], observations: [{ start: 2, end: 4, text: "The speaker points outside." }]});
      expect(clips[0]).toMatchObject({ start: 0, end: 8, evidence: "observation" });
      expect(clips[0].needsContext).toBeUndefined();
    }
  });
  it.each([
    ["Prima dicevo di aspettare.", "Ma ora dico di partire."],
    ["Prima consigliavo il sentiero A.", "Ma adesso consiglio il sentiero B."],
    ["Antes pensaba que era fácil.", "Pero ahora pienso que es difícil."],
    ["Antes decía que no.", "Pero ahora digo que sí."],
    ["Avant, je disais de rentrer.", "Mais maintenant je dis de rester."],
    ["Früher dachte ich, es sei teuer.", "Aber jetzt denke ich, es ist günstig."],
    ["Antes eu recomendava o trem.", "Mas agora eu recomendo o ônibus."],
  ])("keeps an explicit change of advice together across languages: %s", (prior, current) => {
    const clips = discoverShortClips({
      duration: 22, preset: "general",
      segments: [speech(0, 7, prior, "A"), speech(7.5, 14, current, "A")],
      observations: [{ start: 2, end: 4, text: "La mappa cambia colore." }],
    });
    expect(clips.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[0, 14, false]]);
  });

  it.each([
    ["Prima dicevo di aspettare.", "Ma ora penso alla gara."],
    ["Prima dicevo di aspettare.", "Ma ora dice di partire."],
    ["Antes pensaba que era fácil.", "Pero ahora digo que es difícil."],
    ["Avant, je disais de rentrer.", "Mais maintenant il dit de rester."],
    ["Früher dachte ich, es sei teuer.", "Aber jetzt denkt er an den Film."],
    ["Antes eu recomendava o trem.", "Mas agora eu digo outra coisa."],
  ])("keeps different speakers or claims independent: %s", (prior, current) => {
    const clips = discoverShortClips({
      duration: 22, preset: "general",
      segments: [speech(0, 7, prior, "A"), speech(7.5, 14, current, "A")],
      observations: [{ start: 2, end: 4, text: "La mappa cambia colore." }],
    });
    expect(clips[0]).toMatchObject({ start: 0, end: 7, evidence: "observation" });
    expect(clips[0].needsContext).toBeUndefined();
  });

  it("keeps the question and its pause, and leaves independent silent scenes intact", () => {
    const segments = [
      speech(2, 4, "How has your view changed?", "Host"),
      speech(5.3, 10, "I used to think the line was closed.", "Guest"),
      speech(11, 18, "But now, I think it is open.", "Guest"),
    ];
    const observations = [
      { start: 4.2, end: 5.2, text: "The interviewer leans forward." },
      { start: 24, end: 27, text: "A silent view of the harbour." },
    ];
    const input = { duration: 30, preset: "general" as const, observations };
    const cuts = discoverShortClips({ ...input, segments });
    expect(cuts.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[2,18,false],[24,27,false]]);
    expect(discoverShortClips(input).map(c => [c.start, c.end])).toEqual([[4.2,5.2],[24,27]]);
  });
  it.each(["interview", "general"] as const)("finishes a nearby interrupted thought in %s", preset => {
    const segments = [
      speech(10, 36, "Their next topic was…", "A"),
      speech(37, 40, "The public garden.", "A"),
    ];
    for (const observations of [undefined, [{ start: 17, end: 27, text: "A model of the garden." }]]) {
      const clips = discoverShortClips({ duration: 80, preset, segments, observations });
      expect(clips.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[10, 40, false]]);
    }
    const lone = discoverShortClips({ duration: 80, preset, segments: segments.slice(0, 1) });
    expect(lone[0].needsContext).toBeUndefined();
    const distant = discoverShortClips({ duration: 80, preset, segments: [
      segments[0], speech(45, 54, "An independent thought.", "A"),
    ] });
    expect(distant.map(c => c.needsContext)).toEqual([undefined, undefined]);
    const other = discoverShortClips({ duration: 80, preset: "general", segments: [
      segments[0], speech(37, 59, "An independent thought.", "B"),
    ] });
    expect(other[0]).toMatchObject({ start: 10, end: 36 });
    expect(other[0].needsContext).toBeUndefined();
  });
  it.each(["interview", "general"] as const)("keeps a standalone repeated sign-off selectable in %s", preset => {
    const last = (text: string, before = "We made it home.") => discoverShortClips({
      duration: 40, preset, segments: [speech(1, 22, before), speech(26, 29, text)],
    }).at(-1)!;
    expect(last("Merci, and thank you.")).toMatchObject({ start: 26, end: 29, needsContext: true });
    expect(last("बहुत बहुत धन्यवाद मैम। Thank you. Thank you.").needsContext).toBe(true);
    const hosts = (prior: string) => discoverShortClips({ duration: 40, preset, segments: [
      speech(1, 22, prior, "guest"), speech(26, 29, "बहुत बहुत धन्यवाद मैम। Thank you.", "host"),
    ] }).at(-1)!;
    expect(hosts("We made it home.").needsContext).toBe(true);
    expect(hosts("What did they say?").needsContext).toBeUndefined();
    expect(last("धन्यवाद। बहुत धन्यवाद मैम।").needsContext).toBeUndefined();
    expect(last("बहुत बहुत धन्यवाद मैम। Thank you for the invitation.").needsContext).toBeUndefined();
    for (const ending of ["Thank you.", "Thank you, thanks.", "Gracias, gracias.", "Merci, and thank you for the lift.", "Tack.", "До встречи."])
      expect(last(ending).needsContext).toBeUndefined();
    expect(last("Merci, and thank you.", "How did you say it?").needsContext).toBeUndefined();
    const joined = discoverShortClips({ duration: 25, preset, segments: [
      speech(1, 15, "I figured out the answer."), speech(15.1, 17, "Gracias, and thank you."),
    ] });
    expect(joined.map(c => [c.start, c.end, !!c.needsContext])).toEqual([[1, 17, false]]);
  });
  it("keeps oversized dependencies editable without marking them ready", () => {
    const clips = discoverShortClips({ duration: 85, preset: "general", segments: [
      speech(0, 40, "Se había roto el motor."), speech(41.5, 70, "Entonces, por eso paramos."),
    ] });
    expect(clips[1]).toMatchObject({ start: 41.5, end: 70, needsContext: true });
    const overflow = discoverShortClips({ duration: 85, preset: "general", segments: [
      speech(0, 48, "The winner was..."), speech(49, 74, "The second candidate."),
    ] });
    expect(overflow.map(c => [c.start, c.end, c.needsContext])).toEqual([[0, 48, true], [49, 74, true]]);
  });
  it("distinguishes a causal link after a tag from an interview answer or a distant scene", () => {
    const resolve = (text: string, start = 25.2, speaker?: string) =>
      discoverShortClips({ duration: 70, preset: "general", segments: [
        speech(1, 23, text), speech(start, 53, "And that's why we turned the car around.", speaker),
      ] }).at(-1);
    expect(resolve("The road was closed, right?")).toMatchObject({ start: 25.2, needsContext: true });
    expect(resolve("Was the road closed?")?.needsContext).toBeUndefined();
    expect(resolve("The road was closed, right?", 25.2, "Guest")?.needsContext).toBeUndefined();
    expect(resolve("The road was closed, right?", 30)?.needsContext).toBeUndefined();
  });
  it("keeps the premise and evidence when a visual observation isolates an answer",()=>{
    const [clip]=discoverShortClips({duration:95,preset:"general",segments:[
     speech(11,14,"Qual è la differenza?","A"),speech(14.1,18,"Ecco il risultato.","B"),
     speech(18.5,26,"Il riflesso è scomparso.","B"),speech(40,42,"A separate subject.")],
     observations:[{start:15,end:17,text:"The two versions are held side by side."}],limit:1});
    expect(clip).toMatchObject({start:11,end:26,evidence:"observation"});
  });
  it("keeps a nearby consequence in both presets and respects a long pause",()=>{
    for (const preset of ["general","interview"] as const) {
     const clips=discoverShortClips({duration:100,preset,segments:[
       speech(4,26,"The cable had worn through."),speech(26.9,37,"Because of that, the display went dark."),
       speech(44,55,"Perché lo abbiamo fatto?"),speech(55,60,"Per il tempo.") ]});
     expect(clips.map(c=>[c.start,c.end])).toEqual([[4,37],[44,60]]);
    }
  });
  it("keeps a question with its answer, joins fragmented captions, and stops before the next Q&A", () => {
    const clips = discoverShortClips({
      duration: 600,
      preset: "interview",
      segments: interview,
    });
    expect(clips).toHaveLength(2);
    expect(clips[0]).toMatchObject({
      start: 31,
      end: 54,
      evidence: "speech",
      excerpt:
        "Why did the bus stop? The red warning light came on, so we stopped to check the engine.",
    });
    expect(clips[1]).toMatchObject({
      start: 54.5,
      end: 65,
      evidence: "speech",
    });
    expect(clips[1].excerpt).toContain("found the leak.");
  });
  it("prioritizes the documented tutorial action in the general preset and dialogue in the interview preset", () => {
    const observations = [
      {
        start: 210,
        end: 236,
        text: "The cursor opens the levels control, then the corrected histogram appears.",
      },
    ];
    const input = {
      duration: 600,
      segments: interview,
      observations,
      limit: 1,
    };
    expect(
      discoverShortClips({ ...input, preset: "general" })[0]
    ).toMatchObject({
      start: 210,
      end: 236,
      evidence: "observation",
      excerpt: observations[0].text,
    });
    expect(
      discoverShortClips({ ...input, preset: "interview" })[0]
    ).toMatchObject({ start: 31, end: 54, evidence: "speech" });
  });
  it("uses aligned word edges for individual sentences even when the words lack punctuation", () => {
    const seg = speech(0, 95, "Prima prova. Risposta completa.");
    seg.words = [
      { text: "Prima", start: 3.1, end: 3.8 },
      { text: "prova", start: 4.2, end: 4.72 },
      { text: "Risposta", start: 88.1, end: 89 },
      { text: "completa", start: 90, end: 91.88 },
    ];
    const results = discoverShortClips({
      duration: 120,
      preset: "general",
      segments: [seg],
    });
    expect(results.map(x => [x.start, x.end, x.excerpt])).toEqual([
      [3.1, 4.72, "Prima prova."],
      [88.1, 91.88, "Risposta completa."],
    ]);
  });
  it("does not fabricate sentence timing from stale partial word evidence", () => {
    const seg = speech(10, 30, "First sentence. Complete answer.");
    seg.words = [{ text: "answer", start: 26, end: 26.3 }];
    expect(
      discoverShortClips({
        duration: 100,
        preset: "interview",
        segments: [seg],
      })
    ).toEqual([
      {
        id: "speech-10-30",
        start: 10,
        end: 30,
        evidence: "speech",
        excerpt: seg.text,
      },
    ]);
  });
  it("extends observed scene boundaries to preserve overlapping speech, including simultaneous speakers", () => {
    const segments = [
      speech(3, 10, "This is the first step.", "A"),
      speech(5, 7, "Yes.", "B"),
      speech(18, 23, "That is the final result.", "A"),
    ];
    expect(
      discoverShortClips({
        duration: 60,
        preset: "general",
        segments,
        observations: [
          {
            start: 8,
            end: 19,
            text: "The menu opens and the updated document appears.",
          },
        ],
        limit: 1,
      })[0]
    ).toMatchObject({ start: 3, end: 23, evidence: "observation" });
  });
  it("keeps two touching moments distinct and discards invalid or overlapping duplicate observations", () => {
    const observations = [
      { start: 5, end: 15, text: "Open the first menu." },
      { start: 5, end: 15, text: "Open the first menu." },
      { start: 15, end: 28, text: "Save the resulting image." },
      { start: -2, end: 9, text: "invalid" },
      { start: 6, end: 7, text: "   " },
      { start: 4, end: Infinity, text: "invalid" },
    ];
    expect(
      discoverShortClips({
        duration: 100,
        preset: "general",
        observations,
      }).map(c => [c.start, c.end])
    ).toEqual([
      [5, 15],
      [15, 28],
    ]);
  });
  it("samples a two-hour source across its duration with reproducible, disjoint, source-timed candidates", () => {
    const duration = 7200;
    const segments = Array.from({ length: 1200 }, (_, i) =>
      speech(
        i * 6 + 0.1,
        i * 6 + 5.9,
        `A complete spoken statement in section ${i}.`
      )
    );
    const input = {
      duration,
      preset: "interview" as const,
      segments,
      limit: 8,
    };
    const cuts = discoverShortClips(input);
    expect(cuts).toEqual(
      discoverShortClips({ ...input, segments: [...segments].reverse() })
    );
    expect(cuts).toHaveLength(8);
    expect(
      new Set(cuts.map(c => Math.floor(((c.start + c.end) / 2 / duration) * 8)))
        .size
    ).toBe(8);
    cuts.forEach((cut, i) => {
      expect(cut.evidence).toBe("speech");
      expect(cut.end - cut.start).toBeLessThanOrEqual(75);
      if (i) expect(cut.start).toBeGreaterThanOrEqual(cuts[i - 1].end);
    });
  });
  it("offers bounded editable ranges when neither speech nor timed observations support a selection", () => {
    const ranges = discoverShortClips({
      duration: 7200,
      preset: "general",
      limit: 12,
    });
    expect(ranges).toHaveLength(3);
    expect(ranges[0].start).toBe(0);
    expect(ranges.at(-1)?.end).toBe(7200);
    expect(
      ranges.every(
        r =>
          r.evidence === "time-range" &&
          r.excerpt === "" &&
          r.end - r.start === 26
      )
    ).toBe(true);
    expect(discoverShortClips({ duration: 0.75, preset: "interview" })).toEqual(
      [
        {
          id: "time-range-0-0.75",
          start: 0,
          end: 0.75,
          evidence: "time-range",
          excerpt: "",
        },
      ]
    );
    expect(
      discoverShortClips({
        duration: 60,
        preset: "interview",
        segments: [speech(1, 3, "How?")],
      }).every(c => c.evidence === "time-range")
    ).toBe(true);
  });
  it("accepts independent manual cuts on the original timeline, with exact finite bounds", () => {
    expect(validShortClipRange(0.37, 7199.993, 7200)).toBe(true);
    for (const [a, b, d] of [
      [-1, 4, 8],
      [0, 9, 8],
      [3, 3, 7],
      [0, 1, Infinity],
      [0, NaN, 7],
    ])
      expect(validShortClipRange(a, b, d)).toBe(false);
    expect(discoverShortClips({ duration: 0, preset: "general" })).toEqual([]);
    expect(
      discoverShortClips({ duration: 100, preset: "general", limit: 0 })
    ).toEqual([]);
  });
});
