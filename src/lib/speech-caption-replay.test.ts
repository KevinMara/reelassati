import { describe, expect, it } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { LOCAL_MULTILINGUAL, LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { rateStretchTimelineClip } from "./editor-trimming";
import { createClippingProject } from "./clipping-project";
import {
  applySpeechCaptions, captionListeningRanges, speechCaptionDraft,
} from "./speech-caption-draft";

function fixture() {
  const segments = [
    [["All", .4, .8], ["our", .8, 1.05], ["friends", 1.05, 1.55], ["are", 1.55, 1.8]],
    [["on", 1.8, 2.06], ["their", 2.06, 2.24], ["way", 2.24, 2.6]],
    [["over", 2.6, 2.91], ["here", 2.91, 3.18], ["now.", 3.18, 3.43]],
    [["Call", 4, 4.38], ["tomorrow.", 4.38, 5.85]],
    [["Thanks.", 5.85, 6.12]],
  ].map((line, i) => {
    const words = line.map(([text, start, end]) => ({
      text: text as string, start: start as number, end: end as number,
    }));
    return { id: String(i), text: words.map(w => w.text).join(" "),
      words, start: words[0].start, end: words.at(-1)!.end };
  });
  const project = {
    id: "project", duration: 6.2, transcript: [], revisions: [],
    clips: [{ id: "speaker", track: "video", assetId: "recording",
      start: 0, inPoint: 0, outPoint: 6.2, duration: 6.2 }],
    sourceSpeech: [{ assetId: "recording", segments, localRecognition: { language: "en", revision: "word-split-v1" },
      provenance: { recordId: "receipt", operation: "transcription", origin: "ai-assisted",
        provider: "Local browser", model: "test", marking: {status: "verified"} } }],
  } as unknown as EditProject;
  const assets = [{ id: "recording", kind: "video", duration: 7, url: "recorded.mp4", status: "ready" }] as Asset[];
  const workspace = { assets, projects: [project] };
  const draft = speechCaptionDraft(project, workspace)!;
  draft.checked = true;
  let n = 0;
  const saved = applySpeechCaptions(project, workspace, draft, () => "line" + n++)!;
  return { project, workspace, draft, saved, assets };
}

describe("listening to measured captions", () => {
  it.each([true, false])("links a reopened short on its own millisecond clock (full source %s)", keepFullSourceSpeech => {
    const { project, workspace, assets } = fixture();
    const [asset] = assets;
    const speech = project.sourceSpeech![0];
    speech.provenance = { ...speech.provenance!, model: LOCAL_SPEECH_MODEL.id };
    speech.localRecognition = LOCAL_MULTILINGUAL;
    speech.segments[3].words![1].text = "Lisboa.";
    speech.segments[3].text = "Call Lisboa.";
    const start = 40.48;
    project.duration = asset.duration = 57;
    const shift = (t: number) => (Math.round(t * 1000) + 40480) / 1000;
    for (const row of speech.segments) for (const token of [row, ...row.words!]) {
      token.start = shift(token.start);
      token.end = shift(token.end);
    }
    const cut = structuredClone(createClippingProject({
      asset, start, end: 46.68, sourceSpeech: speech, title: "Short", keepFullSourceSpeech,
    }));
    const saved = structuredClone(cut);
    const replay = () => captionListeningRanges(cut, cut.transcript, workspace);
    const line = cut.transcript[1];
    expect(line.start).toBe(1.8);
    expect(speech.segments[1].start - start).not.toBe(line.start);
    expect(replay().size).toBe(cut.transcript.length);
    expect(replay().get(line)?.start).toBeCloseTo(1.05);
    const name = cut.transcript[3];
    expect(replay().get(name)?.context?.text).toBe("Lisboa.");
    expect(cut).toEqual(saved);
    name.words![1].start += .00001;
    expect(replay().get(name)?.context).toBeUndefined();
    expect(replay().has(name)).toBe(true);
    line.text = "A correction";
    delete line.words;
    expect(replay().has(line)).toBe(true);
    line.start += 1e-12;
    expect(replay().has(line)).toBe(false);
    line.start = 1.8;
    line.end -= .000001;
    expect(replay().has(line)).toBe(false);
  });

  it("includes the complete adjacent word or short phrase and never chases a long word", () => {
    const { project, workspace, draft } = fixture();
    const before = structuredClone(draft);
    const replay = captionListeningRanges(project, draft.lines, workspace);
    expect(replay.size).toBe(5);
    expect(replay.get(draft.lines[1])).toEqual({start: 1.05, end: 3.43});
    expect(replay.get(draft.lines[2])!.start).toBeCloseTo(1.8);
    expect(replay.get(draft.lines[4])).toEqual({start: 5.5, end: 6.2});
    expect(draft).toEqual(before);
  });

  it("never drops the lead-in or tail when adjacent readings span long pauses", () => {
    const { project, workspace } = fixture();
    const rows = project.sourceSpeech![0].segments;
    rows[0].words!.splice(2, 2, {text: "friends", start: 1.05, end: 1.8});
    rows[0].text = "All our friends";
    rows[0].words![1].end = .85;
    rows[0].words![2].start = .85;
    rows[2].words![2].end = rows[2].end = 3.8;
    rows[2].words = [{text: "arrived", start: 2.6, end: 3.8}];
    rows[2].text = "arrived";
    const lines = speechCaptionDraft(project, workspace)!.lines;
    const listen = captionListeningRanges(project, lines, workspace).get(lines[1])!;
    expect(listen.start).toBeCloseTo(1.45);
    expect(listen.end).toBeCloseTo(2.95);
  });

  it("retains a display correction after reopening without restoring word marks or changing source speech", () => {
    const { project, draft, workspace } = fixture();
    draft.lines[1].text = "on the road";
    delete draft.lines[1].words;
    let n = 0;
    const saved = applySpeechCaptions(project, workspace, draft, () => "saved" + n++)!;
    const restored = structuredClone(saved);
    const replay = captionListeningRanges(restored, restored.transcript, workspace);
    expect(replay.get(restored.transcript[1])).toEqual({start: 1.05, end: 3.43});
    expect(restored).toEqual(saved);
    expect(restored.transcript[1].words).toBeUndefined();
    expect(restored.sourceSpeech![0].segments[1].text).toBe("on their way");
  });

  it.each([2.5, 3.1, 4.6, 7.09, 9.3, 10.1])("uses the mapped clocks after a rate stretch to %s seconds", duration => {
    const { saved, assets, workspace } = fixture();
    const edit = rateStretchTimelineClip(saved, "speaker", duration, assets);
    const replay = captionListeningRanges(edit, edit.transcript, workspace);
    expect(replay.size).toBe(edit.transcript.length);
    for (const line of edit.transcript) {
      const result = replay.get(line)!;
      expect(result.start).toBeGreaterThanOrEqual(0);
      expect(result.end).toBeLessThanOrEqual(duration);
      expect(result.start).toBeLessThanOrEqual(line.start);
      expect(result.end).toBeGreaterThanOrEqual(line.end);
      const lead = Math.max(0, line.start - .35);
      const tail = Math.min(duration, line.end + .35);
      expect(result.start).toBeLessThanOrEqual(lead);
      expect(result.end).toBeGreaterThanOrEqual(tail);
      for (const group of edit.transcript) for (const word of group.words!) {
        for (const t of [result.start, result.end]) {
          if (t <= word.start + 1e-6 || t >= word.end - 1e-6) continue;
          // Only the existing allowance may remain within a word that
          // cannot fit in full. An extension must reach a word boundary.
          if (t === lead) expect(word.start).toBeLessThan(line.start - .9);
          else {
            expect(t).toBe(tail);
            expect(word.end).toBeGreaterThan(line.end + .9);
          }
        }
      }
    }
  });

  it("respects a trimmed clip, source offset and nonzero timeline placement", () => {
    const { project, workspace } = fixture();
    Object.assign(project.clips[0], {start: 1, duration: 1.7, inPoint: 1.8, outPoint: 3.5});
    const rows = speechCaptionDraft(project, workspace)!.lines;
    const replay = captionListeningRanges(project, rows, workspace);
    expect(replay.size).toBe(2);
    expect(replay.get(rows[0])!.start).toBe(1);
    expect(replay.get(rows[1])!.end).toBe(2.7);
  });

  it("keeps the original speech mapping through two rate changes on an offset trim", () => {
    const { project, workspace, assets } = fixture();
    Object.assign(project.clips[0], {start: .43, inPoint: .4, outPoint: 6.2, duration: 5.8});
    project.duration = 6.23;
    const draft = speechCaptionDraft(project, workspace)!;
    draft.checked = true;
    let n = 0;
    const saved = applySpeechCaptions(project, workspace, draft, () => "line" + n++)!;
    const slow = rateStretchTimelineClip(saved, "speaker", 5.34, assets);
    const edit = rateStretchTimelineClip(slow, "speaker", 3.42, assets);
    const replay = captionListeningRanges(edit, edit.transcript, workspace);
    expect(edit.transcript.length).toBe(5);
    expect(replay.size).toBe(edit.transcript.length);
    for (const row of edit.transcript) {
      expect(replay.get(row)!.start).toBeGreaterThanOrEqual(.43);
      expect(replay.get(row)!.end).toBeLessThanOrEqual(edit.duration);
    }
  });

  it("uses a measured break to hear the start of a phrase instead of a partial lead-in", () => {
    const { project, workspace } = fixture();
    const [row] = project.sourceSpeech![0].segments;
    project.sourceSpeech![0].segments.unshift({
      id: "prior", start: 0, end: .1, text: "Ok.", words: [{start: 0, end: .1, text: "Ok."}],
    });
    const lines = speechCaptionDraft(project, workspace)!.lines;
    const listen = captionListeningRanges(project, lines, workspace).get(lines[2])!;
    expect(listen.start).toBeCloseTo(row.start - .08);
    expect(listen.end).toBe(3.43);
  });

  it("keeps a current draft audible through a valid timing edit, not after losing the recording", () => {
    const { project, workspace, draft } = fixture();
    const row = {...draft.lines[1], end: 2.43};
    const listen = () => captionListeningRanges(project, [row], workspace, draft).get(row);
    expect(listen()).toEqual({start: 1.05, end: 2.91});
    row.start = 2.7;
    row.end = 2.9;
    expect(listen()).toBeUndefined();
    row.start = 1.81;
    row.end = 1.8;
    expect(listen()).toBeUndefined();
    row.end = 2.43;
    workspace.assets = [];
    expect(listen()).toBeUndefined();
  });

  it("can listen to locked speech without making a new draft or unlocking it", () => {
    const { saved, workspace } = fixture();
    saved.clips[0].locked = true;
    expect(speechCaptionDraft({ ...saved, transcript: [] }, workspace)).toBeUndefined();
    expect(captionListeningRanges(saved, saved.transcript, workspace).size).toBe(5);
    expect(saved.clips[0].locked).toBe(true);
  });

  it("avoids a different file even if another voice has the same measured times", () => {
    const { saved, workspace } = fixture();
    saved.revisions = [{ clips: structuredClone(saved.clips), transcript: structuredClone(saved.transcript) } as never];
    saved.clips[0].assetId = "other";
    workspace.assets.push({...workspace.assets[0], id: "other", url: "other.mp4"});
    saved.sourceSpeech!.push({ ...saved.sourceSpeech![0], assetId: "other" });
    expect(captionListeningRanges(saved, saved.transcript, workspace).size).toBe(0);
  });

  it("withholds unbound, manually moved or overlapping cues, missing audio and competing speech", () => {
    for (const reason of ["manual", "bad-clock", "unavailable", "different", "muted", "rejected",
      "blank", "gain", "solo", "overlap", "nested", "stale", "two voices", "duplicate"]) {
      const { saved, workspace } = fixture();
      const clip = saved.clips[0];
      const line = saved.transcript[1];
      if (reason === "manual") delete line.sourceClipId;
      if (reason === "bad-clock") line.start = NaN;
      if (reason === "unavailable") workspace.assets = [];
      if (reason === "different") clip.assetId = "another";
      if (reason === "muted") clip.muted = true;
      if (reason === "rejected") saved.sourceSpeech![0].provenance!.humanReview = {status:"rejected"} as never;
      if (reason === "blank") line.text = "";
      if (reason === "gain") clip.volume = 0;
      if (reason === "solo") {
        saved.clips.push({...clip, id: "other", track: "audio", assetId: "other"});
        saved.trackSettings = [{kind: "audio", number: 1, soloSound: true}];
      }
      if (reason === "overlap") saved.transcript[0].end += .2;
      if (reason === "nested") saved.transcript.unshift({...line, id: "custom", start: 0, end: 6});
      if (reason === "stale") line.end -= .1;
      if (reason === "two voices") saved.clips.push({...clip, id: "second", track:"audio"});
      if (reason === "duplicate") workspace.assets.push({...workspace.assets[0], url: "elsewhere.mp4"});
      expect(captionListeningRanges(saved, saved.transcript, workspace).has(line), reason).toBe(false);
    }
  });
});
