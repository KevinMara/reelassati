import { describe, expect, it } from "vitest";
import { discoverShortClips, optionalClosingCard, validShortClipRange } from "./short-clips";
import type { TranscriptSegment } from "./workspace";

function line(start: number, end: number, text: string, speaker = "host"): TranscriptSegment {
  return { id: String(start), speaker, start, end, text };
}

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
