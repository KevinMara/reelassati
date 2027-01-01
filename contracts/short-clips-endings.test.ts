import { describe, expect, it } from "vitest";
import { discoverShortClips, type ShortClipPreset } from "./short-clips";
import type { TranscriptSegment } from "./workspace";

function line(
  start: number,
  end: number,
  text: string,
  speaker?: string
): TranscriptSegment {
  return { id: String(start), start, end, text, speaker };
}
function choices(
  segments: TranscriptSegment[],
  preset: ShortClipPreset = "general",
  limit = 5
) {
  return discoverShortClips({ duration: 180, preset, segments, limit }).map(
    c => [c.start, c.end, !!c.needsContext]
  );
}

describe("speech boundaries in automatic short suggestions", () => {
  it.each(["interview", "general"] as const)(
    "keeps the reflective pause inside the sentence after a broken take in %s",
    preset => {
      const segments = [
        line(1, 21, "We had to test two routes."),
        line(21, 22, "Which of the rou—"),
        line(23.4, 27, "The lower trail,"),
        line(28, 33, "despite its name, was the steepest."),
        line(33.4, 36, "Down the moun—"),
      ];
      expect(choices(segments, preset)).toEqual([
        [1, 22, true],
        [23.4, 33, false],
        [33.4, 36, true],
      ]);
      expect(choices([segments[4]], preset)).toEqual([[33.4, 36, true]]);
    }
  );

  it("uses the answered question before the interrupted exchange, preserving the other choices", () => {
    const segments = [
      line(1, 23, "We filed our report."),
      line(23.1, 26, "Let me briefly explain the alternatives."),
      line(28.1, 33, "There are two possibilities."),
      line(50, 50.4, "Right."),
      line(50.42, 56, "Which option solved the problem?"),
      line(56.2, 76.42, "An external pump kept the basement dry."),
      line(76.6, 77, "Thank you."),
      line(77, 78, "Thanks. Thank you very—"),
    ];
    expect(choices(segments, "general", 1)).toEqual([[50.42, 76.42, false]]);
    expect(choices(segments)).toContainEqual([1, 26, true]);
    expect(choices(segments, "interview", 1)).toEqual([[50.42, 76.42, false]]);
  });

  it("does not mistake another remark or an intact goodbye for a broken exchange", () => {
    const before = [
      line(0, 4, "Che cosa avete scoperto?", "H"),
      line(4.1, 23, "La chiave era difettosa.", "G"),
      line(23.1, 24, "Grazie.", "H"),
    ];
    const end = (text: string) =>
      choices([...before, line(24, 26, text, "G")], "interview", 1);
    expect(end("Grazie mille—")).toEqual([[0, 23, false]]);
    expect(end("Grazie. Ma devo correg—")).toEqual([[0, 26, true]]);
    expect(end("Grazie mille.")).toEqual([[0, 26, false]]);
  });

  it.each(["interview", "general"] as const)(
    "keeps a tightly joined consequence, stopping before a new interview question in %s",
    preset => {
      const segments = [
        line(1, 5, "What happened at the end?", "H"),
        line(5.1, 37, "The ice had melted.", "G"),
        line(37.1, 56, "And so the cycle began again.", "G"),
        line(56.2, 60, "Who found the hole?", "H"),
        line(60, 68, "Our guide.", "G"),
      ];
      expect(choices(segments, preset)).toEqual([
        [1, 56, false],
        [56.2, 68, false],
      ]);
    }
  );

  it("keeps a new speaker, an independent question and a distant passage distinct", () => {
    const prior = line(1, 27, "The order arrived yesterday.", "A");
    for (const next of [
      line(27.1, 53, "And so I heard.", "B"),
      line(27.1, 53, "And so what happened next?", "A"),
      line(30, 53, "And so the story ends.", "A"),
      line(27.1, 53, "And so on.", "A"),
      line(27.1, 53, "And so far the test has held.", "A"),
      line(27.1, 53, "E così via.", "A"),
      line(27.1, 53, "Y así sucesivamente.", "A"),
      line(27.1, 53, "Und so weiter.", "A"),
    ]) {
      expect(choices([prior, next])).toEqual([
        [1, 27, false],
        [next.start, next.end, false],
      ]);
    }
  });

  it("keeps interrupted review rows instead of promoting an isolated acknowledgment", () => {
    const segments = [
      line(0, 25, "We tested a different pump."),
      line(25.1, 42, "Let me outline the next steps."),
      line(44.2, 63, "The main difference is the casing."),
      line(63, 64, "When replacing the cas—"),
      line(65.4, 69, "The additional seal,"),
      line(70.1, 77, "prevents a leak."),
      line(77.4, 79, "A new dra—"),
      line(94, 94.48, "Right."),
      line(94.5, 98, "What happened next?"),
      line(98.1, 132, "It rained for a month."),
      line(132.1, 149, "And so the road flooded."),
      line(149.1, 151, "How did you get across?"),
      line(151, 174, "We used the ferry."),
      line(174.2, 174.8, "Thank you."),
      line(174.8, 175.8, "Thank you very—"),
    ];
    expect(choices(segments, "interview")).toEqual([
      [0, 42, true],
      [44.2, 64, true],
      [65.4, 77, false],
      [94.5, 149, false],
      [149.1, 174, false],
    ]);
  });

  it("preserves a separate speaker, a purposeful pause and an emphatic opening", () => {
    const next = [
      line(1, 4, "How did you get across?", "H"),
      line(4.1, 12, "By ferry.", "G"),
    ];
    for (const lead of [
      line(0.5, 0.9, "Stop!", "H"),
      line(0.5, 0.9, "Yes.", "G"),
      line(0, 0.4, "Right.", "H"),
    ]) {
      expect(choices([lead, ...next], "interview")).toContainEqual([
        lead.start,
        lead.end,
        false,
      ]);
    }
  });

  it.each([
    "Y así se rompió el tubo.",
    "Et donc on a fermé le robinet.",
    "Und so war die Leitung wieder frei.",
  ])(
    "keeps the consequence with its premise when the same speaker continues with %s",
    text => {
      expect(
        choices([line(0, 25, "The pipe froze."), line(25.12, 49, text)])
      ).toEqual([[0, 49, false]]);
    }
  );

  it("keeps oversized linked halves editable without selecting a partial sentence", () => {
    const pair = [
      line(1, 27, "The drawers in the workshop,"),
      line(28, 76, "including the bottom one, were empty."),
    ];
    expect(choices(pair)).toEqual([
      [1, 27, true],
      [28, 76, true],
    ]);
    expect(
      choices([
        line(1, 27, "La scala si ruppe."),
        line(27.1, 76, "E così tornammo indietro."),
      ])
    ).toEqual([
      [1, 27, true],
      [27.1, 76, true],
    ]);
  });

  it("preserves self-correction, an interrupted turn and a restart after a deliberate pause", () => {
    for (const [first, next, speaker] of [
      ["It was a mi—", "mistake to leave.", "A"],
      ["Instead we walked to the bri—", "Bridge near the refinery.", "A"],
      ["I was—", "I was not ready.", "A"],
      ["We had a—", "We had two exits.", "B"],
    ]) {
      expect(
        choices([line(0, 5, first, "A"), line(6.1, 14, next, speaker)])
      ).toEqual([[0, 14, false]]);
    }
  });

  it("retains an explicit forward cue for review only when another nearby utterance follows", () => {
    const setup = line(1, 27, "Ora vi spiego il procedimento.", "H");
    expect(choices([setup])).toEqual([[1, 27, false]]);
    expect(
      choices([setup, line(29.1, 43, "Sul retro si vede una vite.", "H")])[0]
    ).toEqual([1, 27, true]);
    expect(choices([setup, line(29.1, 43, "Una domanda.", "G")])[0]).toEqual([
      1,
      27,
      false,
    ]);
    expect(choices([setup, line(42, 54, "Cambio scena.", "H")])[0]).toEqual([
      1,
      27,
      false,
    ]);
  });
});
