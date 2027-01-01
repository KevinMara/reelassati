import { describe, it, expect, vi } from "vitest";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { Asset, EditProject } from "@contracts/workspace";
import type { SourceSpeech } from "@contracts/source-speech";
import type { ShortClipCandidate } from "@contracts/short-clips";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { clippingUi } from "./i18n/locales/ui-clipping";
import {
  shortEnding,
  audibleEnding,
  readShortEnding,
} from "./short-speech-ending";

const source = {
  id: "original",
  kind: "video",
  status: "ready",
  duration: 12,
  size: 76225,
  url: "blob:local",
  width: 1920,
  height: 1080,
  contentType: "video/webm",
  createdAt: "test",
} as Asset;
const cue = { id: "a", start: 5, end: 10.5, text: "That's all." };
const speech: SourceSpeech = { assetId: source.id, segments: [cue] };
const clip = {
  id: "one",
  start: 0.5,
  end: 10.5,
  evidence: "speech",
  excerpt: cue.text,
} as ShortClipCandidate;
const following = { id: "b", text: "Moving on.", start: 11.6, end: 11.99 };
const compare = (
  a = source,
  s = speech,
  c = clip,
  project?: Partial<EditProject>
) =>
  shortEnding(a, s, c, [c], "general", {
    projects: project ? [project as EditProject] : [],
  });

describe("checking a locally measured ending", () => {
  it("binds the comparison to a verified same-word clock and the complete unclaimed gap", () => {
    const row = { ...cue, words: [{ ...cue, start: 10.1 }] };
    const local: SourceSpeech = {
      assetId: source.id, segments: [row, following],
      provenance: {
        provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, recordId: "take",
        origin: "ai-assisted", operation: "transcription", policyVersion: "test", generatedAt: "",
        marking: {
          status: "verified", scheme: "reelassati-provenance-v1",
          method: "signed-record+sha256-fingerprint",
        },
      },
    };
    const option = { id: clip.id, record: "take", start: 10.1, end: 10.5, until: 10.72 };
    const check = (s = local, choice: Parameters<typeof shortEnding>[6] = option, p?: Partial<EditProject>) =>
      shortEnding(source, s, clip, [clip], "general", {
        projects: p ? [p as EditProject] : [],
      }, choice);
    expect(check()).toMatchObject({ automatic: true, end: 10.5, until: 10.72 });
    expect(check(local, option, { clips: [{
      assetId: source.id, inPoint: clip.start, outPoint: option.until,
    }] as never })).toMatchObject({ automatic: true, until: option.until });
    const soft = check(local, { ...option, until: undefined })!;
    expect(soft.automatic).toBeUndefined();
    expect(soft.until).toBe(10.9);
    expect(compare(source, local)).toBeUndefined();
    expect(check(speech)).toBeUndefined();
    for (const altered of [
      { record: "changed" }, { id: "other" }, { start: 10.11 }, { end: 10.49 }, { until: 11 },
    ]) expect(check(local, { ...option, ...altered })).toBeUndefined();
    expect(check({ ...local, segments: [row, { ...following, start: 10.94 }] })).toBeUndefined();
    const reviewed = { ...local.provenance!, humanReview: { status: "approved" as const } };
    expect(check({ ...local, provenance: reviewed })).toBeUndefined();
    for (const edge of [{ inPoint: 10.5 }, { outPoint: 10.55 }, { outPoint: 10.5 }, { locked: true }])
      expect(check(local, option, { clips: [{ assetId: source.id, ...edge }] as never })).toBeUndefined();
    expect(check(local, option, { sourceReviews: [{
      assetId: source.id, moments: [{ start: 10.85, end: 11 }],
    }] as never })).toBeUndefined();
  });
});

describe("listening beyond an imported display time", () => {
  it("only compares the original sound after a complete selected cue", () => {
    expect(compare()).toMatchObject({ end: 10.5, until: 12, last: true });
    expect(
      compare(source, { ...speech, segments: [cue, following] })
    ).toMatchObject({ end: 10.5, until: 10.9, last: false });
    expect(
      compare(source, {
        ...speech,
        segments: [cue, { ...following, start: 10.93 }],
      })
    ).toBeUndefined();
    for (const change of [
      { id: "other" },
      { size: 19 * 1024 * 1024 },
      { duration: 16 },
      { duration: 10.49 },
      { duration: 10.52 },
      { parentAssetId: "x" },
      { timelineExport: true as const },
    ])
      expect(compare({ ...source, ...change })).toBeUndefined();
    for (const change of [
      { needsContext: true as const },
      { end: 10.45 },
      { start: 7 },
    ])
      expect(compare(source, speech, { ...clip, ...change })).toBeUndefined();
    for (const change of [
      { provenance: {} as never },
      { range: { start: 5, end: 12 } },
      { segments: [{ ...cue, words: [cue] }] },
      { segments: [{ ...cue, text: "[MUSIC]" }] },
    ])
      expect(compare(source, { ...speech, ...change })).toBeUndefined();
    expect(
      shortEnding(
        source,
        speech,
        clip,
        [clip, { ...clip, id: "other", start: 10.65, end: 11.9 }],
        "interview",
        { projects: [] }
      )
    ).toBeUndefined();
    expect(
      compare(source, speech, clip, {
        sourceSpeech: [{ ...speech, segments: [following] }],
      })
    ).toBeUndefined();
    expect(
      compare(source, speech, clip, {
        clips: [{ assetId: source.id, locked: true }] as never,
      })
    ).toBeUndefined();
    expect(
      compare(source, speech, clip, {
        sourceReviews: [{ assetId: source.id, audio: "absent" }] as never,
      })
    ).toBeUndefined();
    expect(
      compare(source, speech, clip, {
        sourceReviews: [
          { assetId: source.id, observations: [{ start: 10.7, end: 11.1 }] },
        ] as never,
      })
    ).toBeUndefined();
  });

  it("keeps the preset limit and a real gap to the next line", () => {
    const s = { ...speech, segments: [{ ...cue, end: 59.9 }] };
    const c = { ...clip, end: 59.9 };
    const a = { ...source, duration: 61 };
    expect(compare(a, s, c)).toBeUndefined();
    expect(
      shortEnding(a, s, c, [c], "interview", { projects: [] })?.until
    ).toBe(61);
    expect(
      shortEnding(a, s, c, [c], "interview", {
        projects: [],
        analyzerReports: [
          {
            assetId: source.id,
            result: { insights: [{ start: 60, end: 60.2 }] },
          } as never,
        ],
      })
    ).toBeUndefined();
  });

  it("requires voiced material and audible sound near or after the release", () => {
    let n = 27;
    const voice = Float32Array.from({ length: 12 * 8000 }, (_, i) => {
      const t = i / 8000;
      if (
        t < 10.12 ||
        (t > 10.45 && t < 10.51) ||
        (t > 10.74 && t < 11.2) ||
        t > 11.8
      )
        return 0;
      n = (n * 16807) % 2147483647;
      return (
        0.06 * Math.sin((i * Math.PI) / 20) + 0.038 * (n / 2147483647 - 0.5)
      );
    });
    const tail = compare()!;
    const inside = compare(source, { ...speech, segments: [cue, following] })!;
    expect(audibleEnding(voice, voice, tail)).toBe(true);
    expect(audibleEnding(voice, voice, inside)).toBe(true);
    for (const samples of [
      new Float32Array(voice.length),
      voice.subarray(0, 84000),
      voice.map((_, i) => 0.04 * Math.sin((i * Math.PI) / 20)),
      voice.map((x, i) => (i >= 84000 ? 0 : x)),
      voice.map((x, i) => (i === 83960 ? 1 : x)),
    ])
      expect(audibleEnding(samples, samples, tail)).toBe(false);
    expect(
      audibleEnding(
        voice,
        voice.map(x => -x),
        tail
      )
    ).toBe(false);
    expect(audibleEnding(voice, voice.subarray(1), tail)).toBe(false);
    expect(audibleEnding(voice, voice, { ...tail, until: Infinity })).toBe(
      false
    );
    const sustained = voice.map((x, i) =>
      i >= 84000 ? 0.2 * Math.sin(i / 14) : x
    );
    expect(audibleEnding(sustained, sustained, inside)).toBe(false);
  });

  it("does not fetch an obsolete selection or reuse bytes from a different revision", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    try {
      await expect(
        readShortEnding(source, compare()!, undefined, controller.signal)
      ).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
      expect(
        await readShortEnding(
          { ...source, duration: 11 },
          compare()!,
          undefined,
          new AbortController().signal
        )
      ).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("names the suggested comparison and makes consent explicit across locales", () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      for (const label of ["Preview past the cut", "Include the extra time"]) {
        expect(clippingUi[code][label]?.trim()).toBeTruthy();
        expect(clippingUi[code][label]).not.toBe(label);
      }
    }
  });
});
