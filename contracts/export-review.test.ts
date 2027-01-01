import { describe, expect, it } from "vitest";
import type { EditProject } from "./workspace";
import {
  EXPORT_REVIEW_VERSION,
  EXPORT_CHECK_HEADER_MAX,
  acceptsExportReview,
  exportRevision,
  matchingReview,
  packExportReview,
  type ExportReviewHeader,
  validMovieReview,
} from "./export-review";
import {
  readMovieReport,
  reviewMovieParts,
  reviewTimeline,
} from "../sites/export-review";

const movie = "a".repeat(64),
  proxy = "b".repeat(64);
const header: ExportReviewHeader = {
  version: EXPORT_REVIEW_VERSION,
  projectId: "my-project",
  revision: "d".repeat(64),
  planId: "paid-plan",
  deliveredSha256: movie,
  reviewedSha256: movie,
  mode: "direct",
  language: "it",
  consent: true,
};
const problem = {
  area: "captions",
  start: 0.2,
  end: 0.7,
  observation: "Two letters are cut off.",
  next: "Move the caption up.",
};
const evidence = {
  summary: "A clear opening and a cramped caption.",
  issues: [problem],
  unresolved: ["framing"],
};
const direct = readMovieReport(evidence, header, 5, true)!;
const fixture = {
  id: "my-project",
  platform: "instagram",
  title: "Work",
  duration: 5,
  aspectRatio: "9:16",
  playhead: 0,
  frameRate: 30,
  trackSettings: [],
  transcript: [{ start: 0.2, end: 0.7, text: "Hello." }],
  lastCommand: "Keep the speech.",
  clips: [
    {
      track: "video",
      start: 0,
      inPoint: 0,
      outPoint: 5,
      duration: 5,
      volume: 0.9,
    },
  ],
} as unknown as EditProject;

describe("included review of the exported movie", () => {
  it.each(["direct", "copy"] as const)(
    "keeps exact decoded silence separate from the presence of a track (%s)",
    mode => {
      const h = {
        ...header,
        mode,
        reviewedSha256: mode === "direct" ? movie : proxy,
        decodedSilence: true as const,
      };
      const timeline = reviewTimeline(fixture, 5, [0, 5]);
      const [context] = reviewMovieParts(
        fixture,
        h,
        5,
        true,
        "data:video/mp4;base64,AAAA",
        timeline
      );
      if (context.type !== "text") throw Error("Missing context");
      expect(JSON.parse(context.text)).toMatchObject({
        hasAudio: true,
        declaredAudio: [0, 5],
        decodedSilence: true,
      });
      for (const area of ["speech", "mix"]) {
        const impossible = {
          ...problem,
          area,
          observation: "Singing masks the speech.",
        };
        expect(
          readMovieReport(
            { ...evidence, issues: [impossible] },
            h,
            5,
            true,
            timeline
          )
        ).toBeUndefined();
        const partial = readMovieReport(
          { ...evidence, summary: "Singing.", issues: [impossible, problem] },
          h,
          5,
          true,
          timeline
        )!;
        expect(partial.issues).toEqual([problem]);
        expect(partial.summary).toBe(problem.observation);
        expect(partial.unresolved).toEqual(
          expect.arrayContaining(["speech", "mix"])
        );
        expect(validMovieReview(partial)).toBe(true);
      }
      const clean = readMovieReport(
        { ...evidence, issues: [] },
        h,
        5,
        true,
        timeline
      )!;
      expect(clean.unresolved).toContain("speech");
      expect(clean.unresolved).toContain("mix");
      const misleading = {
        ...evidence,
        summary: "Music is perfect throughout.",
      };
      for (const visual of [[], [problem]]) {
        const fresh = readMovieReport(
          { ...misleading, issues: visual },
          h,
          5,
          true,
          timeline
        )!;
        expect(fresh.summary).not.toContain("Music");
        expect(fresh.issues).toEqual(visual);
        expect(validMovieReview(fresh)).toBe(true);
      }
    }
  );

  it("retains sound evidence for a track without a zero-peak measurement", () => {
    const timeline = reviewTimeline(fixture, 5, [0, 5]);
    const [context] = reviewMovieParts(
      fixture,
      header,
      5,
      true,
      "data:video/mp4;base64,AAAA",
      timeline
    );
    if (context.type !== "text") throw Error("Missing context");
    expect(JSON.parse(context.text)).not.toHaveProperty("decodedSilence");
    expect(
      readMovieReport(
        { ...evidence, issues: [{ ...problem, area: "mix" }] },
        header,
        5,
        true,
        timeline
      )?.issues[0]?.area
    ).toBe("mix");
  });

  it("binds a direct check and a full-length proxy to the correct bytes", () => {
    expect(acceptsExportReview(direct, header)).toBe(true);
    const copy = { ...header, mode: "copy" as const, reviewedSha256: proxy };
    const review = readMovieReport(evidence, copy, 5, true)!;
    expect(acceptsExportReview(review, copy)).toBe(true);
    expect(acceptsExportReview(review, header)).toBe(false);
    expect(acceptsExportReview({ ...review, unresolved: [] }, copy)).toBe(
      false
    );
    expect(
      acceptsExportReview({ ...direct, reviewedSha256: proxy }, header)
    ).toBe(false);
    expect(acceptsExportReview({ ...direct, mode: "copy" }, header)).toBe(
      false
    );
    expect(matchingReview({ eligible: false }, movie)).toBeUndefined();
    const offer = {
      eligible: true as const,
      planId: header.planId,
      credits: 0 as const,
      previous: [review],
    };
    expect(matchingReview(offer, movie)).toBe(review);
    expect(matchingReview(offer, proxy)).toBeUndefined();
  });

  it("refuses false sound evidence on a video-only export and discloses unsupported checks", () => {
    expect(readMovieReport(evidence, header, 5, false)?.unresolved).toEqual([
      "framing",
      "speech",
      "mix",
    ]);
    for (const area of ["speech", "mix"])
      expect(
        readMovieReport(
          { ...evidence, issues: [{ ...problem, area }] },
          header,
          5,
          false
        )
      ).toBeUndefined();
  });

  it("rejects malformed, unlocated or nonfinite observations from the model and storage", () => {
    for (const delta of [
      { start: -0.1 },
      { start: 0.7 },
      { start: NaN },
      { end: Infinity },
      { end: 5.0001 },
      { area: "stars" },
      { next: " " },
      { observation: "" },
    ]) {
      const issues = [{ ...problem, ...delta }];
      expect(
        readMovieReport({ ...evidence, issues }, header, 5, true)
      ).toBeUndefined();
      expect(validMovieReview({ ...direct, issues })).toBe(false);
    }
    for (const duration of [NaN, Infinity, -5, 0])
      expect(readMovieReport(evidence, header, duration, true)).toBeUndefined();
    for (const patch of [
      { sampled: false },
      { issues: Array(13).fill(problem) },
      { issues: null },
      { summary: "" },
      { version: "other" },
      { deliveredSha256: "invalid" },
      { unresolved: ["everything"] },
    ])
      expect(validMovieReview({ ...direct, ...patch })).toBe(false);
  });

  it("compares the rendered story rather than a title, history, playhead or property order", () => {
    const original = exportRevision(fixture);
    const reordered = Object.fromEntries(Object.entries(fixture).reverse());
    expect(
      exportRevision({
        ...fixture,
        ...reordered,
        playhead: 1,
        title: "New",
        revisionIndex: 3,
      })
    ).toBe(original);
    for (const patch of [
      { platform: "tiktok" },
      { frameRate: 24 },
      { duration: 4.99 },
      { lastCommand: "Leave it untouched" },
      { referenceStyleBrief: "Use the reference timing." },
      { analyzerOptimization: { brief: "End later." } },
      { captionStyle: "word-pop" },
      { clips: [{ ...fixture.clips[0], volume: 1 }] },
      { transcript: [] },
    ])
      expect(exportRevision({ ...fixture, ...patch } as EditProject)).not.toBe(
        original
      );
  });

  it("keeps the first and last instructions and captions without exposing unrelated private text", () => {
    const notes = {
      ...fixture,
      editorChat: { messages: ["private history"] },
      lastCommand:
        "Keep the start. " + "x".repeat(4000) + " Preserve the final word.",
      editStyleTemplate: {
        name: "private donor",
        profile: { traits: { pacing: "measured" } },
        examples: [{ feedbackNotes: "private" }],
      },
      transcript: Array.from({ length: 82 }, (_, i) => ({
        start: i / 20,
        end: (i + 1) / 20,
        text: "cue " + i,
      })),
    } as unknown as EditProject;
    const [context, part] = reviewMovieParts(
      notes,
      header,
      notes.duration,
      true,
      "data:video/mp4;base64,AAAA"
    );
    if (context.type !== "text") throw Error("Missing movie notes");
    expect(context.text).not.toContain("private");
    const envelope = JSON.parse(context.text);
    expect(envelope.selectedStyle.traits.pacing).toBe("measured");
    expect(envelope.intendedCaptions).toHaveLength(82);
    expect(envelope.intendedCaptions[0][2]).toBe("cue 0");
    expect(envelope.intendedCaptions.at(-1)[2]).toBe("cue 81");
    expect(envelope.brief).toContain("Keep the start.");
    expect(envelope.brief).toContain("Preserve the final word.");
    expect(envelope.brief).toContain("[…]");
    expect(part.type).toBe("video_url");
  });

  it("only sends visible caption intent inside both the current cut and the delivered running time", () => {
    const project = {
      ...fixture,
      transcript: [
        { start: -3, end: -1, text: "private earlier take" },
        { start: -1, end: 0.4, text: "First" },
        { start: 0.5, end: 0.5, text: "private zero" },
        { start: 1.2, end: 2, text: "   " },
        { start: 3, end: 4, text: "Answer " + "🎬".repeat(145) },
        { start: 4, end: 8, text: "Last" },
        { start: 5, end: 7, text: "private next take" },
      ],
    } as EditProject;
    for (const duration of [4.96, 5.04]) {
      const timeline = reviewTimeline(project, duration, [0, duration]);
      const [part] = reviewMovieParts(
        project,
        header,
        duration,
        true,
        "data:video/mp4;base64,AAAA",
        timeline
      );
      if (part.type !== "text") throw Error("No intent");
      expect(part.text).not.toContain("private");
      expect(JSON.parse(part.text)).toMatchObject({
        captionCount: 3,
        intendedCaptions: [
          [0, 0.4, "First"],
          [3, 4, project.transcript[4].text],
          [4, Math.min(5, duration), "Last"],
        ],
      });
    }
  });

  it("discloses missing caption context on long edits and preserves timed checks across storage and playback", () => {
    const project = {
      ...fixture,
      duration: 1800,
      transcript: Array.from({ length: 1800 }, (_, i) => ({
        id: "private" + i,
        start: i,
        end: i + 0.9,
        text: "Reel " + i + " – 影片製作 📽️ ".repeat(6),
      })),
    } as EditProject;
    const timeline = reviewTimeline(project, 1800, [0, 1800]);
    const packet = notes(project);
    expect(
      new TextEncoder().encode(JSON.stringify(packet.intendedCaptions)).length
    ).toBeLessThanOrEqual(16384);
    const listed = new Set(
      packet.intendedCaptions.map((item: [number, number, string]) => item[0])
    );
    expect(listed.has(0)).toBe(true);
    expect(listed.has(1799)).toBe(true);
    expect(listed.size).toBeLessThan(1800);
    const checked = readMovieReport(evidence, header, 1800, true, timeline)!;
    expect(checked.unresolved).toContain("captions");
    expect(checked.manualCaptionChecks).toEqual(packet.manualCaptionChecks);
    expect(checked.manualCaptionChecks!.length).toBeLessThanOrEqual(8);
    for (const row of project.transcript)
      if (!listed.has(row.start))
        expect(
          checked.manualCaptionChecks!.some(
            ([a, b]) => a <= row.start && b >= row.end
          )
        ).toBe(true);
    const recalled = JSON.parse(JSON.stringify(checked));
    expect(validMovieReview(recalled)).toBe(true);
    expect(
      matchingReview(
        {
          eligible: true,
          credits: 0,
          planId: "included",
          previous: [recalled],
        },
        movie
      )
    ).toEqual(checked);
    expect(validMovieReview({ ...checked, unresolved: ["mix"] })).toBe(false);
    for (const bad of [
      null,
      [],
      [[-1, 0]],
      [[0, 1801]],
      [[2, 1]],
      [
        [0, 3],
        [2, 5],
      ],
      [[0, NaN]],
      new Array(9).fill([0, 1]),
    ])
      expect(validMovieReview({ ...checked, manualCaptionChecks: bad })).toBe(
        false
      );
  });

  it("never flattens an omission into a completed check or a supported sound summary", () => {
    const large = {
      ...fixture,
      transcript: [
        {
          id: "long",
          start: 1,
          end: 3,
          text: "first " + "😀".repeat(5500) + " final",
        },
      ],
    } as EditProject;
    const packet = notes(large);
    expect(packet.manualCaptionChecks).toEqual([[1, 3]]);
    expect(packet.intendedCaptions[0][2]).toMatch(/^first .*\[…\].* final$/u);
    const claim = "The music works.";
    for (const audio of [false, true]) {
      const silent = reviewTimeline(large, 5, null);
      const review = readMovieReport(
        { ...evidence, summary: claim, issues: [] },
        header,
        5,
        audio,
        silent
      )!;
      expect(review.summary).not.toBe(claim);
      expect(review.unresolved).toEqual(
        expect.arrayContaining(["speech", "mix", "captions"])
      );
      expect(validMovieReview(review)).toBe(true);
    }
    const unsupported = "I compared every cue and all captions match.";
    const incomplete = readMovieReport(
      { ...evidence, summary: unsupported, issues: [] },
      header,
      5,
      true,
      reviewTimeline(large, 5, [0, 5])
    )!;
    expect(incomplete.summary).not.toBe(unsupported);
    expect(incomplete.unresolved).toContain("captions");
    expect(validMovieReview(incomplete)).toBe(true);
    const audible = reviewTimeline(fixture, 5, [0, 5]);
    expect(
      readMovieReport({ ...evidence, summary: claim }, header, 5, true, audible)
        ?.summary
    ).toBe(claim);
  });

  function notes(p: EditProject) {
    const [context] = reviewMovieParts(
      p,
      header,
      p.duration,
      true,
      "data:video/mp4;base64,AAAA"
    );
    if (context.type !== "text") throw Error("Missing export notes");
    return JSON.parse(context.text);
  }

  it("uses the current mix after a local mute, retaining the original brief and hiding unrelated history", () => {
    const earlier = { ...fixture, clips: [{ ...fixture.clips[0], volume: 1 }] };
    const gainKeys = [
      { at: 2.249998, gain: 1 },
      { at: 2.249999, gain: 0 },
      { at: 3.749998, gain: 0 },
      { at: 3.749999, gain: 1 },
    ];
    const changed = {
      ...earlier,
      clips: [{ ...earlier.clips[0], audioMix: { pan: 0, gainKeys } }],
      editorChat: { messages: ["private history"] },
    } as unknown as EditProject;
    const before = notes(earlier),
      after = notes(changed);
    expect(exportRevision(earlier)).not.toBe(exportRevision(changed));
    expect(before.brief).toEqual(after.brief);
    expect(before.placements[0].mix).toEqual({ gain: 1 });
    expect(after.placements[0].mix).toEqual({
      gainCurve: [
        [0, 1],
        [2.249998, 1],
        [2.249999, 0],
        [3.749998, 0],
        [3.749999, 1],
        [5, 1],
      ],
    });
    expect(after.manualMixChecks).toEqual([]);
    expect(JSON.stringify(after)).not.toContain("private");
  });

  it("projects only retained source gains onto the movie clock through trims, speed, track gain and fades", () => {
    const c = {
      ...fixture.clips[0],
      id: "private id",
      start: 1,
      duration: 3,
      inPoint: 10,
      outPoint: 16,
      speed: 2,
      volume: 80,
      lane: 2,
      fadeIn: 0.25,
      fadeOut: 0.5,
      hidden: true,
      audioMix: {
        pan: -0.1,
        gainKeys: [
          { at: 8, gain: 1 },
          { at: 12, gain: 0 },
          { at: 14, gain: 0.5 },
          { at: 18, gain: 1.5 },
        ],
      },
    };
    const p = {
      ...fixture,
      clips: [c],
      trackSettings: [
        { kind: "video" as const, number: 2, name: "private name", gain: 0.5 },
      ],
    };
    const report = notes(p);
    expect(report.placements).toEqual([
      {
        track: "video",
        lane: 2,
        from: 1,
        to: 4,
        speed: 2,
        hidden: true,
        mix: {
          gainCurve: [
            [1, 0.2],
            [2, 0],
            [3, 0.2],
            [4, 0.4],
          ],
          pan: -0.1,
          fadeInUntil: 1.25,
          fadeOut: [3.5, 4],
        },
      },
    ]);
    expect(JSON.stringify(report)).not.toContain("private");
    expect(notes({ ...p, duration: 2.5 }).placements[0].mix.gainCurve).toEqual([
      [1, 0.2],
      [2, 0],
      [2.5, 0.1],
    ]);
    expect(
      notes({ ...p, clips: [{ ...c, inPoint: 20, outPoint: 26 }] })
        .placements[0].mix.gain
    ).toBe(0.6);
  });

  it("keeps overlapping sound independent of picture, occupied solo lanes, clip mutes and zero gain", () => {
    const video = fixture.clips[0];
    const audio = { ...video, track: "audio" as const, volume: 0.8 };
    const p = {
      ...fixture,
      clips: [
        video,
        { ...audio, hidden: true },
        { ...audio, muted: true },
        { ...audio, lane: 2 },
      ],
      trackSettings: [
        { kind: "audio" as const, number: 1, soloSound: true },
        { kind: "audio" as const, number: 2, soloSound: true, gain: 0 },
      ],
    };
    expect(notes(p).placements.map((c: { mix?: unknown }) => c.mix)).toEqual([
      { muted: true },
      { gain: 0.8 },
      { muted: true },
      { gain: 0 },
    ]);
    expect(
      notes({
        ...p,
        trackSettings: [{ kind: "audio", number: 3, soloSound: true }],
      }).placements[0].mix
    ).toEqual({ gain: 0.9 });
    expect(
      notes({
        ...p,
        trackSettings: [{ kind: "audio", number: 1, soloPicture: true }],
      }).placements[0].mix
    ).toEqual({ gain: 0.9 });
  });

  it("marks omitted windows instead of interpolating across discarded points or placements", () => {
    const gainKeys = Array.from({ length: 64 }, (_, i) => ({
      at: (i + 1) / 65,
      gain: i % 2,
    }));
    const clips = Array.from({ length: 6 }, (_, i) => ({
      ...fixture.clips[0],
      duration: 1,
      outPoint: 1,
      start: i,
      audioMix: { pan: 0, gainKeys },
    }));
    const dense = notes({ ...fixture, duration: 6, clips });
    expect(dense.placements[0].mix.gainCurve).toHaveLength(66);
    expect(dense.placements[2].mix).toBe("unknown");
    expect(dense.manualMixChecks).toEqual([[2, 6]]);
    const sparse = notes({
      ...fixture,
      duration: 201,
      clips: Array.from({ length: 201 }, (_, i) => ({
        ...fixture.clips[0],
        duration: 1,
        start: i,
        outPoint: 1,
      })),
    });
    expect(sparse.placements).toHaveLength(100);
    expect(sparse.manualMixChecks.length).toBeLessThanOrEqual(8);
    for (let i = 0; i < 201; i++)
      expect(
        sparse.placements.some((c: { from: number }) => c.from === i) ||
          sparse.manualMixChecks.some(
            ([a, b]: number[]) => a <= i && i + 1 <= b
          )
      ).toBe(true);
  });

  it("checks uncovered soundtrack windows without calling intentional delayed or zeroed layers missing", () => {
    const active = fixture.clips[0],
      muted = { ...active, muted: true };
    const window: [number, number] = [2, 4];
    expect(reviewTimeline(fixture, 5, window).manualMixChecks).toEqual([
      [0, 2],
      [4, 5],
    ]);
    expect(reviewTimeline(fixture, 5, null).manualMixChecks).toEqual([[0, 5]]);
    expect(reviewTimeline(fixture, 5, [0.001, 4.999]).manualMixChecks).toEqual(
      []
    );
    const late = { ...active, track: "audio" as const, start: 2, duration: 2 };
    const p = { ...fixture, clips: [muted, late] };
    expect(reviewTimeline(p, 5, window).manualMixChecks).toEqual([]);
    expect(
      reviewTimeline({ ...p, clips: [active, late] }, 5, window).manualMixChecks
    ).toEqual([
      [0, 2],
      [4, 5],
    ]);
    expect(
      reviewTimeline(
        {
          ...p,
          clips: [active, late],
          trackSettings: [{ kind: "audio", number: 1, soloSound: true }],
        },
        5,
        window
      ).manualMixChecks
    ).toEqual([]);
    const gainKeys = [
      { at: 2, gain: 0 },
      { at: 2.1, gain: 1 },
      { at: 3.9, gain: 1 },
      { at: 4, gain: 0 },
    ];
    const gated = {
      ...fixture,
      clips: [{ ...active, audioMix: { pan: 0, gainKeys } }],
    };
    expect(reviewTimeline(gated, 5, window).manualMixChecks).toEqual([]);
    expect(reviewTimeline(gated, 5, [2.5, 4]).manualMixChecks).toEqual([
      [2, 2.5],
    ]);
    expect(
      reviewTimeline({ ...gated, clips: [muted] }, 5, null).manualMixChecks
    ).toEqual([]);
  });

  it("holds unsupported hearing while preserving separately located picture findings and playable windows", () => {
    const audio = {
      ...problem,
      area: "mix",
      observation: "A voice is audible.",
    };
    for (const bounds of [[0, 0.1], [0.5, 5], [1, 5], null] as const) {
      const timeline = reviewTimeline(fixture, 5, bounds ? [...bounds] : null);
      expect(
        readMovieReport(
          { ...evidence, issues: [audio] },
          header,
          5,
          true,
          timeline
        )
      ).toBeUndefined();
      const mixed = readMovieReport(
        { ...evidence, summary: audio.observation, issues: [problem, audio] },
        header,
        5,
        true,
        timeline
      )!;
      expect(mixed.issues).toEqual([problem]);
      expect(mixed.summary).not.toContain("voice");
      expect(mixed.unresolved).toEqual(["framing", "speech", "mix"]);
      expect(mixed.manualMixChecks).toEqual(timeline.manualMixChecks);
      expect(acceptsExportReview(mixed, header)).toBe(true);
    }
    const partial = reviewTimeline(fixture, 5, [0, 1.5]);
    expect(
      readMovieReport(
        { ...evidence, issues: [audio] },
        header,
        5,
        true,
        partial
      )
    ).toMatchObject({
      issues: [audio],
      manualMixChecks: [[1.5, 5]],
      unresolved: ["framing", "speech", "mix"],
    });
    const full = reviewTimeline(fixture, 5, [0, 5]);
    expect(readMovieReport(evidence, header, 5, true, full)).toEqual(direct);
  });

  it("validates optional listening windows on reopening, including a dense timeline with omitted gain evidence", () => {
    const clips = Array.from({ length: 101 }, (_, i) => ({
      ...fixture.clips[0],
      start: i,
      duration: 1,
    }));
    const timeline = reviewTimeline(
      { ...fixture, clips, duration: 101 },
      101,
      [0, 101]
    );
    const report = readMovieReport(evidence, header, 101, true, timeline)!;
    expect(report.unresolved).toEqual(["framing", "mix"]);
    expect(report.manualMixChecks).toEqual(timeline.manualMixChecks);
    expect(validMovieReview(report)).toBe(true);
    expect(validMovieReview({ ...report, unresolved: [] })).toBe(false);
    for (const manualMixChecks of [
      null,
      [],
      [null],
      [[0]],
      [[1, 2, 3]],
      [
        [1, 2],
        [0, 1],
      ],
      [[1, 1]],
      [[1, 102]],
      [[-1, 2]],
      [[0, NaN]],
      [
        [0, 1],
        [0.9, 1.5],
      ],
      Array.from({ length: 9 }, (_, i) => [i * 2, i * 2 + 1]),
    ])
      expect(validMovieReview({ ...report, manualMixChecks })).toBe(false);
  });

  it("encodes a bounded UTF-8 header and exact original bytes without putting a movie in JSON", async () => {
    const bytes = Uint8Array.of(0, 255, 1, 254);
    const body = packExportReview(
      { ...header, projectId: "A 📷" },
      new Blob([bytes])
    );
    const all = await body.arrayBuffer();
    const n = new DataView(all).getUint32(0);
    expect(
      JSON.parse(new TextDecoder().decode(new Uint8Array(all, 4, n))).projectId
    ).toBe("A 📷");
    expect(new Uint8Array(all, 4 + n)).toEqual(bytes);
    expect(() =>
      packExportReview(
        { ...header, projectId: "📷".repeat(EXPORT_CHECK_HEADER_MAX / 2) },
        body
      )
    ).toThrow();
  });
});
