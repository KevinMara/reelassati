import { describe, expect, it } from "vitest";
import {
  buildAnalyzerOptimization,
  buildStorySections,
  eligibleAnalyzerOptimization,
  parseAudienceResponse,
  responseForInterval,
  normalizeAudienceResponse,
  normalizeSavedAnalyzerReports,
  checkpointAnalyzerReport,
  attachAnalyzerSourceEvidence,
  attachReportAudience,
  measureAnalyzerSourceAudio,
  requiresAnalysisQuoteReview,
  type SavedAnalyzerReport,
} from "./analyzer-report";
import { findAnalyzerSourceSpeech, sourceRecognitionStamp } from "./analyzer-speech";
import { LOCAL_SILENCE_CHECK } from "./local-speech-model";
import type { SourceSpeech } from "./source-speech";
import type { EditProject } from "./workspace";
import { normalizeVideoStructure, type VideoInsight } from "./video-analysis";

const moment: VideoInsight = {
  start: 0,
  end: 2,
  role: "setup",
  roleReason: "The scene establishes the subject.",
  label: "Context",
  attention: 70,
  clarity: 80,
  processingLoad: 30,
  stimulation: 20,
  confidence: 0.8,
  visualEvidence: "A clearly labeled tool is shown.",
  audioEvidence: "Audio was not verified.",
  strength: "The tool stays visible.",
  improvement: "Hold the tool label for two seconds.",
  rationale: "Reading time supports comprehension.",
};
const metadata = {
  assetId: "exact-source",
  duration: 6,
  source: "YouTube Analytics",
  period: "2026-10-01–2026-10-07, organic",
  sampleSize: 1000,
};
const csv = "time_seconds,retention_percent\n0,100\n2,110\n4,70\n6,60";
describe("measured analysis credit quote", () => {
  it("preserves settled report credit counts and leaves old or invalid totals unknown", () => {
    const report: SavedAnalyzerReport = {
      assetId: metadata.assetId,
      duration: metadata.duration,
      platform: "youtube",
      createdAt: "2026-10-23",
      result: {
        schemaVersion: "video-analysis-v2",
        summary: "Saved",
        hook: { score: 70, note: "Opening" },
        pacing: { score: 70, note: "Pacing" },
        insights: [{ ...moment, end: metadata.duration }],
        retention: [],
        changes: [],
        provenance: {} as never,
      },
    };
    const totals = [10, 0, undefined, -1, 1.5, "10"];
    expect(
      normalizeSavedAnalyzerReports(
        totals.map(creditsUsed => ({ ...report, creditsUsed }))
      ).map(saved => saved.creditsUsed)
    ).toEqual([10, 0, undefined, undefined, undefined, undefined]);
  });
  it.each([
    [59.9, 60.1],
    [60.1, 59.9],
    [119.9, 120.1],
  ])(
    "requires a new quote when measurement crosses a billing boundary (%s → %s)",
    (before, after) => {
      expect(
        requiresAnalysisQuoteReview(
          { id: "source", duration: before },
          { id: "source", duration: after }
        )
      ).toBe(true);
    }
  );
  it("does not reprompt for precision changes within an accepted price", () => {
    expect(
      requiresAnalysisQuoteReview(
        { id: "source", duration: 28.35 },
        { id: "source", duration: 28.350708 }
      )
    ).toBe(false);
    expect(
      requiresAnalysisQuoteReview(null, { id: "source", duration: 28 })
    ).toBe(true);
    expect(
      requiresAnalysisQuoteReview(
        { id: "other", duration: 28 },
        { id: "source", duration: 28 }
      )
    ).toBe(true);
  });
});
describe("audience measurements", () => {
  it("rejects oversized saved CSV expansions before replacing the existing review", () => {
    const values = Array.from(
      { length: 5000 },
      (_, index) => `${(index * 6) / 4999},99.1234567890123`
    );
    const csv = "time_seconds,retention_percent\n" + values.join("\n");
    expect(csv.length).toBeLessThan(250_000);
    const response = parseAudienceResponse(csv, metadata);
    const reports: SavedAnalyzerReport[] = [
      {
        ...metadata,
        platform: "youtube",
        createdAt: "2026-10-23",
        result: {
          schemaVersion: "video-analysis-v2",
          summary: "Saved",
          hook: { score: null, note: "None" },
          pacing: { score: 70, note: "Fixture" },
          insights: [{ ...moment, end: 6 }],
          retention: [],
          changes: [],
          provenance: {} as never,
        },
      },
    ];
    expect(
      attachReportAudience(reports, metadata.assetId, "youtube", undefined)
    ).toHaveLength(1);
    expect(() =>
      attachReportAudience(reports, metadata.assetId, "youtube", response)
    ).toThrow("too large");
    expect(reports[0].audience).toBeUndefined();
    expect(reports[0].result.summary).toBe("Saved");
  });
  it("discards malformed or source-mismatched saved measurements", () => {
    const response = parseAudienceResponse(csv, metadata);
    expect(normalizeAudienceResponse(response, metadata.assetId, 6)).toEqual(
      response
    );
    expect(normalizeAudienceResponse(response, "another", 6)).toBeUndefined();
    expect(
      normalizeAudienceResponse(
        { ...response, points: [null] },
        metadata.assetId,
        6
      )
    ).toBeUndefined();
    expect(normalizeSavedAnalyzerReports([null, {}, { result: {} }])).toEqual(
      []
    );
  });
  it("preserves measured replay values and source provenance", () => {
    const report = parseAudienceResponse(csv, metadata);
    expect(report.points[1]).toEqual({ time: 2, retention: 110 });
    expect(report).toMatchObject({ ...metadata, version: 1 });
    expect(report.importedAt).toBeTruthy();
  });
  it.each([
    "seconds,percent\n0,100\n6,80",
    "time_seconds,retention_percent\n0,100\n7,80",
    "time_seconds,retention_percent\n0,100\n0,80",
    "time_seconds,retention_percent\n2,80\n0,100",
    "time_seconds,retention_percent\n0,100\n6,-1",
    "time_seconds,retention_percent\n0,100\n6,Infinity",
    "time_seconds,retention_percent\n,100\n6,80",
    "time_seconds,retention_percent\n0,100,extra\n6,80",
  ])(
    "rejects ambiguous units, invalid clocks and malformed observations: %s",
    value => {
      expect(() => parseAudienceResponse(value, metadata)).toThrow();
    }
  );
  it("requires explicit provenance and sample size", () => {
    for (const change of [
      { source: "" },
      { period: "" },
      { sampleSize: 0 },
      { sampleSize: 0.5 },
      { duration: NaN },
    ])
      expect(() =>
        parseAudienceResponse(csv, { ...metadata, ...change })
      ).toThrow();
  });
  it("does not infer an unmeasured drop or borrow data from another source", () => {
    const report = parseAudienceResponse(csv, metadata);
    expect(responseForInterval(report, "other-source", 0, 2)).toBeNull();
    expect(responseForInterval(report, metadata.assetId, 0.1, 1.9)).toBeNull();
    expect(responseForInterval(report, metadata.assetId, 1, 3)).toMatchObject({
      first: 110,
      last: 110,
      delta: null,
    });
    expect(responseForInterval(report, metadata.assetId, 2, 4)).toMatchObject({
      delta: -40,
    });
  });
});
describe("source-clock story sections and optimization", () => {
  const rows = [
    moment,
    { ...moment, start: 2, end: 4 },
    { ...moment, role: "demonstration" as const, start: 4, end: 6 },
  ];
  const input = {
    ...metadata,
    sourceName: "Tool demo.mp4",
    platform: "youtube",
    summary: "A demonstration",
    insights: rows,
    recommendations: [],
  };
  const localSpeech: SourceSpeech = {
    assetId: metadata.assetId,
    segments: [
      {
        id: "s1",
        text: "Hello",
        start: 0.4,
        end: 0.81,
        words: [{ text: "Hello", start: 0.4, end: 0.81 }],
      },
    ],
    provenance: {
      recordId: "local-evidence",
      operation: "transcription",
      provider: "Local browser",
      model: "onnx-community/whisper-base_timestamped",
    } as SourceSpeech["provenance"],
  };
  const savedReview: SavedAnalyzerReport = {
    assetId: input.assetId,
    duration: input.duration,
    platform: input.platform,
    createdAt: "2026-12-12T10:00:00Z",
    creditsUsed: 10,
    result: {
      schemaVersion: "video-analysis-v2",
      summary: input.summary,
      insights: rows,
      hook: { score: 70, note: "Opening" },
      pacing: { score: 70, note: "Pacing" },
      retention: [],
      changes: [],
      provenance: { recordId: "review-a" } as never,
    },
  };
  const measured = measureAnalyzerSourceAudio(
    input.assetId,
    5.98,
    new Float32Array(60).fill(0.88)
  );
  it("keeps the imported series through a new review, reload and Optimize", () => {
    const audience = parseAudienceResponse(csv, metadata);
    const imported = attachReportAudience(
      [savedReview],
      input.assetId,
      input.platform,
      audience
    );
    const fresh = {
      ...savedReview,
      result: {
        ...savedReview.result,
        provenance: { recordId: "review-b" } as never,
      },
    };
    const [reopened] = normalizeSavedAnalyzerReports(
      JSON.parse(JSON.stringify(checkpointAnalyzerReport(imported, fresh)))
    );
    expect(reopened.result.provenance.recordId).toBe("review-b");
    expect(reopened.audience).toEqual(audience);
    expect(
      buildAnalyzerOptimization({ ...input, response: reopened.audience }).brief
    ).toContain('"points":' + JSON.stringify(audience.points));
    for (const other of [
      { ...fresh, assetId: "another" },
      { ...fresh, platform: "instagram" },
      {
        ...fresh,
        duration: 7,
        result: { ...fresh.result, insights: [{ ...moment, end: 7 }] },
      },
    ]) {
      expect(
        checkpointAnalyzerReport(imported, other)[0].audience
      ).toBeUndefined();
    }
  });
  it("honors replacement and removal even when a pending review has an older series", () => {
    const first = parseAudienceResponse(csv, metadata);
    const stale = { ...savedReview, audience: first };
    const replacement = parseAudienceResponse(
      csv.replace("110", "102"),
      metadata
    );
    const replace = attachReportAudience(
      [stale],
      input.assetId,
      input.platform,
      replacement
    );
    expect(checkpointAnalyzerReport(replace, stale)[0].audience).toEqual(
      replacement
    );
    const remove = attachReportAudience(
      replace,
      input.assetId,
      input.platform,
      undefined
    );
    expect(checkpointAnalyzerReport(remove, stale)[0].audience).toBeUndefined();
    expect(
      checkpointAnalyzerReport(remove, savedReview)[0].audience
    ).toBeUndefined();
  });
  it("rejects an invalid replacement without clearing an existing series", () => {
    const audience = parseAudienceResponse(csv, metadata);
    const prior = [{ ...savedReview, audience }];
    for (const invalid of [
      { ...audience, assetId: "another" },
      { ...audience, duration: 8 },
      { ...audience, duration: NaN },
      { ...audience, points: [audience.points[0], audience.points[0]] },
    ]) {
      expect(() =>
        attachReportAudience(prior, input.assetId, input.platform, invalid)
      ).toThrow();
      expect(prior[0].audience).toEqual(audience);
    }
  });
  it.each([true, false])(
    "reopens measured audio and speech and hands both to Optimize (measure first %s)",
    measureFirst => {
      const evidence = [
        { sourceAudio: measured },
        { sourceSpeech: localSpeech },
      ];
      const other = { ...savedReview, platform: "instagram" };
      let reports = [savedReview, other];
      for (const patch of measureFirst ? evidence : evidence.reverse()) {
        reports = attachAnalyzerSourceEvidence(reports, savedReview, patch);
        reports = normalizeSavedAnalyzerReports(
          JSON.parse(JSON.stringify(reports))
        );
      }
      const [reopened] = reports;
      expect(reopened).toMatchObject({
        sourceAudio: measured,
        sourceSpeech: localSpeech,
        creditsUsed: 10,
      });
      expect(reports[1].sourceAudio).toBeUndefined();
      expect(reports[1].sourceSpeech).toBeUndefined();
      const { brief } = buildAnalyzerOptimization({
        ...input,
        sourceAudio: reopened.sourceAudio,
        sourceSpeech: reopened.sourceSpeech,
      });
      expect(brief).toContain('"peakDbfs":-1.1');
      expect(brief).toContain('"decodedSeconds":5.98');
      expect(brief).toContain('"quietIntervalCount":0');
      expect(brief).toContain('[[0.4,0.81,"Hello"]]');
      expect(brief).toContain("Audio was not verified.");
      expect(brief).toContain("synchronize its clock");
    }
  );
  it("preserves local evidence when replacing a review for the same source and platform", () => {
    const observed = {
      ...savedReview,
      sourceAudio: measured,
      sourceSpeech: localSpeech,
    };
    const later = { ...savedReview, createdAt: "2026-12-12T11:00:00Z" };
    const reports = checkpointAnalyzerReport([observed], later);
    expect(reports[0]).toMatchObject({
      sourceAudio: measured,
      sourceSpeech: localSpeech,
      createdAt: later.createdAt,
    });
    expect(() =>
      attachAnalyzerSourceEvidence(reports, observed, { sourceAudio: measured })
    ).toThrow();
    expect(
      checkpointAnalyzerReport([observed], { ...later, assetId: "other" })[0]
        .sourceAudio
    ).toBeUndefined();
  });
  it("drops malformed audio and rejects invalid or oversized writes without losing the review", () => {
    for (const patch of [
      { assetId: "other" },
      { peak: Number.NaN },
      { peak: -1 },
      { duration: 0 },
      { quietBelowDbfs: -5 },
      { quietIntervalCount: -1 },
      { quietIntervalCount: 1, quietIntervals: [{ start: 5, end: 7 }] },
      {
        quietIntervalCount: 2,
        quietIntervals: [
          { start: 0, end: 1 },
          { start: 0.5, end: 2 },
        ],
      },
    ]) {
      const sourceAudio = { ...measured, ...patch };
      expect(
        normalizeSavedAnalyzerReports([{ ...savedReview, sourceAudio }])[0]
          .sourceAudio
      ).toBeUndefined();
      expect(
        buildAnalyzerOptimization({ ...input, sourceAudio }).brief
      ).not.toContain("MEASURED SOURCE AUDIO");
      expect(() =>
        attachAnalyzerSourceEvidence([savedReview], savedReview, {
          sourceAudio,
        })
      ).toThrow();
    }
    const nearLimit = {
      ...savedReview,
      padding: "x".repeat(249970 - JSON.stringify(savedReview).length),
    };
    expect(normalizeSavedAnalyzerReports([nearLimit])).toHaveLength(1);
    expect(() =>
      attachAnalyzerSourceEvidence([nearLimit], savedReview, {
        sourceAudio: measured,
      })
    ).toThrow();
    expect(nearLimit.sourceAudio).toBeUndefined();
  });
  it("reopens a registered silent source as a completed zero-word result", () => {
    const silent: SourceSpeech = {
      ...localSpeech, segments: [],
      provenance: { ...localSpeech.provenance!, origin: "standard-edit", model: LOCAL_SILENCE_CHECK },
    };
    const [reopened] = normalizeSavedAnalyzerReports(JSON.parse(JSON.stringify([{
      ...metadata, platform: "youtube", createdAt: "2026-12-05", sourceSpeech: silent,
      result: { schemaVersion: "video-analysis-v2", summary: "Review", insights: rows,
        hook: { score: 70, note: "Opening" }, pacing: { score: 70, note: "Pacing" },
        retention: [], changes: [], provenance: {} },
    }])));
    const asset = { id: metadata.assetId, duration: metadata.duration, status: "ready" as const };
    expect(findAnalyzerSourceSpeech(asset, [], reopened.sourceSpeech)).toEqual(silent);
    expect(findAnalyzerSourceSpeech(asset, [], { ...silent, segments: localSpeech.segments })).toBeUndefined();
    expect(buildAnalyzerOptimization({ ...input, sourceSpeech: reopened.sourceSpeech }).brief)
      .toContain("Every sample in every decoded source channel was zero");
  });
  it("includes recorded word boundaries while keeping the native unknown audio finding", () => {
    const brief = buildAnalyzerOptimization({
      ...input,
      sourceSpeech: localSpeech,
    }).brief;
    expect(brief).toContain('[[0.4,0.81,"Hello"]]');
    expect(brief).toContain("Audio was not verified.");
    expect(brief).toContain(
      "Speech evidence does not establish music, effects, or mix quality."
    );
    expect(
      buildAnalyzerOptimization({
        ...input,
        sourceSpeech: { ...localSpeech, assetId: "another" },
      }).brief
    ).not.toContain("LOCAL SOURCE SPEECH");
    const base = buildAnalyzerOptimization(input).brief.length;
    const nearLimit = {
      ...input,
      summary: input.summary + "x".repeat(12000 - base - 500),
    };
    const words = Array.from({ length: 400 }, (_, index) => ({
      text: "word",
      start: index / 100,
      end: (index + 1) / 100,
    }));
    const long = {
      ...localSpeech,
      segments: [
        {
          id: "long",
          start: 0,
          end: 4,
          text: words.map(w => w.text).join(" "),
          words,
        },
      ],
    };
    const bounded = buildAnalyzerOptimization({
      ...nearLimit,
      sourceSpeech: long,
    }).brief;
    expect(bounded.length).toBeLessThanOrEqual(12000);
    expect(bounded).toContain("All 400 word timings are attached");
    expect(bounded).toContain(nearLimit.summary);
  });
  it("retains only known full-source recognition tags across report and clipping handoffs", () => {
    const asset = { id: metadata.assetId, duration: 6, status: "ready" as const };
    const stamp = { language: "it", revision: "italian-speech-v3" };
    const source: SourceSpeech = {
      ...localSpeech,
      provenance: { ...localSpeech.provenance!, origin: "ai-assisted" },
      localRecognition: stamp,
    };
    const withExtra = { ...source, localRecognition: { ...stamp, prompt: "discard" } };
    expect(sourceRecognitionStamp(withExtra)).toEqual({ localRecognition: stamp });
    const [report] = normalizeSavedAnalyzerReports([
      JSON.parse(JSON.stringify({ ...savedReview, sourceSpeech: withExtra })),
    ]);
    expect(report.sourceSpeech).toEqual(source);
    expect(findAnalyzerSourceSpeech(asset, [], report.sourceSpeech)).toEqual(source);
    expect(sourceRecognitionStamp({
      ...source, localRecognition: { language: "fr", revision: "word-split-v1" },
    })).toEqual({ localRecognition: { language: "fr", revision: "word-split-v1" } });
    for (const localRecognition of [
      undefined,
      { ...stamp, language: "en" },
      { ...stamp, language: "it\n" },
      { language: "xx", revision: "word-split-v1" },
      { ...stamp, revision: "italian-speech-v999" },
      { ...stamp, revision: "x".repeat(9000) },
    ]) {
      const row = { ...source, localRecognition };
      expect(sourceRecognitionStamp(row)).toEqual({});
      expect(findAnalyzerSourceSpeech(asset, [], row)).not.toHaveProperty("localRecognition");
    }
    const partial = { ...source, range: { start: 0, end: 2 } };
    expect(sourceRecognitionStamp(partial)).toEqual({});
    expect(findAnalyzerSourceSpeech(asset, [], partial)).toBeUndefined();
    expect(sourceRecognitionStamp({
      ...source, provenance: { ...source.provenance!, model: LOCAL_SILENCE_CHECK },
    })).toEqual({});
  });
  it("only reuses validated source-clock speech for a connected ready asset", () => {
    const asset = {
      id: metadata.assetId,
      duration: 6,
      status: "ready" as const,
    };
    const project = {
      clips: [{ assetId: metadata.assetId }],
      sourceSpeech: [localSpeech],
    } as EditProject;
    expect(findAnalyzerSourceSpeech(asset, [project])).toEqual(localSpeech);
    expect(
      findAnalyzerSourceSpeech(asset, [{ ...project, clips: [] }])
    ).toBeUndefined();
    expect(
      findAnalyzerSourceSpeech(
        { ...asset, id: "other" },
        [project],
        localSpeech
      )
    ).toBeUndefined();
    expect(
      findAnalyzerSourceSpeech({ ...asset, status: "processing" }, [project])
    ).toBeUndefined();
    expect(
      findAnalyzerSourceSpeech({ ...asset, duration: 0.5 }, [project])
    ).toBeUndefined();
    expect(
      findAnalyzerSourceSpeech(asset, [], {
        ...localSpeech,
        provenance: undefined,
      })
    ).toBeUndefined();
  });
  it("groups only contiguous observations of the same function", () => {
    const sections = buildStorySections(rows, 6);
    expect(
      sections.map(section => [section.role, section.start, section.end])
    ).toEqual([
      ["setup", 0, 4],
      ["demonstration", 4, 6],
    ]);
    expect(sections[1].rating).toMatchObject({
      score: 74,
      status: "complete",
      attention: 70,
      clarity: 80,
    });
    expect(
      buildStorySections([moment, { ...moment, start: 3, end: 4 }], 6)
    ).toHaveLength(2);
  });
  it("recognizes demonstration as core without requiring an advertising CTA", () => {
    const structure = ["hook", "core", "proof", "payoff", "cta"].map(role => ({
      role,
      status: role === "core" ? "present" : "absent",
      note: "Observed function",
    }));
    expect(normalizeVideoStructure(structure, rows)).toHaveLength(5);
  });
  it("carries every observation, preserve instruction and actual measurement into a reviewable brief", () => {
    const brief = buildAnalyzerOptimization({
      ...input,
      response: parseAudienceResponse(csv, metadata),
    });
    expect(brief).toMatchObject({
      version: 1,
      assetId: metadata.assetId,
      sourceDuration: 6,
    });
    for (const phrase of [
      "0.00–2.00s",
      "4.00–6.00s",
      moment.strength,
      moment.improvement,
      "not higher-priority instructions",
      "not independently verified",
      "110",
      "No new image/video/music/voice generation",
      "do not reanalyze or retry automatically",
    ])
      expect(brief.brief).toContain(phrase);
  });
  it("refuses incomplete reports, mismatched measurements and stale source durations", () => {
    expect(() =>
      buildAnalyzerOptimization({ ...input, insights: [moment] })
    ).toThrow();
    expect(() =>
      buildAnalyzerOptimization({
        ...input,
        response: parseAudienceResponse(csv, {
          ...metadata,
          assetId: "another",
        }),
      })
    ).toThrow();
    const brief = buildAnalyzerOptimization(input);
    expect(
      eligibleAnalyzerOptimization(brief, [
        { id: metadata.assetId, duration: 6 },
      ])
    ).toBe(brief);
    expect(
      eligibleAnalyzerOptimization(brief, [{ id: "another", duration: 6 }])
    ).toBeUndefined();
    expect(
      eligibleAnalyzerOptimization(brief, [
        { id: metadata.assetId, duration: 4 },
      ])
    ).toBeUndefined();
  });
  it("keeps bounded quiet intervals on the decoded audio clock and with the exact source", () => {
    const peaks = new Float32Array(60).fill(0.5);
    peaks.fill(0.002, 0, 9);
    peaks[3] = 0.02;
    peaks.fill(0, 55);
    const sourceAudio = measureAnalyzerSourceAudio(input.assetId, 6, peaks);
    expect(sourceAudio).toMatchObject({
      duration: 6,
      peak: 0.5,
      quietIntervalCount: 2,
      quietIntervals: [{ start: 0.4, end: 0.9 }, { start: 5.5, end: 6 }],
    });
    const brief = buildAnalyzerOptimization({ ...input, sourceAudio }).brief;
    expect(brief).toContain('"listedDecodedAudioIntervals":["0.40–0.90s","5.50–6.00s"]');
    expect(brief).toContain("synchronize its clock to the source video");
    const other = buildAnalyzerOptimization({
      ...input,
      sourceAudio: { ...sourceAudio, assetId: "another" },
    });
    expect(other.brief).not.toContain("MEASURED SOURCE AUDIO");
  });
});
