import { afterEach, describe, expect, it, vi } from "vitest";
import { getCaptionPreset } from "@contracts/editor-presets";
import type { Asset, TranscriptSegment } from "@contracts/workspace";
import { captionReplySlots } from "@contracts/caption-replies";
import { captionAssEvents } from "./caption-rendering";
import { clippingSpeech, createClippingProject } from "./clipping-project";
import { parseSubtitleFile } from "./subtitle-files";
import { twoViewLayout, twoViewSource } from "./two-view-copy";

const asset: Asset = {
  id: "original", name: "Wide.webm", kind: "video", status: "ready",
  size: 3450000, contentType: "video/webm", width: 1920, height: 1080,
  duration: 96.447, createdAt: "2026-03-01", url: "/original",
};
const cues: TranscriptSegment[] = [
  { id: "lead", start: 19.3, end: 20.60, text: "मैं भी बोलती थी मत जाइए।" },
  { id: "echo", start: 20.76, end: 23.04, text: "आप भी बोलती थी कि विकिपीडिया पे मत जाइए?" },
  { id: "reply", start: 21.84, end: 22.22, text: "Yes." },
];
function clip(segments = cues, importedSubtitles = true) {
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  return createClippingProject({
    title: "Test", asset, projectId: "source", start: 19.3, end: 78.65,
    importedSubtitles, sourceSpeech: { assetId: asset.id, segments },
  });
}
afterEach(() => vi.unstubAllGlobals());
describe("a separate affirmative during a captioned question", () => {
  it("uses the explicitly imported question through the real speech selector", () => {
    const text = "1\n00:00:20,760 --> 00:00:23,040\n" + cues[1].text +
      "\n\n2\n00:00:21,840 --> 00:00:22,220\nYes.\n\n3\n00:00:23,050 --> 00:00:25,000\nMy answer.";
    const segments = parseSubtitleFile(text, asset.duration).segments;
    const track = { assetId: asset.id, segments };
    const selected = clippingSpeech({ projects: [] }, asset.id, track);
    expect(selected).toBe(track);
    const saved = clip(selected!.segments);
    expect(saved.transcript.map(c => c.text)).toEqual([cues[1].text, "Yes.", "My answer."]);
    expect(saved.sourceSpeech).toEqual([track]);
    expect(saved.captionAppearance?.position).toBe("top");
    // Admission on this import never changes the donor eligibility for
    // unrelated apps or creates approved speech for future projects.
    expect(clippingSpeech({ projects: [saved] }, asset.id)).toBeUndefined();
  });

  it("rejects other overlaps, repeated IDs and attempts to reuse a recognition receipt", () => {
    const [lead, question, yes] = cues;
    const choose = (segments: TranscriptSegment[], extra = {}) =>
      clippingSpeech({ projects: [] }, asset.id, { assetId: asset.id, segments, ...extra });
    expect(choose(cues)).toBeDefined();
    expect(choose(cues, { parentSpeechRecordId: "parent" })).toBeUndefined();
    expect(choose(cues, { localRecognition: { language: "en", revision: "x" } })).toBeUndefined();
    expect(choose(cues, { provenance: { operation: "transcription", recordId: "rec" } })).toBeUndefined();
    expect(choose([lead, question, { ...yes, id: question.id }])).toBeUndefined();
    expect(choose([lead, question, { ...yes, text: "No." }])).toBeUndefined();
    expect(choose([lead, question, { ...yes, end: 23.5 }])).toBeUndefined();
    expect(choose([...cues, { ...yes, id: "another", start: 22.4, end: 22.6 }])).toBeUndefined();
    expect(choose([lead, question, { ...yes, words: [{ text: "Yes.", start: yes.start, end: yes.end }] }])).toBeUndefined();
  });

  it.each([24, 25, 30, 60])("keeps the reply clock, placement and text at %i fps", frameRate => {
    const p = clip();
    expect(p.captionAppearance).toMatchObject({ fontId: "notosansdevanagari-semibold", position: "top" });
    expect(twoViewSource(p, [asset])).toBe(asset);
    const copy = twoViewLayout(p, asset, "right", "muted");
    const startFrame = (t: string) => Math.ceil(Number(t.split(":").at(-1)) * frameRate - 1e-8);
    for (const project of [p, copy]) {
      const preset = getCaptionPreset(project.captionStyle, project.captionAppearance);
      const rows = project.transcript;
      const slots = captionReplySlots(rows, preset);
      expect(slots.size).toBe(2);
      const question = slots.get(rows[1].id)!;
      const reply = slots.get(rows[2].id)!;
      expect(question.offset).toBe(0);
      expect(question.height).toBe(reply.height);
      expect(reply.offset).toBeCloseTo(2 * question.height / 3);
      const ass = captionAssEvents(rows, project.captionStyle, project.duration,
        project.captionAppearance, { width: 720, height: 1280, frameRate });
      const lines = ass.trim().split("\n");
      expect(lines).toHaveLength(3);
      const first = project === p ? preset.margin * 12.8 : 640 - question.height * 3.6;
      for (const [i, line] of lines.entries()) {
        const times = line.split(",").slice(1, 3).map(startFrame);
        const frames = [cues[i].start, cues[i].end].map(t => Math.ceil((t - 19.3) * frameRate - 1e-8));
        expect(times).toEqual(frames);
        if (!i) expect(line).not.toContain("\\pos");
        else expect(line).toContain("\\an8\\q2\\pos(360.00," +
          (first + 7.2 * (i === 1 ? 0 : reply.offset)).toFixed(2) + ")");
        expect(line.split("}").pop()!.replaceAll("\\N", " ")).toBe(cues[i].text);
      }
    }
  });

  it("fails closed for unrelated, unmeasured, retimed and manually authored treatments", () => {
    const p = clip();
    const [lead, question, reply] = p.transcript;
    const preset = getCaptionPreset(p.captionStyle, p.captionAppearance);
    expect(clip(cues, false).captionStyle).toBeUndefined();
    const alterations: Partial<TranscriptSegment>[] = [
      { id: question.id }, { text: "No." }, { text: "Yes, but..." }, { text: "Yes.\n" },
      { start: question.start }, { end: question.end }, { end: reply.start + 1 },
      { end: NaN }, { sourceClipId: "other" }, { sourceClipId: undefined }, { emphasis: true },
      { captionSide: "left" }, { words: [{ text: "Yes.", start: reply.start, end: reply.end }] },
    ];
    for (const transcript of [
      ...alterations.map(a => [lead, question, { ...reply, ...a }]),
      [lead, { ...question, speaker: "A" }, { ...reply, speaker: "A" }],
      [lead, { ...question, text: "Really." }, reply],
      [lead, { ...question, text: "Really\nnow?" }, reply],
      [lead, { ...question, text: "A very long question ".repeat(9) + "?" }, reply],
      [lead, reply, question],
      [lead, question, reply, { ...reply, id: "second", start: 3, end: 3.2 }],
      [{ ...lead, end: 2 }, question, reply],
    ]) {
      expect(captionReplySlots(transcript, preset).size).toBe(0);
      expect(twoViewSource({ ...p, transcript }, [asset])).toBeUndefined();
    }
    for (const change of [{ size: 9 }, { position: "bottom" as const },
      { animation: "word-slide" as const }, { uppercase: true }, { background: "#333333" }])
      expect(captionReplySlots(p.transcript, { ...preset, ...change }).size).toBe(0);
  });
});
