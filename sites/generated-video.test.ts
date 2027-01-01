import { describe, expect, it } from "vitest";
import { ROUTE_MODELS } from "../contracts/model-plan";
import { testVideo } from "./__fixtures__/generated-video";
import { checkedGeneratedVideo, VideoDeliveryMismatch } from "./generated-video";

const order = { aspectRatio: "9:16", resolution: "720p", duration: 5, generateAudio: true };

function source(bytes: Uint8Array, size = 127) {
  let index = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(index, index + size));
      index += size;
    },
  });
}

function consume(body: ReadableStream<Uint8Array>, size = testVideo.length) {
  return new Response(checkedGeneratedVideo(body, size, order)).arrayBuffer();
}

describe("checking a generated MP4 as it is signed", () => {
  it.each([1, 7, 105, 2048])("passes the exact bytes with %i-byte reads", async size => {
    const input = source(testVideo, size);
    expect(new Uint8Array(await consume(input))).toEqual(testVideo);
    expect(input.locked).toBe(false);
  });

  it("accepts a split extended-size box without reading data as a header", async () => {
    const extra = new Uint8Array([0, 0, 0, 1, 102, 114, 101, 101, 0, 0, 0, 0, 0, 0, 0, 17, 127]);
    const file = new Uint8Array([...testVideo, ...extra]);
    expect(new Uint8Array(await consume(source(file, 3), file.length))).toEqual(file);
  });

  it.each([1, 23, 8192])("rejects empty pictures with intact interleaved audio in %i-byte reads", async size => {
    // This fixture alternates video and audio chunks in one mdat.
    const file = Buffer.from(testVideo);
    const picture = file.indexOf("stco"), audio = file.lastIndexOf("stco");
    const count = file.readUInt32BE(picture + 8);
    expect(count).toBe(file.readUInt32BE(audio + 8));
    for (let i = 0; i < count; i++) {
      const start = file.readUInt32BE(picture + 12 + i * 4);
      const end = file.readUInt32BE(audio + 12 + i * 4);
      expect(start).toBeLessThan(end);
      file.fill(0, start, end);
    }
    expect(file.subarray(file.indexOf("mdat") + 4).some(Boolean)).toBe(true);
    const input = source(file, size);
    await expect(consume(input)).rejects.toBeInstanceOf(VideoDeliveryMismatch);
    expect(input.locked).toBe(false);
  });

  it("counts actual picture coverage and ignores unreferenced zero padding", async () => {
    const padded = Buffer.concat([testVideo, Buffer.alloc(8192)]);
    const box = testVideo.length;
    padded.writeUInt32BE(8192, box);
    padded.write("mdat", box + 4);
    expect(new Uint8Array(await consume(source(padded), padded.length))).toEqual(new Uint8Array(padded));
    const first = padded.indexOf("stco");
    padded.fill(0, padded.readUInt32BE(first + 20), padded.readUInt32BE(first + 52));
    await expect(consume(source(padded), padded.length)).rejects.toBeInstanceOf(VideoDeliveryMismatch);
  });

  it.each([
    ["no picture", "vide", 0, 0],
    ["no AVC decoder setup", "avcC", 0, 0x66726565],
    ["empty AVC decoder setup", "avcC", 4, 0],
    ["truncated AVC sequence parameter set", "avcC", 10, 0xffff0000],
    ["empty edit", "elst", 16, 0xffffffff],
    ["oversized edit table", "elst", 8, 0xffffffff],
    ["sample outside mdat", "stco", 12, 1],
    ["empty sample", "stsz", 16, 0],
    ["unbounded sample count", "stsz", 12, 0xffffffff],
    ["zero media timebase", "mdhd", 16, 0],
    ["incorrect sample clock", "stts", 16, 0x7ffffff],
    ["external media reference", "url ", 4, 0],
    ["open-ended mdat", "mdat", -4, 0],
    ["truncated metadata", "moov", -4, 8],
  ] as const)("rejects %s and unlocks the stream", async (_, type, at, n) => {
    const bytes = testVideo.slice();
    const offset = Buffer.from(bytes).indexOf(type);
    expect(offset).toBeGreaterThan(0);
    new DataView(bytes.buffer).setUint32(offset + at, n);
    const input = source(bytes);
    await expect(consume(input)).rejects.toBeInstanceOf(VideoDeliveryMismatch);
    expect(input.locked).toBe(false);
  });

  it("requires the parameter sets for avc1 while allowing avc3 in-band sets", async () => {
    const bytes = testVideo.slice();
    const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    const setup = data.indexOf("avcC") + 4;
    const codec = data.lastIndexOf("avc1", setup);
    expect(codec).toBeGreaterThan(0);
    bytes[setup + 5] = 224;
    bytes[setup + 6] = 0;
    await expect(consume(source(bytes))).rejects.toBeInstanceOf(VideoDeliveryMismatch);
    data.write("avc3", codec, "ascii");
    expect(new Uint8Array(await consume(source(bytes)))).toEqual(bytes);
    bytes[setup + 4] = 254;
    await expect(consume(source(bytes))).rejects.toBeInstanceOf(VideoDeliveryMismatch);
  });

  it.each([
    ["short audio track", "audio", 100, 1024],
    ["audio edit overruns its last sample", "audio", 5000, 40224],
    ["picture edit overruns its last sample", "picture", 5000, 60200],
  ] as const)("rejects an incomplete timeline with %s", async (_, kind, duration, offset) => {
    const file = testVideo.slice();
    const data = Buffer.from(file.buffer);
    const find = (tag: string) => kind === "audio" ? data.lastIndexOf(tag) : data.indexOf(tag);
    data.writeUInt32BE(duration, find("tkhd") + 24);
    data.writeUInt32BE(duration, find("elst") + 12);
    data.writeUInt32BE(offset, find("elst") + 16);
    await expect(consume(source(file))).rejects.toBeInstanceOf(VideoDeliveryMismatch);
  });

  it("accepts signed B-frame offsets, rejects a gap hidden behind a five-second clock", async () => {
    const file = testVideo.slice();
    const data = Buffer.from(file.buffer);
    const table = data.indexOf("ctts");
    const start = data.indexOf("elst") + 16;
    const shift = data.readUInt32BE(start);
    expect(shift).toBeGreaterThan(0);
    data[table + 4] = 1;
    data.writeUInt32BE(0, start);
    for (let i = 0; i < data.readUInt32BE(table + 8); i++) {
      const field = table + 16 + i * 8;
      data.writeInt32BE(data.readUInt32BE(field) - shift, field);
    }
    expect(new Uint8Array(await consume(source(file)))).toEqual(file);
    for (let i = 0; i < data.readUInt32BE(table + 8); i++) {
      const field = table + 16 + i * 8;
      data.writeInt32BE(data.readInt32BE(field) + 12288, field);
    }
    await expect(consume(source(file))).rejects.toBeInstanceOf(VideoDeliveryMismatch);
  });

  it.each([
    [720, 1280, "9:16", "720p", false, ROUTE_MODELS.video, true],
    [720, 1280, "16:9", "720p", true, ROUTE_MODELS.video, true],
    [720, 720, "1:1", "720p", true, ROUTE_MODELS.video, true],
    [720, 768, "1:1", "720p", false, ROUTE_MODELS.video, false],
    [704, 1280, "9:16", "720p", false, ROUTE_MODELS.video, true],
    [704, 1280, "9:16", "720p", false, ROUTE_MODELS.continuation, false],
    [720, 1264, "9:16", "720p", false, ROUTE_MODELS.controlledVideo, true],
    [720, 1264, "9:16", "720p", false, ROUTE_MODELS.continuation, false],
    [720, 1216, "9:16", "720p", false, ROUTE_MODELS.video, false],
    [720, 1376, "9:16", "720p", false, ROUTE_MODELS.video, false],
    [640, 1136, "9:16", "720p", false, ROUTE_MODELS.video, false],
    [710, 1280, "9:16", "720p", false, ROUTE_MODELS.video, false],
    [1072, 1920, "9:16", "1080p", false, ROUTE_MODELS.controlledVideo, true],
    [1072, 1920, "9:16", "1080p", false, ROUTE_MODELS.continuation, false],
    [960, 1712, "9:16", "1080p", false, ROUTE_MODELS.controlledVideo, false],
    [1080, 1808, "9:16", "1080p", false, ROUTE_MODELS.controlledVideo, false],
    [1920, 1080, "9:16", "1080p", true, ROUTE_MODELS.continuation, true],
    [1080, 1080, "1:1", "1080p", false, ROUTE_MODELS.continuation, true],
  ] as const)("checks both declared axes %i×%i against %s, %s, rotate=%s, %s",
    async (width, height, aspectRatio, resolution, turn, model, expected) => {
      const file = testVideo.slice();
      const data = Buffer.from(file.buffer);
      const entry = data.lastIndexOf("avc1");
      data.writeUInt16BE(width, entry + 28);
      data.writeUInt16BE(height, entry + 30);
      const matrix = data.indexOf("tkhd") + 44;
      data.writeUInt32BE(width * 65536, matrix + 36);
      data.writeUInt32BE(height * 65536, matrix + 40);
      if (turn) {
        data.writeInt32BE(0, matrix);
        data.writeInt32BE(65536, matrix + 4);
        data.writeInt32BE(-65536, matrix + 12);
        data.writeInt32BE(0, matrix + 16);
      }
      const checked = checkedGeneratedVideo(source(file), file.length, { ...order, aspectRatio, resolution, model });
      const result = new Response(checked).arrayBuffer();
      if (expected) expect(new Uint8Array(await result)).toEqual(file);
      else await expect(result).rejects.toBeInstanceOf(VideoDeliveryMismatch);
    }
  );

  it.each(["pasp", "tkhd"])("rejects a distorted %s display even when coded dimensions match", async tag => {
    const file = testVideo.slice();
    const data = Buffer.from(file.buffer);
    const index = data.indexOf(tag);
    if (tag === "pasp") {
      data.writeUInt32BE(16, index + 4);
      data.writeUInt32BE(15, index + 8);
    } else data.writeUInt32BE(768 * 65536, index + 80);
    await expect(consume(source(file))).rejects.toBeInstanceOf(VideoDeliveryMismatch);
  });

  it("rejects a short read at the advertised size", async () => {
    const input = source(testVideo.subarray(0, -1));
    await expect(consume(input)).rejects.toBeInstanceOf(VideoDeliveryMismatch);
    expect(input.locked).toBe(false);
  });

  it("keeps a transport failure distinct from a delivery mismatch", async () => {
    const failure = new Error("storage interrupted");
    const input = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(testVideo.subarray(0, 14)); },
      pull(c) { c.error(failure); },
    });
    await expect(consume(input)).rejects.toBe(failure);
    expect(input.locked).toBe(false);
  });

  it("stops a bad header before buffering a claimed large movie", async () => {
    let canceled = false;
    const input = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(testVideo.subarray(0, 32));
        c.enqueue(new Uint8Array([0, 64, 0, 0, 109, 111, 111, 118]));
      },
      cancel() { canceled = true; },
    });
    await expect(consume(input, 16 * 1024 * 1024)).rejects.toBeInstanceOf(VideoDeliveryMismatch);
    expect(canceled).toBe(true);
    expect(input.locked).toBe(false);
  });

  it("propagates downstream cancellation while awaiting more media", async () => {
    let stopped: unknown;
    const input = new ReadableStream<Uint8Array>({
      start(c) { c.enqueue(testVideo.subarray(0, 32)); },
      cancel(reason) { stopped = reason; },
    });
    const checked = checkedGeneratedVideo(input, testVideo.length, order).getReader();
    await checked.read();
    const pending = checked.read();
    await checked.cancel("signing aborted");
    expect(await pending).toMatchObject({ done: true });
    expect(stopped).toBe("signing aborted");
    expect(input.locked).toBe(false);
  });
});
