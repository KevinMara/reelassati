import { describe, expect, it } from "vitest";
import { rippleRemove } from "@contracts/edit-timeline";
import { LOCAL_SPEECH_MODEL, LOCAL_WORD_RECOGNITION } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import type { EditProject, TranscriptSegment } from "@contracts/workspace";
import { readableCaptionEnds } from "./caption-restart";

function line(id: string, text: string, ...times: number[]): TranscriptSegment {
  return {
    id, text, start: times[0], end: times.at(-1)!,
    words: text.split(" ").map((text, i) => ({ text, start: times[i], end: times[i + 1] })),
  };
}
function fixture() {
  const project = {
    frameRate: 30, duration: 10, playhead: 0, transcript: [],
    clips: [{ id: "c", assetId: "a", track: "video", start: 0, duration: 10, inPoint: 0, outPoint: 10 }],
  } as unknown as EditProject;
  const source: SourceSpeech = {
    assetId: "a",
    localRecognition: { language: "en", revision: LOCAL_WORD_RECOGNITION.revision },
    provenance: {
      origin: "ai-assisted", model: LOCAL_SPEECH_MODEL.id, provider: "Local browser",
      recordId: "test", operation: "transcription", marking: { status: "verified" },
    } as SourceSpeech["provenance"],
    segments: [
      line("a", "We reached the ocean.", 0.3, 2.4, 2.5, 2.6, 3),
      line("b", "They saw us on the way back", 4, 4.3, 4.6, 4.9, 5.2, 5.5, 5.8, 6),
      line("c", "home.", 6, 6.3),
    ],
  };
  const cues = structuredClone(source.segments).map(s =>
    ({ ...s, id: "chat-caption-c-" + s.id, sourceClipId: "c" }));
  cues[0].start = cues[0].words![0].start = 2.2;
  const previous = structuredClone(cues);
  previous[0].start = previous[0].words![0].start = 1.8;
  const read = (blocked = false) => readableCaptionEnds(
    project, source, previous, cues, { overlaps: () => blocked }
  );
  return { project, source, previous, cues, read };
}
describe("new automatic caption display edges", () => {
  it("restores display time without announcing early or lengthening any word", () => {
    const { cues, source, read } = fixture();
    const before = structuredClone({ cues, source });
    const display = read();
    expect(display[0]).toMatchObject({ start: 2.2, end: 100 / 30 });
    expect(display.map(s => s.text)).toEqual(["We reached the ocean.", "They saw us on", "the way back home."]);
    expect(display.flatMap(s => s.words)).toEqual(cues.flatMap(s => s.words));
    expect(display[1].end).toBe(5.2);
    expect(display[2].start).toBe(5.2);
    expect({ cues, source }).toEqual(before);
  });
  it("stops at a clip, overlay, next retained cue or protected interval", () => {
    const f = fixture();
    f.project.clips[0].duration = 3.1;
    expect(f.read()[0].end).toBe(3.1);
    f.project.clips[0].duration = 10;
    f.project.clips.push({ ...f.project.clips[0], id: "over", start: 3.2, duration: 2 });
    expect(f.read()[0].end).toBe(3.2);
    f.project.clips.pop();
    f.cues[1].start = 3.1;
    expect(f.read()[0].end).toBe(3.1);
    expect(f.read(true)).toEqual(f.cues);
  });
  it("a ripple inside a display-only tail cannot duplicate a word or truncate its speech", () => {
    const { project, cues, read } = fixture();
    const cut = rippleRemove({ ...project, transcript: read() }, 3.1, 3.2);
    expect(cut.transcript.filter(s => s.text.includes("ocean"))).toHaveLength(1);
    expect(cut.transcript[0]).toMatchObject({ start: 2.2, end: 3.1, words: cues[0].words });
    expect(cut.transcript.flatMap(s => s.words!.map(w => w.text)))
      .toEqual(cues.flatMap(s => s.words!.map(w => w.text)));
  });
  it("respects language, prior approval, original captions, style and locked shots", () => {
    for (const change of [
      (f: ReturnType<typeof fixture>) => { f.source.localRecognition!.language = "fr"; },
      (f: ReturnType<typeof fixture>) => { Object.assign(f.source.provenance!, { humanReview: { status: "approved" } }); },
      (f: ReturnType<typeof fixture>) => { f.project.captionStyle = "pulse"; },
      (f: ReturnType<typeof fixture>) => { f.project.captionAppearance = { size: 5 }; },
      (f: ReturnType<typeof fixture>) => { f.project.referenceStyleBrief = "explicit"; },
      (f: ReturnType<typeof fixture>) => { f.project.clips[0].locked = true; },
      (f: ReturnType<typeof fixture>) => { f.project.clips[0].speed = 2; },
      (f: ReturnType<typeof fixture>) => { f.project.transcript = [f.cues[1]]; },
    ]) {
      const f = fixture();
      change(f);
      expect(f.read()).toEqual(f.cues);
    }
  });
  it("does not regroup across a pause, cropped source, or existing short preceding line", () => {
    for (const change of [
      (f: ReturnType<typeof fixture>) => { f.cues[2].start = f.cues[2].words![0].start = 6.08; },
      (f: ReturnType<typeof fixture>) => { f.source.segments[2].end = 12; },
      (f: ReturnType<typeof fixture>) => { f.cues[1].start = f.cues[1].words![0].start = 5; },
    ]) {
      const f = fixture();
      change(f);
      expect(f.read().slice(1)).toEqual(f.cues.slice(1));
    }
  });
});
