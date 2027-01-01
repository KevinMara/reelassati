import { describe, expect, it, vi } from "vitest";
import {
  LOCAL_SPEECH_MODEL,
  LOCAL_WORD_RECOGNITION,
} from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject } from "@contracts/workspace";
import { speechForAddedMedia } from "./library-insertion";
import {
  createAutonomousPreparationCache,
  prepareAutonomousSources,
} from "./autonomous-preparation";
import { LocalSpeechUnavailable } from "./local-speech-cache";
import { ITALIAN_RANGE } from "./local-speech-range";

const source = {
  id: "asset",
  status: "ready",
  duration: 6,
  kind: "video",
  size: 500,
} as Asset;
const draft = {
  id: "new",
  platform: "instagram",
  clips: [
    {
      id: "clip",
      assetId: source.id,
      start: 0,
      inPoint: 0,
      outPoint: 6,
      speed: 1,
      duration: 6,
      track: "video",
      volume: 1,
    },
  ],
  transcript: [],
} as unknown as EditProject;
const stamp = { revision: LOCAL_WORD_RECOGNITION.revision, language: "en" };
const record = (text = "Can you see slight flickering now?"): SourceSpeech => ({
  assetId: source.id,
  provenance: {
    recordId: "record",
    origin: "ai-assisted",
    operation: "transcription",
    provider: "Local browser",
    model: LOCAL_SPEECH_MODEL.id,
  } as SourceSpeech["provenance"],
  segments: [
    {
      id: "line",
      start: 0,
      end: 4,
      text,
      words: text
        .split(" ")
        .map((word, i) => ({ text: word, start: i / 2, end: (i + 1) / 2 })),
    },
  ],
});
const old = record();
const current = {
  ...record("Can you see its light flickering now?"),
  localRecognition: stamp,
};
const donor = (speech: SourceSpeech = old) => ({
  ...draft,
  id: "donor",
  sourceSpeech: [speech],
});
const fresh = () =>
  vi.fn(async () => ({ ...current, transcript: current.segments[0].text }));

describe("borrowed source speech and local recognition revisions", () => {
  it("rechecks a borrowed English overlap once without replacing the donor or reviewed captions", async () => {
    const asset = { ...source, duration: 45 };
    const before = record("They flew over over four cities.");
    before.localRecognition = stamp;
    const line = before.segments[0];
    line.start = 25.5;
    line.end = 28;
    for (const [i, w] of line.words!.entries()) {
      w.start = [25.5, 26, 26.5, 26.52, 27, 27.5][i];
      w.end = [26, 26.5, 27, 27, 27.5, 28][i];
    }
    const checked = structuredClone(before);
    checked.localRecognition!.revision = "word-overlap-v1";
    checked.provenance!.recordId = "current";
    checked.segments[0].words!.splice(3, 1);
    checked.segments[0].text = "They flew over four cities.";
    const check = vi.fn(async () => checked);
    const previous = donor(before);
    const original = structuredClone(before);
    expect(await speechForAddedMedia(asset, draft, [previous], check)).toEqual(checked);
    expect(await speechForAddedMedia(asset, draft, [previous, donor(checked)], check)).toEqual(checked);
    expect(await speechForAddedMedia(asset, previous, [], check)).toBeUndefined();
    expect(before).toEqual(original);
    const stale = { ...checked, localRecognition: stamp };
    expect(await speechForAddedMedia(asset, draft, [donor(stale)], check)).toBe(stale);
    before.provenance!.humanReview = { status: "reviewed" };
    expect(await speechForAddedMedia(asset, draft, [previous], check)).toBe(before);
    expect(check).toHaveBeenCalledOnce();
  });
  it("refreshes an older Library source once, saves the new clock and leaves the donor untouched", async () => {
    const insert = fresh(),
      previous = donor(),
      before = structuredClone(previous);
    const next = await speechForAddedMedia(source, draft, [previous], insert);
    expect(next).toEqual(current);
    expect(previous).toEqual(before);
    const rehydrated = JSON.parse(
      JSON.stringify({ ...draft, id: "second", sourceSpeech: [next] })
    );
    expect(
      await speechForAddedMedia(source, draft, [previous, rehydrated], insert)
    ).toEqual(current);
    expect(insert).toHaveBeenCalledOnce();
  });
  it("respects the project's existing clock, captions, and non-local or reviewed donors", async () => {
    const insert = fresh();
    expect(
      await speechForAddedMedia(source, donor(), [], insert)
    ).toBeUndefined();
    expect(
      await speechForAddedMedia(
        source,
        { ...draft, transcript: old.segments },
        [donor()],
        insert
      )
    ).toBe(old);
    const reviewed: SourceSpeech = {
      ...old,
      provenance: { ...old.provenance!, humanReview: { status: "reviewed" } },
    };
    for (const entry of [
      reviewed,
      { ...old, provenance: undefined },
      { ...old, localRecognition: { revision: "older", language: "fr" } },
      { ...old, provenance: { ...old.provenance!, provider: "other" } },
      record("Questa è una registrazione delle parole."),
    ]) {
      expect(
        await speechForAddedMedia(source, draft, [donor(entry)], insert)
      ).toBe(entry);
    }
    for (const media of [
      { ...source, duration: 28 },
      { ...source, status: "processing" as const },
    ])
      expect(await speechForAddedMedia(media, draft, [donor()], insert)).toBe(
        old
      );
    expect(insert).not.toHaveBeenCalled();
  });
  it("keeps the previous speech when no sound, another language or local unavailability prevents rechecking", async () => {
    for (const recognize of [
      async () => ({ ...current, segments: [] }),
      async () => ({
        ...current,
        localRecognition: { ...stamp, language: "fr" },
      }),
      async () => {
        throw new LocalSpeechUnavailable("offline");
      },
    ])
      expect(
        await speechForAddedMedia(source, draft, [donor()], recognize)
      ).toBe(old);
  });
  it("uses the current Italian reading in new edits without rechecking or reverting to the English revision", async () => {
    const insert = fresh();
    const earlier = {
      ...record("Passiamo da 20.25 minuti."),
      localRecognition: { language: "it", revision: stamp.revision },
    };
    const checked = {
      ...record("Passiamo da 20 a 25 minuti."),
      localRecognition: { language: "italian", revision: ITALIAN_RANGE.revision },
    };
    const sources = [donor(earlier), donor(checked)];
    for (const duration of [24, 28.35]) {
      for (const order of [sources, [...sources].reverse()]) {
        expect(await speechForAddedMedia({ ...source, duration }, draft, order, insert)).toBe(checked);
      }
    }
    const reviewed = {
      ...earlier,
      provenance: { ...earlier.provenance!, humanReview: { status: "reviewed" as const } },
    };
    expect(await speechForAddedMedia(source, draft, [donor(reviewed), ...sources], insert)).toBe(reviewed);
    expect(insert).not.toHaveBeenCalled();
    // A fallback detector in a different language cannot replace the donor.
    expect(await speechForAddedMedia(source, draft, [donor(earlier)], insert)).toBe(earlier);
    expect(insert).toHaveBeenCalledOnce();
  });
  it.each(["italian-speech-v4", "italian-counts-v1"])("preserves saved Italian words from %s", async revision => {
    const existing = {
      ...record("Il valore è 12.35."),
      localRecognition: { language: "it", revision },
    };
    const check = fresh();
    const previous = donor(existing);
    expect(await speechForAddedMedia(source, draft, [previous], check)).toBe(existing);
    expect(await speechForAddedMedia(source, previous, [], check)).toBeUndefined();
    expect(await speechForAddedMedia(source, { ...draft, transcript: old.segments }, [previous], check)).toBe(existing);
    expect(check).not.toHaveBeenCalled();
  });
  it("refreshes a stale Italian clock on insertion without overwriting existing project words or accepting the wrong revision", async () => {
    const earlier = {
      ...record("Ha un amica a Torino."),
      localRecognition: { language: "it", revision: "italian-range-v2" },
    };
    const rechecked = {
      ...record("Ha un’amica a Torino."),
      localRecognition: { language: "italian", revision: ITALIAN_RANGE.revision },
    };
    const lookup = vi.fn(async () => rechecked);
    const original = donor(earlier);
    const snapshot = structuredClone(original);
    const clip = { ...source, duration: 28.35 };
    expect(await speechForAddedMedia(clip, draft, [original], lookup)).toEqual(rechecked);
    expect(original).toEqual(snapshot);
    expect(await speechForAddedMedia(clip, original, [], lookup)).toBeUndefined();
    expect(await speechForAddedMedia(clip, { ...draft, transcript: old.segments }, [original], lookup)).toBe(earlier);
    expect(await speechForAddedMedia({ ...clip, duration: 35 }, draft, [original], lookup)).toBe(earlier);
    expect(await speechForAddedMedia(clip, draft, [original, donor(rechecked)], lookup)).toBe(rechecked);
    expect(lookup).toHaveBeenCalledOnce();
    for (const result of [earlier, current, { ...rechecked, segments: [] }])
      expect(await speechForAddedMedia(clip, draft, [original], async () => result)).toBe(earlier);
  });
  it("rechecks affected Italian words on legacy untagged sources and validates the detected language", async () => {
    const clip = { ...source, duration: 28.35 };
    const stamp = { language: "it", revision: ITALIAN_RANGE.revision };
    const next = { ...record("Trova un'amica generosa."), localRecognition: stamp };
    const refresh = vi.fn(async () => next);
    for (const phrase of [
      "Trova un amica meravigliosa e un ottima guida.",
      "Non capisco chi riesce a farlo.",
      "Sono da 10 .35 posti.",
    ]) {
      const first = record(phrase);
      const original = donor(first);
      expect(await speechForAddedMedia(clip, draft, [original], refresh)).toEqual(next);
      expect(await speechForAddedMedia(clip, draft, [original, donor(next)], refresh)).toBe(next);
      expect(await speechForAddedMedia(clip, draft, [original], async () => current)).toBe(first);
      const reviewed = { ...first, provenance: { ...first.provenance!, humanReview: { status: "reviewed" as const } } };
      expect(await speechForAddedMedia(clip, draft, [donor(reviewed)], refresh)).toBe(reviewed);
      const typed = { ...first, localRecognition: { language: "fr", revision: "v1" } };
      expect(await speechForAddedMedia(clip, draft, [donor(typed), donor(current)], refresh)).toBe(typed);
    }
    expect(refresh).toHaveBeenCalledTimes(3);
    const rejected = { ...next, provenance: { ...next.provenance!, humanReview: { status: "rejected" as const } } };
    expect(await speechForAddedMedia(clip, draft, [
      donor(record("Serve un ottima guida.")), donor(rejected)
    ], refresh)).toEqual(next);
    expect(refresh).toHaveBeenCalledTimes(4);
  });
  it("never absorbs owner, abort or uncached failures", async () => {
    for (const error of [
      new Error("owner changed"),
      new DOMException("stopped", "AbortError"),
    ])
      await expect(
        speechForAddedMedia(source, draft, [donor()], async () => {
          throw error;
        })
      ).rejects.toBe(error);
    await expect(
      speechForAddedMedia(source, draft, [], async () => {
        throw new LocalSpeechUnavailable("offline");
      })
    ).rejects.toThrow("offline");
  });
  it("refreshes borrowed words during Auto-edit preparation without relying on Library insertion", async () => {
    const transcribe = fresh(),
      saved = vi.fn(async () => {});
    const args = {
      project: draft,
      sources: [source],
      workspaceProjects: [donor()],
      captions: true,
      speechTiming: true,
      context: "project",
      cache: createAutonomousPreparationCache(),
      checkpoint: vi.fn(),
      transcribe,
      onSourceSpeech: saved,
      review: vi.fn(
        async () =>
          ({
            summary: "Source",
            retention: [],
            review: { captions: "absent", audio: "present" },
          }) as never
      ),
    };
    const run = await prepareAutonomousSources(args);
    expect(run.working.sourceSpeech).toEqual([current]);
    expect(
      run.working.transcript
        .flatMap(s => s.words)
        .map(w => w!.text)
        .join(" ")
    ).toEqual(current.segments[0].text);
    expect(saved).toHaveBeenCalledWith(current);
    await prepareAutonomousSources(args);
    await prepareAutonomousSources({
      ...args,
      project: { ...draft, sourceSpeech: [old] },
      cache: createAutonomousPreparationCache(),
    });
    const off = await prepareAutonomousSources({
      ...args,
      captions: false,
      cache: createAutonomousPreparationCache(),
    });
    expect(off.working.transcript).toEqual([]);
    expect(transcribe).toHaveBeenCalledOnce();
    const updated = {
      ...record("Serve un'ottima squadra."),
      localRecognition: { language: "it", revision: ITALIAN_RANGE.revision },
    };
    const timingOnly = await prepareAutonomousSources({
      ...args,
      captions: false,
      workspaceProjects: [donor(record("Serve un ottima squadra."))],
      transcribe: async () => ({ ...updated, transcript: updated.segments[0].text }),
      cache: createAutonomousPreparationCache(),
    });
    expect(timingOnly.working.transcript).toEqual([]);
    expect(timingOnly.working.sourceSpeech).toEqual([updated]);
  });
});
