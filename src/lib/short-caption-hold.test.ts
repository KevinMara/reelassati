import { expect, it } from "vitest";
import { AI_PROVENANCE_SCHEME } from "@contracts/compliance";
import { buildEditorialSpeechEvidence } from "@contracts/editorial-evidence";
import { LOCAL_SPEECH_MODEL, LOCAL_WORD_RECOGNITION } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset } from "@contracts/workspace";
import { createClippingProject } from "./clipping-project";
import { captionAssEvents } from "./caption-rendering";

const asset: Asset = {
  id: "original", name: "test", kind: "video", status: "ready",
  contentType: "video/webm", size: 12000, duration: 10,
  width: 1920, height: 1080, url: "/video", createdAt: "",
};
function sample(): SourceSpeech {
  const lead = "When did you get back to the";
  return {
    assetId: asset.id,
    localRecognition: { language: "en", revision: LOCAL_WORD_RECOGNITION.revision },
    provenance: {
      origin: "ai-assisted", operation: "transcription", provider: "Local browser",
      model: LOCAL_SPEECH_MODEL.id, recordId: "test", generatedAt: "", policyVersion: "test",
      marking: { status: "verified", scheme: AI_PROVENANCE_SCHEME, method: "signed-record+sha256-fingerprint" },
    },
    segments: [
      { id: "a", start: 2, end: 3.75, text: lead, words: lead.split(" ").map((text, i) => ({
        text, start: 2 + i / 4, end: 2.25 + i / 4,
      })) },
      { id: "b", start: 3.75, end: 3.83, text: "meeting?",
        words: [{ text: "meeting?", start: 3.75, end: 3.83 }] },
      { id: "c", start: 5, end: 6, text: "Today.", words: [{ text: "Today.", start: 5, end: 6 }] },
    ],
  };
}
const make = (sourceSpeech: SourceSpeech, keepFullSourceSpeech = false, media = asset) =>
  createClippingProject({
    asset: media, start: 2, end: 6, sourceSpeech, keepFullSourceSpeech, projectId: "test", title: "Test",
  });

it("holds an orphan from automatic English captions without extending the spoken word", () => {
  const source = sample(), before = structuredClone(source);
  for (const full of [true, false]) {
    const p = make(source, full);
    const cue = p.transcript[1];
    expect(cue).toMatchObject({ start: 1.75, end: 2.5, text: "meeting?" });
    expect(cue.words?.[0].end).toBeCloseTo(1.83);
    expect(p.sourceSpeech?.[0].segments).toEqual(before.segments);
    expect(p.duration).toBe(4);
    expect(buildEditorialSpeechEvidence(p)[1].end).toBeCloseTo(1.83);
    const saved = JSON.parse(JSON.stringify(p));
    const ass = captionAssEvents(saved.transcript, saved.captionStyle, saved.duration, saved.captionAppearance);
    expect(ass.split("\n").find(line => line.includes("meeting?"))).toContain("0:00:02.50");
  }
  expect(source).toEqual(before);
});

it("respects imported or reviewed clocks, speaker changes, intervening cues and other layouts", () => {
  const variations = [
    (s: SourceSpeech) => { delete s.provenance; },
    (s: SourceSpeech) => { delete s.localRecognition; },
    (s: SourceSpeech) => { s.provenance!.humanReview = { status: "reviewed" }; },
    (s: SourceSpeech) => { s.localRecognition!.language = "es"; },
    (s: SourceSpeech) => { s.range = { start: 2, end: 6 }; },
    (s: SourceSpeech) => { s.segments[1].speaker = "Other"; },
    (s: SourceSpeech) => { s.segments[2].start = 4; },
    (s: SourceSpeech) => { s.segments[1].text = s.segments[1].words![0].text = "2024?"; },
    (s: SourceSpeech) => { s.segments[1].text = s.segments[1].words![0].text = "meeting"; },
  ];
  for (const adjust of variations) {
    const s = sample();
    adjust(s);
    expect(make(s).transcript[1].end).toBeCloseTo(1.83);
  }
  expect(make(sample(), false, { ...asset, width: 640 }).transcript[1].end).toBeCloseTo(1.83);
});
