import { describe, expect, it } from "vitest";
import {
  measureSpeechCutBoundaries,
  parseSpeechCutBoundaries,
  verifiedSpeechCutBoundaries,
  waveformAlignedSpeechCaptions,
  projectDisplayCaptions,
} from "./speech-cut-boundaries";
import type { EditProject, TranscriptSegment } from "./workspace";

describe("speech trim boundaries from decoded source audio", () => {
  const words = [
    { text: "Hello", start: 1, end: 2 },
    { text: "world.", start: 2, end: 2.5 },
  ];
  const peaks = new Float32Array(400);
  peaks.fill(0.25, 173, 261);
  const waveform = { duration: 4, peaks };

  it("finds quiet handles even when the saved transcript begins in silence or ends before release", () => {
    expect(measureSpeechCutBoundaries("media", words, waveform)).toEqual([
      { assetId: "media", wordStart: 1, wordEnd: 2, cutIn: 1.67 },
      { assetId: "media", wordStart: 2, wordEnd: 2.5, cutOut: 2.67 },
    ]);
  });
  it("keeps the original timing when a sound bed masks silence, a click is isolated, or another word starts", () => {
    expect(
      measureSpeechCutBoundaries("media", words, {
        ...waveform,
        peaks: new Float32Array(400).fill(0.08),
      })
    ).toEqual([]);
    const click = new Float32Array(400);
    click[190] = 0.9;
    expect(
      measureSpeechCutBoundaries("media", words, { ...waveform, peaks: click })
    ).toEqual([]);
    const next = [...words, { text: "Again.", start: 2.52, end: 2.62 }];
    expect(
      measureSpeechCutBoundaries("media", next, waveform).some(
        h => h.wordEnd === 2.5
      )
    ).toBe(false);
  });
  it("binds client observations to the original source words and bounds their proposed extension", () => {
    const project = {
      sourceSpeech: [{ assetId: "media", segments: [{ words }] }],
    } as EditProject;
    const valid = { assetId: "media", wordStart: 1, wordEnd: 2, cutIn: 1.67 };
    const supplied = parseSpeechCutBoundaries([
      valid,
      { ...valid, assetId: "unrelated" },
      { ...valid, wordStart: 0 },
      { ...valid, cutIn: 2.2 },
      { ...valid, cutIn: undefined, cutOut: 9 },
    ]);
    expect(verifiedSpeechCutBoundaries(project, supplied)).toEqual([valid]);
  });
  it("keeps explicitly wider display times, unmatched dialogue and the next caption's interval", () => {
    const cue = { id: "voice", text: "Hello world.", start: 1, end: 2.5, words };
    const explicit = { ...cue, start: 0.6, end: 2.9 };
    const mismatch = { ...cue, text: "An authored substitution" };
    expect(waveformAlignedSpeechCaptions("media", [explicit], waveform)).toEqual([explicit]);
    expect(waveformAlignedSpeechCaptions("media", [mismatch], waveform)).toEqual([mismatch]);
    const other = { id: "other", start: 2.6, end: 3, text: "Independent caption" };
    const aligned = waveformAlignedSpeechCaptions("media", [cue, other], waveform);
    expect(aligned[0]).toMatchObject({ start: 1.67, end: 2.6 });
    expect(aligned[0].words?.at(-1)?.end).toBe(2.6);
    expect(aligned[1]).toEqual(other);
    expect(cue.words).toEqual([{ text: "Hello", start: 1, end: 2 }, { text: "world.", start: 2, end: 2.5 }]);
  });

  it("introduces a spoken correction on its measured onset and retains the preceding word release", () => {
    const words = [
      { text: "Friday", start: 3.18, end: 3.54 },
      { text: "at", start: 3.54, end: 3.88 },
      { text: "4,", start: 3.88, end: 4.14 },
      { text: "wait,", start: 4.64, end: 4.98 },
      { text: "wrong", start: 5.38, end: 5.7 },
      { text: "day.", start: 5.7, end: 6.08 },
    ];
    const cue = { id: "speech", text: "Friday at 4, wait, wrong day.", start: 3.18, end: 6.08, speaker: "speaker-1", words };
    const peaks = new Float32Array(700);
    peaks.fill(0.25, 318, 436);
    peaks.fill(0.25, 464, 498);
    peaks.fill(0.25, 538, 617);
    const original = structuredClone(cue);
    const parts = waveformAlignedSpeechCaptions("media", [cue], { duration: 7, peaks });
    expect(parts.map(part => [part.text, part.start, Number(part.end.toFixed(3))])).toEqual([
      ["Friday at 4,", 3.18, 4.42],
      ["wait, wrong day.", 4.64, 6.23],
    ]);
    expect(parts.map(p => p.speaker)).toEqual(["speaker-1", "speaker-1"]);
    expect(parts[0].id).not.toBe(parts[1].id);
    expect(parts.flatMap(p => p.words!.map(w => w.text))).toEqual(words.map(w => w.text));
    expect(cue).toEqual(original);
    expect(waveformAlignedSpeechCaptions("media", [cue])[0].end).toBe(4.14);
    const neighbor = { id: "speech-repair-3", text: "Later.", start: 8, end: 9 };
    const withNeighbor = waveformAlignedSpeechCaptions("media", [cue, neighbor]);
    expect(new Set(withNeighbor.map(s => s.id)).size).toBe(3);
    expect(withNeighbor.at(-1)).toBe(neighbor);
  });

  it("keeps punctuation and spacing in the source language, and ignores ordinary lists, close speech and authored display times", () => {
    const segments = (display: string, a: string, b: string, c: string) => ({
      id: "voice", text: display, start: 1, end: 4,
      words: [{ text: a, start: 1, end: 2 }, { text: b, start: 2.5, end: 3 }, { text: c, start: 3, end: 4 }],
    });
    const italian = segments("Venerdì,  anzi, martedì.", "Venerdì,", "anzi,", "martedì.");
    const japanese = segments("金曜、いや、火曜。", "金曜、", "いや、", "火曜。");
    const chinese = segments("周五，不对，周二。", "周五，", "不对，", "周二。");
    for (const [cue, expected] of [
      [italian, ["Venerdì,", "anzi, martedì."]],
      [japanese, ["金曜、", "いや、火曜。"]],
      [chinese, ["周五，", "不对，周二。"]],
    ] as const) {
      expect(waveformAlignedSpeechCaptions("media", [cue]).map(p => p.text)).toEqual(expected);
    }
    for (const cue of [
      segments("Tea, coffee, water.", "Tea,", "coffee,", "water."),
      segments("Please, wait for me.", "Please,", "wait", "for me."),
      { ...italian, start: 0.5 },
      { ...italian, text: "An authored substitution" },
      { ...italian, words: undefined },
      { ...italian, words: italian.words.map((word, i) => i === 1 ? { ...word, start: 2.05 } : word) },
    ]) expect(waveformAlignedSpeechCaptions("media", [cue])).toEqual([cue]);
  });
});

describe("generated captions after a spoken retake", () => {
  function cue(
    id: string,
    text: string,
    times: number[],
    pauseAfter?: number
  ): TranscriptSegment {
    const words = text.split(" ").map((word, i) => ({
      text: word,
      start: times[i],
      end: times[i + 1] - (i === pauseAfter ? 0.5 : 0),
    }));
    return { id, text, start: times[0], end: times.at(-1)!, words };
  }
  const tutorial = () => [
    cue("a", "Listen to the last word, leave room", [0.4, 0.78, 1.04, 1.18, 1.5, 2.46, 2.58, 2.72], 4),
    cue("b", "for sending, drag the right handle back", [2.72, 2.98, 4, 4.12, 4.3, 4.48, 4.84, 5.18], 1),
    cue("c", "to the marker, play the cut once", [5.18, 5.4, 5.5, 6.32, 6.5, 6.72, 6.86, 7.16], 2),
    cue("d", "more.", [7.16, 7.56]),
  ];

  it("uses measured phrase breaks instead of flashing a stranded final word", () => {
    const source = tutorial();
    const before = structuredClone(source);
    const display = waveformAlignedSpeechCaptions("clip", source);
    expect(display.map(s => [s.text, s.start, s.end])).toEqual([
      ["Listen to the last word,", 0.4, 1.96],
      ["leave room for sending,", 2.46, 3.5],
      ["drag the right handle back to the marker,", 4, 5.82],
      ["play the cut once more.", 6.32, 7.56],
    ]);
    expect(display.flatMap(s => s.words)).toEqual(source.flatMap(s => s.words));
    expect(display.map(s => s.id)).toEqual(source.map(s => s.id));
    expect(source).toEqual(before);
    expect(waveformAlignedSpeechCaptions("clip", display)).toEqual(display);
  });

  it("keeps a short two-word tail with its phrase after a fused word is separated", () => {
    const source = [
      tutorial()[0],
      cue("b", "for its ending, drag the right handle", [2.72, 2.98, 3.211, 4, 4.12, 4.3, 4.48, 4.84], 2),
      cue("c", "back to the marker, play the cut", [4.84, 5.18, 5.4, 5.5, 6.32, 6.5, 6.72, 6.86], 3),
      cue("d", "once more.", [6.86, 7.16, 7.56]),
    ];
    const grouped = waveformAlignedSpeechCaptions("clip", source);
    expect(grouped.map(row => row.text)).toEqual([
      "Listen to the last word,", "leave room for its ending,",
      "drag the right handle back to the marker,", "play the cut once more.",
    ]);
    expect(grouped.flatMap(s => s.words)).toEqual(source.flatMap(s => s.words));
    const custom = source.map(s => ({ ...s, sourceClipId: "main" }));
    const edited = {
      clips: [{ id: "main", assetId: "clip", inPoint: 0, start: 0 }],
      sourceSpeech: [{ assetId: "clip", segments: source }], transcript: custom,
    } as EditProject;
    expect(projectDisplayCaptions(edited)).toBe(custom);
    source[3] = cue("d", "once more.", [6.86, 7.16, 7.87]);
    expect(waveformAlignedSpeechCaptions("clip", source)).toEqual(source);
  });

  it("does not regroup across speakers, authored edges, missing words or an unsupported break", () => {
    for (const change of [
      (row: TranscriptSegment) => { row.speaker = "B"; },
      (row: TranscriptSegment) => { row.end += 0.1; },
      (row: TranscriptSegment) => { row.words = undefined; },
      (row: TranscriptSegment) => { row.words![1].end = 3.99; },
      (row: TranscriptSegment) => { row.emphasis = true; },
    ]) {
      const source = tutorial();
      change(source[1]);
      expect(waveformAlignedSpeechCaptions("clip", source)).toEqual(source);
    }
  });

  it("uses the same breaks on reopen only if each generated row still matches its source", () => {
    const source = tutorial();
    const transcript = structuredClone(source).map(s => ({
      ...s, id: "chat-caption-main-" + s.id, sourceClipId: "main",
    }));
    transcript[0].start = transcript[0].words![0].start = 0.52;
    transcript[3].end = transcript[3].words![0].end = 7.77;
    const project = {
      clips: [{ id: "main", assetId: "video", inPoint: 0, start: 0 }],
      sourceSpeech: [{ assetId: "video", segments: source }],
      transcript,
    } as EditProject;
    const before = structuredClone(project);
    const shown = projectDisplayCaptions(project);
    expect(shown.map(r => r.text)).toEqual(
      waveformAlignedSpeechCaptions("video", source).map(r => r.text)
    );
    expect([shown[0].start, shown.at(-1)!.end]).toEqual([0.52, 7.77]);
    expect(project).toEqual(before);
    const shifted = structuredClone(project);
    shifted.transcript[1].words![1].end = 3.42;
    expect(projectDisplayCaptions(shifted)).toEqual(shifted.transcript);
    transcript[1].text = "for its ending, drag the right handle back";
    expect(projectDisplayCaptions(project)).toEqual(transcript);
  });

  const retake = () => [
    cue("opening", "The workshop starts", [0, 2.14, 2.52, 3.18]),
    cue(
      "mistake",
      "Friday at 4, wait, wrong day.",
      [3.18, 3.54, 3.88, 4.64, 4.98, 5.7, 6.08],
      2
    ),
    cue("reset", "Let me start again.", [6.74, 7.2, 7.36, 7.66, 8.1]),
    cue(
      "again",
      "The workshop starts Tuesday",
      [9.36, 10.88, 11.26, 11.92, 12.36]
    ),
    cue(
      "when",
      "at 10 in the morning, bring a",
      [12.36, 12.64, 12.8, 12.98, 13.08, 13.94, 14.14, 14.3],
      4
    ),
    cue("request", "notebook and a pencil.", [14.3, 14.6, 14.92, 14.98, 15.42]),
  ];

  it("uses the changed word's own clock and keeps the closing instruction together", () => {
    const source = retake();
    const before = structuredClone(source);
    const groups = waveformAlignedSpeechCaptions("video", source);
    expect(
      groups.slice(-3).map(({ text, start, end }) => [text, start, end])
    ).toEqual([
      ["The workshop starts", 9.36, 11.92],
      ["Tuesday at 10 in the morning,", 11.92, 13.44],
      ["bring a notebook and a pencil.", 13.94, 15.42],
    ]);
    expect(groups[2]).toMatchObject({ text: "wait, wrong day.", start: 4.64 });
    expect(groups.flatMap(g => g.words)).toEqual(source.flatMap(g => g.words));
    expect(groups.slice(-3).map(g => g.id)).toEqual([
      "again",
      "when",
      "request",
    ]);
    expect(source).toEqual(before);
  });

  it("does not regroup across independent timings, conflicting attribution or an ambiguous transcription", () => {
    for (const change of [
      { speaker: "speaker-2" },
      { emphasis: true },
      { sourceClipId: "another-take" },
      { start: 12.25 },
      { text: "An authored substitution" },
      { words: undefined },
    ]) {
      const source = retake();
      source[4] = { ...source[4], ...change };
      expect(waveformAlignedSpeechCaptions("video", source).slice(-3)).toEqual(
        source.slice(-3)
      );
    }
    const ordinary = retake().slice(-3);
    expect(waveformAlignedSpeechCaptions("video", ordinary)).toEqual(ordinary);
  });

  it("requires a punctuated pause with only a short sentence opening stranded", () => {
    for (const [text, pauseAfter] of [
      ["at 10 in the morning bring a", 4],
      ["at 10 in the morning, bring a", undefined],
      ["at 10 in the, morning bring a", 3],
      ["at 10 in the morning, bring a.", 4],
    ] as const) {
      const source = retake();
      source[4] = cue(
        "when",
        text,
        [12.36, 12.64, 12.8, 12.98, 13.58, 14.15, 14.24, 14.3],
        pauseAfter
      );
      expect(waveformAlignedSpeechCaptions("video", source).slice(-3)).toEqual(
        source.slice(-3)
      );
    }
  });

  it("recognizes a different corrected take and leaves an unchanged repeat alone", () => {
    const source = retake();
    for (const [i, from, to] of [
      [0, "workshop", "show"],
      [3, "workshop", "show"],
      [3, "Tuesday", "Monday"],
    ] as const) {
      source[i].text = source[i].text.replace(from, to);
      source[i].words!.find(w => w.text === from)!.text = to;
    }
    expect(
      waveformAlignedSpeechCaptions("video", source)
        .slice(-3, -1)
        .map(s => s.text)
    ).toEqual(["The show starts", "Monday at 10 in the morning,"]);
    source[3].text = source[3].text.replace("Monday", "Friday,");
    source[3].words!.at(-1)!.text = "Friday,";
    expect(waveformAlignedSpeechCaptions("video", source).slice(-3)).toEqual(
      source.slice(-3)
    );
  });

  it("projects a reopened generated transcript after a cut without overwriting authored captions", () => {
    const source = retake();
    const original = [
      ...waveformAlignedSpeechCaptions("video", source.slice(0, 3)),
      ...source.slice(3),
    ];
    const transcript = original.map((s, i) => {
      const shift = i >= 4 ? 0.95 : 0;
      return {
        ...s,
        id: "chat-caption-owner-" + s.id,
        sourceClipId: i >= 4 ? "owner-after-9.3" : "owner",
        start: s.start - shift,
        end: s.end - shift,
        words: s.words!.map(w => ({
          ...w,
          start: w.start - shift,
          end: w.end - shift,
        })),
      };
    });
    transcript[4].start = transcript[4].words[0].start = 9.79;
    transcript[6].end = transcript[6].words.at(-1)!.end = 14.66;
    const project = {
      clips: [
        { id: "owner", assetId: "video", start: 0, inPoint: 0, duration: 8.35 },
        {
          id: "owner-after-9.3",
          assetId: "video",
          start: 8.35,
          inPoint: 9.3,
          duration: 6.5,
        },
      ],
      sourceSpeech: [{ assetId: "video", segments: source }],
      transcript,
    } as EditProject;
    const before = structuredClone(project);
    const rendered = projectDisplayCaptions(project);
    expect(
      rendered
        .slice(-3)
        .map(s => [s.text, +s.start.toFixed(2), +s.end.toFixed(2)])
    ).toEqual([
      ["The workshop starts", 9.79, 10.97],
      ["Tuesday at 10 in the morning,", 10.97, 12.49],
      ["bring a notebook and a pencil.", 12.99, 14.66],
    ]);
    expect(project).toEqual(before);
    expect(
      projectDisplayCaptions({ ...project, transcript: rendered })
    ).toEqual(rendered);
    expect(projectDisplayCaptions({ ...project, sourceSpeech: [] })).toEqual(
      transcript
    );
    for (const patch of [
      { id: "manual" },
      { text: "Custom wording" },
      { start: 11.46 },
      {
        words: transcript[5].words.map(w =>
          w.text === "bring" ? { ...w, start: 13.02 } : w
        ),
      },
    ]) {
      const edited = transcript.map((s, i) =>
        i === 5 ? { ...s, ...patch } : s
      );
      expect(
        projectDisplayCaptions({ ...project, transcript: edited })
      ).toEqual(edited);
    }
  });
});
