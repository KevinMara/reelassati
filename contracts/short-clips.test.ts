import { describe, expect, it } from "vitest";
import { discoverShortClips, validShortClipRange } from "./short-clips";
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
