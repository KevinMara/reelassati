import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

/** Encode only the requested view. Each non-final fallback block must
 * contain a whole number of triples to avoid interior padding. */
export function mediaBase64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  const block = 3 * 8192;
  let result = "";
  for (let offset = 0; offset < bytes.length; offset += block) {
    result += btoa(
      String.fromCharCode(...bytes.subarray(offset, offset + block))
    );
  }
  return result;
}

// Hold verified bytes across inspection and planning, never an additional
// whole base64 recording. The class cannot be reconstructed from user JSON.
class InlineURL {
  readonly #bytes: Uint8Array;
  readonly #prefix: string;
  readonly #length: number;

  constructor(mime: string, bytes: Uint8Array) {
    this.#bytes = bytes;
    this.#length = bytes.length;
    this.#prefix = "data:" + mime + ";base64,";
  }

  get bytes() {
    if (this.#bytes.length !== this.#length)
      throw new Error("Source media read was incomplete.");
    return this.#bytes;
  }
  get prefix() {
    return this.#prefix;
  }
}

export type MediaURL = string | InlineURL;

export function isInlineURL(value: unknown): value is InlineURL {
  return value instanceof InlineURL;
}

export function mediaURL(mime: string, bytes: Uint8Array): MediaURL {
  if (
    typeof FixedLengthStream === "function" &&
    bytes.length >= 512 * 1024 &&
    /^(?:image|video)\/[a-zA-Z0-9+.-]+$/.test(mime)
  )
    return new InlineURL(mime, bytes);
  return "data:" + mime + ";base64," + mediaBase64(bytes);
}

const blockSize = 64 * 1024;
type Part = Uint8Array<ArrayBuffer> | string | RawBase64;

// The transcription endpoint already has the validated WAV. Encode each
// block as the transport pulls, instead of keeping a second full recording.
class RawBase64 {
  readonly length: number;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.length = 4 * Math.ceil(bytes.length / 3);
  }
}

export function wavData(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  return bytes.length < 512 * 1024 ? mediaBase64(bytes) : new RawBase64(bytes);
}

/**
 * A multipart job can have many large parts before the next collection.
 * Release only the temporary buffer created here, never a storage adapter's
 * own array or a caller's source. Older engines retain normal GC behavior.
 */
export async function withWavBytes<T>(
  object: { body?: ReadableStream | null; arrayBuffer(): Promise<ArrayBuffer> },
  multipart: boolean,
  run: (bytes: ArrayBuffer) => Promise<T>
) {
  if (!multipart || !object.body) return run(await object.arrayBuffer());
  const bytes = await new Response(object.body).arrayBuffer();
  try {
    return await run(bytes);
  } finally {
    (
      bytes as ArrayBuffer & { transfer?: (size: number) => ArrayBuffer }
    ).transfer?.(0);
  }
}

function encoded(part: Part) {
  return part instanceof RawBase64 ? mediaBase64(part.bytes) : part;
}

/** Keep large ASCII media out of JSON.stringify so a single non-Latin
 * character cannot widen an entire recording. Only bypass string escaping
 * for known JSON-safe alphabets. The quote marks remain in the JSON. */
function mediaParts(payload: object): string | Part[] {
  const media: (string | RawBase64 | InlineURL)[] = [];
  let marker = "";
  const json = JSON.stringify(payload, function (key, value) {
    if (
      !(value instanceof RawBase64) &&
      !isInlineURL(value) &&
      (typeof value !== "string" ||
        value.length < 512 * 1024 ||
        !(
          (key === "url" &&
            /^data:(?:video|audio|image)\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/]+={0,2}$/.test(
              value
            )) ||
          (key === "data" &&
            (this.format === "mp3" || this.format === "wav") &&
            /^[A-Za-z0-9+/]+={0,2}$/.test(value))
        ))
    )
      return value;
    media.push(value);
    marker ||= "__reel_media_" + crypto.randomUUID() + "__";
    return marker;
  });
  if (!media.length) return json;
  const text = json.split(marker);
  if (text.length !== media.length + 1)
    throw new Error("Cannot encode the media request.");
  const parts: Part[] = [];
  const encoder = new TextEncoder();
  for (let i = 0; i < media.length; i++) {
    // Encode metadata intact, including multibyte characters and surrogate pairs.
    parts.push(encoder.encode(text[i]));
    const data = media[i];
    if (data instanceof RawBase64 || isInlineURL(data)) {
      if (isInlineURL(data)) parts.push(data.prefix);
      const bytes = data.bytes;
      const stride = 3 * (blockSize / 4);
      for (let offset = 0; offset < bytes.length; offset += stride)
        parts.push(new RawBase64(bytes.subarray(offset, offset + stride)));
      continue;
    }
    for (let offset = 0; offset < data.length; offset += blockSize)
      parts.push(data.slice(offset, offset + blockSize));
  }
  parts.push(encoder.encode(text[media.length]));
  return parts;
}

declare const FixedLengthStream: new (
  expected: number
) => ReadableWritablePair<Uint8Array, Uint8Array>;

/** Use a fixed byte count on both hosts. Workers can stream the recording with
 * backpressure. Fetch sets the length from the Blob on the ordinary web path. */
export async function sendMediaJson(
  send: typeof fetch,
  url: string,
  request: Omit<RequestInit, "body"> & { body: object }
) {
  const { body, ...options } = request;
  options.signal?.throwIfAborted();
  const parts = mediaParts(body);
  if (typeof parts === "string") return send(url, { ...options, body: parts });
  if (typeof FixedLengthStream !== "function")
    return send(url, {
      ...options,
      body: new Blob(parts.map(encoded), { type: "application/json" }),
    });

  const length = parts.reduce((n, part) => n + part.length, 0);
  const { readable, writable } = new FixedLengthStream(length);
  const encoder = new TextEncoder();
  let index = 0;
  const source = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index === parts.length) return controller.close();
      const part = encoded(parts[index++]);
      controller.enqueue(
        typeof part === "string" ? encoder.encode(part) : part
      );
    },
  });
  // Fetch owns cancellation of a locked request, including the caller's signal.
  // A short write errors its fixed-length body. A reader that exits early also
  // rejects the pipe. Do not await it here as an early HTTP error may need to
  // be consumed first, including its provider receipt.
  void source.pipeTo(writable).catch(() => {});
  try {
    return await send(url, { ...options, body: readable });
  } finally {
    if (!readable.locked) await readable.cancel().catch(() => {});
  }
}

type DigestWriter = WritableStream<Uint8Array> & {
  digest: Promise<ArrayBuffer>;
};

/** Preserve SHA-256(JSON.stringify(input)) byte-for-byte, without two more
 * whole-recording buffers in the invocation ledger path. */
export async function chatInputDigest(
  input: unknown,
  signal: AbortSignal | undefined,
  ordinary: (value: string) => Promise<string>
): Promise<string> {
  signal?.throwIfAborted();
  const parts = Array.isArray(input)
    ? mediaParts(input)
    : JSON.stringify(input);
  if (typeof parts === "string") return ordinary(parts);
  const Writer = (
    crypto as Crypto & {
      DigestStream?: new (algorithm: string) => DigestWriter;
    }
  ).DigestStream;
  const encoder = new TextEncoder();
  const buffer = new Uint8Array(blockSize);
  const bytes = (raw: Part) => {
    const part = encoded(raw);
    signal?.throwIfAborted();
    if (typeof part !== "string") return part;
    // The string blocks are ASCII, bounded to one buffer.
    const { written } = encoder.encodeInto(part, buffer);
    return buffer.subarray(0, written);
  };
  if (!Writer) {
    const hash = sha256.create();
    try {
      for (const part of parts) hash.update(bytes(part));
      return bytesToHex(hash.digest());
    } finally {
      hash.destroy();
    }
  }
  const stream = new Writer("SHA-256");
  const writer = stream.getWriter();
  // A failed write may reject the digest before close() is reached.
  void stream.digest.catch(() => {});
  try {
    for (const part of parts) await writer.write(bytes(part));
    await writer.close();
    const digest = await stream.digest;
    signal?.throwIfAborted();
    return bytesToHex(new Uint8Array(digest));
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  } finally {
    writer.releaseLock();
  }
}
