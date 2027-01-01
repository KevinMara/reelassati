import { sourceReviewFacts } from "../contracts/source-review";
import { LOCAL_SILENCE_CHECK } from "../contracts/local-speech-model";
import { expect, it } from "vitest";
import type { SavedAnalyzerReport } from "../contracts/analyzer-report";
import { directAnalyzerDigest } from "../contracts/analyzer-return";
import { AI_COMPLIANCE_POLICY_VERSION } from "../contracts/compliance";
import {
  planningSourceProof,
  type PlanningSourceProof,
} from "../contracts/planning-source-proof";
import {
  analysisEvidenceKey,
  analysisReceiptKey,
  analysisSourceKey,
  analysisSourceVersion,
} from "../contracts/source-analysis";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "../contracts/workspace";
import {
  unfiledReview,
  planningReviewChecks,
  matchesReviewedObject,
} from "./planning-source-proof";
import { reconcileSourceAnalyses } from "./source-analysis";

const scope = { ownerEmail: "one@example.test", brandId: "first" };
const original = new Uint8Array([0, 2, 4, 8]).buffer;
const current = { size: original.byteLength, httpEtag: '"live"' };
const createdAt = "2026-03-01T00:00:00.000Z";
const row = {
  created_at: createdAt,
  content_type: "video/mp4",
  bytes: current.size,
};
function fixture(audioEvidence = "Knock.") {
  const assets = ["one", "two"].map(id => ({
    id,
    createdAt,
    kind: "video",
    contentType: row.content_type,
    size: current.size,
    duration: 4,
    status: "ready",
  })) as Asset[];
  const observations = [
    {
      start: 0,
      end: 4,
      visualEvidence: "Door opens.",
      audioEvidence,
      confidence: 1,
    },
  ];
  const project = {
    id: "cut",
    platform: "instagram",
    duration: 8,
    clips: assets.map((a, i) => ({
      id: "clip" + i,
      track: "video",
      start: i * 4,
      assetId: a.id,
      duration: 4,
      inPoint: 0,
      outPoint: 4,
    })),
    sourceReviews: assets.map(a => ({
      assetId: a.id,
      observations: structuredClone(observations),
    })),
  } as EditProject;
  const records = assets.map(({ id }) => ({
    assetId: id,
    recordId: "signed-" + id,
  }));
  const analyzerReports = records.map(({ assetId, recordId }, i) => {
    const result = {
      summary: "A door",
      insights: structuredClone(observations),
      structure: [],
      review: {},
      provenance: {
        recordId,
        operation: "video-analysis",
        policyVersion: AI_COMPLIANCE_POLICY_VERSION,
      },
      coverage: {
        input: "full-duration-original",
        durationSeconds: 4,
        providerFrameSampling: "provider-controlled",
      },
    } as unknown as SavedAnalyzerReport["result"];
    result.sourceAnalysis = {
      version: 1,
      transport: "original",
      language: "en",
      provenanceRecordId: recordId,
      reviewedSha256: directAnalyzerDigest(original)!,
      sourceVersion: analysisSourceVersion(current.httpEtag)!,
      sourceKey: analysisSourceKey(scope, assets[i], project.platform),
      evidenceKey: analysisEvidenceKey(result, 4),
    };
    return {
      assetId,
      platform: project.platform,
      createdAt,
      duration: 4,
      result,
    };
  });
  const brandKit = {
    name: "My studio",
    voice: "Plain",
  } as WorkspaceDocument["brandKit"];
  const workspace = { assets, brandKit, analyzerReports };
  const saved = structuredClone(project);
  const proof = planningSourceProof(project, brandKit, [...records].reverse());
  const check = (input: PlanningSourceProof = proof) =>
    planningReviewChecks(input, workspace, saved, project, scope);
  return { saved, project, workspace, records, proof, check };
}

it("binds the reference order to the footage and the original saved clock, independent of Library order", () => {
  const { records, proof, check, workspace, saved, project } = fixture();
  expect(proof.records).toEqual(records);
  expect(JSON.stringify(proof)).not.toContain(scope.ownerEmail);
  expect(JSON.stringify(proof)).not.toContain(workspace.brandKit.voice);
  workspace.assets.reverse();
  workspace.analyzerReports.reverse();
  expect(check()?.size).toBe(2);
  expect(check({ ...proof, records: [...records].reverse() })).toBeUndefined();
  expect(
    check({ ...proof, records: [records[0], records[0]] })
  ).toBeUndefined();
  expect(check({ ...proof, records: [records[0]] })).toBeUndefined();
  expect(check({ ...proof, copy: records[0].recordId })).toBeUndefined();
  for (const wrong of [
    { ...scope, brandId: "other" },
    { ...scope, ownerEmail: "another@example.test" },
  ])
    expect(
      planningReviewChecks(proof, workspace, saved, project, wrong)
    ).toBeUndefined();
  for (const change of [
    { id: "new" },
    { platform: "youtube" },
    { duration: 7 },
    { clips: [...saved.clips].reverse() },
    { clips: [...saved.clips, saved.clips[0]] },
    { clips: saved.clips.map(c => ({ ...c, muted: true })) },
    { clips: saved.clips.map(c => ({ ...c, speed: 2 })) },
    { clips: saved.clips.map(c => ({ ...c, inPoint: 1 })) },
    { trackSettings: [{ kind: "video", number: 1, soloPicture: true }] },
  ])
    expect(
      planningReviewChecks(
        proof,
        workspace,
        { ...saved, ...change } as EditProject,
        project,
        scope
      )
    ).toBeUndefined();
  workspace.brandKit.voice = "New direction";
  expect(check()).toBeUndefined();
});

it("checks actual read bytes and strong version independently, even if a one-byte range would pass", () => {
  const entry = fixture().check()!.get("one")!;
  expect(matchesReviewedObject(entry, row, current)).toBe(true);
  expect(matchesReviewedObject(entry, row, current, original)).toBe(true);
  for (const wrong of [
    null,
    { ...current, size: 3 },
    { ...current, httpEtag: 'W/"live"' },
    { ...current, httpEtag: '"other"' },
  ])
    expect(matchesReviewedObject(entry, row, wrong, original)).toBe(false);
  expect(
    matchesReviewedObject(
      entry,
      row,
      current,
      new Uint8Array([0, 2, 4, 9]).buffer
    )
  ).toBe(false);
  expect(matchesReviewedObject(entry, row, current, new ArrayBuffer(3))).toBe(
    false
  );
  expect(
    matchesReviewedObject(
      entry,
      { ...row, created_at: "other" },
      current,
      original
    )
  ).toBe(false);
  expect(matchesReviewedObject(entry, null, current, original)).toBe(false);
});

it("checks observations on the source clock and allows independently measured speech", () => {
  const { project, check } = fixture();
  const note = project.sourceReviews![0].observations![0];
  expect(check()?.size).toBe(2);
  note.audioEvidence = "Changed";
  expect(check()).toBeUndefined();
  project.sourceSpeech = [
    { assetId: "one", segments: [{ start: 0, end: 1, text: "Come in" }] },
  ] as EditProject["sourceSpeech"];
  expect(check()).toBeUndefined();
  note.audioEvidence = "Knock.";
  expect(check()?.size).toBe(2);
  note.visualEvidence = "Changed";
  expect(check()).toBeUndefined();
  note.visualEvidence = "Door opens.";
  note.start = 1;
  expect(check()).toBeUndefined();
});

it("restores policy only from authenticated rows and refuses a missing or revoked report", () => {
  const { workspace, check, records } = fixture();
  const reports = workspace.analyzerReports;
  const authentic = reports.map(
    ({ result }) =>
      [
        result.provenance.recordId,
        {
          entity_type: "analysis",
          operation: "video-analysis",
          policy_version: AI_COMPLIANCE_POLICY_VERSION,
          metadata_json: JSON.stringify({
            sourceAnalysisKey: analysisReceiptKey(result.sourceAnalysis!),
          }),
        },
      ] as const
  );
  const signed = new Map(authentic);
  reconcileSourceAnalyses(reports, signed);
  expect(check()?.size).toBe(2);
  const id = records[0].recordId;
  reconcileSourceAnalyses(
    reports,
    new Map([
      ...signed,
      [id, { ...signed.get(id)!, policy_version: "previous" }],
    ])
  );
  expect(reports[0].result.provenance.policyVersion).toBe("previous");
  expect(check()).toBeUndefined();
  reconcileSourceAnalyses(reports, signed);
  expect(check()?.size).toBe(2);
  signed.delete(id);
  reconcileSourceAnalyses(reports, signed);
  expect(reports[0].result.sourceAnalysis).toBe(false);
  expect(check()).toBeUndefined();
  reports.shift();
  expect(check()).toBeUndefined();
});

it("accepts only measured words at the given original timestamps, retaining an observed sound", () => {
  const { project, check } = fixture("Knock. Audio not verified.");
  const note = project.sourceReviews![0].observations![0];
  const speech = {
    assetId: "one",
    segments: [
      {
        start: 0,
        end: 2,
        text: "Come in",
        words: [
          { text: "Come", start: 0.1, end: 0.5 },
          { text: "in", start: 0.7, end: 1 },
        ],
      },
    ],
  };
  project.sourceSpeech = [speech] as EditProject["sourceSpeech"];
  note.audioEvidence =
    'Knock. Measured source speech (0.1–1s): "Come in". Transcription does not assess music or noise.';
  expect(check()?.size).toBe(2);
  const observed = note.audioEvidence;
  for (const changed of [
    observed.replace("0.1", "0.2"),
    observed.replace("Come", "Stay"),
    observed.slice(7),
  ]) {
    note.audioEvidence = changed;
    expect(check()).toBeUndefined();
  }
  note.audioEvidence = observed;
  speech.segments[0].words[0].start = 0.2;
  expect(check()).toBeUndefined();
  speech.segments[0].words[0].start = 0.1;
  Object.assign(speech, {
    provenance: { humanReview: { status: "rejected" } },
  });
  expect(check()).toBeUndefined();
});

it("allows a complete digital silence observation, never from empty recognition alone", () => {
  const { project, check } = fixture("Audio not verified.");
  project.sourceReviews![0].observations![0].audioEvidence =
    "Digital silence measured across all decoded channels of this source.";
  const provenance = {
    recordId: "local",
    operation: "transcription",
    provider: "Local browser",
    model: LOCAL_SILENCE_CHECK,
    origin: "standard-edit",
  };
  project.sourceSpeech = [
    { assetId: "one", segments: [], provenance },
  ] as EditProject["sourceSpeech"];
  expect(check()?.size).toBe(2);
  Object.assign(provenance, { model: "recognition" });
  expect(check()).toBeUndefined();
});

it("recognizes the pre-upgrade full source handoff after its checkpoint was removed", () => {
  const { project, workspace } = fixture();
  const note = project.sourceReviews![0];
  project.sourceReviews = [note];
  expect(unfiledReview(project, [])).toBe(false);
  const recorded = sourceReviewFacts(note);
  project.sourceReviews = [recorded];
  expect(unfiledReview(project, [])).toBe(true);
  expect(unfiledReview(project, workspace.analyzerReports)).toBe(false);
  const other = workspace.analyzerReports.map(r => ({
    ...r,
    platform: "other",
  }));
  expect(unfiledReview(project, other)).toBe(true);
  expect(unfiledReview({ ...project, sourceReviews: [] }, undefined)).toBe(
    false
  );
  expect(unfiledReview({ ...project, clips: [] }, undefined)).toBe(false);
  const earlier = structuredClone(workspace.analyzerReports);
  delete earlier[0].result.sourceAnalysis;
  expect(unfiledReview(project, earlier)).toBe(false);
  project.sourceReviews = [
    {
      ...recorded,
      moments: [{ start: 0, end: 4, note: "Creator's own notes." }],
    },
  ];
  expect(unfiledReview(project, undefined)).toBe(false);
});
