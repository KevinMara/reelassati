import { describe, expect, it } from "vitest";
import { creativeDirection } from "./creative-direction";
import { normalizeVisual } from "./clip-visual";
import { sourceReviewFacts } from "./source-review";
import {
  buildStoryBeatEvidence,
  normalizeStoryBeats,
  storyBeatsAreCurrent,
} from "./story-beats";
import type { EditProject, TimelineClip } from "./workspace";

function fixture(changes: Partial<TimelineClip> = {}): EditProject {
  return {
    duration: 15,
    clips: [
      {
        id: "original",
        assetId: "a",
        start: 0,
        duration: 15,
        inPoint: 0,
        outPoint: 15,
        track: "video",
        label: "Take",
        locked: false,
        color: "#000",
        ...changes,
      },
    ],
    transcript: [],
    sourceReviews: [
      sourceReviewFacts({
        assetId: "a",
        reviewedAt: "2026-03-10",
        summary: "",
        moments: [],
        audio: "unknown",
        audioNote: "",
        captions: "unknown",
        captionNote: "",
        observations: [
          {
            start: 9.94,
            end: 14.04,
            confidence: 1,
            visualEvidence: "The hand reveals a marked result.",
            audioEvidence: "A distinct ring.",
          },
        ],
      }),
    ],
  } as unknown as EditProject;
}
const classify = (project: EditProject, kind = "proof") => {
  const evidence = buildStoryBeatEvidence(project);
  return normalizeStoryBeats(
    [{ kind, evidenceIds: evidence.map(e => e.id) }],
    evidence,
    project.duration
  );
};

describe("proof from the retained picture and mix", () => {
  it("preserves each real channel once and invalidates a marker after the whole take is hidden and muted", () => {
    const p = fixture();
    const before = classify(p);
    expect(before).toHaveLength(1);
    expect(buildStoryBeatEvidence(p)[0].text).toBe(
      "Observed picture: The hand reveals a marked result.\nObserved audio: A distinct ring."
    );
    const clip = p.clips[0];
    clip.muted = true;
    const picture = buildStoryBeatEvidence(p);
    expect(picture[0].text).not.toContain("ring");
    expect(storyBeatsAreCurrent(before, picture)).toBe(false);
    p.clips.push({ ...clip, track: "audio", id: "sound", muted: false });
    expect(buildStoryBeatEvidence(p).map(n => n.text)).toEqual([
      "Observed picture: The hand reveals a marked result.",
      "Observed audio: A distinct ring.",
    ]);
    p.clips.pop();
    clip.hidden = true;
    expect(buildStoryBeatEvidence(p)).toEqual([]);
    expect(storyBeatsAreCurrent(before, buildStoryBeatEvidence(p))).toBe(false);
    expect(classify(p)).toEqual([]);
    clip.muted = false;
    expect(buildStoryBeatEvidence(p)[0].text).toBe(
      "Observed audio: A distinct ring."
    );
  });

  it("honors independent solos, gain and zero opacity without changing the saved clip", () => {
    const p = fixture();
    const first = p.clips[0];
    p.clips.push({ ...first, id: "other", assetId: "b", lane: 2 });
    const old = structuredClone(p.clips);
    p.trackSettings = [{ kind: "video", number: 2, soloSound: true }];
    expect(buildStoryBeatEvidence(p)[0].text).not.toContain("ring");
    p.trackSettings = [{ kind: "video", number: 2, soloPicture: true }];
    expect(buildStoryBeatEvidence(p)[0].text).not.toContain("hand");
    p.trackSettings = [{ kind: "video", number: 1, gain: 0 }];
    expect(buildStoryBeatEvidence(p)[0].text).not.toContain("ring");
    expect(p.clips).toEqual(old);
    expect(
      buildStoryBeatEvidence(fixture({ volume: 0 }))[0].text
    ).not.toContain("ring");
    const invisible = fixture({ visual: normalizeVisual({ opacity: 0 }) });
    expect(buildStoryBeatEvidence(invisible)[0].text).toBe(
      "Observed audio: A distinct ring."
    );
    expect(creativeDirection(invisible).options.map(o => o.form)).toEqual([
      "preserve",
    ]);
    expect(buildStoryBeatEvidence(fixture({ transitionHandle: true }))).toEqual(
      []
    );
  });

  it("marks the actual surviving fraction as context and keeps independently measured proof", () => {
    const p = fixture({ duration: 10, outPoint: 10 });
    const [context] = buildStoryBeatEvidence(p);
    expect(context).toMatchObject({ start: 9.94, end: 10, partial: true });
    expect(context.text).toContain("The hand reveals");
    for (const kind of ["hook", "proof", "payoff"])
      expect(classify(p, kind)).toEqual([]);
    expect(classify(p, "body")).toHaveLength(1);
    expect(creativeDirection(p).options.map(o => o.form)).toEqual(["preserve"]);
    p.sourceReviews![0].observations!.push({
      start: 9.45,
      end: 9.95,
      confidence: 1,
      visualEvidence: "The window reveals an earlier detail.",
      audioEvidence: "",
    });
    const exact = buildStoryBeatEvidence(p).find(x => !x.partial)!;
    expect(classify(p)).toMatchObject([
      { start: 9.45, end: 9.95, evidenceIds: [exact.id] },
    ]);
    expect(
      normalizeStoryBeats(
        [{ kind: "proof", evidenceIds: [exact.id] }],
        buildStoryBeatEvidence(p),
        15
      )
    ).toMatchObject([{ start: 9.45, end: 9.95 }]);
    expect(creativeDirection(p).options[0]).toMatchObject({
      form: "reveal",
      anchors: [{ at: 9.45, until: 9.95 }],
    });
  });

  it("respects in-points, physical out-points, retiming, canvas endpoints and end-exclusive boundaries", () => {
    const p = fixture({
      start: 2,
      duration: 3,
      inPoint: 9,
      outPoint: 15,
      speed: 2,
    });
    expect(classify(p)[0].start).toBeCloseTo(2.47);
    expect(classify(p)[0].end).toBeCloseTo(4.52);
    p.clips[0].outPoint = 11;
    expect(buildStoryBeatEvidence(p)[0]).toMatchObject({
      partial: true,
      end: 3,
    });
    p.clips[0].outPoint = 15;
    p.duration = 4;
    expect(buildStoryBeatEvidence(p)[0]).toMatchObject({
      partial: true,
      end: 4,
    });
    expect(buildStoryBeatEvidence(fixture({ inPoint: 14.04 }))).toEqual([]);
    expect(buildStoryBeatEvidence(fixture({ inPoint: 10 }))[0].partial).toBe(
      true
    );
    expect(buildStoryBeatEvidence(fixture({ outPoint: 9.94 }))).toEqual([]);
  });

  it("uses the retained envelopes rather than surrounding levels or a single midpoint", () => {
    const p = fixture({
      audioMix: {
        pan: 0,
        gainKeys: [
          { at: 9, gain: 1 },
          { at: 9.9, gain: 0 },
          { at: 14.1, gain: 0 },
          { at: 15, gain: 1 },
        ],
      },
    });
    expect(buildStoryBeatEvidence(p)[0].text).not.toContain("ring");
    p.clips[0].audioMix!.gainKeys.push(
      { at: 10.1, gain: 1 },
      { at: 10.3, gain: 0 }
    );
    const evidence = buildStoryBeatEvidence(p);
    expect(evidence).toHaveLength(2);
    expect(evidence.find(e => e.partial)?.text).toContain("ring");
    expect(evidence.find(e => !e.partial)?.text).toContain("hand");
    expect(evidence.find(e => !e.partial)?.text).not.toContain("ring");
    p.clips[0].visual = normalizeVisual({
      keyframes: [
        { at: 0, opacity: 0, easing: "hold" },
        { at: 0.8, opacity: 1 },
      ],
    });
    expect(classify(p)).toEqual([]);
    expect(creativeDirection(p).options.map(o => o.form)).toEqual(["preserve"]);
  });
});
