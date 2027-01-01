import { AI_COMPLIANCE_POLICY_VERSION } from "@contracts/compliance";
import { describe, expect, it, vi } from "vitest";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import { analyzerInput } from "@contracts/analyzer-return";
import { analysisEvidenceKey, analysisSourceKey, analysisSourceVersion } from "@contracts/source-analysis";
import { normalizeSavedAnalyzerReports } from "@contracts/analyzer-report";
import { normalizeGraphic } from "@contracts/motion-graphics";
import {
  preflightAutonomousPlan,
  executeAutonomousPlan,
} from "./autonomous-execution";
import {
  checkpointAnalyzerReport,
  type SavedAnalyzerReport,
} from "@contracts/analyzer-report";
import {
  createAutonomousPreparationCache,
  prepareAutonomousSources,
  findSavedAutonomousReview,
  hasCompleteAutonomousLayout,
} from "./autonomous-preparation";
import { autonomousSourceReviewCost } from "./autonomous-credit-estimate";
import { AI_CREDIT_COSTS, timedCreditCost } from "@contracts/billing";
import { LOCAL_SILENCE_CHECK } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import { retainPreparedSpeech, savedSourceSpeech } from "@contracts/source-speech";
import { buildEditorialSpeechEvidence } from "@contracts/editorial-evidence";

const source = {
  id: "source",
  kind: "video",
  size: 100,
  duration: 4,
  contentType: "video/mp4",
} as Asset;
const project = {
  platform: "instagram",
  clips: [
    {
      id: "clip",
      assetId: "source",
      start: 0,
      duration: 4,
      inPoint: 0,
      outPoint: 4,
      speed: 1,
    },
  ],
  transcript: [],
} as unknown as EditProject;
function fixture() {
  return {
    project,
    sources: [source],
    captions: true,
    context: "owner/brand/project/en",
    cache: createAutonomousPreparationCache(),
    checkpoint: vi.fn(),
    review: vi.fn(
      async () =>
        ({
          summary: "Observed source",
          review: { captions: "absent", audio: "present" },
          retention: [{ start: 0, end: 4, score: 50, note: "Observed" }],
        }) as never
    ),
    transcribe: vi.fn(
      async () =>
        ({
          transcript: "Actual speech",
          segments: [{ id: "word", start: 0, end: 1, text: "Actual speech" }],
        }) as never
    ),
  };
}

describe("source review on an explicit sampled retry", () => {
  it("recovers from a failed video review, retaining local speech and protecting unverified text", async () => {
    const input = fixture();
    input.review.mockRejectedValueOnce(new Error("provider_429"));
    await expect(prepareAutonomousSources({ ...input, runId: "full" })).rejects.toThrow("provider_429");
    const retry = await prepareAutonomousSources({
      ...input, runId: "sampled", sourceMode: "timed-frames", speechTiming: true,
    });
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(input.transcribe).toHaveBeenCalledTimes(1);
    expect(retry.working.sourceSpeech?.[0].segments[0].text).toBe("Actual speech");
    expect(retry.unverifiedPictures).toEqual(["source"]);
    expect(retry.working.transcript).toEqual([]);
    expect(retry.working.sourceReviews).toBeUndefined();
    expect(retry.analysis).toEqual([]);
    expect(input.cache.reviews.size).toBe(0);
    const full = await prepareAutonomousSources({ ...input, runId: "new-full" });
    expect(input.review).toHaveBeenCalledTimes(2);
    expect(full.working.transcript).toHaveLength(1);
    expect(full.unverifiedPictures).toEqual([]);
  });

  it("uses a real completed review when it is available", async () => {
    const input = fixture();
    const result = await prepareAutonomousSources({
      ...input, sourceMode: "timed-frames", savedReports: [savedReport()],
    });
    expect(input.review).not.toHaveBeenCalled();
    expect(result.working.sourceReviews?.[0].assetId).toBe(source.id);
    expect(result.analysis).toHaveLength(1);
  });
});

function savedReport(): SavedAnalyzerReport {
  const insight = {
    start: 0,
    end: 4,
    role: "hook" as const,
    roleReason: "The opening poses a concrete question",
    label: "Opening question",
    attention: 70,
    stimulation: 40,
    processingLoad: 30,
    clarity: 80,
    confidence: 0.8,
    visualEvidence: "A readable question appears",
    audioEvidence: "Audio was not verified",
    strength: "The question is specific",
    improvement: "Preserve its readable hold",
    rationale: "The topic is clear immediately",
  };
  return {
    assetId: source.id,
    duration: 4,
    platform: "instagram",
    createdAt: "2026-10-23T16:00:00Z",
    result: {
      schemaVersion: "video-analysis-v2",
      summary: "An observed opening question",
      hook: { score: 70, note: "Question visible" },
      pacing: { score: 70, note: "Readable hold" },
      insights: [insight],
      structure: ["hook", "core", "proof", "payoff", "cta"].map(role => ({
        role,
        status: role === "hook" ? "present" : "absent",
        note: "Observed source function",
      })) as SavedAnalyzerReport["result"]["structure"],
      review: {
        captions: "present",
        captionNote: "Words burned into the frames",
        audio: "unknown",
        audioNote: "Audio was not verified",
        ending: null,
        visualProtection: {
          version: 1,
          sourceDuration: 4,
          coverage: "complete",
          reviewedRanges: [{ start: 0, end: 4 }],
          regions: [],
          observedText: [],
        },
      },
      retention: [],
      changes: [],
      provenance: { origin: "ai-assisted" } as never,
    },
  };
}

describe("current review receipts across edits", () => {
  const scope = { ownerEmail: "owner@example.com", brandId: "first" };
  const file = { ...source, status: "ready" as const, createdAt: "2026-10-10T00:00:00Z" };
  function saved(copy = true) {
    const report = savedReport();
    const { result } = report;
    const recordId = "signed-review";
    Object.assign(result.provenance, { recordId, operation: "video-analysis", policyVersion: AI_COMPLIANCE_POLICY_VERSION });
    Object.assign(result.review!.visualProtection!, { coverage: "unknown", reviewedRanges: [] });
    result.coverage = {
      input: copy ? "full-duration-proxy" : "full-duration-original",
      durationSeconds: report.duration, providerFrameSampling: "provider-controlled",
      proxyFramesPerSecond: copy ? 30 : null,
    };
    result.sourceAnalysis = {
      version: 1, transport: copy ? "client-reported-clocks" : "original",
      sourceVersion: analysisSourceVersion('"source-revision"')!,
      reviewedSha256: "1".repeat(64), language: "it", provenanceRecordId: recordId,
      sourceKey: analysisSourceKey(scope, file, project.platform),
      evidenceKey: analysisEvidenceKey(result, report.duration),
    };
    if (!copy) result.directInput = analyzerInput(scope, file, project.platform, recordId, "1".repeat(64));
    return report;
  }
  const quote = (report: SavedAnalyzerReport, asset = file, who = scope, language = "it") =>
    autonomousSourceReviewCost([asset], project.platform, [report], language, who);

  it("does not quote a zero-cost review under an earlier or unconfirmed policy", () => {
    const report = saved();
    expect(quote(report)).toBe(0);
    report.result.provenance.policyVersion = "earlier";
    expect(quote(report)).toBe(10);
    report.result.provenance.policyVersion = "";
    expect(quote(report)).toBe(10);
  });

  it.each([true, false])("reopens the original evidence without promoting unknown layout, copy=%s", async copy => {
    const input = fixture();
    const reports = JSON.parse(JSON.stringify(checkpointAnalyzerReport([], saved(copy))));
    expect(quote(reports[0], { ...file, name: "Renamed" })).toBe(0);
    const args = { ...input, sources: [file], reviewScope: scope, reviewLanguage: "it-IT", savedReports: reports };
    for (const id of ["first", "other"]) {
      const timeline = { ...project, id };
      const replay = await prepareAutonomousSources({ ...args, project: timeline, runId: id });
      expect(replay.analysis[0].visualProtection).toMatchObject({ coverage: "unknown", reviewedRanges: [] });
      expect(replay.working.clips).toEqual(timeline.clips);
    }
    expect(input.review).not.toHaveBeenCalled();
    // A withdrawn report must not reappear via the warm editor cache.
    reports[0].result.sourceAnalysis = false;
    await prepareAutonomousSources({ ...args, runId: "new" });
    expect(input.review).toHaveBeenCalledOnce();
  });

  it("checks owner, brand, exact revision, clock, purpose language, evidence and record", () => {
    const report = saved();
    expect(quote(report, file, { ...scope, ownerEmail: "OWNER@EXAMPLE.COM" })).toBe(0);
    for (const who of [{ ...scope, brandId: "second" }, { ...scope, ownerEmail: "other@example.com" }])
      expect(quote(report, file, who)).toBeGreaterThan(0);
    expect(quote(report, file, scope, "fr")).toBeGreaterThan(0);
    expect(autonomousSourceReviewCost([file], project.platform, [report], "it")).toBeGreaterThan(0);
    expect(autonomousSourceReviewCost([file], "youtube", [report], "it", scope)).toBeGreaterThan(0);
    for (const change of [{ size: file.size + 1 }, { duration: file.duration! + 0.0001 },
      { createdAt: "2030-01-01" }, { contentType: "video/webm" }])
      expect(quote(report, { ...file, ...change })).toBeGreaterThan(0);
    for (const revised of ["statement", "record", "audio", "scope", "coverage", "rejection"]) {
      const changed = saved();
      const { result } = changed;
      if (revised === "statement") result.insights[0].visualEvidence = "A different picture";
      if (revised === "record") result.provenance.recordId = "another-record";
      if (revised === "audio") result.review!.audio = "absent";
      if (revised === "scope" && result.sourceAnalysis) result.sourceAnalysis.sourceKey = "f".repeat(64);
      if (revised === "coverage") result.coverage!.durationSeconds -= 0.001;
      if (revised === "rejection") result.provenance.humanReview = { status: "rejected" } as never;
      const [reopened] = normalizeSavedAnalyzerReports(normalizeSavedAnalyzerReports([changed]));
      expect(quote(reopened)).toBeGreaterThan(0);
    }
  });

  it("does not launder a broken preparation as a complete legacy review", () => {
    const report = savedReport();
    expect(quote(report)).toBe(0);
    report.result.preparation = {
      purpose: "automatic-source-layout-v1", assetId: file.id, bytes: file.size,
      contentType: file.contentType, duration: file.duration!, platform: project.platform,
      language: "it", provenanceRecordId: "wrong-origin",
    };
    const [reopened] = normalizeSavedAnalyzerReports(checkpointAnalyzerReport([], report));
    expect(reopened.result.preparation).toBeUndefined();
    expect(reopened.result.sourceAnalysis).toBe(false);
    expect(quote(reopened)).toBeGreaterThan(0);
    const previous = saved(false);
    delete previous.result.sourceAnalysis;
    previous.result.review = savedReport().result.review;
    expect(quote(previous)).toBe(0);
    expect(quote(previous, file, { ...scope, brandId: "second" })).toBeGreaterThan(0);
  });
});

describe("measured silence during Auto-edit", () => {
  const silence: SourceSpeech = {
    assetId: source.id,
    segments: [],
    provenance: {
      recordId: "local-silence",
      provider: "Local browser",
      origin: "standard-edit",
      operation: "transcription",
      model: LOCAL_SILENCE_CHECK,
    } as SourceSpeech["provenance"],
  };

  const primary = () => {
    const asset = {
      ...source, status: "ready", variantGroupId: "shared-catalog:stock-id",
      catalog: { id: "stock-id", kind: "video", blendMode: "normal" },
    } as Asset;
    const measured = structuredClone(silence);
    Object.assign(measured.provenance!, { marking: { status: "verified" } });
    return {
      ...fixture(), speechTiming: true, sources: [asset],
      savedReports: [savedReport()],
      project: {
        ...structuredClone(project), duration: 4, proposedChanges: [],
        clips: [{ ...project.clips[0], track: "video" as const, lane: 1 }],
      } as EditProject,
      measureCatalogSilence: vi.fn(async () => measured),
      onSourceSpeech: vi.fn(),
    };
  };
  it("retains a sole catalog picture's measured silence without transcribing or repeating it", async () => {
    const first = primary();
    const { working } = await prepareAutonomousSources(first);
    expect(first.transcribe).not.toHaveBeenCalled();
    expect(first.measureCatalogSilence).toHaveBeenCalledTimes(1);
    expect(first.onSourceSpeech).toHaveBeenCalledTimes(1);
    expect(working.sourceSpeech).toHaveLength(1);
    expect(working.sourceReviews?.[0].audio).toBe("absent");
    expect(working.transcript).toEqual([]);
    const retry = primary();
    const next = await prepareAutonomousSources({ ...retry, project: working, sourceMode: "timed-frames" });
    expect(retry.measureCatalogSilence).not.toHaveBeenCalled();
    expect(retry.onSourceSpeech).not.toHaveBeenCalled();
    expect(next.working.sourceReviews?.[0].audio).toBe("absent");
  });
  it("never promotes an unverified registration to silence", async () => {
    const input = primary();
    input.measureCatalogSilence.mockResolvedValue(silence);
    const { working } = await prepareAutonomousSources(input);
    expect(working.sourceReviews?.[0].audio).toBe("unknown");
    expect(input.onSourceSpeech).not.toHaveBeenCalled();
  });
  it.each([
    { track: "overlay" }, { track: "audio" }, { lane: 2 }, { primaryFootage: false },
    { linkId: "sound" }, { muted: true }, { hidden: true }, { locked: true },
    { transitionHandle: true }, { volume: 0 }, { inPoint: 1 }, { speed: 2 },
  ])("excludes other placements from catalog measurement %j", async change => {
    const input = primary();
    Object.assign(input.project.clips[0], change);
    await prepareAutonomousSources(input);
    expect(input.measureCatalogSilence).not.toHaveBeenCalled();
    expect(input.transcribe).not.toHaveBeenCalled();
  });
  it.each(["audio", "broll", "style", "prior-edit", "present", "missing-id"])(
    "leaves catalog exclusions intact for %s", async kind => {
      const input = primary();
      if (kind === "audio") input.sources[0].kind = "audio";
      if (kind === "broll") input.project.clips.push({ ...input.project.clips[0], id: "extra" });
      if (kind === "style") input.project.referenceStyleBrief = "Example";
      if (kind === "prior-edit") input.project.proposedChanges.push({ status: "accepted" } as EditOperation);
      if (kind === "present") input.savedReports[0].result.review!.audio = "present";
      if (kind === "missing-id") input.sources[0].catalog = undefined;
      await prepareAutonomousSources(input);
      expect(input.measureCatalogSilence).not.toHaveBeenCalled();
      expect(input.transcribe).not.toHaveBeenCalled();
    }
  );

  it("saves a silent recording once and keeps planning evidence on reopen", async () => {
    const report = savedReport();
    const save = vi.fn<(item: SourceSpeech) => Promise<void>>().mockResolvedValue(undefined);
    const transcribe = vi.fn(async () => ({ ...silence, transcript: "" }));
    const steps = async (target: EditProject) => prepareAutonomousSources({
      ...fixture(), project: target, savedReports: [report], speechTiming: true,
      captions: false, transcribe, onSourceSpeech: save,
    });
    const first = await steps(project);
    expect(save).toHaveBeenCalledWith(silence);
    const next = await steps({ ...project, sourceSpeech: [save.mock.calls[0][0]] });
    for (const result of [first, next]) {
      expect(result.working.sourceReviews?.[0]).toMatchObject({
        audio: "absent", audioNote: expect.stringContaining("Digital silence"),
        captions: "present",
      });
      expect(result.analysis[0].observations[0]).toMatchObject({
        audioEvidence: expect.stringContaining("Digital silence"),
        visualEvidence: "A readable question appears",
      });
      expect(result.working.transcript).toEqual([]);
    }
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(report.result.review?.audio).toBe("unknown");
  });

  it("can reuse the same Library recording without treating it as speech", async () => {
    const input = fixture();
    const result = await prepareAutonomousSources({
      ...input, speechTiming: true,
      workspaceProjects: [{ ...project, id: "other", sourceSpeech: [silence] }],
    });
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(result.working.sourceReviews?.[0].audio).toBe("absent");
    expect(result.working.transcript).toEqual([]);
  });

  it.each(["ordinary", "range", "different", "missing-id", "wrong-provider", "rejected"] as const)(
    "does not infer full silence from an empty %s result", async kind => {
      const row = structuredClone(silence);
      if (kind === "ordinary") row.provenance!.model = "speech-recognition";
      if (kind === "range") row.range = { start: 0, end: 1 };
      if (kind === "different") row.assetId = "other-asset";
      if (kind === "missing-id") row.provenance!.recordId = "";
      if (kind === "wrong-provider") row.provenance!.provider = "unknown";
      if (kind === "rejected") row.provenance!.humanReview = { status: "rejected" };
      const save = vi.fn();
      const transcribe = vi.fn(async () => ({ transcript: "", segments: [] }));
      const { working } = await prepareAutonomousSources({
        ...fixture(), project: { ...project, sourceSpeech: [row] },
        savedReports: [savedReport()], speechTiming: true, transcribe,
        onSourceSpeech: save,
      });
      expect(transcribe).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
      expect(working.sourceReviews?.[0].audio).toBe("unknown");
    }
  );
});

describe("speech subtitles and instructional text", () => {
  const speech = {
    assetId: source.id,
    segments: [{
      id: "narration", text: "Adjust the sound", start: 0.3, end: 2,
      words: [
        { text: "Adjust", start: 0.3, end: 0.9 },
        { text: "the", start: 0.9, end: 1.1 },
        { text: "sound", start: 1.1, end: 2 },
      ],
    }],
  };
  function tutorial() {
    const report = savedReport();
    const review = report.result.review!;
    review.captionNote = "Testo nei frame: titolo, sottotitolo che cambia per fase, etichette. Non sono caption di parlato ma istruzioni dell'interfaccia tutorial.";
    const layout = review.visualProtection!;
    layout.regions = [{
      id: "steps", kind: "text", start: 0, end: 4, confidence: 0.92,
      rect: { x: 0.02, y: 0.1, width: 0.6, height: 0.1 },
    }];
    layout.observedText = [
      { id: "a", start: 0, end: 2, text: "Drag the handle", regionId: "steps", confidence: 0.94 },
      { id: "b", start: 2, end: 4, text: "Check playback", regionId: "steps", confidence: 0.93 },
    ];
    return report;
  }
  it.each(["saved", "new", "off"])("reconciles an explicit interface-only observation with measured speech (%s)", async mode => {
    const input = fixture();
    const report = tutorial();
    const review = report.result.review!;
    if (mode === "new") review.captionNote = "These are UI labels, not speech captions.";
    const before = structuredClone(report);
    input.review.mockResolvedValue(report.result as never);
    input.transcribe.mockResolvedValue({ ...speech, transcript: "Adjust the sound" } as never);
    const { working } = await prepareAutonomousSources({
      ...input, speechTiming: true, captions: mode !== "off",
      ...(mode === "new" ? {} : {
        project: { ...project, sourceSpeech: [speech] }, savedReports: [report],
      }),
    });
    expect(working.sourceReviews?.[0]).toMatchObject({
      captions: "absent", captionNote: review.captionNote, visualProtection: review.visualProtection,
    });
    if (mode === "off") expect(working.transcript).toEqual([]);
    else expect(working.transcript).toMatchObject([{
      text: speech.segments[0].text, words: speech.segments[0].words, sourceClipId: "clip",
    }]);
    expect(input.review).toHaveBeenCalledTimes(mode === "new" ? 1 : 0);
    expect(input.transcribe).toHaveBeenCalledTimes(mode === "new" ? 1 : 0);
    expect(report).toEqual(before);
  });
  it.each(["mixed", "translated", "uncertain", "matching", "partial", "missing", "no-words", "range"])(
    "keeps the existing subtitle protection for %s evidence",
    async scenario => {
      const input = fixture();
      const report = tutorial();
      const review = report.result.review!;
      const evidence = review.visualProtection!;
      const measured = structuredClone(speech);
      if (scenario === "mixed") review.captionNote = "Speech captions also appear. These are interface labels, not speech captions.";
      if (scenario === "translated") review.captionNote = "Translated dialogue subtitles alongside tutorial labels.";
      if (scenario === "uncertain") review.captionNote = "May be UI labels, not speech captions.";
      if (scenario === "matching") evidence.observedText[0].text = "THE SOUND!";
      if (scenario === "partial") evidence.coverage = "partial";
      if (scenario === "missing") evidence.observedText.pop();
      if (scenario === "no-words") measured.segments[0].words = [];
      const sourceSpeech = {
        ...measured, ...(scenario === "range" ? { range: { start: 0, end: 4 } } : {}),
      };
      input.review.mockResolvedValue(report.result as never);
      const { working } = await prepareAutonomousSources({
        ...input, speechTiming: true, project: { ...project, sourceSpeech: [sourceSpeech] },
      });
      expect(working.sourceReviews?.[0].captions).toBe("present");
      expect(working.transcript).toEqual([]);
      expect(working.sourceSpeech?.[0].range).toEqual(sourceSpeech.range);
      expect(input.transcribe).not.toHaveBeenCalled();
    }
  );
});

describe("saved paid review reuse", () => {
  it("reuses approved speech after refresh but drops a later rejection from the same warm cache", async () => {
    const input = fixture();
    const row: SourceSpeech = {
      assetId: source.id,
      segments: [{ id: "s", start: 1, end: 2, text: "Saved words" }],
      provenance: { recordId: "speech-receipt", humanReview: { status: "approved" } } as never,
    };
    const previous = {
      ...project, id: "edit", duration: 4, sourceSpeech: [row],
      clips: [{ ...project.clips[0], track: "video" as const }],
    };
    const savedReports = JSON.parse(JSON.stringify(checkpointAnalyzerReport([], savedReport())));
    const reopened = JSON.parse(JSON.stringify(previous)) as EditProject;
    const args = { ...input, project: reopened, speechTiming: true, savedReports };
    const first = await prepareAutonomousSources(args);
    expect(first.working.sourceSpeech?.[0].segments[0].text).toBe("Saved words");
    expect(input.transcribe).not.toHaveBeenCalled();
    reopened.sourceSpeech![0].provenance!.humanReview!.status = "rejected";
    expect(buildEditorialSpeechEvidence(reopened)).toEqual([]);
    // Even an older copy of the same receipt in another project is ineligible.
    const donor = { ...previous, id: "donor" };
    expect(savedSourceSpeech(reopened, source.id, [donor])).toBeUndefined();
    expect(savedSourceSpeech({ ...previous, sourceSpeech: [] }, source.id,
      [{ ...reopened, id: "rejected-donor" }])).toBeUndefined();
    const retain = vi.fn();
    const retry = await prepareAutonomousSources({
      ...args, onSourceSpeech: retain, sourceMode: "timed-frames", workspaceProjects: [donor],
    });
    expect(input.review).not.toHaveBeenCalled();
    expect(input.transcribe).toHaveBeenCalledTimes(1);
    expect(retain).toHaveBeenCalledTimes(1);
    expect(retry.working.sourceSpeech?.[0].segments[0].text).toBe("Actual speech");
    expect(reopened.sourceSpeech?.[0].segments[0].text).toBe("Saved words");
  });

  it.each(["sibling", "report", "excerpt"])(
    "checkpoints fresh speech when a %s rejection disqualifies the owned recording", async kind => {
      const old: SourceSpeech = {
        assetId: source.id, segments: [{ id: "old", start: 0, end: 1, text: "Old" }],
        provenance: { recordId: "r" } as never,
      };
      const rejected = { ...old, provenance: { recordId: "r", humanReview: { status: "rejected" } } as never };
      const own = kind === "excerpt"
        ? { ...old, provenance: undefined, parentSpeechRecordId: "r", range: { start: 0, end: 4 } } : old;
      const target = { ...project, id: "target", sourceSpeech: [own] };
      const projects: EditProject[] = [target];
      if (kind === "sibling") projects.push({ ...project, id: "other", sourceSpeech: [rejected] });
      const report = savedReport();
      if (kind !== "sibling") report.sourceSpeech = rejected;
      const workspace = { projects, analyzerReports: [report] };
      const retain = vi.fn(async (speech: SourceSpeech) => {
        projects[0] = retainPreparedSpeech(target, speech, workspace)!;
      });
      expect(retainPreparedSpeech(target, own, workspace)).toBeUndefined();
      await prepareAutonomousSources({
        ...fixture(), project: target, workspaceProjects: projects, speechTiming: true,
        savedReports: workspace.analyzerReports, onSourceSpeech: retain,
      });
      expect(retain).toHaveBeenCalledTimes(1);
      expect(projects[0].sourceSpeech![0].segments[0].text).toBe("Actual speech");
      expect(target.sourceSpeech[0]).toBe(own);
    }
  );

  it("keeps a concurrent manual transcript and only checkpoints a borrowed recording on its target", () => {
    const manual = { assetId: source.id, segments: [{ id: "m", start: 0, end: 1, text: "Manual" }] };
    const own = { ...project, id: "own", sourceSpeech: [manual] };
    const target = { ...project, id: "target" };
    const workspace = { projects: [own, target] };
    const incoming = { assetId: source.id, segments: [{ id: "new", start: 0, end: 1, text: "Other" }] };
    expect(retainPreparedSpeech(own, incoming, workspace)).toBe(own);
    expect(retainPreparedSpeech(target, structuredClone(manual), workspace)?.sourceSpeech).toEqual([manual]);
    expect(own.sourceSpeech[0]).toBe(manual);
    expect(target.sourceSpeech).toBeUndefined();
  });

  it("never inserts rejected source words as captions on a cold retry", async () => {
    const input = fixture();
    const report = savedReport();
    report.result.review!.captions = "absent";
    const savedReports = checkpointAnalyzerReport([], report);
    const sourceSpeech = [{
      assetId: source.id,
      segments: [{ id: "bad", start: 0, end: 1, text: "Rejected words" }],
      provenance: { recordId: "old", humanReview: { status: "rejected" } } as never,
    }];
    const result = await prepareAutonomousSources({
      ...input, project: { ...project, sourceSpeech }, savedReports, speechTiming: true,
    });
    expect(input.review).not.toHaveBeenCalled();
    expect(input.transcribe).toHaveBeenCalledTimes(1);
    expect(result.working.transcript.map(s => s.text)).toEqual(["Actual speech"]);
  });

  it.each(["partial", "unknown"] as const)(
    "reopens a completed %s automatic review after a failed planner without buying it twice",
    async coverage => {
      const report = savedReport();
      const protect = report.result.review!.visualProtection!;
      protect.coverage = coverage;
      protect.reviewedRanges =
        coverage === "partial" ? [{ start: 0, end: 1 }] : [];
      report.result.provenance = {
        ...report.result.provenance,
        operation: "video-analysis",
        recordId: "verified-review",
      };
      report.result.preparation = {
        purpose: "automatic-source-layout-v1",
        assetId: source.id,
        bytes: source.size,
        contentType: source.contentType,
        duration: source.duration!,
        platform: project.platform,
        language: "it",
        provenanceRecordId: "verified-review",
      };
      let reports: SavedAnalyzerReport[] = [];
      const initial = fixture();
      const paidReview = vi.fn(async () => {
        reports = checkpointAnalyzerReport(reports, report);
        return report.result;
      });
      await prepareAutonomousSources({
        ...initial,
        review: paidReview,
        reviewLanguage: "it-IT",
        runId: "first-attempt",
      });
      expect(paidReview).toHaveBeenCalledTimes(1);
      // The failed planner never returns a completed project. Only the analyzer
      // checkpoint survives the workspace round trip and new editor instance.
      const reopened = JSON.parse(
        JSON.stringify(reports)
      ) as SavedAnalyzerReport[];
      expect(
        autonomousSourceReviewCost([source], project.platform, reopened, "it-IT")
      ).toBe(0);
      const retry = fixture();
      const reopenedProject: EditProject = {
        ...project,
        id: "edit",
        duration: 4,
        aspectRatio: "9:16",
        playhead: 0,
        clips: [
          { ...project.clips[0], track: "video", locked: false, label: "Source" },
        ],
        proposedChanges: [],
        qualitySignals: [],
        revisions: [],
      };
      const prepared = await prepareAutonomousSources({
        ...retry,
        project: reopenedProject,
        savedReports: reopened,
        reviewLanguage: "it-IT",
        runId: "retry",
      });
      expect(retry.review).not.toHaveBeenCalled();
      expect(prepared.analysis[0].visualProtection).toMatchObject({
        coverage,
        reviewedRanges: protect.reviewedRanges,
      });
      expect(hasCompleteAutonomousLayout(report.result, source)).toBe(false);
      const graphic: EditOperation = {
        id: "new-graphic",
        type: "graphic",
        start: 2,
        end: 3,
        targetClipIds: ["clip"],
        label: "A callout",
        reason: "Explain the scene",
        confidence: 1,
        intensity: "balanced",
        status: "proposed",
        parameters: {
          graphic: normalizeGraphic({
            kind: "text",
            text: "A callout",
            x: 50,
            y: 50,
          })!,
        },
      };
      const media = {
        ...source,
        width: 720,
        height: 1280,
        status: "ready" as const,
      };
      expect(
        preflightAutonomousPlan(
          prepared.working,
          [graphic],
          [media],
          undefined,
          "automatic"
        ).omitted.flatMap(row => row.issues.map(issue => issue.reason))
      ).toContain("unknown-source-layout");

      const cost = timedCreditCost(
        source.duration,
        AI_CREDIT_COSTS.videoAnalysisPerMinute
      );
      expect(
        autonomousSourceReviewCost([source], project.platform, reopened, "fr")
      ).toBe(cost);
      expect(
        autonomousSourceReviewCost(
          [{ ...source, size: source.size + 1 }],
          project.platform,
          reopened,
          "it"
        )
      ).toBe(cost);
      expect(
        autonomousSourceReviewCost(
          [{ ...source, id: "another-source" }],
          project.platform,
          reopened,
          "it"
        )
      ).toBe(cost);
      expect(autonomousSourceReviewCost([source], "tiktok", reopened, "it")).toBe(
        cost
      );
      const copied = structuredClone(reopened);
      copied[0].result.provenance.recordId = "different-analysis";
      expect(
        autonomousSourceReviewCost([source], project.platform, copied, "it")
      ).toBe(cost);
    }
  );
  it("turns a formerly omitted source-grounded graphic into an executable native layer after one measured layout refresh", async () => {
    const input = fixture(),
      legacy = savedReport(),
      fresh = savedReport();
    legacy.result.review!.visualProtection = undefined;
    fresh.result.review!.visualProtection!.regions = [
      {
        id: "face",
        kind: "face",
        start: 0,
        end: 4,
        rect: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
        confidence: 0.95,
      },
    ];
    const media = {
      ...source,
      width: 1000,
      height: 1778,
      status: "ready" as const,
    };
    const sourceSpeech = [
      {
        assetId: source.id,
        segments: [
          {
            id: "phrase",
            start: 1,
            end: 2,
            text: "Actual speech",
            words: [
              { text: "Actual", start: 1.1, end: 1.4 },
              { text: "speech", start: 1.5, end: 1.9 },
            ],
          },
        ],
      },
    ];
    const original = {
      ...project,
      id: "edit",
      duration: 4,
      aspectRatio: "9:16",
      playhead: 0,
      clips: [
        { ...project.clips[0], track: "video", locked: false, label: "Source" },
      ],
      sourceSpeech,
      proposedChanges: [],
      qualitySignals: [],
      revisions: [],
      sourceReviews: [
        {
          ...legacy.result.review,
          assetId: source.id,
          reviewedAt: legacy.createdAt,
          summary: "",
          moments: [],
        },
      ],
    } as EditProject;
    const graphic: EditOperation = {
      id: "grounded-callout",
      type: "graphic",
      start: 1,
      end: 3,
      targetClipIds: ["clip"],
      label: "Measured explanation",
      reason: "Emphasize the actual source words",
      confidence: 1,
      intensity: "balanced",
      status: "proposed",
      parameters: {
        graphic: normalizeGraphic({
          kind: "callout",
          text: "Actual speech",
          size: 4,
          x: 75,
          y: 65,
          animation: "none",
          color: "#FFFFFF",
          background: "#111111",
        })!,
      },
    };
    expect(
      preflightAutonomousPlan(
        original,
        [graphic],
        [media],
        undefined,
        "automatic"
      ).omitted[0].issues.map(issue => issue.reason)
    ).toContain("unknown-source-layout");
    input.review.mockResolvedValue(fresh.result as never);
    const prepared = await prepareAutonomousSources({
      ...input,
      project: original,
      sources: [media],
      savedReports: [legacy],
      speechTiming: true,
      runId: "explicit-run",
    });
    const review = preflightAutonomousPlan(
      prepared.working,
      [graphic],
      [media],
      undefined,
      "automatic"
    );
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(review.omitted).toEqual([]);
    const result = executeAutonomousPlan(prepared.working, review.changes, [
      media,
    ]);
    expect(result.clips.find(clip => clip.graphic)?.graphic?.text).toBe(
      "Actual speech"
    );
    expect(result.sourceSpeech).toEqual(sourceSpeech);
    expect(result.transcript).toEqual([]);
  });

  it.each(["missing", "partial", "malformed"] as const)(
    "refreshes %s spatial evidence once and prices that same preparation",
    async quality => {
      const input = fixture();
      const legacy = savedReport();
      if (quality === "missing")
        legacy.result.review!.visualProtection = undefined;
      if (quality === "partial")
        legacy.result.review!.visualProtection!.coverage = "partial";
      if (quality === "malformed")
        legacy.result.review!.visualProtection!.reviewedRanges[0].end = 5;
      expect(
        findSavedAutonomousReview(source, project.platform, [legacy])
      ).toBeDefined();
      expect(
        findSavedAutonomousReview(source, project.platform, [legacy], true)
      ).toBeUndefined();
      expect(
        autonomousSourceReviewCost([source], project.platform, [legacy])
      ).toBe(
        timedCreditCost(source.duration, AI_CREDIT_COSTS.videoAnalysisPerMinute)
      );
      const complete = savedReport();
      input.review.mockResolvedValue(complete.result as never);
      const prepared = await prepareAutonomousSources({
        ...input,
        savedReports: [legacy],
        runId: "manual-run",
      });
      expect(input.review).toHaveBeenCalledTimes(1);
      expect(prepared.analysis[0].visualProtection?.coverage).toBe("complete");
      await prepareAutonomousSources({
        ...input,
        savedReports: [legacy],
        runId: "manual-run",
      });
      expect(input.review).toHaveBeenCalledTimes(1);
      expect(
        autonomousSourceReviewCost(
          [source, { ...source, kind: "audio" }],
          project.platform,
          [complete]
        )
      ).toBe(0);
    }
  );

  it("keeps a newly reviewed unknown layout truthful without another purchase in that run", async () => {
    const input = fixture();
    const legacy = savedReport();
    legacy.result.review!.visualProtection = undefined;
    const first = await prepareAutonomousSources({
      ...input,
      savedReports: [legacy],
      runId: "one",
    });
    const second = await prepareAutonomousSources({
      ...input,
      savedReports: [legacy],
      runId: "one",
    });
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(first.analysis[0].visualProtection?.coverage).toBe("unknown");
    expect(second.analysis[0].visualProtection?.coverage).toBe("unknown");
    expect(
      hasCompleteAutonomousLayout([...input.cache.reviews.values()][0], source)
    ).toBe(false);
    expect(
      autonomousSourceReviewCost([source], project.platform, [legacy])
    ).toBeGreaterThan(0);
  });

  it("retains a failed refresh within the run, then permits only a new explicit run to try again", async () => {
    const input = fixture();
    const legacy = savedReport();
    legacy.result.review!.visualProtection = undefined;
    input.review.mockRejectedValueOnce(new Error("Layout review unavailable"));
    for (let attempt = 0; attempt < 2; attempt++)
      await expect(
        prepareAutonomousSources({
          ...input,
          savedReports: [legacy],
          runId: "one",
        })
      ).rejects.toThrow("Layout review unavailable");
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(input.transcribe).not.toHaveBeenCalled();
    input.review.mockResolvedValue(savedReport().result as never);
    await prepareAutonomousSources({
      ...input,
      savedReports: [legacy],
      runId: "explicit-new-run",
    });
    expect(input.review).toHaveBeenCalledTimes(2);
  });

  it("reuses another project's words on the same Library source, even after a later planning failure", async () => {
    const input = fixture();
    const report = savedReport();
    report.result.review!.audio = "absent";
    const speech = {
      assetId: source.id,
      segments: [
        {
          id: "original",
          start: 1,
          end: 2,
          text: "Original words",
          words: [
            { text: "Original", start: 1, end: 1.4 },
            { text: "words", start: 1.5, end: 2 },
          ],
        },
      ],
    };
    const sourceProject = {
      ...project,
      id: "previous",
      sourceSpeech: [speech],
      transcript: [
        { id: "edited", start: 15, end: 16, text: "Later edited caption" },
      ],
    };
    const target = {
      ...project,
      id: "new",
      sourceSpeech: [] as NonNullable<EditProject["sourceSpeech"]>,
    };
    const save = vi.fn(async (row: (typeof target.sourceSpeech)[number]) => {
      target.sourceSpeech = [structuredClone(row)];
    });
    const result = await prepareAutonomousSources({
      ...input,
      project: target,
      workspaceProjects: [sourceProject],
      savedReports: [report],
      speechTiming: true,
      captions: false,
      onSourceSpeech: save,
    });
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(input.review).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.working.sourceSpeech).toEqual([speech]);
    expect(result.working.sourceReviews?.[0].audio).toBe("present");
    expect(result.working.sourceSpeech?.[0].segments).not.toBe(speech.segments);
    expect(result.working.transcript).toEqual([]);
    const reopened = await prepareAutonomousSources({
      ...fixture(),
      project: target,
      savedReports: [report],
      speechTiming: true,
      captions: false,
      onSourceSpeech: save,
      transcribe: async () => {
        throw new Error("Unnecessary speech pass");
      },
    });
    expect(reopened.working.sourceSpeech).toEqual([speech]);
    expect(save).toHaveBeenCalledTimes(1);
    expect(sourceProject.transcript[0].start).toBe(15);
  });

  it("does not borrow another asset's words or a project's edited caption track", async () => {
    const input = fixture();
    const other = {
      ...project,
      id: "other",
      sourceSpeech: [
        {
          assetId: "different-library-id",
          segments: [{ id: "wrong", start: 0, end: 1, text: "Wrong asset" }],
        },
      ],
      transcript: [
        { id: "wrong-caption", start: 0, end: 1, text: "Edited captions" },
      ],
    };
    const save = vi.fn(async () => {});
    const prepared = await prepareAutonomousSources({
      ...input,
      project: { ...project, id: "target" },
      workspaceProjects: [other],
      savedReports: [savedReport()],
      speechTiming: true,
      onSourceSpeech: save,
    });
    expect(input.transcribe).toHaveBeenCalledExactlyOnceWith(source);
    expect(save).toHaveBeenCalledTimes(1);
    expect(prepared.working.sourceSpeech?.[0].segments[0].text).toBe(
      "Actual speech"
    );
  });

  it("reuses verified source speech despite a stale absent-audio note without inventing captions", async () => {
    const input = fixture();
    const report = savedReport();
    report.result.review!.audio = "absent";
    report.result.review!.audioNote = "Audio was not supplied";
    const speech = [
      {
        assetId: source.id,
        segments: [
          {
            id: "speech",
            start: 1,
            end: 2,
            text: "Measured words",
            words: [
              { text: "Measured", start: 1, end: 1.4 },
              { text: "words", start: 1.5, end: 2 },
            ],
          },
        ],
      },
    ];
    const result = await prepareAutonomousSources({
      ...input,
      project: { ...project, sourceSpeech: speech },
      savedReports: [report],
      speechTiming: true,
    });
    expect(input.review).not.toHaveBeenCalled();
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(result.working.sourceSpeech).toEqual(speech);
    expect(result.working.transcript).toEqual([]);
    expect(result.working.sourceReviews?.[0]).toMatchObject({
      audio: "present",
      audioNote:
        "Timed source speech is available. Music and noise were not assessed.",
    });
    report.result.review!.audio = "present";
    report.result.review!.audioNote = "Speech over a quiet recorded music bed";
    const observed = await prepareAutonomousSources({
      ...input,
      project: { ...project, sourceSpeech: speech },
      savedReports: [{ ...report, createdAt: "2026-11-11T00:00:00Z" }],
      speechTiming: true,
    });
    expect(observed.working.sourceReviews?.[0].audioNote).toBe(
      "Speech over a quiet recorded music bed"
    );
  });

  it("reuses every paid source review after reopening an edit with more than six videos", async () => {
    const sources = Array.from({ length: 9 }, (_, index) => ({
      ...source,
      id: `source-${index}`,
    }));
    const edit = {
      ...project,
      clips: sources.map((asset, index) => ({
        ...project.clips[0],
        id: `clip-${index}`,
        assetId: asset.id,
        start: index * 4,
      })),
    };
    let reports: SavedAnalyzerReport[] = [];
    const initial = fixture();
    initial.transcribe.mockRejectedValueOnce(new Error("Speech unavailable"));
    const review = vi.fn(async (asset: Asset) => {
      const report = savedReport();
      report.assetId = asset.id;
      report.result.review!.captions = "absent";
      report.result.review!.audio = "present";
      report.result.insights[0].visualEvidence = `Observed evidence for ${asset.id}`;
      reports = checkpointAnalyzerReport(reports, report);
      return report.result;
    });
    await expect(
      prepareAutonomousSources({
        ...initial,
        sources,
        project: edit,
        review,
      })
    ).rejects.toThrow("Speech unavailable");
    expect(review).toHaveBeenCalledTimes(sources.length);
    expect(reports).toHaveLength(sources.length);

    const reopened = fixture();
    const restored = await prepareAutonomousSources({
      ...reopened,
      sources,
      project: edit,
      savedReports: JSON.parse(JSON.stringify(reports)),
    });
    expect(reopened.review).not.toHaveBeenCalled();
    expect(reopened.transcribe).toHaveBeenCalledTimes(sources.length);
    expect(restored.analysis).toHaveLength(sources.length);
    for (const asset of sources) {
      expect(
        restored.analysis.find(item => item.assetId === asset.id)
          ?.observations[0].visualEvidence
      ).toBe(`Observed evidence for ${asset.id}`);
      expect(
        reports.find(report => report.assetId === asset.id)?.result.provenance
      ).toEqual(savedReport().result.provenance);
    }
  });

  it("rejects an oversized review without evicting already saved evidence", () => {
    const existing = Array.from({ length: 9 }, (_, index) => ({
      ...savedReport(),
      assetId: `saved-${index}`,
    }));
    const oversized = savedReport();
    oversized.result.summary = "x".repeat(250_001);
    expect(() => checkpointAnalyzerReport(existing, oversized)).toThrow(
      "could not be saved"
    );
    expect(existing).toHaveLength(9);
    for (const report of existing)
      expect(
        findSavedAutonomousReview(
          { ...source, id: report.assetId },
          project.platform,
          existing
        )
      ).toBeDefined();
  });

  it("restores a paid checkpoint after speech failure and a fresh editor session", async () => {
    const input = fixture();
    let reports: SavedAnalyzerReport[] = [];
    const report = savedReport();
    report.result.review!.captions = "absent";
    report.result.review!.audio = "present";
    input.review.mockImplementation(async () => {
      reports = checkpointAnalyzerReport(reports, report);
      return report.result as never;
    });
    input.transcribe.mockRejectedValueOnce(new Error("Speech unavailable"));
    await expect(prepareAutonomousSources(input)).rejects.toThrow(
      "Speech unavailable"
    );
    const reopened = fixture();
    const restored = await prepareAutonomousSources({
      ...reopened,
      savedReports: JSON.parse(JSON.stringify(reports)),
    });
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(reopened.review).not.toHaveBeenCalled();
    expect(reopened.transcribe).toHaveBeenCalledTimes(1);
    expect(restored.analysis[0].observations[0].visualEvidence).toBe(
      report.result.insights[0].visualEvidence
    );
    expect(reports[0].result.provenance).toEqual(report.result.provenance);
    expect(project.transcript).toEqual([]);
  });
  it("replaces only the same source/platform checkpoint and rejects incomplete evidence", () => {
    const report = savedReport();
    const otherSource = { ...report, assetId: "other-source" };
    const otherPlatform = { ...report, platform: "youtube" };
    const newer = { ...report, createdAt: "2026-11-01T18:00:00Z" };
    const saved = checkpointAnalyzerReport(
      [report, otherSource, otherPlatform],
      newer
    );
    expect(saved.map(r => [r.assetId, r.platform, r.createdAt])).toEqual([
      [newer.assetId, newer.platform, newer.createdAt],
      [otherSource.assetId, otherSource.platform, otherSource.createdAt],
      [otherPlatform.assetId, otherPlatform.platform, otherPlatform.createdAt],
    ]);
    expect(() =>
      checkpointAnalyzerReport(saved, {
        ...newer,
        result: { ...newer.result, insights: [] },
      })
    ).toThrow("could not be saved");
    expect(saved).toHaveLength(3);
  });
  it("transcribes dialogue but never built-in/catalog sound or generated music during auto-edit", async () => {
    const input = fixture();
    const effect = {
      ...source,
      id: "check",
      kind: "audio",
      duration: 0.26227083333333334,
      variantGroupId: "builtin-audio:zen-check",
    } as Asset;
    const music = {
      ...source,
      id: "music",
      kind: "audio",
      provenance: { operation: "audio-generation" },
    } as Asset;
    const catalogSound = {
      ...effect,
      id: "catalog-sound",
      variantGroupId: "shared-catalog:stock-123456789012345678901234",
    };
    input.sources = [effect, music, catalogSound, source];
    input.project = {
      ...project,
      clips: [
        ...project.clips,
        ...[effect, music, catalogSound].map(asset => ({
          ...project.clips[0],
          id: asset.id,
          assetId: asset.id,
          track: "audio" as const,
          duration: asset.duration!,
        })),
      ],
    };
    input.transcribe.mockImplementation(async (asset?: Asset) => {
      if (asset?.id !== source.id)
        throw new Error("Sound effects must not be transcribed");
      return {
        transcript: "Actual speech",
        segments: [{ id: "word", text: "Actual speech", start: 0, end: 1 }],
      } as never;
    });
    const result = await prepareAutonomousSources({
      ...input,
      speechTiming: true,
    });
    expect(input.transcribe).toHaveBeenCalledTimes(1);
    expect(input.transcribe).toHaveBeenCalledWith(source);
    expect(result.working.clips).toEqual(input.project.clips);
    expect(result.working.sourceSpeech?.map(item => item.assetId)).toEqual([
      source.id,
    ]);
  });
  it("still transcribes a short uploaded voice without guessing its role from duration or filename", async () => {
    const input = fixture();
    const voice = {
      ...source,
      id: "voice",
      name: "ping.wav",
      kind: "audio",
      duration: 0.26,
    } as Asset;
    input.sources = [voice];
    input.project = {
      ...project,
      clips: [{ ...project.clips[0], assetId: voice.id, track: "audio" }],
    };
    await prepareAutonomousSources({ ...input, speechTiming: true });
    expect(input.transcribe).toHaveBeenCalledWith(voice);
  });
  it("upgrades an open editor's legacy cache from a new saved spatial review without inference", async () => {
    const input = fixture(),
      old = savedReport();
    old.result.review!.visualProtection = undefined;
    input.review.mockResolvedValue(old.result as never);
    const legacy = await prepareAutonomousSources({
      ...input,
      savedReports: [old],
    });
    expect(legacy.analysis[0].visualProtection?.coverage).toBe("unknown");
    const fresh = structuredClone(old);
    fresh.createdAt = "2026-10-26T10:00:00Z";
    fresh.result.review!.visualProtection = {
      version: 1,
      sourceDuration: 4,
      coverage: "complete",
      reviewedRanges: [{ start: 0, end: 4 }],
      regions: [],
      observedText: [],
    };
    const updated = await prepareAutonomousSources({
      ...input,
      savedReports: [old, fresh],
    });
    expect(updated.analysis[0].visualProtection?.coverage).toBe("complete");
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(input.transcribe).not.toHaveBeenCalled();
  });
  it("prepares the exact source from its complete saved review without another provider call", async () => {
    const input = fixture();
    const report = savedReport();
    input.review.mockRejectedValue(
      new Error("A duplicate purchase must not occur")
    );
    const result = await prepareAutonomousSources({
      ...input,
      savedReports: [report],
    });
    expect(input.review).not.toHaveBeenCalled();
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(result.analysis[0].observations).toEqual([
      {
        start: 0,
        end: 4,
        confidence: 0.8,
        visualEvidence: report.result.insights[0].visualEvidence,
        audioEvidence: report.result.insights[0].audioEvidence,
      },
    ]);
    expect(result.analysis[0].visualProtection?.coverage).toBe("complete");
    expect(JSON.stringify(result.analysis)).not.toContain(
      report.result.insights[0].improvement
    );
    expect(JSON.stringify(result.analysis)).not.toContain(
      report.result.insights[0].rationale
    );
    expect(result.working.sourceReviews?.[0]).toMatchObject({
      assetId: source.id,
      captions: "present",
      audio: "unknown",
    });
    result.analysis[0].observations[0].visualEvidence = "Edited local note";
    expect(report.result.insights[0].label).toBe("Opening question");
  });
  it.each([
    "source",
    "duration",
    "platform",
    "schema",
    "coverage",
    "story",
    "review",
  ])(
    "does not bypass preparation for mismatched or incomplete saved %s",
    async mismatch => {
      const input = fixture();
      const report = savedReport();
      if (mismatch === "source") report.assetId = "another-source";
      if (mismatch === "duration") report.duration = 5;
      if (mismatch === "platform") report.platform = "youtube";
      if (mismatch === "schema")
        report.result.schemaVersion = "legacy" as never;
      if (mismatch === "coverage") report.result.insights[0].end = 3;
      if (mismatch === "story") report.result.structure = [];
      if (mismatch === "review") report.result.review = undefined;
      await prepareAutonomousSources({ ...input, savedReports: [report] });
      expect(input.review).toHaveBeenCalledTimes(1);
    }
  );
  it("accepts native metadata precision and still buys missing speech preparation only", async () => {
    const input = fixture();
    const report = savedReport();
    report.result.review = {
      ...report.result.review!,
      captions: "absent",
      audio: "present",
    };
    expect(
      findSavedAutonomousReview(
        { ...source, duration: 4.000000001 },
        project.platform,
        [report]
      )
    ).toBeDefined();
    await prepareAutonomousSources({ ...input, savedReports: [report] });
    expect(input.review).not.toHaveBeenCalled();
    expect(input.transcribe).toHaveBeenCalledTimes(1);
  });
});
describe("auto-edit source preparation recovery", () => {
  it("holds only mapped phrases under an actual subtitle and keeps the full speech record", async () => {
    const input = fixture();
    input.project = {
      ...project, duration: 7,
      clips: [
        { ...project.clips[0], track: "video", start: 3, duration: 2, speed: 2 },
        { ...project.clips[0], id: "inset", track: "overlay", assetId: "inset",
          muted: true, start: 3.5, duration: 1, outPoint: 1 },
      ],
      sourceReviews: [{ assetId: "inset", captions: "present" }] as EditProject["sourceReviews"],
    };
    const segments = ["Before", "During", "Still covered", "After"].map((text, i) => ({
      id: String(i), text, start: i, end: i + 1,
    }));
    input.transcribe.mockResolvedValue({ transcript: "Script", segments } as never);
    const { working } = await prepareAutonomousSources(input);
    expect(working.transcript.map(c => [c.text, c.start, c.end])).toEqual([
      ["Before", 3, 3.5], ["After", 4.5, 5],
    ]);
    expect(working.sourceSpeech?.[0].segments).toEqual(segments);
    const solo = await prepareAutonomousSources({
      ...input, project: { ...input.project, trackSettings: [{ kind: "video", number: 1, soloPicture: true }] },
    });
    expect(solo.working.transcript).toHaveLength(4);
  });
  it("separates audible linked speech from hidden picture and silent lanes", async () => {
    const input = fixture();
    input.sources = [{ ...source, id: "sound", kind: "audio" }];
    input.project = {
      ...project,
      clips: [
        { ...project.clips[0], track: "video", linkId: "av", hidden: true },
        { ...project.clips[0], id: "sound", assetId: "sound", track: "audio", linkId: "av" },
      ],
      sourceReviews: [{ assetId: "source", captions: "present" }] as EditProject["sourceReviews"],
    };
    for (const trackSettings of [
      [{ kind: "audio" as const, number: 1, gain: 0 }],
      [{ kind: "video" as const, number: 1, soloSound: true }],
    ]) {
      const { working } = await prepareAutonomousSources({
        ...input, speechTiming: true, project: { ...input.project, trackSettings },
      });
      expect(working.transcript).toHaveLength(0);
      expect(input.transcribe).not.toHaveBeenCalled();
    }
    const { working } = await prepareAutonomousSources(input);
    expect(working.transcript.map(t => t.sourceClipId)).toEqual(["sound"]);
  });
  it("reconciles unavailable interval audio with overlapping timed words and rebuilds the final command facts", async () => {
    const input = fixture();
    const observations = [
      {
        start: 0,
        end: 1,
        visualEvidence: "Opening",
        audioEvidence:
          "Audio not supplied; speech inferred only from captions.",
      },
      {
        start: 1,
        end: 2,
        visualEvidence: "Pause",
        audioEvidence: "Audio could not be verified.",
      },
      {
        start: 2,
        end: 3,
        visualEvidence: "Demonstration",
        audioEvidence:
          "Audio could not be verified; A quiet piano bed plays at 0.5 volume.",
      },
      {
        start: 3,
        end: 4,
        visualEvidence: "Ending",
        audioEvidence: "A cymbal hit closes the segment.",
      },
    ];
    input.review.mockResolvedValue({
      summary: "Picture review",
      review: {
        captions: "present",
        audio: "unknown",
        audioNote: "A quiet piano bed plays under the speaker.",
      },
      insights: observations,
      retention: [],
    } as never);
    input.transcribe.mockResolvedValue({
      transcript: "First last",
      segments: [
        {
          id: "spanning",
          start: 0,
          end: 3,
          text: "First last",
          words: [
            { text: "First", start: 0.2, end: 0.8 },
            { text: "last", start: 2.2, end: 2.8 },
          ],
        },
        {
          id: "ending",
          start: 3.1,
          end: 3.5,
          text: "Done",
          words: [{ text: "Done", start: 3.1, end: 3.5 }],
        },
        { id: "invalid", start: -2, end: -1, text: "Invalid speech" },
      ],
    } as never);
    const result = await prepareAutonomousSources({
      ...input,
      captions: false,
      speechTiming: true,
    });
    const review = result.working.sourceReviews![0];
    const facts = result.analysis[0].observations;
    expect(facts).toEqual(review.observations);
    expect(facts[0].audioEvidence).toContain(
      'Measured source speech (0.2–0.8s): "First"'
    );
    expect(facts[0].audioEvidence).not.toMatch(
      /not supplied|inferred|last|Invalid/
    );
    expect(facts[1].audioEvidence).toBe(observations[1].audioEvidence);
    expect(facts[2].audioEvidence).toContain(
      "A quiet piano bed plays at 0.5 volume."
    );
    expect(facts[2].audioEvidence).toContain(
      'Measured source speech (2.2–2.8s): "last"'
    );
    expect(facts[2].audioEvidence).not.toContain("could not be verified");
    expect(facts[3].audioEvidence).toBe(observations[3].audioEvidence);
    expect(facts[0].audioEvidence).toContain(
      "Transcription does not assess music or noise."
    );
    expect(review.audioNote).toContain(
      "A quiet piano bed plays under the speaker."
    );
    expect(review.moments[0].note).toContain('"First"');
    expect(review.moments[0].note).not.toContain("not supplied");
    expect(observations[0].audioEvidence).toContain("not supplied");
    expect(input.transcribe).toHaveBeenCalledTimes(1);
  });

  it("uses existing source speech without buying it again and does not assign an untimed phrase to a partial interval", async () => {
    const input = fixture(),
      report = savedReport();
    report.result.insights = [
      { ...report.result.insights[0], start: 0, end: 1 },
      { ...report.result.insights[0], start: 1, end: 3 },
      { ...report.result.insights[0], start: 3, end: 4 },
    ];
    const result = await prepareAutonomousSources({
      ...input,
      speechTiming: true,
      project: {
        ...project,
        sourceSpeech: [
          {
            assetId: source.id,
            segments: [
              {
                id: "measured",
                start: 0.5,
                end: 2.5,
                text: "Whole measured phrase",
              },
            ],
          },
        ],
      },
      savedReports: [report],
    });
    expect(input.review).not.toHaveBeenCalled();
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(result.analysis[0].observations[0].audioEvidence).toContain(
      "exact speech timing and words within this interval are not established"
    );
    expect(result.analysis[0].observations[0].audioEvidence).not.toContain(
      "Whole measured phrase"
    );
    expect(result.analysis[0].observations[1].audioEvidence).not.toContain(
      "Whole measured phrase"
    );
    expect(result.analysis[0].observations[2].audioEvidence).toBe(
      report.result.insights[2].audioEvidence
    );
    expect(result.analysis[0].observations).toEqual(
      result.working.sourceReviews![0].observations
    );
  });

  it("does not turn an empty transcript into interval speech evidence", async () => {
    const input = fixture(),
      report = savedReport();
    input.transcribe.mockResolvedValue({
      transcript: "",
      segments: [],
    } as never);
    const result = await prepareAutonomousSources({
      ...input,
      speechTiming: true,
      savedReports: [report],
    });
    expect(result.analysis[0].observations[0].audioEvidence).toBe(
      report.result.insights[0].audioEvidence
    );
    expect(result.working.sourceReviews![0].audio).toBe("unknown");
  });

  it("retains actual picture/audio observations instead of only editorial rationale", async () => {
    const input = fixture();
    const observed = {
      start: 0,
      end: 4,
      role: "proof",
      visualEvidence: "A working prototype opens",
      audioEvidence: "The speaker explains the result",
      rationale: "A demonstration supports the claim",
    };
    input.review.mockResolvedValue({
      summary: "Observed",
      review: { captions: "absent", audio: "present" },
      retention: [{ start: 0, end: 4, note: observed.rationale }],
      insights: [observed],
    } as never);
    const result = await prepareAutonomousSources(input);
    expect(result.analysis[0].observations).toEqual([
      {
        start: 0,
        end: 4,
        confidence: null,
        visualEvidence: observed.visualEvidence,
        audioEvidence: observed.audioEvidence,
      },
    ]);
    expect(result.working.sourceReviews?.[0].moments[0].note).toContain(
      observed.visualEvidence
    );
    expect(result.working.sourceReviews?.[0].moments[0].note).toContain(
      observed.audioEvidence
    );
    expect(result.working.sourceReviews?.[0].moments[0].note).not.toContain(
      observed.rationale
    );
  });
  it("uses the source waveform once for new captions, maps both boundaries through speed, and protects authored cues", async () => {
    const peaks = new Float32Array(400);
    peaks.fill(0.25, 173, 261);
    const waveform = vi.fn(async () => ({ duration: 4, peaks }));
    const original = {
      id: "speech", text: "Hello world.", start: 1, end: 2.5,
      words: [{ text: "Hello", start: 1, end: 2 }, { text: "world.", start: 2, end: 2.5 }],
    };
    const authored = { id: "custom", sourceClipId: "clip", text: "My timing", start: 0.1, end: 3.8 };
    const input = {
      ...fixture(), waveform,
      project: {
        ...project, transcript: [authored],
        sourceSpeech: [{ assetId: source.id, segments: [original] }],
        clips: [...project.clips, { ...project.clips[0], id: "repeat", start: 5, inPoint: 1, duration: 1.5, speed: 2 }],
      },
    };
    const prepared = (await prepareAutonomousSources(input)).working;
    expect(prepared.transcript).toContainEqual(authored);
    expect(prepared.sourceSpeech).toEqual(input.project.sourceSpeech);
    expect(prepared.transcript[1]).toMatchObject({
      sourceClipId: "repeat", text: "Hello world.", start: 5.335, end: 5.835,
      words: [{ text: "Hello", start: 5.335, end: 5.5 }, { text: "world.", start: 5.5, end: 5.835 }],
    });
    await prepareAutonomousSources(input);
    expect(waveform).toHaveBeenCalledTimes(1);
    expect(input.transcribe).not.toHaveBeenCalled();
    const fresh = { ...fixture(), waveform: vi.fn(), transcribe: async () => ({
      segments: [original], transcript: original.text, waveform: { duration: 4, peaks }
    }) };
    expect((await prepareAutonomousSources(fresh)).working.transcript[0]).toMatchObject({ start: 1.67, end: 2.67 });
    expect(fresh.waveform).not.toHaveBeenCalled();
  });
  it("prepares missing speech from another source without replacing existing captions", async () => {
    const input = fixture();
    const existing = {
      id: "kept",
      sourceClipId: "other-clip",
      start: 5,
      end: 6,
      text: "Keep my wording",
    };
    input.project = {
      ...project,
      clips: [
        ...project.clips,
        { ...project.clips[0], id: "other-clip", assetId: "other", start: 5 },
      ],
      transcript: [existing],
    };
    const result = await prepareAutonomousSources(input);
    expect(input.transcribe).toHaveBeenCalledTimes(1);
    expect(result.working.transcript).toContainEqual(existing);
    expect(result.working.transcript).toContainEqual(
      expect.objectContaining({ sourceClipId: "clip", text: "Actual speech" })
    );
  });
  it("keeps authored captions on one occurrence while captioning another occurrence of the same source", async () => {
    const input = fixture();
    input.project = {
      ...project,
      clips: [
        ...project.clips,
        { ...project.clips[0], id: "repeat", start: 5 },
      ],
      transcript: [
        {
          id: "kept",
          sourceClipId: "clip",
          start: 0,
          end: 1,
          text: "Authored",
        },
      ],
    };
    const result = await prepareAutonomousSources(input);
    expect(result.working.transcript.map(s => s.sourceClipId)).toEqual([
      "clip",
      "repeat",
    ]);
  });
  it("does not transcribe muted media", async () => {
    const input = fixture();
    input.project = {
      ...project,
      clips: project.clips.map(c => ({ ...c, muted: true })),
    };
    await prepareAutonomousSources(input);
    expect(input.transcribe).not.toHaveBeenCalled();
  });
  it("reviews all pictures before transcribing audio, independent of Library order", async () => {
    const input = fixture();
    const audio = { ...source, id: "sound", kind: "audio" } as Asset;
    input.sources = [audio, source];
    input.project = {
      ...project,
      clips: [
        {
          ...project.clips[0],
          id: "audio",
          assetId: "sound",
          track: "audio",
          linkId: "av",
        },
        { ...project.clips[0], linkId: "av" },
      ],
    };
    input.review.mockResolvedValue({
      summary: "Already captioned",
      review: { captions: "present", audio: "present" },
      retention: [],
    } as never);
    await prepareAutonomousSources(input);
    expect(input.transcribe).not.toHaveBeenCalled();
  });
  it("reuses completed review and transcription after a later planning failure", async () => {
    const input = fixture();
    const first = await prepareAutonomousSources(input);
    const second = await prepareAutonomousSources(input);
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(input.transcribe).toHaveBeenCalledTimes(1);
    expect(first.working.transcript).toEqual(second.working.transcript);
    expect(second.working.transcript).toHaveLength(1);
    expect(project.transcript).toEqual([]);
  });
  it("does not repeat a completed review when speech preparation fails", async () => {
    const input = fixture();
    input.transcribe.mockRejectedValueOnce(new Error("Speech unavailable"));
    await expect(prepareAutonomousSources(input)).rejects.toThrow(
      "Speech unavailable"
    );
    await prepareAutonomousSources(input);
    expect(input.review).toHaveBeenCalledTimes(1);
    expect(input.transcribe).toHaveBeenCalledTimes(2);
  });
  it("never reuses another workspace, language, platform or changed source", async () => {
    const input = fixture();
    await prepareAutonomousSources(input);
    await prepareAutonomousSources({
      ...input,
      context: "other/brand/project/en",
    });
    await prepareAutonomousSources({
      ...input,
      sources: [{ ...source, size: 101 }],
    });
    await prepareAutonomousSources({
      ...input,
      project: { ...project, platform: "tiktok" },
    });
    expect(input.review).toHaveBeenCalledTimes(4);
  });
  it("starts no further step after cancellation while reviewing", async () => {
    const input = fixture();
    const controller = new AbortController();
    input.checkpoint = vi.fn(() => controller.signal.throwIfAborted());
    input.review.mockImplementation(async () => {
      controller.abort();
      return {} as never;
    });
    await expect(prepareAutonomousSources(input)).rejects.toThrow();
    expect(input.transcribe).not.toHaveBeenCalled();
    expect(input.cache.reviews.size).toBe(0);
  });
  it.each(["captions", "audio"])(
    "avoids buying speech timing when source %s makes it unnecessary",
    async field => {
      const input = fixture();
      input.review.mockResolvedValue({
        summary: "Observed",
        review: {
          captions: field === "captions" ? "present" : "absent",
          audio: field === "audio" ? "absent" : "present",
        },
        retention: [],
      } as never);
      await prepareAutonomousSources(input);
      expect(input.transcribe).not.toHaveBeenCalled();
    }
  );
});
