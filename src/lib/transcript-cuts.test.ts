import { describe, expect, it } from "vitest";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { audioMixAt } from "@contracts/audio-mix";
import {
  buildStoryBeatEvidence,
  normalizeStoryBeats,
} from "@contracts/story-beats";
import { restoreEditorRevision } from "./editor-history";
import { applyEditOperation } from "./edit-timeline";
import { speechCutPreview } from "./speech-cut-preview";
import {
  buildTranscriptCutPlan,
  cutTranscriptWords,
  getTranscriptCutWords,
} from "./transcript-cuts";

const clip = (id: string, extra: Partial<TimelineClip> = {}): TimelineClip => ({
  id,
  assetId: "video",
  track: "video",
  lane: 1,
  label: id,
  color: "#ffffff",
  start: 0,
  duration: 8,
  inPoint: 10,
  outPoint: 26,
  speed: 2,
  locked: false,
  volume: 0.8,
  audioMix: {
    pan: -0.25,
    gainKeys: [
      { at: 10, gain: 0.25 },
      { at: 26, gain: 1 },
    ],
  },
  ...extra,
});
const assets: Asset[] = [
  {
    id: "video",
    name: "Speech.mp4",
    kind: "video",
    contentType: "video/mp4",
    url: "https://media.example/speech.mp4",
    size: 1000,
    duration: 30,
    status: "ready",
    createdAt: "now",
  },
];
const project = (): EditProject => ({
  id: "p",
  title: "Speech edit",
  template: "blank",
  status: "editing",
  platform: "instagram",
  aspectRatio: "1:1",
  duration: 8,
  playhead: 6,
  createdAt: "now",
  updatedAt: "now",
  revisions: [],
  qualitySignals: [],
  proposedChanges: [],
  clips: [
    clip("speech"),
    clip("music", {
      track: "audio",
      lane: 2,
      start: 0,
      inPoint: 0,
      outPoint: 8,
      speed: 1,
      groupId: undefined,
      linkId: undefined,
    }),
  ],
  transcript: [
    {
      id: "cue",
      sourceClipId: "speech",
      start: 0,
      end: 8,
      text: "First second third fourth",
      words: [
        { text: "First", start: 0.5, end: 1 },
        { text: "second", start: 2, end: 2.5 },
        { text: "third", start: 4, end: 5 },
        { text: "fourth", start: 6, end: 7 },
      ],
    },
  ],
});

describe("word cuts from stored source speech", () => {
  const look = (input: EditProject, start: number, end: number) =>
    applyEditOperation(input, {
      id: "opening", type: "style", label: "Gentle opening push", reason: "Visual change only",
      status: "proposed", intensity: "light", confidence: .9, targetClipIds: ["speech"],
      start, end, parameters: { brightness: .02 },
    });

  it("recovers every timed word once when reopening a look split inside the same source word", () => {
    const duration = 28.35;
    const input = project();
    input.duration = duration;
    input.clips = [clip("speech", { inPoint: 0, outPoint: duration, duration, speed: 1, audioMix: undefined })];
    input.transcript = [];
    const words = [
      { text: "dei", start: 3.9, end: 4.1 },
      { text: "primi", start: 4.1, end: 4.32 },
      { text: "sintomi.", start: 4.32, end: 4.9 },
    ];
    input.sourceSpeech = [{ assetId: "video", segments: [
      { id: "spoken", start: 3.9, end: 4.9, text: "dei primi sintomi.", words },
    ] }];
    const reopened = JSON.parse(JSON.stringify(look(input, 0, 4.3))) as EditProject;
    expect(reopened.clips).toHaveLength(2);
    const visible = getTranscriptCutWords(reopened, assets);
    expect(visible.map(({ text, start, end }) => ({ text, start, end }))).toEqual(words);
    expect(reopened.transcript).toEqual([]);
    const plan = buildTranscriptCutPlan(reopened, assets, [visible[1]]);
    expect(plan.intervals).toEqual([{ start: 4.1, end: 4.32 }]);
    expect(speechCutPreview(reopened, assets, plan)).toMatchObject({ left: 4.1, right: 4.32 });
    reopened.revisions = [{
      id: "original", label: "Before word cut", createdAt: "now",
      clips: reopened.clips, transcript: [], duration,
    }];
    const cut = cutTranscriptWords(reopened, assets, [visible[1]]);
    expect(getTranscriptCutWords(cut, assets).map(w => w.text)).toEqual(["dei", "sintomi."]);
    expect(cut.sourceSpeech).toEqual(input.sourceSpeech);
    expect(() => buildTranscriptCutPlan(cut, assets, [visible[1]])).toThrow(/source timing/);
    expect(getTranscriptCutWords(restoreEditorRevision(cut, 0), assets)).toEqual(visible);
  });

  it("joins three retained pieces at the measured speed and excludes missing or unrelated intervals", () => {
    const input = sourceOnly();
    const split = look(input, 2.1, 2.3);
    const measured = (p: EditProject) => getTranscriptCutWords(p, assets).filter(w => w.text === "second");
    const joined = measured(split);
    expect(joined).toHaveLength(1);
    expect(joined[0]).toMatchObject({ sourceStart: 14, sourceEnd: 15, start: 2, end: 2.5 });
    expect(measured({ ...split, clips: [...split.clips].reverse() })).toEqual(joined);
    const changes: Partial<TimelineClip>[] = [
      { lane: 2 }, { track: "audio" }, { muted: true }, { volume: 0 },
      { start: 2.11 }, { inPoint: 14.24, outPoint: 14.64 },
      { assetId: "unrelated" }, { audioMix: { pan: 0, gainKeys: [{ at: 14.2, gain: 0 }] } },
    ];
    for (const change of changes) {
      const changed = { ...split, clips: split.clips.map((c, i) => i === 1 ? { ...c, ...change } : c) };
      expect(measured(changed)).toEqual([]);
      expect(() => buildTranscriptCutPlan(changed, assets, joined)).toThrow(/source timing/);
    }
    expect(measured({ ...split, clips: [split.clips[0], split.clips[2]] })).toEqual([]);
    // A real cut can close the gap on the timeline while still removing
    // part of the word from the source recording.
    const [left, , right] = split.clips;
    expect(measured({ ...split, clips: [left, { ...right, start: left.start + left.duration }] })).toEqual([]);
    expect(measured({ ...split, sourceSpeech: [{ ...input.sourceSpeech![0], range: { start: 10, end: 14.9 } }] })).toEqual([]);
    expect(measured({ ...split, transcript: [
      { id: "edited", sourceClipId: split.clips[1].id, start: 2.1, end: 2.3, text: "Manual" },
    ] })).toEqual([]);
  });

  it("keeps projected, measured caption corrections in place of stale ASR across a visual split", () => {
    const input = sourceOnly();
    input.transcript = [{
      id: "fixed", sourceClipId: "speech", text: "Corrected", start: 2, end: 2.5,
      words: [{ text: "Corrected", start: 2, end: 2.5 }],
    }];
    const split = look(input, 0, 2.2);
    const words = getTranscriptCutWords(split, assets);
    expect(words.map(w => w.text)).toEqual(["first", "Corrected", "last"]);
    expect(buildTranscriptCutPlan(split, assets, [words[1]]).intervals).toEqual([{ start: 2, end: 2.5 }]);
    expect(getTranscriptCutWords({ ...split, sourceSpeech: [] }, assets).map(w => w.text)).toEqual(["Corrected"]);
    expect(getTranscriptCutWords(cutTranscriptWords(split, assets, [words[1]]), assets).map(w => w.text))
      .toEqual(["first", "last"]);
    for (const other of [words[0], words[2]]) {
      const after = cutTranscriptWords(split, assets, [other]);
      expect(getTranscriptCutWords(after, assets).filter(w => w.text === "Corrected")).toHaveLength(1);
    }
  });

  it("keeps matched repeats separate and protects the whole word from cuts on other tracks", () => {
    const split = look(sourceOnly(), 0, 2.2);
    const repeat = { ...split, duration: 16, clips: [
      ...split.clips,
      ...split.clips.map(c => ({ ...c, id: "repeat-" + c.id, start: c.start + 8 })),
    ] };
    const words = getTranscriptCutWords(repeat, assets).filter(w => w.text === "second");
    expect(words.map(w => w.start)).toEqual([2, 10]);
    expect(getTranscriptCutWords(cutTranscriptWords(repeat, assets, [words[1]]), assets)
      .filter(w => w.text === "second")).toEqual([words[0]]);
    const voice = clip("dub", { track: "audio", assetId: "dub" });
    const dub = { ...split, clips: [...split.clips, voice], transcript: [{
      id: "dub", sourceClipId: voice.id, text: "Other", start: 2.3, end: 2.4,
      words: [{ text: "Other", start: 2.3, end: 2.4 }],
    }] };
    expect(() => buildTranscriptCutPlan(dub, [...assets, { ...assets[0], id: "dub" }],
      [{ segmentId: "dub", wordIndex: 0 }])).toThrow(/overlapping words/);
  });

  function sourceOnly() {
    const input = project();
    input.clips = [clip("speech")];
    input.transcript = [];
    input.sourceSpeech = [
      {
        assetId: "video",
        segments: [
          {
            id: "take",
            start: 9.5,
            end: 27,
            text: "partial first second last partial",
            words: [
              { text: "partial", start: 9.5, end: 10.1 },
              { text: "first", start: 11, end: 12 },
              { text: "second", start: 14, end: 15 },
              { text: "last", start: 22, end: 24 },
              { text: "partial", start: 25.9, end: 27 },
            ],
          },
        ],
      },
    ];
    return input;
  }

  it("cuts only complete words at the retained speed and keeps captions off through reuse and undo", () => {
    const input = sourceOnly();
    const original = structuredClone(input);
    input.revisions = [
      {
        id: "before",
        label: "Before word cut",
        createdAt: "now",
        clips: original.clips,
        transcript: [],
        duration: input.duration,
      },
    ];
    const words = getTranscriptCutWords(input, assets);
    expect(words.map(w => [w.text, w.start, w.end])).toEqual([
      ["first", 0.5, 1],
      ["second", 2, 2.5],
      ["last", 6, 7],
    ]);
    const next = cutTranscriptWords(input, assets, [words[1]]);
    expect(next.clips.map(c => [c.inPoint, c.outPoint])).toEqual([
      [10, 14],
      [15, 26],
    ]);
    expect(next.transcript).toEqual([]);
    expect(next.sourceSpeech).toEqual(original.sourceSpeech);
    const remaining = getTranscriptCutWords(next, assets);
    expect(remaining.map(w => [w.text, w.start])).toEqual([
      ["first", 0.5],
      ["last", 5.5],
    ]);
    expect(() => cutTranscriptWords(next, assets, [words[1]])).toThrow(
      /source timing/
    );
    const again = cutTranscriptWords(next, assets, [remaining[1]]);
    expect(getTranscriptCutWords(again, assets).map(w => w.text)).toEqual([
      "first",
    ]);
    const restored = restoreEditorRevision(again, 0);
    expect(restored.transcript).toEqual([]);
    expect(getTranscriptCutWords(restored, assets)).toEqual(words);
  });

  it("distinguishes repeated occurrences and respects source excerpts", () => {
    const input = sourceOnly();
    input.sourceSpeech![0].range = { start: 13, end: 20 };
    input.duration = 16;
    input.clips.push(clip("repeat", { start: 8 }));
    const words = getTranscriptCutWords(input, assets);
    expect(words.map(w => [w.sourceClipId, w.start, w.sourceStart])).toEqual([
      ["speech", 2, 14],
      ["repeat", 10, 14],
    ]);
    expect(words[0].segmentId).not.toBe(words[1].segmentId);
    const next = cutTranscriptWords(input, assets, [words[1]]);
    expect(next.clips[0]).toEqual(input.clips[0]);
    expect(getTranscriptCutWords(next, assets)).toEqual([words[0]]);
  });

  it("respects corrected and static caption text without duplicating adjusted word clocks", () => {
    const input = sourceOnly();
    input.transcript = [
      {
        id: "fixed",
        sourceClipId: "speech",
        start: 0.5,
        end: 1,
        text: "Revised",
        words: [{ text: "Revised", start: 0.5, end: 1 }],
      },
      {
        id: "static",
        sourceClipId: "speech",
        start: 2,
        end: 2.5,
        text: "Handwritten",
      },
      {
        id: "aligned",
        sourceClipId: "speech",
        start: 6.1,
        end: 7,
        text: "Last.",
        words: [{ text: "Last.", start: 6.1, end: 7 }],
      },
    ];
    const words = getTranscriptCutWords(input, assets);
    expect(words.map(w => [w.segmentId, w.text, w.start])).toEqual([
      ["fixed", "Revised", 0.5],
      ["aligned", "Last.", 6.1],
    ]);
    const next = cutTranscriptWords(input, assets, [words[0]]);
    expect(next.transcript.map(c => c.text)).toEqual(["Handwritten", "Last."]);
    expect(next.sourceSpeech).toEqual(input.sourceSpeech);
  });

  it("blocks accidental deletion from a second audible, uncaptioned source", () => {
    const input = project();
    const available = [...assets, { ...assets[0], id: "other" }];
    input.clips[1].assetId = "other";
    input.sourceSpeech = [
      {
        assetId: "other",
        segments: [
          {
            id: "other-cue",
            start: 1.8,
            end: 2.7,
            text: "only ten days",
            words: [
              { text: "only", start: 1.8, end: 2.1 },
              { text: "ten", start: 2.1, end: 2.3 },
              { text: "days", start: 2.3, end: 2.7 },
            ],
          },
        ],
      },
    ];
    const selected = { segmentId: "cue", wordIndex: 1 };
    const other = getTranscriptCutWords(input, available).filter(
      w => w.sourceClipId === "music"
    );
    expect(other.map(w => w.text)).toEqual(["only", "ten", "days"]);
    expect(() => cutTranscriptWords(input, available, [selected])).toThrow(
      /overlapping words/
    );
    expect(
      buildTranscriptCutPlan(input, available, [selected, ...other]).intervals
    ).toEqual([{ start: 1.8, end: 2.7 }]);
    input.clips[1].muted = true;
    expect(
      buildTranscriptCutPlan(input, available, [selected]).intervals
    ).toEqual([{ start: 2, end: 2.5 }]);
    input.clips[1].muted = false;
    input.clips[1].audioMix = { pan: 0, gainKeys: [{ at: 0, gain: 0 }] };
    expect(getTranscriptCutWords(input, available)).toHaveLength(4);
  });

  it("guards audible trim fragments and source words behind an untimed caption", () => {
    const input = sourceOnly();
    input.clips.push(clip("voice", { assetId: "another", track: "audio" }));
    const available = [...assets, { ...assets[0], id: "another" }];
    input.transcript = [
      {
        id: "title",
        text: "Authored",
        sourceClipId: "speech",
        start: 2,
        end: 3,
      },
      {
        id: "voice",
        text: "intro next",
        sourceClipId: "voice",
        start: 0,
        end: 3,
        words: [
          { text: "intro", start: 0, end: 0.2 },
          { text: "next", start: 2, end: 2.5 },
        ],
      },
    ];
    const words = getTranscriptCutWords(input, available);
    expect(words.map(w => w.text)).toEqual(["intro", "first", "next", "last"]);
    for (const wordIndex of [0, 1]) {
      expect(() =>
        cutTranscriptWords(input, available, [
          { segmentId: "voice", wordIndex },
        ])
      ).toThrow(/overlapping words/);
    }
  });

  it("excludes malformed, unmeasured, muted and missing source media", () => {
    const input = sourceOnly();
    expect(getTranscriptCutWords(input, [])).toEqual([]);
    expect(
      getTranscriptCutWords(input, [{ ...assets[0], status: "failed" }])
    ).toEqual([]);
    input.clips[0].muted = true;
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.clips[0].muted = false;
    input.sourceSpeech![0].segments[0].text = "a corrected source";
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.sourceSpeech![0].segments[0].words = undefined;
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
  });
});

describe("real transcript word cuts", () => {
  it("uses measured word boundaries and the trimmed/speed-adjusted source clock", () => {
    const words = getTranscriptCutWords(project(), assets);
    expect(words).toHaveLength(4);
    expect(words[1]).toMatchObject({
      segmentId: "cue",
      wordIndex: 1,
      text: "second",
      start: 2,
      end: 2.5,
      sourceClipId: "speech",
      sourceStart: 14,
      sourceEnd: 15,
    });
    const input = project();
    input.transcript[0].sourceClipId = undefined;
    expect(getTranscriptCutWords(input, assets)).toHaveLength(4);
  });

  it("accepts measured ready video exports as speech footage, preserving their source ownership", () => {
    const exportAssets: Asset[] = [
      { ...assets[0], kind: "export", contentType: "video/webm" },
    ];
    expect(getTranscriptCutWords(project(), exportAssets)[1]).toMatchObject({
      sourceClipId: "speech",
      sourceStart: 14,
      sourceEnd: 15,
    });
    const cut = cutTranscriptWords(project(), exportAssets, [
      { segmentId: "cue", wordIndex: 1 },
    ]);
    expect(cut.duration).toBe(7.5);
    expect(
      cut.transcript.every(cue =>
        cut.clips.some(clip => clip.id === cue.sourceClipId)
      )
    ).toBe(true);
    expect(
      getTranscriptCutWords(project(), [
        { ...exportAssets[0], contentType: "application/json" },
      ])
    ).toEqual([]);
  });

  it("removes disjoint selected spans, not the silent gaps, across every track", () => {
    const input = project();
    const before = structuredClone(input);
    const selections = [
      { segmentId: "cue", wordIndex: 1 },
      { segmentId: "cue", wordIndex: 3 },
    ];
    expect(buildTranscriptCutPlan(input, assets, selections)).toMatchObject({
      intervals: [
        { start: 2, end: 2.5 },
        { start: 6, end: 7 },
      ],
      wordCount: 2,
      removedDuration: 1.5,
    });
    const cut = cutTranscriptWords(input, assets, selections);
    expect(input).toEqual(before);
    expect(cut.duration).toBe(6.5);
    expect(cut.playhead).toBe(5.5);
    expect(
      cut.clips
        .filter(clip => clip.track === "video")
        .map(clip => [clip.start, clip.duration, clip.inPoint, clip.outPoint])
    ).toEqual([
      [0, 2, 10, 14],
      [2, 3.5, 15, 22],
      [5.5, 1, 24, 26],
    ]);
    expect(
      cut.clips
        .filter(clip => clip.track === "audio")
        .map(clip => [clip.start, clip.duration, clip.inPoint, clip.outPoint])
    ).toEqual([
      [0, 2, 0, 2],
      [2, 3.5, 2.5, 6],
      [5.5, 1, 7, 8],
    ]);
    expect(cut.transcript.map(cue => cue.text)).toEqual(["First", "third"]);
    expect(
      cut.transcript
        .flatMap(cue => cue.words ?? [])
        .map(word => [word.text, word.start, word.end])
    ).toEqual([
      ["First", 0.5, 1],
      ["third", 3.5, 4.5],
    ]);
    for (const cue of cut.transcript) {
      const source = cut.clips.find(clip => clip.id === cue.sourceClipId)!;
      expect(source).toBeDefined();
      expect(cue.start).toBeGreaterThanOrEqual(source.start);
      expect(cue.end).toBeLessThanOrEqual(source.start + source.duration);
    }
  });

  it("cuts an overlapping union once and deduplicates repeated selections", () => {
    const input = project();
    input.transcript[0].words![1].start = 0.9;
    input.transcript[0].words![1].end = 1.4;
    expect(() =>
      buildTranscriptCutPlan(input, assets, [{ segmentId: "cue", wordIndex: 0 }])
    ).toThrow(/overlapping words/);
    const selections = [
      { segmentId: "cue", wordIndex: 0 },
      { segmentId: "cue", wordIndex: 1 },
      { segmentId: "cue", wordIndex: 0 },
    ];
    const plan = buildTranscriptCutPlan(input, assets, selections);
    expect(plan.wordCount).toBe(2);
    expect(plan.intervals).toEqual([{ start: 0.5, end: 1.4 }]);
    expect(plan.removedDuration).toBeCloseTo(0.9);
    expect(cutTranscriptWords(input, assets, selections).duration).toBeCloseTo(
      7.1
    );
  });

  it("preserves group/link membership and source-clock gain automation on pieces", () => {
    const input = project();
    input.clips[0] = {
      ...input.clips[0],
      groupId: "group",
      linkId: "source-link",
      muted: true,
    };
    input.clips[1] = {
      ...input.clips[0],
      id: "voice",
      label: "Detached speech",
      track: "audio",
      lane: 2,
      muted: false,
    };
    input.transcript[0].sourceClipId = "voice";
    const cut = cutTranscriptWords(input, assets, [
      { segmentId: "cue", wordIndex: 1 },
    ]);
    const after = cut.clips.find(clip => clip.id === "voice-after-2.5")!;
    expect(after).toMatchObject({
      groupId: "group",
      audioMix: input.clips[1].audioMix,
      volume: 0.8,
      speed: 2,
    });
    expect(after.linkId).toBeTruthy();
    expect(after.linkId).not.toBe("source-link");
    expect(cut.clips.find(clip => clip.id === "speech-after-2.5")?.linkId).toBe(
      after.linkId
    );
    expect(audioMixAt(after, 3).sourceTime).toBe(
      audioMixAt(input.clips[1], 3.5).sourceTime
    );
    expect(audioMixAt(after, 3).gain).toBeCloseTo(
      audioMixAt(input.clips[1], 3.5).gain
    );
  });

  it("fails atomically when a later locked track or generated shot transition would move", () => {
    const input = project();
    input.clips.push(
      clip("locked", {
        start: 7,
        duration: 1,
        inPoint: 10,
        outPoint: 11,
        speed: 1,
        locked: true,
      })
    );
    const before = structuredClone(input);
    expect(() =>
      cutTranscriptWords(input, assets, [{ segmentId: "cue", wordIndex: 1 }])
    ).toThrow(/Unlock/);
    expect(input).toEqual(before);
    input.clips[2].locked = false;
    input.clips[2].shotTransition = {
      outgoingId: "speech",
      incomingId: "locked",
      incomingEntrance: { kind: "none", duration: 0 },
      outgoingExit: { kind: "none", duration: 0 },
    };
    expect(() =>
      cutTranscriptWords(input, assets, [{ segmentId: "cue", wordIndex: 1 }])
    ).toThrow(/Remove the transition/);
  });

  it("never invents timing for static, mismatched, stale, orphaned or non-speech cues", () => {
    const input = project();
    input.transcript[0].words = undefined;
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    expect(() =>
      buildTranscriptCutPlan(input, assets, [
        { segmentId: "cue", wordIndex: 0 },
      ])
    ).toThrow(/source timing/);
    input.transcript = project().transcript;
    input.transcript[0].text = "Manually replaced caption";
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.transcript = project().transcript;
    input.transcript[0].sourceClipId = "deleted-source";
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.transcript = project().transcript;
    expect(
      getTranscriptCutWords(input, [{ ...assets[0], kind: "image" }])
    ).toEqual([]);
    expect(
      getTranscriptCutWords(input, [{ ...assets[0], status: "processing" }])
    ).toEqual([]);
    expect(
      getTranscriptCutWords(input, [{ ...assets[0], duration: undefined }])
    ).toEqual([]);
    expect(() =>
      buildTranscriptCutPlan(input, assets, [
        { segmentId: "gone", wordIndex: 0 },
      ])
    ).toThrow(/source timing/);
    expect(() =>
      buildTranscriptCutPlan(input, assets, [
        { segmentId: "cue", wordIndex: 99 },
      ])
    ).toThrow(/source timing/);
  });

  it("leaves a locked clip before the removed span untouched", () => {
    const input = project();
    const earlier = clip("earlier", {
      track: "overlay",
      lane: 2,
      duration: 1,
      inPoint: 10,
      outPoint: 11,
      speed: 1,
      locked: true,
    });
    input.clips.push(earlier);
    const cut = cutTranscriptWords(input, assets, [
      { segmentId: "cue", wordIndex: 1 },
    ]);
    expect(cut.clips.find(clip => clip.id === earlier.id)).toEqual(earlier);
    expect(cut.duration).toBe(7.5);
  });

  it("retains an unchanged story section before the cut while dropping changed evidence", () => {
    const input = project();
    input.transcript[0].start = 1.5;
    input.transcript[0].words![0] = { text: "First", start: 1.5, end: 1.8 };
    input.transcript.push({
      id: "intro",
      sourceClipId: "speech",
      start: 0.1,
      end: 0.4,
      text: "Intro",
      words: [{ text: "Intro", start: 0.1, end: 0.4 }],
    });
    input.storyBeats = normalizeStoryBeats(
      [
        { kind: "hook", evidenceIds: ["transcript:intro"] },
        { kind: "body", evidenceIds: ["transcript:cue"] },
      ],
      buildStoryBeatEvidence(input),
      input.duration
    );
    expect(input.storyBeats).toHaveLength(2);
    const cut = cutTranscriptWords(input, assets, [
      { segmentId: "cue", wordIndex: 1 },
    ]);
    expect(cut.storyBeats).toEqual([input.storyBeats[0]]);
  });

  it("requires audible output and rejects invalid source or word bounds", () => {
    const input = project();
    input.clips[0].muted = true;
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.clips[0].muted = false;
    input.trackSettings = [{ kind: "video", number: 1, gain: 0 }];
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.trackSettings = [{ kind: "audio", number: 2, soloSound: true }];
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.trackSettings = [];
    input.clips[0].audioMix = { pan: 0, gainKeys: [{ at: 0, gain: 0 }] };
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.clips = project().clips;
    input.clips[0].outPoint = 29;
    expect(getTranscriptCutWords(input, assets)).toEqual([]);
    input.clips = project().clips;
    input.transcript[0].words![0].start = -1;
    expect(
      getTranscriptCutWords(input, assets).map(word => word.wordIndex)
    ).toEqual([1, 2, 3]);
  });

  it("invalidates stale story evidence and restores through an actual saved revision", () => {
    const input = project();
    input.storyBeats = normalizeStoryBeats(
      [{ kind: "body", evidenceIds: ["transcript:cue"] }],
      buildStoryBeatEvidence(input),
      input.duration
    );
    expect(input.storyBeats).toHaveLength(1);
    input.revisions = [
      {
        id: "before",
        label: "Before transcript cut",
        createdAt: "now",
        duration: input.duration,
        clips: structuredClone(input.clips),
        transcript: structuredClone(input.transcript),
        storyBeats: structuredClone(input.storyBeats),
      },
    ];
    const cut = cutTranscriptWords(input, assets, [
      { segmentId: "cue", wordIndex: 1 },
    ]);
    expect(cut.storyBeats).toEqual([]);
    const restored = restoreEditorRevision(cut, 0);
    expect(restored.clips).toEqual(input.clips);
    expect(restored.transcript).toEqual(input.transcript);
    expect(restored.storyBeats).toEqual(input.storyBeats);
    expect(restored.duration).toBe(input.duration);
  });
});
