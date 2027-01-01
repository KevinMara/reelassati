import { createHash, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  chatInputDigest,
  mediaBase64,
  sendMediaJson,
  wavData,
  withWavBytes,
} from "./inline-media";

const endpoint = "https://openrouter.ai/api/v1/chat/completions";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const normal = async (value: string) => hash(value);
const fill = (n: number) =>
  Uint8Array.from({ length: n }, (_, index) => index % 251);
const text = '東京 🧪 \\n"\\\u0000\u2028 ' + "語".repeat(22000) + "\ud800";
const b64 = Buffer.from(fill(530001)).toString("base64");
const uri = "data:video/mp4;base64," + b64;
const sample = [
  { type: "text", text },
  { type: "video_url", video_url: { url: uri } },
  { type: "text", text: "__reel_media_ ☕" },
  { type: "input_audio", input_audio: { data: b64, format: "mp3" } },
  { type: "video_url", video_url: { url: uri } },
  { type: "image_url", image_url: { url: "data:image/png;base64," + b64 } },
];

function streamHost() {
  const lengths: number[] = [];
  vi.stubGlobal(
    "FixedLengthStream",
    class extends TransformStream<Uint8Array, Uint8Array> {
      constructor(size: number) {
        let received = 0;
        super({
          transform(chunk, controller) {
            received += chunk.byteLength;
            if (received > size) throw Error("long upload");
            controller.enqueue(chunk);
          },
          flush() {
            if (received !== size) throw Error("short upload");
          },
        });
        lengths.push(size);
      }
    }
  );
  return lengths;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("bounded inline media transport", () => {
  it.each([0, 1, 2, 3, 24575, 24576, 24577, 524291])(
    "encodes only a %i byte view with or without native support",
    n => {
      const view = fill(n + 5).subarray(3, n + 3);
      const expected = Buffer.from(view).toString("base64");
      Object.defineProperty(view, "toBase64", {
        configurable: true,
        value: undefined,
      });
      expect(mediaBase64(view)).toBe(expected);
      const native = vi.fn(function (this: Uint8Array) {
        return Buffer.from(this).toString("base64");
      });
      Object.defineProperty(view, "toBase64", { value: native });
      expect(mediaBase64(view)).toBe(expected);
      expect(native).toHaveBeenCalledOnce();
    }
  );

  it.each([true, false])(
    "retains every source, escaped UTF-8 byte, fingerprint and response with stream support %s",
    async fixed => {
      const lengths = fixed ? streamHost() : [];
      const body = {
        model: "fixture",
        messages: [{ role: "user", content: sample }],
        extra: text,
      };
      const expected = JSON.stringify(body);
      const signal = new AbortController().signal;
      const response = Response.json(
        { usage: { cost: 0.02 } },
        { headers: { "x-generation-id": "receipt" } }
      );
      const send = vi.fn<typeof fetch>(async (target, opts) => {
        expect(target).toBe(endpoint);
        expect(opts?.method).toBe("POST");
        expect(opts?.signal).toBe(signal);
        expect(opts?.headers).toEqual({ "Content-Type": "application/json" });
        if (fixed) {
          expect(opts?.body).toBeInstanceOf(ReadableStream);
          expect(lengths).toEqual([Buffer.byteLength(expected)]);
        } else {
          expect(opts?.body).toBeInstanceOf(Blob);
          expect((opts?.body as Blob).size).toBe(Buffer.byteLength(expected));
        }
        const request = new Request(target, {
          ...opts,
          duplex: "half",
        } as RequestInit);
        expect(await request.text()).toBe(expected);
        return response;
      });
      expect(
        await sendMediaJson(send, endpoint, {
          method: "POST",
          body,
          signal,
          headers: { "Content-Type": "application/json" },
        })
      ).toBe(response);
      expect(send).toHaveBeenCalledOnce();
      expect(await chatInputDigest(sample, signal, normal)).toBe(
        hash(JSON.stringify(sample))
      );
    }
  );

  it("only bypasses escapes for raw media and keeps ordinary JSON unchanged", async () => {
    const send = vi.fn<typeof fetch>(async () => Response.json({}));
    for (const url of [
      uri + '"\n',
      uri + "\\",
      uri + "é",
      uri + "\u0000",
      "https://example.test/" + b64,
      "data:video/mp4;base64,AQ==",
    ]) {
      const body = { url, text };
      await sendMediaJson(send, endpoint, { body });
      expect(send.mock.calls.at(-1)?.[1]?.body).toBe(JSON.stringify(body));
    }
    const ordinary = vi.fn(normal);
    await chatInputDigest(text, undefined, ordinary);
    expect(ordinary).toHaveBeenCalledWith(JSON.stringify(text));
  });

  it("rejects a placeholder collision before sending or recording a digest", async () => {
    const id = randomUUID();
    vi.stubGlobal("crypto", { randomUUID: () => id });
    const body = [{ url: uri, text: "__reel_media_" + id + "__" }];
    const send = vi.fn<typeof fetch>();
    await expect(sendMediaJson(send, endpoint, { body })).rejects.toThrow(
      "Cannot encode"
    );
    await expect(chatInputDigest(body, undefined, normal)).rejects.toThrow(
      "Cannot encode"
    );
    expect(send).not.toHaveBeenCalled();
  });

  it("does not begin work on a canceled request", async () => {
    const control = new AbortController();
    const send = vi.fn<typeof fetch>();
    control.abort();
    await expect(
      sendMediaJson(send, endpoint, { body: sample, signal: control.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      chatInputDigest(sample, control.signal, normal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(["start", "refused", "partial", "abort"])(
    "closes a producer on %s and does not retry or hide the receipt",
    async reason => {
      streamHost();
      const control = new AbortController();
      let stream: ReadableStream<Uint8Array> | undefined;
      const refused = Response.json({ usage: { cost: 0.01 } }, { status: 503 });
      const send = vi.fn<typeof fetch>(async (_, init) => {
        stream = init!.body as ReadableStream<Uint8Array>;
        if (reason === "start") throw Error("failed before consumption");
        if (reason === "refused") return refused;
        const reader = stream.getReader();
        expect((await reader.read()).done).toBe(false);
        if (reason === "abort") control.abort();
        await reader.cancel();
        reader.releaseLock();
        init?.signal?.throwIfAborted();
        return refused;
      });
      const sending = sendMediaJson(send, endpoint, {
        body: sample,
        signal: control.signal,
      });
      if (reason === "start")
        await expect(sending).rejects.toThrow("before consumption");
      else if (reason === "abort")
        await expect(sending).rejects.toMatchObject({ name: "AbortError" });
      else expect(await sending).toBe(refused);
      expect(send).toHaveBeenCalledOnce();
      expect(stream?.locked).toBe(false);
      expect((await stream!.getReader().read()).done).toBe(true);
    }
  );

  it.each(["ok", "abort", "error"])(
    "cleans up a %s streaming digest",
    async action => {
      const control = new AbortController();
      let count = 0;
      let locked = () => true;
      class Writer extends WritableStream<Uint8Array> {
        digest: Promise<ArrayBuffer>;
        constructor() {
          const hashStream = createHash("sha256");
          const done = Promise.withResolvers<ArrayBuffer>();
          super({
            write(value) {
              hashStream.update(value);
              if (++count === 2) {
                if (action === "abort") control.abort();
                if (action === "error") {
                  done.reject(Error("digest failed"));
                  throw Error("cannot write");
                }
              }
            },
            close() {
              done.resolve(Uint8Array.from(hashStream.digest()).buffer);
            },
            abort(error) {
              done.reject(error);
            },
          });
          this.digest = done.promise;
          locked = () => this.locked;
        }
      }
      vi.stubGlobal("crypto", { randomUUID, DigestStream: Writer });
      const pending = chatInputDigest(sample, control.signal, normal);
      if (action === "ok")
        expect(await pending).toBe(hash(JSON.stringify(sample)));
      else if (action === "abort")
        await expect(pending).rejects.toMatchObject({ name: "AbortError" });
      else await expect(pending).rejects.toThrow("cannot write");
      expect(locked()).toBe(false);
      if (action !== "ok") expect(count).toBe(2);
    }
  );
});

describe("large prepared audio", () => {
  it.each([true, false])(
    "uses complete triples through the final padded byte for stream support %s",
    async fixed => {
      const lengths = fixed ? streamHost() : [];
      const send = vi.fn<typeof fetch>(async (_, init) => {
        const text = await new Response(init?.body as BodyInit).text();
        expect(text).toBe(expected);
        return Response.json({ usage: { cost: 0.1 } });
      });
      let expected = "";
      for (const n of [10, 524287, 524288, 589824, 589825, 589826]) {
        const bytes = fill(n);
        const encoded = Buffer.from(bytes).toString("base64");
        expected = JSON.stringify({
          input_audio: { data: encoded, format: "wav" },
        });
        await sendMediaJson(
          send,
          "https://openrouter.ai/api/v1/audio/transcriptions",
          {
            method: "POST",
            body: {
              input_audio: { data: wavData(bytes.buffer), format: "wav" },
            },
          }
        );
        expect(Buffer.from(bytes).toString("base64")).toBe(encoded);
      }
      if (fixed) expect(lengths.at(-1)).toBe(Buffer.byteLength(expected));
      expect(send).toHaveBeenCalledTimes(6);
    }
  );
});

describe("temporary speech buffers", () => {
  it.each(["success", "failed", "canceled"])(
    "releases a disposable multipart read on %s and preserves the source",
    async outcome => {
      const original = fill(700000);
      const expected = Buffer.from(original);
      const object = {
        body: new Response(original).body,
        arrayBuffer: vi.fn(async () => original.buffer),
      };
      let temporary: ArrayBuffer | undefined;
      const run = withWavBytes(object, true, async bytes => {
        temporary = bytes;
        expect(bytes).not.toBe(original.buffer);
        expect(Buffer.compare(Buffer.from(bytes), expected)).toBe(0);
        if (outcome === "failed") throw Error("rejected");
        if (outcome === "canceled")
          throw new DOMException("canceled", "AbortError");
        return 123;
      });
      if (outcome === "success") expect(await run).toBe(123);
      else
        await expect(run).rejects.toThrow(
          outcome === "failed" ? "rejected" : "canceled"
        );
      if ("transfer" in ArrayBuffer.prototype)
        expect(temporary?.byteLength).toBe(0);
      expect(object.arrayBuffer).not.toHaveBeenCalled();
      expect(Buffer.compare(Buffer.from(original), expected)).toBe(0);
    }
  );

  it.each([true, false])(
    "leaves an adapter-owned read attached on multipart=%s",
    async multipart => {
      const original = fill(720000);
      const object = { arrayBuffer: vi.fn(async () => original.buffer) };
      const length = await withWavBytes(
        object,
        multipart,
        async bytes => bytes.byteLength
      );
      expect(length).toBe(720000);
      expect(original.byteLength).toBe(length);
    }
  );
});
