import { expect, it } from "vitest";
import { creativeDirection } from "./creative-direction";
import { buildEditorialSpeechEvidence } from "./editorial-evidence";
import { answerWindow, plannerAnswerHold } from "./answer-hold";
import { LOCAL_SPEECH_MODEL } from "./local-speech-model";
import type { EditProject } from "./workspace";

function example() {
  const segments = ([
    [0, 1, "Come si"], [1, 2, "inizia?"],
    [4, 5.5, "Lava le mani."],
    [9, 10, "Apri la porta solo"], [10, 11, "dopo il segnale."],
  ] as const).map(([start, end, text]) => ({
    start, end, text,
    words: text.split(" ").map((word, i, all) => ({
      text: word, start: start + (end - start) * i / all.length,
      end: start + (end - start) * (i + 1) / all.length,
    })),
  }));
  const project = {
    duration: 10, transcript: [],
    clips: [
      { id: "c", assetId: "a", track: "video", inPoint: 0, outPoint: 6, duration: 6, start: 0 },
      { id: "d", assetId: "a", track: "video", inPoint: 8, outPoint: 12, duration: 4, start: 6 },
    ],
    sourceSpeech: [{ assetId: "a", segments, provenance: {
      recordId: "r", operation: "transcription", origin: "ai-assisted",
      provider: "Local browser", model: LOCAL_SPEECH_MODEL.id,
    } }],
  } as unknown as EditProject;
  const hold = plannerAnswerHold(project, [{ assetId: "a", input: "original" }], [answerWindow(project)])!;
  const speech = buildEditorialSpeechEvidence(project);
  const direction = () => creativeDirection(project, undefined, speech, [], undefined, hold);
  const baseline = () => creativeDirection(project, undefined, speech);
  return { project, speech, hold, direction, baseline };
}

it("retains the complete measured question and both reply passages on the current clock", () => {
  const { project, speech, direction, baseline } = example();
  const before = structuredClone({ project, speech });
  const result = direction();
  expect(result.options.map(o => o.form)).toEqual(["explanation", "preserve"]);
  expect(result.options[1]).toEqual(baseline().options[1]);
  expect(result.options[0].anchors.map(a => [a.clipId, a.at, a.until])).toEqual([
    ["c", 0, 2], ["c", 4, 5.5], ["d", 7, 9],
  ]);
  expect(result.options[0].opening).toContain("mute");
  expect(JSON.stringify(result.options)).not.toContain("segnale");
  expect({ project, speech }).toEqual(before);
});

it("keeps the existing comparison for conflicting, discontinuous or unverified speech", () => {
  const edits: ((e: ReturnType<typeof example>) => void)[] = [
    e => { e.hold.replyStart += 0.1; },
    e => { e.hold.clipId = "d"; },
    e => { e.speech[3].partial = true; },
    e => { e.speech[3].words = []; },
    e => { e.speech[3].speaker = "other"; },
    e => { e.speech[4].sourceStart += 0.01; },
    e => { e.speech[4].start += 0.01; },
    e => { e.speech[4].start -= 0.01; },
    e => { e.speech[4].clipId = "c"; },
    e => { e.project.referenceStyleBrief = "Use reference"; },
    e => { e.project.transcript = [{ id: "t", start: 1, end: 2, text: "inizia?" }]; },
    e => { e.project.sourceReviews = [{ assetId: "a", reviewedAt: "2026-03-09", captions: "present" }] as EditProject["sourceReviews"]; },
    e => { e.project.sourceReviews = [{ assetId: "a", captions: "present" }] as EditProject["sourceReviews"]; },
  ];
  for (const edit of edits) {
    const e = example();
    edit(e);
    expect(e.direction(), String(edit)).toEqual(e.baseline());
  }
});
