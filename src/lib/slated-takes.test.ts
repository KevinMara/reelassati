import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { SourceReview } from "@contracts/source-review";
import type { Asset, EditProject, TranscriptSegment } from "@contracts/workspace";
import { createAutonomousPreparationCache, prepareAutonomousSources } from "./autonomous-preparation";
import { placeLibraryAsset } from "./library-insertion";
import type { TakeComparison } from "./repeated-picture";
import * as picture from "./slated-picture";
import * as speech from "./repeated-speech";
import { numberedTakeCandidate } from "./slated-takes";
import { prepareVerifiedRepeat, verifiedTakeAuditBase } from "./verified-repeat";
import { auditAutomatedEdit } from "@contracts/automated-edit-audit";

const duration = 15.52;
function line(id: string, text: string, ...times: number[]): TranscriptSegment {
  return { id, text, start: times[0], end: times[times.length - 1],
    words: text.split(" ").map((word, i) => ({ text: word, start: times[i], end: times[i+1] })) };
}

// The local browser replay's clocks, with a different bilingual question.
// The ASR groups begin before some slates and disagree with the caption edges.
function fixture() {
  const spoken = "non dalla porta due";
  const segments = [
    line("question", "Which door opens first?", .56, .86, 1.32, 1.8, 2.8),
    line("first", spoken, 4.98, 5.26, 5.44, 5.84, 6.24),
    line("second", spoken, 6.24, 7.22, 7.42, 7.84, 8.44),
    line("third", spoken, 8.44, 9.22, 9.42, 9.84, 10.42),
    line("answer", "apre la porta sette", 10.42, 11.42, 11.58, 12.06, 12.38),
  ];
  const region = (id: string, start: number, end: number, y: number) => ({
    id, start, end, kind: "text" as const, confidence: .9,
    rect: { x: .04, y, width: .28, height: .07 },
  });
  const label = (regionId: string, start: number, end: number, text: string) =>
    ({ id: regionId + start, regionId, start, end, text, confidence: .95 });
  const plate = region("slate", 4.52, 13.6, 0), subtitles = region("caption", 5, 12.6, .86);
  const title = label("heading", 0, duration, "DOOR NUMBER");
  const slates = [4.52, 6.56, 8.56].map((t, i) => label("slate", t, [6.56,8.56,13.6][i], "TAKE 0" + (i + 1)));
  const captions = [5,7,9].map(t => label("caption", t, t + 1.56, "Non dalla porta due."));
  const review: SourceReview = {
    assetId: "source", reviewedAt: "2026-01-02", summary: "", moments: [],
    audio: "present", audioNote: "Dialogue.", captions: "present", captionNote: "Burned-in subtitles.",
    observations: [0,3.04,4.52,6.56,8.56,10.56].map((start, i, all) => ({
      start, end: all[i+1] ?? duration, confidence: .9,
      visualEvidence: "Subtitled door display.", audioEvidence: "Spoken dialogue.",
    })),
    visualProtection: {
      version: 1, sourceDuration: duration, coverage: "complete", reviewedRanges: [{ start: 0, end: duration }],
      regions: [plate, subtitles, region("heading", 0, duration, .12), region("question", .5, 3.04, .86),
        { ...region("proof", 10.56, 13.6, .5), kind: "demonstration" }],
      observedText: [title, label("question", .5, 3.04, segments[0].text), ...slates, ...captions,
        label("caption", 11, 12.6, "Apre la porta sette.")],
    },
  };
  const vision = review.visualProtection!;
  const candidate = () => numberedTakeCandidate(segments, review);
  return { review, vision, plate, subtitles, title, slates, captions, segments, candidate };
}

function stage() {
  const evidence = fixture();
  const blob = new Blob(["mp4"]);
  const asset = { id: "source", status: "ready", kind: "video", name: "test.mp4",
    duration, size: blob.size, contentType: "video/mp4" } as Asset;
  const original = { duration, platform: "instagram", playhead: 0,
    transcript: [], proposedChanges: [], clips: [] } as unknown as EditProject;
  original.clips = [placeLibraryAsset(original, asset, "video")];
  const prepared = { ...structuredClone(original), sourceReviews: [evidence.review],
    sourceSpeech: [{ assetId: asset.id, segments: evidence.segments, provenance: {
      operation: "transcription", recordId: "recording", model: LOCAL_SPEECH_MODEL.id,
      origin: "ai-assisted", provider: "Local browser", marking: { status: "verified" },
    } }] } as EditProject;
  const options = { automaticDuration: true, direction: "", reference: false,
    selectedCaptions: false, onNumberedTakes: vi.fn() };
  const io = {
    source: vi.fn(async () => blob),
    decode: vi.fn(async () => ({} as AudioBuffer)),
    still: vi.fn(async (_: Asset, range: readonly [number, number], _s: AbortSignal, _b: Blob, compare?: TakeComparison) =>
      !!compare && compare(new Uint8Array(), 0, 0, Float64Array.from(range))),
  };
  const run = (project = prepared) =>
    prepareVerifiedRepeat(original, project, [asset], options, new AbortController().signal, io);
  return { ...evidence, asset, original, prepared, options, io, run };
}

afterEach(() => vi.restoreAllMocks());

describe("numbered take evidence", () => {
  it("uses the preceding subtitle to protect the lead and keeps source time separate from picture time", () => {
    const { candidate, plate, segments } = fixture();
    const result = candidate()!;
    expect(result.approximate).toEqual([4.52, 6.56, 8.56]);
    expect(result.lead).toBeCloseTo(3.34);
    expect(result.end).toBeCloseTo(10.98);
    expect(result.rect).toEqual(plate.rect);
    expect(result.rows).toEqual(segments.slice(1, 4));
  });

  type Change = (f: ReturnType<typeof fixture>) => void;
  const holds: [string, Change][] = [
    ["duplicate number", f => { f.slates[1].text = "TAKE 01"; }],
    ["reordered number", f => { f.slates[0].text = "TAKE 03"; f.slates[2].text = "TAKE 01"; }],
    ["qualified number", f => { f.slates[1].text += " FINAL"; }],
    ["conflicting prefix", f => { f.slates[1].text = "CIAK 02"; }],
    ["fourth slate", f => { f.title.text = "TAKE 04"; }],
    ["different slate region", f => { f.slates[1].regionId = "heading"; }],
    ["unseen interval", f => { f.vision.coverage = "partial"; }],
    ["short review", f => { f.vision.reviewedRanges[0].end = 9; }],
    ["missing observations", f => { f.review.observations = []; }],
    ["no readable text", f => { f.vision.observedText = []; }],
    ["unknown captions", f => { f.review.captions = "unknown"; }],
    ["protected demonstration", f => { f.vision.regions.at(-1)!.start = 6; }],
    ["unique caption", f => { f.captions[1].text = "Non dalla porta tre."; }],
    ["weak slate", f => { f.slates[2].confidence = .84; }],
    ["weak slate box", f => { f.plate.confidence = .84; }],
    ["weak caption", f => { f.captions[1].confidence = .79; }],
    ["weak caption box", f => { f.subtitles.confidence = .1; }],
    ["missing caption box", f => { f.vision.regions.splice(1, 1); }],
    ["expired caption box", f => { f.subtitles.end = 8.56; }],
    ["caption on another surface", f => { f.captions[2].regionId = "heading"; }],
    ["nonfinite slate confidence", f => { f.slates[0].confidence = NaN; }],
    ["nonfinite caption confidence", f => { f.captions[1].confidence = Infinity; }],
    ["nonfinite region confidence", f => { f.plate.confidence = NaN; }],
    ["nonfinite caption time", f => { f.captions[1].end = NaN; }],
    ["nonfinite slate boundary", f => { f.slates[0].end = NaN; }],
    ["nonfinite word time", f => { f.segments[2].words![0].end = Infinity; }],
    ["speech beyond this recording", f => { f.segments[4].end = duration + 2; }],
    ["signed words disagree", f => { f.segments[1].words![3].text = "quattro"; }],
    ["different speaker", f => { f.segments[1].speaker = "other"; }],
    ["deliberate emphasis", f => { f.segments[3].emphasis = true; }],
    ["missing correction", f => { f.segments.pop(); }],
  ];
  it.each(holds)("declines %s", (_, change) => {
    const f = fixture();
    change(f);
    expect(f.candidate()).toBeUndefined();
  });
});

describe("preparing a numbered source before planning", () => {
  it("keeps the original speech and correction and reports one verified edit after both media checks", async () => {
    const { original, asset, review, prepared, io, options, run } = stage();
    const { working } = await prepareAutonomousSources({
      project: original, sources: [asset], captions: true, speechTiming: true,
      context: "local", cache: createAutonomousPreparationCache(), checkpoint: vi.fn(),
      review: async () => ({ summary: "", review, insights: review.observations, retention: [] }) as never,
      transcribe: async () => ({ ...prepared.sourceSpeech![0], transcript: "" }),
    });
    expect(working.transcript).toEqual([]);
    const state = structuredClone(working);
    vi.spyOn(picture, "findTakeFrames").mockReturnValue({ starts: [4.72, 6.72, 8.72], cutStart: 3.36 });
    const audio = vi.spyOn(speech, "matchesTakeAudio").mockReturnValue(true);
    const out = await run(working);
    expect(working).toEqual(state);
    expect(io.still).toHaveBeenCalledOnce();
    expect(audio).toHaveBeenCalledWith(expect.anything(), duration, [4.72, 6.72, 8.72], 3.36);
    expect(options.onNumberedTakes).toHaveBeenCalledOnce();
    expect(out.duration).toBeCloseTo(10.16);
    expect(out.clips.map(c => [c.inPoint, c.outPoint])).toEqual([[0, 3.36], [8.72, duration]]);
    expect(out.sourceSpeech).toEqual(state.sourceSpeech);
    const auditBase = verifiedTakeAuditBase(original, out);
    expect(auditAutomatedEdit(original, out, [asset])).toEqual([expect.stringContaining("spoken word")]);
    expect(auditAutomatedEdit(auditBase, out, [asset])).toEqual([]);
    for (const [side, point] of [["inPoint",9.1],["outPoint",11.3]] as const) {
      const later = structuredClone(out);
      later.clips[1][side] = point;
      later.clips[1].duration = later.clips[1].outPoint - later.clips[1].inPoint;
      expect(auditAutomatedEdit(auditBase, later, [asset])).toContainEqual(expect.stringContaining("spoken word"));
    }
    expect(await run(out)).toBe(out);
    expect(options.onNumberedTakes).toHaveBeenCalledOnce();
  });

  it("requires both checks and a cut that preserves the first retained word", async () => {
    const { prepared, options, run } = stage();
    const frames = vi.spyOn(picture, "findTakeFrames").mockReturnValue(undefined);
    const sound = vi.spyOn(speech, "matchesTakeAudio").mockReturnValue(false);
    expect(await run()).toBe(prepared);
    frames.mockReturnValue({ starts: [5.24, 7.24, 9.24], cutStart: 3.36 });
    expect(await run()).toBe(prepared);
    expect(sound).not.toHaveBeenCalled();
    frames.mockReturnValue({ starts: [4.72, 6.72, 8.72], cutStart: 3.36 });
    expect(await run()).toBe(prepared);
    expect(sound).toHaveBeenCalledOnce();
    expect(options.onNumberedTakes).not.toHaveBeenCalled();
  });

  it("respects scope and rejects stale or ineligible evidence before reading the recording", async () => {
    const changes: ((f: ReturnType<typeof stage>) => void)[] = [
      f => { f.options.direction = "Keep all three takes"; },
      f => { f.options.direction = "Fai tu, ma mantieni le ripetizioni"; },
      f => { f.options.automaticDuration = false; },
      f => { f.options.selectedCaptions = true; },
      f => { f.options.reference = true; },
      f => { f.prepared.clips[0].hidden = true; },
      f => { f.prepared.clips[0].locked = true; },
      f => { f.prepared.transcript = f.segments; },
      f => { f.prepared.sourceSpeech![0].range = { start: 0, end: 15 }; },
      f => { f.prepared.sourceSpeech![0].provenance!.marking.status = "pending"; },
      f => { f.prepared.sourceSpeech![0].provenance!.humanReview = { status: "approved" }; },
      f => { f.prepared.sourceSpeech![0].assetId = "other"; },
      f => { f.review.assetId = "old"; },
      f => { f.vision.sourceDuration = duration + .5; },
      f => { f.review.audio = "absent"; },
    ];
    for (const change of changes) {
      const f = stage();
      change(f);
      expect(await f.run()).toBe(f.prepared);
      expect(f.io.source).not.toHaveBeenCalled();
      expect(f.options.onNumberedTakes).not.toHaveBeenCalled();
    }
  });

  it.each(["Say it three times", "Ascolta tre volte", "Repeat after me"])("keeps a visible instruction — %s", async text => {
    const { run, title, prepared, io } = stage();
    title.text = text;
    expect(await run()).toBe(prepared);
    expect(io.still).not.toHaveBeenCalled();
  });

  it("holds an intentionally emphasized delivery identified in an overlapping observation", async () => {
    const { review, run, prepared, io } = stage();
    review.observations![2].audioEvidence = "The line is repeated for emphasis.";
    expect(await run()).toBe(prepared);
    expect(io.still).not.toHaveBeenCalled();
  });
});
