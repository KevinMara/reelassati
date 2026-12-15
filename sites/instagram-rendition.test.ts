import { describe, expect, it, vi } from "vitest";
import { fetchSocialVideo } from "./social-video";

const number = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const text = (s: string) => [...s].map(c => c.charCodeAt(0));
const zeros = (n: number) => Array<number>(n).fill(0);
const box = (name: string, ...data: number[][]) => {
  const values = data.flat();
  return [...number(8 + values.length), ...text(name), ...values];
};
const ints = (...n: number[]) => n.flatMap(number);

// Small structural sample tables. Exercise routing and byte checks without a decoder or CDN.
function fixture(audio = false, change = "") {
  const video = [0, 0, 0, 1, change === "picture" ? 9 : 8];
  const sound = [7, 6, 5, 4];
  const clock = (name: string, duration = 1000) => box(name, ints(0, 0, 0, 1000, duration));
  const track = (picture: boolean, at: number) => {
    const duration = !picture && change === "short" ? 500 : 1000;
    const desc = picture
      ? box("avc1", ints(0, 1), zeros(16), ints(720 * 65536 + 1280), zeros(50),
          box("avcC", [1, 100, 0, 20, 1, 2, change === "codec" ? 4 : 3]))
      : box("mp4a", ints(0, 1), zeros(20), box("esds", zeros(4), [3], zeros(7), [4], zeros(4), [64]));
    const samples = box("stbl",
      box("stsd", ints(0, 1), desc),
      box("stsc", ints(0, 1, 1, 1, 1)),
      box("stts", ints(0, 1, 1, duration)),
      box("stsz", ints(0, 0, 1, picture ? video.length : sound.length)),
      box("stco", ints(0, 1, at)));
    return box("trak",
      box("tkhd", ints(1), zeros(36), ints(65536, 0, 0, 0, 65536, 0, 0, 0, 1073741824), zeros(8)),
      box("mdia", clock("mdhd", duration), box("hdlr", ints(0, 0), text(picture ? "vide" : "soun")),
        box("minf", box("dinf", box("dref", ints(0, 1),
          box("url ", ints(!picture && change === "external" ? 0 : 1)))), samples)));
  };
  const header = (at: number) => [
    ...box("ftyp", text("isom"), ints(0)),
    ...box("moov", clock("mvhd"), track(true, at),
      audio ? track(false, at + (change === "overlap" ? 0 : video.length)) : []),
  ];
  return new Uint8Array([...header(header(0).length + 8), ...box("mdat", video, audio ? sound : [])]);
}

const code = "Ab12", post = "https://www.instagram.com/reel/Ab12/";
const cdn = "https://scontent.cdninstagram.com/", first = cdn + "first.mp4", other = cdn + "other.mp4";
const original = fixture(), complete = fixture(true);
const script = (data: unknown) => new Response("<script>" + JSON.stringify(data) + "</script>");
const media = (bytes: Uint8Array<ArrayBuffer>, length = String(bytes.length)) =>
  new Response(bytes, { headers: { "content-type": "video/mp4", ...(length ? { "content-length": length } : {}) } });

async function run(options: {
  empty?: boolean; unscoped?: boolean; source?: Response; alternative?: () => Response;
  wrong?: boolean; gated?: boolean; private?: boolean; altUrls?: string[];
  control?: AbortController; query?: () => Response | Promise<Response>; stop?: boolean;
} = {}) {
  const calls: string[] = [];
  const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe("manual");
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/embed/")) {
      if (options.empty) return new Response("<title>Instagram</title>");
      if (options.unscoped) return new Response('<meta property="og:video" content="' + first + '">');
      return script({ contextJSON: JSON.stringify({
        context: { shortcode: code, copyright_blocked: false },
        gql_data: { shortcode_media: { __typename: "GraphVideo", shortcode: code, is_video: true, video_url: first } },
      }) });
    }
    if (url === first) return options.source ?? media(original);
    if (url === post) {
      if (options.query) return options.query();
      const versions = (options.altUrls ?? [first, other]).map(url => ({ url }));
      const row = { code, media_type: 2, video_versions: versions };
      return script({ data: {
        xig_polaris_media: { if_not_gated_logged_out: {
          ...row, code: options.wrong ? "ab12" : code,
          copyright_blocked: !!options.gated, user: { is_private: !!options.private },
        } },
        suggested: { if_not_gated_logged_out: row },
      } });
    }
    if (url === other) return options.alternative?.() ?? media(complete);
    throw new Error("unexpected request");
  });
  const result = await fetchSocialVideo(post, (options.control ?? new AbortController()).signal, fetcher);
  expect(result.headers.get("cache-control")).toBe("no-store");
  if (options.stop) {
    await result.body!.cancel();
    return { bytes: new Uint8Array(), calls };
  }
  return { bytes: new Uint8Array(await result.arrayBuffer()), calls };
}

describe("optional complete Instagram rendition", () => {
  it.each([true, false])("prefers an intact matching rendition with one post lookup, empty embed %s", async empty => {
    const { bytes, calls } = await run({ empty });
    expect(bytes).toEqual(complete);
    expect(calls.filter(s => s === post)).toHaveLength(1);
    expect(calls.filter(s => s.startsWith(cdn))).toEqual([first, other]);
  });

  it.each(["picture", "codec", "short", "overlap", "external"])("retains the original on %s mismatch", async change => {
    const { bytes, calls } = await run({ alternative: () => media(fixture(true, change)) });
    expect(calls.at(-1)).toBe(other);
    expect(bytes).toEqual(original);
  });

  it.each([{ wrong: true }, { gated: true }, { private: true }, { unscoped: true },
    { altUrls: [first, "https://unrelated.example.com/file.mp4"] },
  ])("excludes gated or unrelated sources %j", async options => {
    const { bytes, calls } = await run(options);
    expect(bytes).toEqual(original);
    expect(calls.filter(s => s.startsWith(cdn))).toEqual([first]);
    expect(calls).toHaveLength("unscoped" in options ? 2 : 3);
  });

  it.each(["", "-1", "25", "0", "99999999"])("does not extend or truncate the initial stream with length %s", async length => {
    const result = await run({ source: media(original, length) });
    expect(result.bytes).toEqual(original);
    expect(result.calls).toHaveLength(2);
  });

  it("does not look up alternatives for an existing audio track or unsupported layout", async () => {
    for (const data of [complete, new Uint8Array([0, 4, 9])]) {
      const result = await run({ source: media(data) });
      expect(result.bytes).toEqual(data);
      expect(result.calls).toHaveLength(2);
    }
  });

  it("retains the initial response after partial or excessive bytes, redirection or access denial", async () => {
    for (const alternative of [
      () => media(complete, ""), () => media(complete, String(complete.length - 1)),
      () => media(complete.slice(0, -1), String(complete.length)), () => media(complete, "25000000"),
      () => Response.redirect(cdn + "redirect.mp4"), () => new Response(null, { status: 403 }),
      () => new Response(complete, { status: 206, headers: { "content-length": String(complete.length), "content-type": "video/mp4" } }),
    ]) {
      const { calls, bytes } = await run({ alternative });
      expect(calls).toHaveLength(4);
      expect(bytes).toEqual(original);
    }
  });

  it("does not replace the first response when optional discovery fails", async () => {
    const result = await run({ query: () => { throw new Error("failed optional lookup"); } });
    expect(result.bytes).toEqual(original);
  });

  it("cancels the optional body and propagates an abort", async () => {
    const control = new AbortController(), cancel = vi.fn();
    const alternative = () => new Response(new ReadableStream({
      pull() { control.abort(); }, cancel,
    }), { headers: { "content-type": "video/mp4", "content-length": "512" } });
    await expect(run({ alternative, control })).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("stops further candidates at access denial and never logs media information", async () => {
    const spies = [vi.spyOn(console, "warn"), vi.spyOn(console, "error"), vi.spyOn(console, "log")];
    try {
      const result = await run({
        altUrls: [first, other, cdn + "hidden.mp4?token=private"],
        alternative: () => new Response("sensitive", { status: 429 }),
      });
      expect(result.bytes).toEqual(original);
      expect(result.calls).toHaveLength(4);
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally { spies.forEach(spy => spy.mockRestore()); }
  });

  it("cancels a stalled initial stream on request abort and releases its recovery slot", async () => {
    const control = new AbortController(), cancel = vi.fn();
    const source = new Response(new ReadableStream({
      pull() { queueMicrotask(() => control.abort()); }, cancel,
    }, { highWaterMark: 0 }), { headers: { "content-type": "video/mp4", "content-length": "512" } });
    await expect(run({ source, control })).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    expect((await run()).bytes).toEqual(complete);
  });

  it("propagates cancellation through the optional page and the downstream response", async () => {
    const control = new AbortController(), cancel = vi.fn();
    const query = () => new Response(new ReadableStream({
      pull() { queueMicrotask(() => control.abort()); }, cancel,
    }, { highWaterMark: 0 }));
    await expect(run({ control, query })).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
    const source = new Response(new ReadableStream({
      start(c) { c.enqueue(new Uint8Array(100000)); }, cancel,
    }), { headers: { "content-type": "video/mp4", "content-length": "200000" } });
    await run({ source, stop: true });
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it("preserves ordinary streaming when another inspection is already pending", async () => {
    let concurrent: string[] = [];
    await run({ query: async () => {
      concurrent = (await run()).calls;
      return Response.redirect(post);
    } });
    expect(concurrent).toHaveLength(2);
    const result = await run({ query: () => Response.redirect(post) });
    expect(result.calls).toHaveLength(3);
    expect(result.bytes).toEqual(original);
  });

  it("holds the staging slot until a slow consumer finishes or cancels", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(50000));
        c.enqueue(new Uint8Array(50000));
        c.close();
      },
    });
    const html = script({ data: { xig_polaris_media: { if_not_gated_logged_out: {
      code, media_type: 2, video_versions: [{ url: first }],
    } } } });
    const result = await fetchSocialVideo(post, new AbortController().signal, async input => {
      if (String(input).endsWith("/embed/")) return new Response("empty");
      if (input === post) return html;
      return new Response(body, { headers: { "content-type": "video/mp4", "content-length": "100000" } });
    });
    expect((await run()).bytes).toEqual(original);
    await result.body!.cancel();
    expect((await run()).bytes).toEqual(complete);
  });
});
