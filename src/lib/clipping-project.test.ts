import { describe, expect, it } from "vitest";
import { buildEditorialSpeechEvidence } from "@contracts/editorial-evidence";
import type { SourceSpeech } from "@contracts/source-speech";
import { savedSourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject } from "@contracts/workspace";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import type { SourceReview } from "@contracts/source-review";
import { clippingCaptionReview, createClippingProject, protectedShortReview } from "./clipping-project";

const asset: Asset = {
  id: "original",
  name: "Workshop.mp4",
  kind: "video",
  status: "ready",
  contentType: "video/mp4",
  size: 20_000,
  duration: 16.5,
  width: 1920,
  height: 1080,
  url: "/library/original",
  createdAt: "",
};
const input = { asset, start: 10, end: 15.5, title: "Tuesday" };
const speech: SourceSpeech = {
  assetId: asset.id,
  segments: [
    { id: "first", start: 1, end: 2, text: "Friday" },
    {
      id: "boundary",
      start: 8,
      end: 12,
      text: "Wrong. Starts Tuesday.",
      words: [
        { text: "Wrong.", start: 8, end: 9 },
        { text: "Starts", start: 9.8, end: 10.2 },
        { text: "Tuesday.", start: 11, end: 12 },
      ],
    },
    { id: "static", start: 13, end: 14, text: "Bring a notebook." },
    {
      id: "last",
      start: 15,
      end: 16.5,
      text: "Pencil. Goodbye.",
      words: [
        { text: "Pencil.", start: 15, end: 15.6 },
        { text: "Goodbye.", start: 16, end: 16.5 },
      ],
    },
  ],
};

describe("subtitles already in the picture", () => {
  const review: SourceReview = {
    assetId: asset.id, reviewedAt: "2026-03-01", captions: "present", captionNote: "Open subtitles",
    audio: "present", audioNote: "", summary: "Old recommendations", moments: [],
    visualProtection: {
      version: 1, sourceDuration: asset.duration!, coverage: "complete", observedText: [],
      reviewedRanges: [{start: 0, end: asset.duration!}],
      regions: [{id:"text",kind:"text",start:8,end:16,confidence:.95,
        rect: {x:.15,y:.8,width:.7,height:.1}}],
    },
  };
  const linked = (...sourceReviews: SourceReview[]) => ({
    projects: [{sourceReviews} as EditProject],
  });
  it("keeps measured speech and source facts without generating a second set of captions", () => {
    const captionReview = clippingCaptionReview(linked(review), asset, speech);
    const short = createClippingProject({
      ...input, sourceSpeech: speech, captionReview, keepFullSourceSpeech: false,
    });
    expect(short.transcript).toEqual([]);
    expect(short.sourceSpeech?.[0].segments).toEqual(speech.segments.slice(1));
    expect(short.sourceReviews?.[0]).toMatchObject({assetId: asset.id, captions:"present", summary:""});
    expect(review.summary).toBe("Old recommendations");
    expect(protectedShortReview(captionReview, speech, 0, 7)).toBeUndefined();
  });
  it("leaves explicit subtitle files editable and never borrows a different source's review", () => {
    expect(clippingCaptionReview(linked(review), asset, speech, speech)).toBeUndefined();
    expect(clippingCaptionReview(linked({...review, assetId:"other"}), asset, speech)).toBeUndefined();
    expect(clippingCaptionReview(linked({...review, visualProtection:{
      ...review.visualProtection!,sourceDuration:40,
    }}), asset, speech)).toBeUndefined();
    expect(clippingCaptionReview(linked(review, {
      ...review, reviewedAt:"2026-03-11", captions:"absent",
    }), asset, speech)).toBeUndefined();
    expect(createClippingProject({...input, sourceSpeech:speech}).transcript.length).toBeGreaterThan(0);
  });
  it("can use a matching Analyzer report without copying the proposals or unrelated reports", () => {
    const forReport = (id = asset.id, duration = asset.duration) => clippingCaptionReview({
      projects: [], analyzerReports: [{
        assetId:id, duration, createdAt:review.reviewedAt, result:{review,insights:[]},
      } as unknown as SavedAnalyzerReport],
    }, asset, speech);
    expect(forReport()).toMatchObject({assetId:asset.id, captions:"present",summary:""});
    expect(forReport("other")).toBeUndefined();
    expect(forReport(asset.id, 23)).toBeUndefined();
  });
});

describe("editable clipping projects", () => {
  it("keeps a sibling short's source words without treating an excerpt as a complete recording", () => {
    const full = createClippingProject({
      ...input,
      projectId: "full",
      sourceSpeech: speech,
    });
    const sibling = createClippingProject({
      ...input,
      projectId: "sibling",
      sourceSpeech: speech,
      keepFullSourceSpeech: false,
    });
    const stored = sibling.sourceSpeech![0];
    expect(stored.range).toEqual({ start: 10, end: 15.5 });
    expect(stored.segments.map(s => s.id)).toEqual([
      "boundary",
      "static",
      "last",
    ]);
    expect(sibling.transcript).toEqual(
      full.transcript.map(s => ({ ...s, sourceClipId: sibling.clips[0].id }))
    );
    expect(savedSourceSpeech(sibling, asset.id)).toBe(stored);
    const expanded = {
      ...sibling,
      clips: [{ ...sibling.clips[0], inPoint: 0 }],
    };
    expect(savedSourceSpeech(expanded, asset.id)).toBeUndefined();
    expect(savedSourceSpeech(expanded, asset.id, [full])).toBe(
      full.sourceSpeech![0]
    );
    expect(
      savedSourceSpeech({ ...full, sourceSpeech: [] }, asset.id, [sibling])
    ).toBeUndefined();
  });
  it("keeps the original footage and complete original geometry within an editable vertical canvas", () => {
    const project = createClippingProject({
      ...input,
      projectId: "short",
      sourceSpeech: speech,
    });
    expect(project).toMatchObject({
      id: "short",
      title: "Tuesday",
      aspectRatio: "9:16",
      activeAssetId: asset.id,
      duration: 5.5,
      playhead: 0,
    });
    const [clip] = project.clips;
    expect(clip).toMatchObject({
      assetId: asset.id,
      track: "video",
      start: 0,
      inPoint: 10,
      outPoint: 15.5,
      duration: 5.5,
      fit: "contain",
      speed: 1,
      muted: false,
      locked: false,
      volume: 1,
    });
    expect(project.transcript.map(cue => cue.text)).toEqual([
      "Starts Tuesday.",
      "Bring a notebook.",
      "Pencil.",
    ]);
    expect(project.transcript.every(cue => cue.sourceClipId === clip.id)).toBe(
      true
    );
    expect(project.transcript[0].words?.[0].start).toBe(0);
    expect(project.transcript[0].words?.[0].end).toBeCloseTo(0.2);
    expect(project.transcript.at(-1)?.words?.[0]).toEqual({
      text: "Pencil.",
      start: 5,
      end: 5.5,
    });
    expect(project.sourceSpeech).toEqual([speech]);
    const reopened = JSON.parse(JSON.stringify(project));
    expect(
      buildEditorialSpeechEvidence(reopened).map(cue => cue.sourceStart)
    ).toEqual([10, 13, 15]);
    project.sourceSpeech![0].segments[0].text = "Changed";
    expect(speech.segments[0].text).toBe("Friday");
  });

  it("omits unmeasured partial sentences and words belonging to another source", () => {
    const project = createClippingProject({
      ...input,
      sourceSpeech: {
        assetId: asset.id,
        segments: [
          { id: "intersects", start: 9, end: 12, text: "Before and after" },
          { id: "ends-at-in", start: 9, end: 10, text: "Before" },
          { id: "starts-at-out", start: 15.5, end: 16, text: "After" },
        ],
      },
    });
    expect(project.transcript).toEqual([]);
    const unrelated = createClippingProject({
      ...input,
      sourceSpeech: { ...speech, assetId: "other" },
    });
    expect(unrelated.sourceSpeech).toBeUndefined();
    expect(unrelated.transcript).toEqual([]);
  });

  it("creates independent editable projects from video exports and supports silent or untranscribed sources", () => {
    const options = {
      ...input,
      asset: { ...asset, kind: "export" as const },
      start: 0,
      end: asset.duration!,
    };
    const first = createClippingProject(options);
    const second = createClippingProject({
      ...options,
      sourceSpeech: { assetId: asset.id, segments: [] },
    });
    expect(first.id).not.toBe(second.id);
    expect(first.clips[0].id).not.toBe(second.clips[0].id);
    expect(first.clips[0].duration).toBe(asset.duration);
    expect(first.transcript).toEqual([]);
    expect(second.sourceSpeech).toEqual([{ assetId: asset.id, segments: [] }]);
  });

  it.each([
    [-1, 1],
    [1, 1],
    [5, 1],
    [0, 17],
    [NaN, 5],
    [2, Infinity],
  ])("rejects an invalid original-clock range (%s to %s)", (start, end) => {
    expect(() => createClippingProject({ ...input, start, end })).toThrow(
      RangeError
    );
  });

  it("requires a ready measured video", () => {
    for (const invalid of [
      { ...asset, duration: undefined },
      { ...asset, status: "processing" as const },
      { ...asset, kind: "audio" as const },
      { ...asset, kind: "export" as const, contentType: "audio/mpeg" },
    ]) {
      expect(() => createClippingProject({ ...input, asset: invalid })).toThrow(
        RangeError
      );
    }
  });
});
