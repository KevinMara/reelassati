import { describe, it, expect, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { answerWindow, plannerAnswerHold } from "@contracts/answer-hold";
import { encodeEditRequest } from "@contracts/planning-footage";
import { measureAnswerHold } from "./answer-hold";

function example() {
  const segments = [
    { start: 0, end: 2.5, text: "How does it work?" },
    { start: 4.7, end: 6.4, text: "Lift the lid." },
  ].map(s => ({
    ...s,
    words: s.text.split(" ").map((word, i, tokens) => ({
      text: word,
      start: s.start + ((s.end - s.start) * i) / tokens.length,
      end: s.start + ((s.end - s.start) * (i + 1)) / tokens.length,
    })),
  }));
  const project = {
    duration: 8,
    transcript: [],
    clips: [
      {
        id: "c",
        assetId: "a",
        track: "video",
        inPoint: 0,
        outPoint: 8,
        duration: 8,
        start: 0,
      },
    ],
    sourceSpeech: [
      {
        assetId: "a",
        segments,
        provenance: {
          recordId: "r",
          operation: "transcription",
          origin: "ai-assisted",
          provider: "Local browser",
          model: LOCAL_SPEECH_MODEL.id,
        },
      },
    ],
  } as unknown as EditProject;
  const asset = {
    id: "a",
    kind: "video",
    status: "ready",
    contentType: "video/mp4",
    duration: 8,
    size: 900,
  } as Asset;
  const peaks = new Float32Array(800);
  peaks[245] = peaks[482] = 0.08;
  const wave = { duration: 8, peaks };
  const inspect = vi.fn(async () => true);
  const controller = new AbortController();
  const run = () =>
    measureAnswerHold(project, [asset], controller.signal, () => wave, inspect);
  return { project, asset, peaks, wave, run, inspect, controller };
}

describe("optional answer pace comparison", () => {
  it("measures a supported middle only, on the clock used by the signed plan", async () => {
    const { project, run, inspect, asset, controller } = example();
    const snapshot = structuredClone(project);
    const hints = await run();
    expect(hints).toHaveLength(1);
    expect(hints[0].start).toBeCloseTo(2.99, 2);
    expect(hints[0].end).toBeCloseTo(4.29, 2);
    expect(inspect).toHaveBeenCalledWith(
      asset,
      [1.25, hints[0].end + 0.25],
      controller.signal
    );
    const packet = [{ assetId: "a", input: "stills" as const, times: [1] }];
    expect(plannerAnswerHold(project, packet, hints)?.alternative).toEqual({
      type: "silence",
      start: hints[0].start,
      end: hints[0].end,
    });
    expect(project).toEqual(snapshot);
    expect(
      JSON.parse(encodeEditRequest({ answerHold: hints }, "r")).answerHold
    ).toEqual(hints);
    const large = { body: "x".repeat(1_999_930), answerHold: hints };
    expect(
      JSON.parse(encodeEditRequest(large, "r")).answerHold
    ).toBeUndefined();
  });

  it("declines new speech, missing phrase, noise, poor waveform resolution and timestamp drift", async () => {
    for (const delta of [
      "speech",
      "missing",
      "noise",
      "low",
      "drift",
      "invalid",
    ]) {
      const { peaks, run, inspect, wave } = example();
      if (delta === "speech") peaks[410] = 0.1;
      if (delta === "missing") peaks[482] = 0;
      if (delta === "noise") peaks[279] = 0.002;
      if (delta === "low") wave.peaks = new Float32Array(120);
      if (delta === "drift") wave.duration += 0.2;
      if (delta === "invalid") peaks[358] = NaN;
      expect(await run(), delta).toEqual([]);
      expect(inspect).not.toHaveBeenCalled();
    }
  });

  it("retains a reaction or changed picture, a failed read and propagates cancellation", async () => {
    const { run, inspect, controller } = example();
    inspect.mockResolvedValueOnce(false);
    expect(await run()).toEqual([]);
    inspect.mockRejectedValueOnce(Error("no frames"));
    expect(await run()).toEqual([]);
    inspect.mockImplementationOnce(async () => {
      controller.abort();
      return true;
    });
    await expect(run()).rejects.toMatchObject({ name: "AbortError" });
  });

  it("does not apply the alternative to a thinking pause, another speaker, a user edit or different take", () => {
    const { project } = example();
    const h = answerWindow(project)!;
    for (const patch of [
      { editStyleTemplate: {} },
      { referenceStyleBrief: "fast" },
      { transcript: [{ start: 3, end: 4 }] },
      { proposedChanges: [{}] },
      { sourceReviews: [{ assetId: "a", moments: [{ start: 3, end: 4 }] }] },
    ]) {
      expect(
        answerWindow({ ...project, ...patch } as EditProject)
      ).toBeUndefined();
    }
    for (const patch of [
      { locked: true },
      { speed: 2 },
      { inPoint: 1 },
      { muted: true },
      { start: 1 },
    ]) {
      expect(
        answerWindow({ ...project, clips: [{ ...project.clips[0], ...patch }] })
      ).toBeUndefined();
    }
    const [q, a] = project.sourceSpeech![0].segments;
    q.speaker = "one";
    a.speaker = "two";
    expect(answerWindow(project)).toBeUndefined();
    a.speaker = "one";
    q.text = "Can you guess?";
    expect(answerWindow(project)).toBeUndefined();
    q.text = "How does it work?";
    expect(answerWindow(project)).toEqual(h);
    const packet = [{ assetId: "a", input: "original" as const }];
    for (const wrong of [
      [h, h],
      [{}],
      false,
      [],
      [{ ...h, start: 1 }],
      [{ ...h, recordId: "other" }],
    ])
      expect(plannerAnswerHold(project, packet, wrong)).toBeUndefined();
    expect(plannerAnswerHold(project, [], [h])).toBeUndefined();
    expect(
      plannerAnswerHold(project, [{ assetId: "b", input: "original" }], [h])
    ).toBeUndefined();
    expect(
      plannerAnswerHold(project, [{ assetId: "a", input: "indirect" }], [h])
    ).toBeUndefined();
    expect(
      JSON.stringify(
        plannerAnswerHold(project, packet, [
          { ...h, body: "extra instructions" },
        ])
      )
    ).not.toContain("extra instructions");
  });
});
