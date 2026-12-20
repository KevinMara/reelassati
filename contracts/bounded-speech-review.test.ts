import { describe, expect, it } from "vitest";
import { needsMultilingualReview, sourceRecognitionStamp } from "./analyzer-speech";
import { LOCAL_MULTILINGUAL, LOCAL_SPEECH_MODEL } from "./local-speech-model";
import { projectWithSavedSourceSpeech, withBoundedReview, type SourceSpeech } from "./source-speech";
import type { EditProject } from "./workspace";

const cue = (text: string, start: number) => ({
  id: String(start), text, start, end: start + 1,
  words: [{ text, start, end: start + 1 }],
});
const full: SourceSpeech = {
  assetId: "video", segments: [cue("one", 0), cue("dos", 3), cue("τρία", 6)],
  localRecognition: LOCAL_MULTILINGUAL,
  provenance: {
    recordId: "receipt", operation: "transcription", origin: "ai-assisted",
    provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, marking: {status: "verified"},
  } as never,
};
const excerpt: SourceSpeech = {
  assetId: "video", segments: [cue("dos", 3)], range: {start: 2, end: 5},
  parentSpeechRecordId: "receipt",
};
const project = (id: string, row: SourceSpeech) => ({
  id, sourceSpeech: [row], clips: [{assetId: "video", inPoint: 2, outPoint: 5}],
} as EditProject);

describe("older source excerpts", () => {
  it("adds only a planning caution, keeping parent, source and ordering untouched", () => {
    const short = project("short", excerpt);
    const original = project("original", full);
    const loaded = projectWithSavedSourceSpeech(short, [short, original], [{id:"video"}]);
    const projected = loaded.sourceSpeech![0];
    expect(projected).toEqual({ ...excerpt, multilingualReview: true });
    expect(withBoundedReview(excerpt, [], [full])).toEqual(projected);
    expect(projected.segments).toBe(excerpt.segments);
    expect(projected.provenance).toBeUndefined();
    expect(sourceRecognitionStamp(projected)).toEqual({});
    expect(needsMultilingualReview(projected)).toBe(true);
    expect(short.sourceSpeech![0].multilingualReview).toBeUndefined();
    expect(projectWithSavedSourceSpeech(short, [short, original], [])).toBe(short);
  });
  it("does not infer a caution from a name, clock, partial match, conflict or missing source", () => {
    const noStamp = { ...full, localRecognition: undefined };
    const otherText = { ...full, segments: [cue("two", 3)] };
    const shifted = { ...full, segments: [cue("dos", 3.1)] };
    const extra = { ...full, segments: [cue("dos", 3), cue("tres", 4)] };
    const missingWords = { ...full, segments: [{ ...cue("dos", 3), words: undefined }] };
    const missingIdentity = { ...full, provenance: undefined };
    const rejected = { ...full, provenance: {
      ...full.provenance!, humanReview: { status: "rejected" as const },
    } };
    for (const pool of [[], [noStamp], [otherText], [shifted], [extra], [missingWords],
        [missingIdentity], [{...full, assetId: "other"}], [full, otherText], [full, rejected]]) {
      expect(withBoundedReview(excerpt, [], pool)).toBe(excerpt);
    }
    for (const row of [{...excerpt, parentSpeechRecordId: undefined}, {...excerpt, range: undefined},
        {...excerpt, parentSpeechRecordId: "unrelated"}, {...excerpt, range: {start: 2, end: 2}}]) {
      expect(withBoundedReview(row, [], [full])).toBe(row);
    }
    expect(needsMultilingualReview({ ...excerpt, multilingualReview: "true" as never })).toBe(false);
  });
});
