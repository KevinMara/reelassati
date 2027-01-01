import { describe, expect, it } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { LOCAL_MULTILINGUAL, LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { captionListeningContext, captionListeningRanges, speechCaptionDraft } from "./speech-caption-draft";

function fixture(word = "Lisboa", length = 1.25, pace = 0.25) {
  let clock = 0;
  const segments = [["We", "are", "all", "travelling", "to"], [word, "and", "then", "home"]]
    .map((tokens, i) => {
      const start = clock;
      const words = tokens.map((text, j) => {
        const at = clock;
        clock += i === 1 && j === 0 ? length : pace;
        return { text, start: at, end: clock };
      });
      return { id: String(i), text: tokens.join(" "), words, start, end: clock };
    });
  const project = {
    id: "project", duration: clock, transcript: [], revisions: [],
    clips: [{ id: "clip", track: "video", assetId: "video", start: 0,
      inPoint: 0, outPoint: clock, duration: clock }],
    sourceSpeech: [{ assetId: "video", segments, localRecognition: LOCAL_MULTILINGUAL,
      provenance: { recordId: "source", operation: "transcription", origin: "ai-assisted",
        provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, marking: {status: "verified"} } }],
  } as unknown as EditProject;
  const workspace = {
    assets: [{ id: "video", duration: clock, url: "local.mp4", status: "ready", kind: "video" }] as Asset[],
    projects: [project],
  };
  const draft = speechCaptionDraft(project, workspace)!;
  const lines = draft.lines;
  const run = () => captionListeningContext(project, lines, workspace);
  return { project, workspace, draft, lines, run };
}

describe("listening to measured words in context", () => {
  it("replays the lead-in and clamps to the clip, in a draft and after saving", () => {
    const { project, draft, lines, run } = fixture();
    const before = structuredClone(draft);
    const expected = { text: "Lisboa", seconds: 1.25, start: 0, end: project.duration };
    expect([...run().values()]).toEqual([expected]);
    expect(draft).toEqual(before);
    project.transcript = structuredClone(lines);
    const row = project.sourceSpeech![0];
    delete row.provenance;
    delete row.localRecognition;
    row.range = {start: 0, end: project.duration};
    row.parentSpeechRecordId = "source";
    row.multilingualReview = true;
    expect(run().get(lines[1])).toEqual(expected);
    delete row.parentSpeechRecordId;
    expect(run().size).toBe(0);
  });

  it("keeps the longer context but quotes only unchanged measured words", () => {
    const { project, workspace, lines } = fixture();
    const row = lines[1];
    const listen = () => captionListeningRanges(project, lines, workspace).get(row);
    expect(listen()).toEqual({
      start: 0, end: project.duration, context: {text: "Lisboa", seconds: 1.25},
    });
    row.text = "London and then home";
    delete row.words;
    expect(listen()).toEqual({start: 0, end: project.duration});
  });

  it("uses elapsed time and local pace without claiming an error or requiring case", () => {
    expect(fixture("lisboa").run().size).toBe(0);
    expect(fixture("lisboa", 1.5).run().size).toBe(1);
    expect(fixture("京都", 1.75).run().size).toBe(1);
    expect(fixture("Lisboa", 1.25, 0.5).run().size).toBe(0);
    expect(fixture("two entries", 2).run().size).toBe(0);
    expect(fixture("£120", 2).run().size).toBe(0);
  });

  it("drops edited text, changed word or cue edges, wrong owners and missing words", () => {
    for (const change of ["end", "word", "text", "owner", "untimed"]) {
      const { lines, run } = fixture();
      const line = lines[1];
      if (change === "end") line.end -= 0.01;
      if (change === "word") line.words![0].end -= 0.01;
      if (change === "text") line.text += "!";
      if (change === "owner") line.sourceClipId = "other";
      if (change === "untimed") delete line.words;
      expect(run().size).toBe(0);
    }
  });

  it("declines unmarked, approved, rejected, ambiguous and inaudible recordings", () => {
    for (const kind of ["import", "approved", "rejected", "duplicate", "mute", "disconnected"]) {
      const { project, workspace, run } = fixture();
      const row = project.sourceSpeech![0];
      if (kind === "import") delete row.provenance;
      if (kind === "approved" || kind === "rejected")
        row.provenance!.humanReview = { status: kind } as never;
      if (kind === "duplicate") project.sourceSpeech!.push(structuredClone(row));
      if (kind === "mute") project.clips[0].muted = true;
      if (kind === "disconnected") workspace.assets = [];
      expect(run().size).toBe(0);
    }
  });
});
