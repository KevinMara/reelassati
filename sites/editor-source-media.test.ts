import { expect, it, vi } from "vitest";
import type { TimelineClip } from "../contracts/workspace";
import { editorSourceMedia } from "./editor-source-media";
import { MAX_AI_MEDIA_BYTES } from "../contracts/uploads";

const clip = (id: string, assetId = id, patch: Partial<TimelineClip> = {}) =>
  ({
    id,
    assetId,
    track: "video",
    label: id,
    start: 3,
    duration: 2,
    inPoint: 5,
    outPoint: 9,
    speed: 2,
    locked: false,
    color: "#ffffff",
    ...patch,
  }) as TimelineClip;
const bytes = new Uint8Array([0, 1, 250, 255]);
function access() {
  return {
    owned: vi.fn(async (id: string) =>
      id === "foreign"
        ? null
        : { content_type: "video/mp4", bytes: 4, r2_key: id }
    ),
    read: vi.fn(async () => ({
      size: 4,
      arrayBuffer: async () => bytes.buffer,
    })),
  };
}
it("sends owned native media once with real source-clock mappings and excludes hidden/nonvisual clips", async () => {
  const io = access();
  const result = await editorSourceMedia(
    {
      clips: [
        clip("a", "source"),
        clip("b", "source", { start: 8 }),
        clip("hidden", "hidden", { hidden: true }),
        clip("audio", "audio", { track: "audio" }),
      ],
    },
    io,
    new AbortController().signal
  );
  expect(io.owned.mock.calls).toEqual([["source"]]);
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({
    type: "text",
    text: expect.stringContaining('"sourceIn":5,"speed":2'),
  });
  expect(result[0]).toMatchObject({
    text: expect.stringContaining('"timelineStart":8'),
  });
  expect(result[1]).toEqual({
    type: "video_url",
    video_url: { url: "data:video/mp4;base64,AAH6/w==" },
  });
});
it("does not read another owner, malformed size, unsupported or excessive sources", async () => {
  const io = access();
  io.owned.mockImplementation(async id =>
    id === "foreign"
      ? null
      : {
          content_type:
            id === "unsupported" ? "application/octet-stream" : "video/mp4",
          bytes:
            id === "large" ? MAX_AI_MEDIA_BYTES + 1 : id === "bad" ? -1 : 4,
          r2_key: id,
        }
  );
  const result = await editorSourceMedia(
    { clips: ["foreign", "large", "bad", "unsupported"].map(id => clip(id)) },
    io,
    new AbortController().signal
  );
  expect(io.read).not.toHaveBeenCalled();
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({
    type: "text",
    text: expect.stringContaining("Do not claim to have watched"),
  });
});
it("prioritizes selected clips and reports omitted sources without hiding the coverage gap", async () => {
  const io = access();
  const result = await editorSourceMedia(
    { clips: ["a", "b", "c", "d", "e"].map(id => clip(id)) },
    io,
    new AbortController().signal,
    ["e"]
  );
  expect(io.owned.mock.calls.map(([id]) => id)).toEqual(["e", "a", "b", "c"]);
  expect(result.at(-1)).toMatchObject({
    text: expect.stringContaining('"assetId":"d"'),
  });
});
it("uses the selected time interval, validates storage bytes and respects cancellation", async () => {
  const io = access();
  const cancel = vi.fn(async () => undefined);
  io.read.mockResolvedValue({
    size: 3,
    arrayBuffer: async () => bytes.buffer,
    body: { cancel },
  } as never);
  const result = await editorSourceMedia(
    { clips: [clip("outside", "outside", { start: 0 }), clip("inside")] },
    io,
    new AbortController().signal,
    [],
    { start: 3, end: 5 }
  );
  expect(io.owned.mock.calls).toEqual([["inside"]]);
  expect(cancel).toHaveBeenCalledOnce();
  expect(result).toEqual([
    {
      type: "text",
      text: expect.stringContaining("byte-size verification failed"),
    },
  ]);
  const controller = new AbortController();
  controller.abort();
  io.owned.mockClear();
  await expect(
    editorSourceMedia({ clips: [clip("a")] }, io, controller.signal)
  ).rejects.toThrow();
  expect(io.owned).not.toHaveBeenCalled();
});

it("supplies actual stills for unsent owned sources only and binds decoder time to the retained clip", async () => {
  const io = access();
  // 48 x 32 blue FFmpeg frame
  const url =
    "data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABwEBAQEAAAAAAAAAAAAAAAAAAAUHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAIAAwAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AjgDf0oAAAAAAAAAB/9k=";
  const project = {
    clips: ["a", "b", "c", "d", "e", "f", "foreign", "g"].map((id, i) =>
      clip(id, id, { start: 3 * i })
    ),
  };
  const still = (clipId: string, time = 6) => ({
    clipId,
    sourceTime: time,
    url,
  });
  const evidence: import("../contracts/edit-decision-evidence").SourceEvidence[] =
    [];
  const result = await editorSourceMedia(
    project,
    io,
    new AbortController().signal,
    [],
    undefined,
    [
      still("b"),
      still("b"),
      still("a"),
      still("c", 12),
      still("foreign"),
      still("missing"),
      { ...still("c"), url: "https://example.com/image.jpg" },
      { ...still("c"), url: "data:image/jpeg;base64,/9j/AAAA" },
    ],
    evidence
  );
  expect(evidence.filter(e => e.input === "original")).toHaveLength(4);
  expect(evidence.filter(e => e.input === "stills")).toEqual([
    { input: "stills", assetId: "b", times: [6] },
  ]);
  expect(evidence).toContainEqual({ input: "indirect", assetId: "foreign" });
  expect(JSON.stringify(evidence)).not.toContain("base64");
  expect(result.filter(p => p.type === "image_url")).toEqual([
    { type: "image_url", image_url: { url } },
  ]);
  expect(result).toContainEqual({
    type: "text",
    text: expect.stringContaining('"timeline":3.5'),
  });
  expect(result.filter(p => p.type === "video_url")).toHaveLength(4);

  // An accepted sample for one visit cannot stand in for a disjoint return.
  const first = clip("intro", "b", { start: 0 });
  const later = clip("answer", "b", { start: 2, inPoint: 10, outPoint: 14 });
  const visits = { clips: [first, later, { ...later, id: "hidden", hidden: true }] };
  io.owned.mockImplementation(async id => ({
    content_type: "video/mp4", bytes: MAX_AI_MEDIA_BYTES + 1, r2_key: id,
  }));
  const packet = (time: number) => editorSourceMedia(
    visits, io, new AbortController().signal, [], { start: 0, end: 4 },
    [still("intro"), still("answer", time)]
  );
  const missing = await packet(14);
  expect(missing.at(-1)).toMatchObject({
    text: expect.stringContaining('"placementsWithoutSamples":["answer"]'),
  });
  const supplied = await packet(13);
  expect(supplied.at(-1)).toMatchObject({
    text: expect.not.stringContaining("placementsWithoutSamples"),
  });
  expect(supplied).toContainEqual({
    type: "text", text: expect.stringContaining('"sourceTime":13,"timeline":3.5'),
  });

  const shuffled = { clips: [later, first] };
  const secondOnly = await editorSourceMedia(
    shuffled, io, new AbortController().signal, [], undefined, [still("answer", 13)]
  );
  expect(secondOnly.at(-1)).toMatchObject({
    text: expect.stringContaining('"placementsWithoutSamples":["intro"]'),
  });
  // Stale duration must not admit a picture at or beyond the actual out-point.
  const trimmed = { clips: [{ ...later, outPoint: 13 }, first] };
  for (const frames of [undefined, [still("answer", 13)]]) {
    const absent = await editorSourceMedia(
      trimmed, io, new AbortController().signal, [], undefined, frames
    );
    expect(absent.filter(p => p.type === "image_url")).toEqual([]);
    expect(absent.at(-1)).toMatchObject({
      text: expect.stringContaining('"placementsWithoutSamples":["intro","answer"]'),
    });
  }
});
it("uses the last available original in a blank build rather than truncating at clip four", async () => {
  const io = access();
  const project = {
    clips: ["a", "b", "c", "d", "e"].map((id, i) =>
      clip(id, id, { start: 3 * i })
    ),
  };
  await editorSourceMedia(project, io, new AbortController().signal);
  expect(io.owned.mock.calls.map(([id]) => id)).toContain("e");
});
