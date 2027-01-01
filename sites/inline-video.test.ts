import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatInputDigest,
  isInlineURL,
  mediaURL,
  sendMediaJson,
} from "./inline-media";
import { modelUserContent } from "./model-content";
import { planningReviewUrl } from "./planning-review";

const endpoint = "https://openrouter.ai/api/v1/chat/completions";
const bytes = (n: number) =>
  Uint8Array.from({ length: n + 9 }, (_, i) => i % 251).subarray(3, n + 3);
const uri = (mime: string, view: Uint8Array) =>
  "data:" + mime + ";base64," + Buffer.from(view).toString("base64");
const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
function fixed() {
  const lengths: number[] = [];
  vi.stubGlobal(
    "FixedLengthStream",
    class extends TransformStream<Uint8Array, Uint8Array> {
      constructor(n: number) {
        super();
        lengths.push(n);
      }
    }
  );
  return lengths;
}
afterEach(() => vi.unstubAllGlobals());

describe("verified inline source bytes", () => {
  it.each([524288, 589824, 589825, 589826])(
    "keeps a %i byte offset view reusable through multiple calls",
    async n => {
      const lengths = fixed();
      const movie = bytes(n);
      const picture = bytes(n + 2);
      const native = vi.fn(() => {
        throw Error("attempted full-source encoding");
      });
      Object.defineProperty(movie, "toBase64", { value: native });
      const clip = planningReviewUrl(movie);
      expect(isInlineURL(clip)).toBe(true);
      expect(JSON.stringify(clip)).toBe("{}");
      const still = mediaURL("image/webp", picture);
      const parts = (url: unknown, photo: unknown) => [
        { type: "video_url", video_url: { url } },
        { type: "text", text: '東京 🐚 "città"\n' },
        { type: "image_url", image_url: { url: photo } },
        { type: "video_url", video_url: { url } },
      ];
      const source = parts(clip, still);
      const expected = parts(
        uri("video/mp4", movie),
        uri("image/webp", picture)
      );
      const legacy = JSON.stringify(expected);
      const ordinary = vi.fn(async (val: string) => digest(val));
      const send = vi.fn<typeof fetch>(async (_, opt) => {
        expect(opt?.body).toBeInstanceOf(ReadableStream);
        const body = await new Response(opt?.body).text();
        expect(body).toBe(
          JSON.stringify({ messages: [{ content: expected }] })
        );
        expect(lengths.at(-1)).toBe(Buffer.byteLength(body));
        return Response.json({});
      });
      for (let i = 0; i < 2; i++) {
        expect(await chatInputDigest(source, undefined, ordinary)).toBe(
          digest(legacy)
        );
        await sendMediaJson(send, endpoint, {
          method: "POST",
          body: { messages: [{ content: modelUserContent(source) }] },
        });
      }
      expect(send).toHaveBeenCalledTimes(2);
      expect(native).not.toHaveBeenCalled();
      expect(ordinary).not.toHaveBeenCalled();
      expect(movie.byteLength).toBe(n);
      expect(
        JSON.stringify(
          parts(uri("video/mp4", movie), uri("image/webp", picture))
        )
      ).toBe(legacy);
    }
  );

  it("preserves ordinary URLs outside Workers and for smaller pictures", () => {
    const large = bytes(524288);
    expect(mediaURL("video/webm", large)).toBe(uri("video/webm", large));
    fixed();
    const small = large.subarray(1);
    expect(mediaURL("image/png", small)).toBe(uri("image/png", small));
  });

  it("cannot inject an unescaped MIME or manufacture a native part from a saved JSON object", () => {
    fixed();
    const input = bytes(530000);
    const bad = mediaURL('video/mp4","other":"injected', input);
    expect(isInlineURL(bad)).toBe(false);
    const inert = JSON.parse(JSON.stringify(mediaURL("video/mp4", input)));
    for (const url of [
      bad,
      inert,
      { prefix: "data:video/mp4;base64,", bytes: [1] },
    ])
      expect(() =>
        modelUserContent([{ type: "video_url", video_url: { url } }])
      ).toThrow("Unsupported");
  });

  it("refuses a detached source before hashing or sending", async () => {
    fixed();
    const source = bytes(540000);
    const user = [
      { type: "video_url", video_url: { url: planningReviewUrl(source) } },
    ];
    structuredClone(source.buffer, { transfer: [source.buffer] });
    const send = vi.fn<typeof fetch>();
    await expect(
      chatInputDigest(user, undefined, async () => "...")
    ).rejects.toThrow("incomplete");
    await expect(sendMediaJson(send, endpoint, { body: user })).rejects.toThrow(
      "incomplete"
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("releases a refused upload without detaching the source from a subsequent attempt", async () => {
    fixed();
    const video = bytes(524288);
    const expected = JSON.stringify([
      { type: "video_url", video_url: { url: uri("video/mov", video) } },
    ]);
    const body = [
      { type: "video_url", video_url: { url: mediaURL("video/mov", video) } },
    ];
    const rejected = Response.json({ error: "unavailable" }, { status: 503 });
    expect(await sendMediaJson(async () => rejected, endpoint, { body })).toBe(
      rejected
    );
    const complete = await sendMediaJson(
      async (_, init) => new Response(await new Response(init?.body).text()),
      endpoint,
      { body }
    );
    expect(await complete.text()).toBe(expected);
  });
});
