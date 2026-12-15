import { describe, expect, it, vi } from "vitest";
import { LOCAL_SILENCE_CHECK } from "@contracts/local-speech-model";
import type { SourceSpeech } from "@contracts/source-speech";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { placeLibraryAsset, speechForAddedMedia } from "./library-insertion";
import { appendEditorRevisions, restoreEditorRevision } from "./editor-history";

const original = {
  id: "original",
  track: "video",
  lane: 1,
  start: 0,
  duration: 8,
  locked: true,
} as TimelineClip;
const project = {
  clips: [original],
  duration: 8,
  playhead: 2,
  transcript: [],
  revisions: [],
} as unknown as EditProject;
const asset = {
  id: "source",
  name: "Footage",
  kind: "video",
  status: "ready",
  duration: 4.12345,
} as Asset;
describe("Library → timeline insertion", () => {
  const words = [{ id: "line", start: 0.3, end: 1.4, text: "Workshop starts" }];
  const withSpeech = (id: string, record?: SourceSpeech): EditProject => ({
    ...project, id, sourceSpeech: record ? [record] : [], transcript: [
      { id: "original-caption", start: 3, end: 4, text: "Keep my caption" },
    ],
  });
  it("recognizes an explicitly added source in its own clock without replacing timeline captions", async () => {
    const target = withSpeech("editing");
    const recognize = vi.fn(async () => ({ segments: words }));
    for (const kind of ["audio", "video"] as const) {
      expect(await speechForAddedMedia({ ...asset, kind, duration: 600 }, target, [], recognize))
        .toEqual({ assetId: asset.id, segments: words });
    }
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(target.transcript[0].text).toBe("Keep my caption");
    expect(target.sourceSpeech).toEqual([]);
  });
  it("does not start local speech for a saved sound effect or music, even after a rename", async () => {
    const recognize = vi.fn(async () => ({ segments: words }));
    const sound = { ...asset, kind: "audio" as const, name: "Interview", duration: 0.26229 };
    for (const variantGroupId of ["builtin-audio:zen-check", "shared-catalog:stock-id", "builtin-audio:chill-lofi"]) {
      expect(await speechForAddedMedia(
        { ...sound, variantGroupId }, withSpeech("editing"), [], recognize
      )).toBeUndefined();
    }
    expect(recognize).not.toHaveBeenCalled();
    // A real upload with the same name and length remains eligible.
    await speechForAddedMedia({ ...sound, name: "Zen check" }, withSpeech("editing"), [], recognize);
    expect(recognize).toHaveBeenCalledTimes(1);
  });
  it("reuses the exact Library source and completed silence, and leaves an existing record alone", async () => {
    const record = { assetId: asset.id, segments: words };
    const silence = { assetId: asset.id, segments: [],
      provenance: { model: LOCAL_SILENCE_CHECK } as NonNullable<SourceSpeech["provenance"]> };
    const current = withSpeech("editing");
    const recognize = vi.fn(async () => ({ segments: words }));
    for (const cached of [record, silence]) {
      expect(await speechForAddedMedia(asset, current, [withSpeech("other", cached)], recognize)).toBe(cached);
      expect(await speechForAddedMedia(asset, withSpeech("editing", cached), [], recognize)).toBeUndefined();
    }
    expect(recognize).not.toHaveBeenCalled();
    await speechForAddedMedia({ ...asset, id: "different" }, current, [withSpeech("other", record)], recognize);
    expect(recognize).toHaveBeenCalledTimes(1);
  });
  it("keeps image, empty, unmeasured and over-limit additions outside automatic speech", async () => {
    const target = withSpeech("editing");
    const recognize = vi.fn(async () => ({ segments: words }));
    for (const candidate of [
      { ...asset, kind: "image" as const }, { ...asset, duration: 0 },
      { ...asset, duration: undefined }, { ...asset, duration: 600.01 },
    ]) expect(await speechForAddedMedia(candidate, target, [], recognize)).toBeUndefined();
    expect(recognize).not.toHaveBeenCalled();
  });
  it("places verified full-frame stock on the first picture lane and preserves its sound", () => {
    const footage = { ...asset, catalog: { id: "stock-2fe135e30e8bd6b2b93d768e", kind: "video" } } as Asset;
    const added = placeLibraryAsset({ ...project, clips: [] }, footage, "stock-picture", 0);
    expect(added).toMatchObject({ track: "video", lane: 1, muted: false, assetId: footage.id });
  });
  it("adds at the exact playhead on a free lane without moving or replacing existing clips", () => {
    const before = structuredClone(project);
    const added = placeLibraryAsset(project, asset, "added", project.playhead);
    expect(added).toMatchObject({
      start: 2,
      duration: 4.12345,
      outPoint: 4.12345,
      track: "video",
      lane: 2,
    });
    expect(project).toEqual(before);
  });
  it("appends to content end rather than the padded project duration", () => {
    expect(
      placeLibraryAsset({ ...project, duration: 30 }, asset, "added")
    ).toMatchObject({ start: 8, lane: 1 });
  });
  it("routes audio separately and gives still images a three-second default", () => {
    expect(
      placeLibraryAsset(project, { ...asset, kind: "audio" }, "audio", 2)
    ).toMatchObject({ track: "audio", lane: 1 });
    expect(
      placeLibraryAsset(
        project,
        { ...asset, kind: "image", duration: undefined },
        "image",
        2
      ).duration
    ).toBe(3);
  });
  it("rejects unfinished media, unknown durations and wrong drop tracks", () => {
    expect(() =>
      placeLibraryAsset(
        project,
        { ...asset, status: "processing" } as Asset,
        "bad"
      )
    ).toThrow();
    expect(() =>
      placeLibraryAsset(project, { ...asset, duration: undefined }, "bad")
    ).toThrow();
    expect(() =>
      placeLibraryAsset(project, asset, "bad", 1, { kind: "audio", number: 1 })
    ).toThrow();
    expect(() => placeLibraryAsset(project, asset, "bad", NaN)).toThrow();
  });
  it("keeps direct additions undoable with existing revision semantics", () => {
    const after = {
      ...project,
      clips: [...project.clips, placeLibraryAsset(project, asset, "added", 2)],
    };
    const baseline = {
      ...project,
      id: "before",
      label: "Before",
      createdAt: "2026-10-20",
    };
    const revision = {
      ...after,
      id: "after",
      label: "Added",
      createdAt: "2026-10-20",
    };
    const history = appendEditorRevisions(project, [revision], baseline);
    expect(restoreEditorRevision({ ...after, ...history }, 0).clips).toEqual([
      original,
    ]);
    expect(
      restoreEditorRevision({ ...after, ...history }, 1).clips
    ).toHaveLength(2);
  });
});
