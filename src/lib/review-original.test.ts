import { afterEach, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { MAX_AI_MEDIA_BYTES } from "@contracts/uploads";
import { originalForFilmstrip } from "./planning-copies";
import { TIMELINE_MEDIA_LIMITS, timelineThumbnails } from "./timeline-media";

const file = new Blob([new ArrayBuffer(MAX_AI_MEDIA_BYTES + 1)], {
  type: "video/webm",
});
const asset: Asset = {
  id: "original",
  kind: "video",
  status: "ready",
  name: "One take",
  size: file.size,
  contentType: file.type,
  duration: 18.025,
  url: "/media/original",
  createdAt: "2027-01-01",
};
const version = "captured";
const target = { asset, proof: { sourceVersion: version } };
const times = [2.87, 9.009, 15.115];
const signal = new AbortController().signal;
const reader = () => vi.fn<typeof timelineThumbnails>().mockResolvedValue([]);
afterEach(() => vi.restoreAllMocks());

it("consumes the original once and decodes that file without fetching the URL again", async () => {
  const read = reader();
  const slot = originalForFilmstrip(read);
  slot.capture(asset, file, version);
  const local = slot.take(target)!;
  expect(slot.take(target)).toBeUndefined();
  const open = vi.spyOn(URL, "createObjectURL");
  const release = vi.spyOn(URL, "revokeObjectURL");
  const renew = { ...asset, url: "/renewed", name: "Renamed" };
  const refinement = { closingBefore: 11000 };
  await local(renew, times, signal, undefined, refinement);
  expect(open).toHaveBeenCalledExactlyOnceWith(file);
  const url = open.mock.results[0].value;
  expect(read).toHaveBeenCalledExactlyOnceWith(
    { ...renew, url }, times, signal, undefined, refinement, true
  );
  expect(release).toHaveBeenCalledExactlyOnceWith(url);
  expect(renew.url).toBe("/renewed");
});

it("requires the same source identity and a currently verified review", () => {
  for (const bad of [
    undefined,
    { ...target, proof: { sourceVersion: "replaced" } },
    ...[
      { id: "second" },
      { createdAt: "2027-01-02" },
      { duration: 19 },
      { status: "pending" as Asset["status"] },
      { contentType: "video/mp4" },
      { size: asset.size - 1 },
    ].map(fields => ({ asset: { ...asset, ...fields }, proof: target.proof })),
  ]) {
    const slot = originalForFilmstrip(reader());
    slot.capture(asset, file, version);
    expect(slot.take(bad)).toBeUndefined();
    expect(slot.take(target)).toBeUndefined();
  }
});

it("never keeps a mismatched, unversioned, non-video or out-of-budget input", () => {
  const slot = originalForFilmstrip(reader());
  for (const props of [
    { ...asset, kind: "export" as const },
    { ...asset, createdAt: "" },
    { ...asset, size: TIMELINE_MEDIA_LIMITS.videoBytes + 1 },
    { ...asset, size: MAX_AI_MEDIA_BYTES },
  ]) {
    slot.capture(asset, file, version);
    slot.capture(props, { size: props.size, type: props.contentType } as Blob, version);
    expect(slot.take({ ...target, asset: props })).toBeUndefined();
    expect(slot.take(target)).toBeUndefined();
  }
  slot.capture(asset, file, "");
  expect(slot.take({ ...target, proof: { sourceVersion: "" } })).toBeUndefined();
  for (const f of [file.slice(1, file.size, file.type), file.slice(0, file.size, "video/mp4")]) {
    slot.capture(asset, f, version);
    expect(slot.take(target)).toBeUndefined();
  }
});

it("does not substitute any other visit, grade evidence or source loader", async () => {
  const read = reader();
  const slot = originalForFilmstrip(read);
  slot.capture(asset, file, version);
  const local = slot.take(target)!;
  const open = vi.spyOn(URL, "createObjectURL");
  const other = { ...asset, id: "another" };
  await local(other, times, signal);
  await local(asset, times, signal, "timed-frames");
  await local(asset, times, signal, undefined, undefined, true);
  expect(read.mock.calls.map(args => [args[0], args[3], args[5]])).toEqual([
    [other, undefined, undefined], [asset, "timed-frames", undefined], [asset, undefined, true]
  ]);
  expect(open).not.toHaveBeenCalled();
});

it.each(["before", "during", "decoder"])("cleans up if interrupted %s", async mode => {
  const abort = new AbortController();
  if (mode === "before") abort.abort();
  const read = reader().mockImplementation(async () => {
    if (mode === "decoder") throw Error("decode");
    abort.abort();
    return [];
  });
  const slot = originalForFilmstrip(read);
  slot.capture(asset, file, version);
  const local = slot.take(target)!;
  const release = vi.spyOn(URL, "revokeObjectURL");
  await expect(local(asset, times, abort.signal)).rejects.toThrow();
  expect(release).toHaveBeenCalledTimes(mode === "before" ? 0 : 1);
  expect(read).toHaveBeenCalledTimes(mode === "before" ? 0 : 1);
});
