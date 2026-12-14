import { describe, expect, it, vi } from "vitest";
import type { Asset, EditOperation, EditProject } from "@contracts/workspace";
import type { EditorChatAction } from "@contracts/editor-chat";
import { auditAutomatedEdit } from "@contracts/automated-edit-audit";
import {
  editorFailureMessage,
  SPEECH_TRIM_HELD,
  PAUSE_HELD,
} from "@contracts/editor-errors";
import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";
import { applyEditOperation } from "./edit-timeline";
import { shortSpeechWarning } from "./speech-cut-safety";
import { checkChatPause, reviewPauseCuts } from "./editor-pause-cuts";
import {
  autonomousResultReceipt,
  autonomousReceiptReview,
} from "./autonomous-result-receipt";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "./autonomous-execution";
import {
  buildTranscriptCutPlan,
  cutTranscriptWords,
  getTranscriptCutWords,
} from "./transcript-cuts";
import {
  speechCutPreview,
  joinSamples,
  playSpeechCutPreview,
} from "./speech-cut-preview";

const asset: Asset = {
  id: "original",
  name: "Original",
  kind: "video",
  duration: 12,
  size: 100,
  contentType: "video/mp4",
  status: "ready",
  url: "blob:local",
  createdAt: "now",
};
const project: EditProject = {
  id: "test",
  title: "Test",
  template: "blank",
  platform: "instagram",
  aspectRatio: "9:16",
  status: "editing",
  duration: 12,
  playhead: 0,
  revisions: [],
  proposedChanges: [],
  createdAt: "now",
  updatedAt: "now",
  qualitySignals: [],
  transcript: [],
  clips: [
    {
      id: "clip",
      assetId: asset.id,
      label: "Source",
      color: "#222222",
      track: "video",
      start: 0,
      inPoint: 0,
      outPoint: 12,
      duration: 12,
      locked: false,
      speed: 1,
      volume: 1,
    },
  ],
  sourceSpeech: [
    {
      assetId: asset.id,
      segments: [
        {
          id: "s",
          start: 7,
          end: 8.4,
          text: "One two three",
          words: [
            { text: "One", start: 7, end: 7.56 },
            { text: "two", start: 7.96, end: 8.22 },
            { text: "three", start: 8.22, end: 8.4 },
          ],
        },
      ],
    },
  ],
};

function trim(sourceIn: number, sourceOut: number): EditOperation {
  return {
    id: "trim",
    start: 0,
    end: sourceOut - sourceIn,
    type: "trim",
    targetClipIds: ["clip"],
    label: "Keep 0 to 8.22",
    reason: "Tighten this",
    status: "proposed",
    intensity: "light",
    confidence: 1,
    parameters: { sourceIn },
  };
}
const endTrim = trim(0, 8.22);
const startTrim = trim(8.22, 12);
const action: Extract<EditorChatAction, { kind: "edit" }> = {
  id: "step",
  label: "Cut",
  kind: "edit",
  scope: "requested",
  credits: 0,
  reason: "Tighten",
  requestExcerpt: "Keep 0 to 8.22",
  status: "pending",
  dependsOn: [],
  operation: endTrim,
};
const signal = new AbortController().signal;
const busyWave = () => ({
  duration: 12,
  peaks: new Float32Array(720).fill(0.1),
});
const loud = async () => busyWave();
const unavailable = async () => {
  throw new Error("unavailable");
};
const check = (
  operation: EditOperation,
  prompt = "",
  input = project,
  read = loud
) => reviewPauseCuts(input, [operation], [asset], signal, prompt, read);

describe("clipping warnings on the original clock", () => {
  it("warns on a joined release and a cut inside speech without assuming unmeasured clocks", () => {
    const source = project.sourceSpeech![0];
    const warn = shortSpeechWarning(source, asset.id);
    expect(warn(8.22)).toBe(true);
    expect(warn(8.3)).toBe(true);
    expect(warn(7.75)).toBe(false);
    expect(warn(8.4)).toBe(false);
    expect(shortSpeechWarning(source, "other")(8.22)).toBe(false);
    expect(shortSpeechWarning(undefined, asset.id)(8.22)).toBe(false);
    const partial = { ...source, range: { start: 8.22, end: 12 } };
    expect(shortSpeechWarning(partial, asset.id)(8.22)).toBe(false);
    const segment = { ...source.segments[0], words: undefined };
    expect(shortSpeechWarning({ ...source, segments: [segment] }, asset.id)(8.22)).toBe(false);
  });
});

describe("automatic trims beside measured speech", () => {
  it("holds the exact word join the mid-word audit misses, while saving an unrelated grade", async () => {
    const before = applyEditOperation(project, endTrim);
    expect(auditAutomatedEdit(project, before, [asset])).toEqual([]);
    const grade: EditOperation = {
      ...trim(0, 12),
      id: "grade",
      type: "style",
      parameters: { brightness: 0.02 },
    };
    const plan = [endTrim, grade];
    const review = await reviewPauseCuts(
      project,
      plan,
      [asset],
      signal,
      "",
      loud
    );
    expect(review).toEqual({ changes: [grade], held: [endTrim] });
    const checked = preflightAutonomousPlan(project, review.changes, [asset]);
    const output = executeAutonomousPlan(project, checked.changes, [asset]);
    expect(output.clips[0]).toMatchObject({ brightness: 0.02, outPoint: 12 });
    expect(project.clips[0].brightness).toBeUndefined();
    const receipt = autonomousReceiptReview({
      ...checked,
      omittedSpeechTrims: [endTrim.id],
    });
    expect(
      autonomousResultReceipt("Trimmed", checked.changes, receipt, s => s)
    ).toMatchObject({
      status: "partial",
      planSummary: "",
      details: [SPEECH_TRIM_HELD],
    });
    expect(
      autonomousResultReceipt(
        "Trimmed",
        [],
        { ...receipt, omittedPauses: ["pause"] },
        s => s
      )
    ).toMatchObject({
      summary: "No changes made",
      status: "partial",
      planSummary: "",
      details: [PAUSE_HELD, SPEECH_TRIM_HELD],
    });
  });
  it("protects new in and out edges including jitter and touching words across rows", async () => {
    const input = structuredClone(project);
    const segments = input.sourceSpeech![0].segments;
    const tail = segments[0].words!.pop()!;
    segments[0].text = "One two";
    segments[0].end = 8.22;
    segments.push({
      id: "next",
      start: 8.24,
      end: 8.4,
      text: "three",
      words: [{ ...tail, start: 8.24 }],
    });
    const read = vi.fn(loud);
    const checks = [endTrim, startTrim, trim(0, 8.23), trim(8.235, 12)];
    expect(
      (await reviewPauseCuts(input, checks, [asset], signal, "", read)).held
    ).toEqual(checks);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await check(startTrim, "", project, unavailable)).held).toEqual([
      startTrim,
    ]);
    expect(
      (
        await check(startTrim, "", project, async () => ({
          duration: 12,
          peaks: new Float32Array(100),
        }))
      ).held
    ).toEqual([startTrim]);
    const quiet = busyWave();
    quiet.peaks.fill(0.004, 489, 498);
    expect(
      (await check(startTrim, "", project, async () => quiet)).changes
    ).toEqual([startTrim]);
  });
  it("requires sustained sound for isolated edges and skips distant cuts or unchanged edges entirely", async () => {
    const isolated = trim(0, 7.96);
    expect((await check(isolated)).held).toEqual([isolated]);
    expect((await check(isolated, "", project, unavailable)).changes).toEqual([
      isolated,
    ]);
    const edge = busyWave();
    edge.peaks.fill(0, 470, 477);
    expect(
      (await check(isolated, "", project, async () => edge)).changes
    ).toEqual([isolated]);
    const read = vi.fn(loud);
    const safe = [
      trim(0, 12),
      trim(0, 7.75),
      { ...trim(0, 12), type: "split" as const },
    ];
    expect(
      (await reviewPauseCuts(project, safe, [asset], signal, "", read)).changes
    ).toEqual(safe);
    const already = applyEditOperation(project, startTrim);
    await check(startTrim, "", already, read);
    for (const flags of [{ locked: true }, { muted: true }, { volume: 0 }])
      await check(
        startTrim,
        "",
        { ...project, clips: [{ ...project.clips[0], ...flags }] },
        read
      );
    await check(startTrim, "", { ...project, sourceSpeech: undefined }, read);
    await check(
      startTrim,
      "",
      { ...project, trackSettings: [{ kind: "video", number: 1, gain: 0 }] },
      read
    );
    expect(read).not.toHaveBeenCalled();
  });
  it("uses the original timeline for explicit requests, never output coordinates, generated text or a partial match", async () => {
    for (const prompt of [
      "Keep 0 to 8.22",
      "Tieni da 0:00 a 0:08,22.",
      "Remove from 8.22 to 12 seconds.",
    ])
      expect((await check(endTrim, prompt)).changes).toEqual([endTrim]);
    expect((await check(startTrim, "Taglia da 0 a 8,22")).changes).toEqual([
      startTrim,
    ]);
    for (const prompt of [
      "Do not keep 0 to 8.22",
      "Remove 0 to 8.22",
      "Keep 0 to 8.22 only if silent",
      " ANALYZER OPTIMIZATION BRIEF\nKeep 0 to 8.22",
      "Keep 0 to 8.225",
    ])
      expect((await check(endTrim, prompt)).held).toEqual([endTrim]);
    expect((await check(trim(1, 8.22), "Remove 8.22 to 12")).held).toHaveLength(
      1
    );
    expect((await check(startTrim, "Keep 0 to 3.78")).held).toEqual([
      startTrim,
    ]);
  });
  it("converts source offset and speed for legacy timed captions and guards hidden source speech behind authored text", async () => {
    const input = structuredClone(project);
    input.clips[0] = {
      ...input.clips[0],
      start: 1,
      inPoint: 6,
      speed: 2,
      duration: 3,
    };
    input.transcript = [
      {
        id: "cue",
        sourceClipId: "clip",
        start: 1.9,
        end: 2.2,
        text: "User text",
      },
    ];
    const op = { ...trim(6, 8.22), start: 1, end: 2.11 };
    expect((await check(op, "", input)).held).toEqual([op]);
    expect((await check(op, "Keep 1 to 2.11", input)).changes).toEqual([op]);
    expect((await check(op, "Keep 6 to 8.22", input)).held).toEqual([op]);
    input.sourceSpeech = [];
    expect((await check(op, "", input)).changes).toEqual([op]);
    input.transcript[0].words = [
      { text: "User", start: 1.9, end: 2.11 },
      { text: "text", start: 2.11, end: 2.2 },
    ];
    expect((await check(op, "", input)).held).toEqual([op]);
  });
  it("protects chat and saved suggestions and invalidates a verified result on source speech changes", async () => {
    await expect(
      checkChatPause(project, action, [asset], signal, "", loud)
    ).rejects.toThrow(SPEECH_TRIM_HELD);
    await expect(
      checkChatPause(
        project,
        { ...action, scope: "extra" },
        [asset],
        signal,
        "Keep 0 to 8.22",
        loud
      )
    ).rejects.toThrow(SPEECH_TRIM_HELD);
    const verify = await checkChatPause(
      project,
      action,
      [asset],
      signal,
      "Keep 0 to 8.22",
      loud
    );
    expect(() => verify!(project, [asset])).not.toThrow();
    expect(() => verify!({ ...project, sourceSpeech: [] }, [asset])).toThrow(
      "Your edit changed"
    );
    const control = new AbortController();
    await expect(
      reviewPauseCuts(
        project,
        [endTrim],
        [asset],
        control.signal,
        "",
        async () => {
          control.abort();
          return busyWave();
        }
      )
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(editorFailureMessage(new Error(SPEECH_TRIM_HELD))).toEqual(
      SPEECH_TRIM_HELD
    );
    expect(Object.values(editorReceiptUi)).toHaveLength(28);
    for (const locale of Object.values(editorReceiptUi))
      for (const key of [
        SPEECH_TRIM_HELD,
        "Words are close together. This cut may clip a syllable.",
        "Preview cut on source audio",
      ] as const)
        expect(locale).toEqual(
          expect.objectContaining({ [key]: expect.stringMatching(/\S/) })
        );
  });
});

describe("explicit, reversible source cut audition", () => {
  const words = getTranscriptCutWords(project, [asset]);
  const plan = buildTranscriptCutPlan(project, [asset], [words[1]]);
  it("releases a suspended preview on Stop without reading any media", async () => {
    const close = vi.fn(async () => {});
    vi.stubGlobal(
      "AudioContext",
      class {
        sampleRate = 16000;
        resume = () => new Promise<void>(() => {});
        close = close;
      }
    );
    try {
      const controller = new AbortController();
      const playback = playSpeechCutPreview(
        speechCutPreview(project, [asset], plan)!,
        controller.signal
      );
      controller.abort();
      await expect(playback).rejects.toMatchObject({ name: "AbortError" });
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("warns for the touching word, drops only selected samples, and leaves original clocks and captions alone", () => {
    expect(plan.adjacentSpeech).toBe(true);
    expect(
      buildTranscriptCutPlan(project, [asset], [words[0]]).adjacentSpeech
    ).toBe(false);
    const join = speechCutPreview(project, [asset], plan)!;
    expect(join).toMatchObject({ left: 7.96, right: 8.22, speed: 1 });
    const pcm = Float32Array.from({ length: 1200 }, (_, i) => i);
    const preview = joinSamples(pcm, 100, join);
    expect(preview).toHaveLength(200);
    expect([...preview]).toEqual([
      ...pcm.slice(696, 796),
      ...pcm.slice(822, 922),
    ]);
    const after = cutTranscriptWords(project, [asset], [words[1]]);
    expect(after.clips.map(c => [c.inPoint, c.outPoint])).toEqual([
      [0, 7.96],
      [8.22, 12],
    ]);
    expect(after.transcript).toEqual([]);
    expect(after.sourceSpeech).toEqual(project.sourceSpeech);
    expect(project.clips).toHaveLength(1);
  });
  it("bounds handles to the active occurrence at its speed, refuses missing or disjoint audio", () => {
    const input = {
      ...project,
      clips: [
        {
          ...project.clips[0],
          start: 3,
          speed: 2,
          inPoint: 7.4,
          outPoint: 9,
          duration: 0.8,
        },
      ],
    };
    const selected = getTranscriptCutWords(input, [asset]).find(
      w => w.text === "two"
    )!;
    const clipPlan = buildTranscriptCutPlan(input, [asset], [selected]);
    const join = speechCutPreview(input, [asset], clipPlan)!;
    expect(join).toMatchObject({ from: 7.4, to: 9, speed: 2 });
    expect(() => joinSamples(new Float32Array(800), 100, join)).toThrow(
      "Missing samples"
    );
    expect(
      speechCutPreview(project, [{ ...asset, size: 32 * 1024 * 1024 }], plan)
    ).toBeUndefined();
    const disjoint = buildTranscriptCutPlan(
      project,
      [asset],
      [words[0], words[2]]
    );
    expect(speechCutPreview(project, [asset], disjoint)).toBeUndefined();
  });
});
