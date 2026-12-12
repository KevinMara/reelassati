import { describe, expect, it } from "vitest";
import { editPlanningMedia } from "../contracts/edit-planning-media";
import {
  sourceReviewFacts,
  type SourceReview,
} from "../contracts/source-review";
import type { Asset } from "../contracts/workspace";
import { plannerReviewPayload } from "./planner-review-payload";

function review(assetId = "target"): SourceReview {
  return {
    assetId,
    reviewedAt: "2026-12-08",
    summary: "PRIVATE_RECOMMENDATION",
    moments: [{ start: 0, end: 1, note: "PRIVATE_LEGACY_NOTE" }],
    captions: "absent",
    captionNote: "Interface instructions only.",
    audio: "present",
    audioNote: "Spoken demonstration.",
    visualProtection: {
      version: 1,
      sourceDuration: 4,
      coverage: "complete",
      reviewedRanges: [{ start: 0, end: 4 }],
      regions: [],
      observedText: [
        { id: "label", start: 1, end: 2, text: "完成", confidence: 1 },
      ],
    },
    observations: [
      {
        start: 0,
        end: 1,
        visualEvidence: "",
        audioEvidence: "Ascolta.",
        confidence: null,
      },
      {
        start: 1,
        end: 2,
        visualEvidence: "完成",
        audioEvidence: "",
        confidence: 0,
      },
      {
        start: 2,
        end: 4,
        visualEvidence: "Marker moves.",
        audioEvidence: "Click.\nPause.",
        confidence: 1,
      },
    ],
  };
}

function asset(id: string): Asset {
  return {
    id,
    name: id + ".mp4",
    kind: "video",
    duration: 4,
    width: 720,
    height: 1280,
    status: "ready",
    size: 128,
    contentType: "video/mp4",
    url: "/PRIVATE_ASSET_URL",
    createdAt: "2026-12-08",
  };
}

// Restore using only serialized fields, independently of sourceReviewFacts.
function expand(payload: ReturnType<typeof plannerReviewPayload>) {
  const full = (r: Omit<SourceReview, "moments">) => ({
    ...r,
    moments: (r.observations ?? []).map(o => ({
      start: o.start,
      end: o.end,
      note: [
        o.visualEvidence && "Observed picture: " + o.visualEvidence,
        o.audioEvidence && "Observed audio: " + o.audioEvidence,
      ]
        .filter(Boolean)
        .join("\n"),
    })),
  });
  const sourceReviews = payload.sourceReviews?.map(full);
  const libraryMedia = payload.libraryMedia.map(item => {
    if ("sourceReviewIndex" in item) {
      const { sourceReviewIndex, ...rest } = item;
      return { ...rest, evidence: sourceReviews![sourceReviewIndex] };
    }
    return item.evidence ? { ...item, evidence: full(item.evidence) } : item;
  });
  return { ...(sourceReviews && { sourceReviews }), libraryMedia };
}

function roundTrip(
  reviews: SourceReview[] | undefined,
  libraryReviews: SourceReview[]
) {
  const sourceReviews = reviews?.map(sourceReviewFacts);
  const libraryMedia = editPlanningMedia(
    [asset("target"), asset("other"), asset("no-review")],
    [{ sourceReviews: libraryReviews }]
  );
  const before = JSON.stringify({ sourceReviews, libraryMedia });
  const payload = plannerReviewPayload(sourceReviews, libraryMedia);
  expect(JSON.stringify({ sourceReviews, libraryMedia })).toBe(before);
  const wire = JSON.stringify(payload);
  expect(wire).not.toContain("PRIVATE_");
  expect(wire).not.toContain('"moments"');
  expect(expand(JSON.parse(wire))).toStrictEqual(JSON.parse(before));
  return { wire, payload, before };
}

describe("K3 edit-plan review payload", () => {
  it("shares only exact factual matches and keeps all timed picture, audio and protected text", () => {
    const current = review();
    const { wire, payload, before } = roundTrip(
      [review("other"), current],
      [structuredClone(current), review("other")]
    );
    expect(payload.libraryMedia).toMatchObject([
      { assetId: "target", sourceReviewIndex: 1 },
      { assetId: "other", sourceReviewIndex: 0 },
      { assetId: "no-review" },
    ]);
    expect(payload.sourceReviews?.[1].observations).toStrictEqual(
      current.observations
    );
    expect(
      payload.sourceReviews?.[1].visualProtection?.observedText[0].text
    ).toBe("完成");
    expect(payload.reviewGuide).toContain("project.sourceReviews");
    expect(wire.length).toBeLessThan(before.length);
  });
  it.each([
    "newer",
    "older",
    "picture",
    "sound",
    "confidence",
    "protected text",
    "caption note",
  ])(
    "preserves a distinct library review of the same asset (%s)",
    difference => {
      const other = review();
      if (difference === "newer") other.reviewedAt = "2026-12-10";
      if (difference === "older") other.reviewedAt = "2026-12-06";
      if (difference === "picture")
        other.observations![1].visualEvidence = "New frame";
      if (difference === "sound")
        other.observations![0].audioEvidence = "Other words";
      if (difference === "confidence") other.observations![0].confidence = 0;
      if (difference === "protected text")
        other.visualProtection!.observedText[0].text = "Δ";
      if (difference === "caption note")
        other.captionNote = "Different caption evidence.";
      const { payload } = roundTrip([review()], [other]);
      expect(payload.libraryMedia[0]).toHaveProperty("evidence");
      expect(payload.libraryMedia[0]).not.toHaveProperty("sourceReviewIndex");
      expect(payload).not.toHaveProperty("reviewGuide");
    }
  );
  it("keeps absent, empty, unreviewed and multiple same-asset review cases distinct", () => {
    const empty = { ...review(), observations: [] };
    roundTrip(undefined, [empty]);
    roundTrip([], []);
    const { payload } = roundTrip([empty, review()], [review()]);
    expect(payload.libraryMedia[0]).toHaveProperty("sourceReviewIndex", 1);
    expect(payload.libraryMedia[2]).not.toHaveProperty("sourceReviewIndex");
  });
});
