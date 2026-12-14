import { describe, expect, it, vi } from "vitest";
import {
  allowedSocialMediaUrl,
  fetchSocialVideo,
  socialMediaCandidates,
  SocialVideoError,
} from "./social-video";
import { socialVideoSource } from "../contracts/social-video";

describe("public social video imports", () => {
  const media =
    "https://scontent.cdninstagram.com/video.mp4?token=sample&expires=1";
  it("binds public Facebook renditions and canonical redirects to the exact requested video", async () => {
    const id = "10155589068486772";
    const target = "https://video.xx.fbcdn.net/requested.mp4";
    const unrelated = "https://video.xx.fbcdn.net/another-video.mp4";
    const page = `https://www.facebook.com/reel/${id}/`;
    const old = `https://www.facebook.com/video.php?v=${id}`;
    const html = `<meta property="og:url" content="https://www.facebook.com/watch/?v=999"><meta property="og:video" content="${unrelated}">
      <script type="application/json">${JSON.stringify([
        { id: "999", browser_native_sd_url: unrelated },
        {
          __typename: "Video",
          id,
          videoDeliveryLegacyFields: { id, browser_native_sd_url: target },
          suggested: { id: "999", browser_native_hd_url: unrelated },
        },
      ])}</script>`;
    expect(socialMediaCandidates(html, "facebook", id)).toEqual([target]);
    expect(socialMediaCandidates(html, "facebook", "000")).toEqual([]);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: page } })
      )
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(
        new Response("media", { headers: { "content-type": "video/mp4" } })
      );
    const reply = await fetchSocialVideo(
      old,
      new AbortController().signal,
      fetcher
    );
    expect(await reply.text()).toBe("media");
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([
      old,
      page,
      target,
    ]);
    for (const [, init] of fetcher.mock.calls.slice(0, 2)) {
      expect(init.redirect).toBe("manual");
      expect(Object.fromEntries(new Headers(init.headers))).toEqual({
        accept: "text/html",
        "user-agent": "REELassati/1.0 (https://www.reelassati.app/)",
      });
    }
    expect(fetcher.mock.calls[2][1].headers).toBeUndefined();
    for (const url of [`https://m.facebook.com/watch/?v=${id}`, old])
      expect(socialVideoSource(url)?.provider).toBe("facebook");
    for (const url of [
      "https://facebook.com/watch/",
      "https://facebook.com/watch?v=12&v=34",
      "https://facebook.com/video.php?v=none",
    ])
      expect(socialVideoSource(url)).toBeUndefined();
  });
  it.each([
    "/DLIFLC/videos/korean-school-language-day-2021mp4/239852467899480/",
    "/watch/live/?v=239852467899480",
  ])("accepts a published Facebook video route as input and same-video redirect (%s)", async path => {
    const url = "https://www.facebook.com" + path;
    const original = "https://www.facebook.com/DLIFLC/videos/239852467899480/";
    const media = "https://video.xx.fbcdn.net/language-day.mp4";
    const shared = url + (url.includes("?") ? "&" : "?") + "ref=watch_permalink#share";
    expect(socialVideoSource(shared)).toEqual({ provider: "facebook", url });
    const html = '<meta property="og:url" content="' + url + '">' +
      '<meta property="og:video" content="' + media + '">';
    for (const source of [shared, original]) {
      const fetcher = vi.fn(async (value: string | URL | Request) => {
        if (value === original)
          return new Response(null, { status: 302, headers: { location: path } });
        if (value === url) return new Response(html);
        if (value === media)
          return new Response("movie", { headers: { "content-type": "video/mp4" } });
        throw new Error("Unexpected request");
      });
      const response = await fetchSocialVideo(source, new AbortController().signal, fetcher);
      expect(await response.text()).toBe("movie");
      expect(fetcher.mock.calls.map(([value]) => value)).toEqual(
        source === original ? [original, url, media] : [url, media]
      );
    }
  });
  it.each([
    "/login/videos/slug/111/",
    "/checkpoint/videos/slug/111/",
    "/unsupportedbrowser/videos/slug/111/",
    "/owner/videos/more/than-one/111/",
    "/owner/videos/bad%2Fslug/111/",
    "/owner/videos/111/222/",
    "/owner/videos/slug/111/?v=222",
    "/owner/videos/slug/111/?v=111&v=111",
    "/watch/live/",
    "/watch/live/?v=111&v=222",
    "/watch/live/?v=111&v=111",
    "/watch/live/?v=invalid",
    "/watch/livestream/?v=111",
  ])("rejects ambiguous or unrelated Facebook page inputs before fetching (%s)", async path => {
    const fetcher = vi.fn();
    await expect(fetchSocialVideo("https://www.facebook.com" + path, new AbortController().signal, fetcher))
      .rejects.toMatchObject({ stage: "source-url" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    "https://www.instagram.com/reel/ABC123/",
    "https://www.youtube.com/watch?v=JOhiWY7XmoY",
    "https://www.tiktok.com/@creator/video/123",
    "https://x.com/creator/status/123",
  ])("leaves non-Facebook post headers unchanged for %s", async source => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    await expect(fetchSocialVideo(source, new AbortController().signal, fetcher))
      .rejects.toMatchObject({ stage: "post-status", httpStatus: 403 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(Object.fromEntries(new Headers(fetcher.mock.calls[0][1].headers)))
      .toEqual({ accept: "text/html" });
  });
  it("stops a Facebook post redirect to a different video and reports no private source details", async () => {
    const url = "https://www.facebook.com/owner/videos/111/";
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://www.facebook.com/reel/222/" },
        })
      );
    const failure = await fetchSocialVideo(
      url,
      new AbortController().signal,
      fetcher
    ).catch(cause => cause);
    expect(failure).toBeInstanceOf(SocialVideoError);
    expect(failure).toMatchObject({ stage: "post-redirect-video", httpStatus: 302 });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(failure)).not.toMatch(/facebook|111|222|owner/);
  });
  it.each([
    [undefined, "post-redirect-location"],
    ["/privacy/consent/?next=private", "post-access-gate"],
    ["https://www.facebook.com/checkpoint/", "post-access-gate"],
    ["/login.php?next=private", "post-login"],
    ["/unsupportedbrowser/?next=private", "post-redirect-browser"],
    ["https://other.facebook.com/reel/111/", "post-redirect-host"],
    ["/watch/live/?v=111&v=111", "post-redirect-video-route"],
    ["/owner/videos/private-title/222/", "post-redirect-video"],
    ["/watch/live/?v=222", "post-redirect-video"],
    ["/owner/videos/private-title/111/?v=222", "post-redirect-video-route"],
    ["/unrecognized-public-route/?value=private", "post-redirect-route"],
    ["https://example.org/login?next=private", "post-redirect-origin"],
  ] as const)("classifies a blocked Facebook redirect without logging its location or following it (%s)", async (location, stage) => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, {
      status: 302, headers: location ? { location } : {},
    }));
    const failure = await fetchSocialVideo("https://www.facebook.com/watch/?v=111", new AbortController().signal, fetcher).catch(cause => cause);
    expect(failure).toMatchObject({ stage, httpStatus: 302 });
    expect(JSON.stringify(failure)).not.toMatch(/private|facebook|111|example/);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("distinguishes a missing published file, a rejected media response and a broken stream", async () => {
    const url = "https://www.facebook.com/watch/?v=111";
    const secret = "https://video.xx.fbcdn.net/private-file.mp4?token=private";
    const matched = `<meta property="og:url" content="${url}"><meta property="og:video" content="${secret}">`;
    const signal = new AbortController().signal;
    await expect(
      fetchSocialVideo(
        url,
        signal,
        vi.fn().mockResolvedValue(new Response("<html></html>"))
      )
    ).rejects.toMatchObject({ stage: "no-published-media", candidateCount: 0 });
    const unavailable = vi
      .fn()
      .mockResolvedValueOnce(new Response(matched))
      .mockResolvedValueOnce(new Response(null, { status: 429 }));
    await expect(
      fetchSocialVideo(url, signal, unavailable)
    ).rejects.toMatchObject({
      stage: "media-status",
      httpStatus: 429,
      candidateCount: 1,
    });
    const log = vi.fn(),
      broken = new ReadableStream({
        pull(controller) {
          controller.error(new Error(secret));
        },
      });
    const response = await fetchSocialVideo(
      url,
      signal,
      vi
        .fn()
        .mockResolvedValueOnce(new Response(matched))
        .mockResolvedValueOnce(
          new Response(broken, { headers: { "content-type": "video/mp4" } })
        ),
      log
    );
    await expect(response.arrayBuffer()).rejects.toMatchObject({
      stage: "media-body",
    });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|token|fbcdn/);
  });
  it("reads public Instagram embed data without executing JavaScript", () => {
    const data = JSON.stringify(
      JSON.stringify({ shortcode_media: { video_url: media } })
    );
    expect(
      socialMediaCandidates(
        `<script>window.__additionalDataLoaded('post',${data}); throw 'do not run';</script>`,
        "instagram"
      )
    ).toEqual([media]);
  });
  it("imports a public MP4 rendition for the requested X status only", async () => {
    const target = "1495091630067654656";
    const low = "https://video.twimg.com/ext_tw_video/low.mp4";
    const high = "https://video.twimg.com/ext_tw_video/high.mp4";
    const item = (id: string, variants: unknown[]) => ({
      rest_id: id,
      media_entities2: [
        { type: "video", video_info: { duration_millis: 45243, variants } },
      ],
    });
    const data = {
      data: {
        anotherPublicVideo: {
          contentUrl: "https://video.twimg.com/unrelated-quoted-post.mp4",
        },
        unrelated: item("123", [
          {
            content_type: "video/mp4",
            bitrate: 3000000,
            url: "https://video.twimg.com/other.mp4",
          },
        ]),
        tweet_result_by_rest_id: {
          result: item(target, [
            {
              content_type: "application/x-mpegURL",
              url: "https://video.twimg.com/master.m3u8",
            },
            { content_type: "video/mp4", bitrate: 288000, url: low },
            { content_type: "video/mp4", bitrate: 2176000, url: high },
            {
              content_type: "video/mp4",
              bitrate: 3000000,
              url: "https://unrelated.example/video.mp4",
            },
          ]),
        },
      },
    };
    const html =
      "<script>someLoader(" +
      JSON.stringify(JSON.stringify(data)) +
      ");</script>";
    expect(socialMediaCandidates(html, "x", target)).toEqual([high, low]);
    expect(socialMediaCandidates(html, "x", "999")).toEqual([]);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([5, 6]), {
          headers: { "content-type": "video/mp4" },
        })
      );
    const reply = await fetchSocialVideo(
      "https://x.com/NASA/status/" + target,
      new AbortController().signal,
      fetcher
    );
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([
      "https://x.com/NASA/status/" + target,
      high,
    ]);
    expect([...new Uint8Array(await reply.arrayBuffer())]).toEqual([5, 6]);
  });
  it("falls back from an empty public Instagram embed to matching logged-out post renditions", async () => {
    const code = "C_D4p1yOZE8";
    const original = "https://www.instagram.com/reel/" + code + "/";
    const open = (id: string, url: string) => ({
      if_not_gated_logged_out: {
        code: id,
        media_type: 2,
        video_versions: [{ type: 101, url }],
      },
    });
    const data = {
      data: {
        xig_polaris_media: open(code, media),
        recommended: open(
          "unrelated",
          "https://scontent.cdninstagram.com/other.mp4"
        ),
        gated: {
          code,
          media_type: 2,
          video_versions: [
            { url: "https://scontent.cdninstagram.com/gated.mp4" },
          ],
        },
        unrelated: {
          contentUrl: "https://scontent.cdninstagram.com/another.mp4",
        },
      },
    };
    const html =
      '<meta property="og:video" content="https://scontent.cdninstagram.com/page-preview.mp4"><script type="application/json">' +
      JSON.stringify(data) +
      "</script>";
    expect(socialMediaCandidates(html, "instagram", code)).toEqual([media]);
    expect(socialMediaCandidates(html, "instagram", "no-post")).toEqual([]);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response("<title>Instagram</title>"))
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([5, 6]), {
          headers: { "content-type": "video/mp4" },
        })
      );
    const reply = await fetchSocialVideo(
      original,
      new AbortController().signal,
      fetcher
    );
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([
      "https://www.instagram.com/p/" + code + "/embed/",
      original,
      media,
    ]);
    expect([...new Uint8Array(await reply.arrayBuffer())]).toEqual([5, 6]);
  });
  it("keeps a creator share bound to its shortcode during embed and post redirects", async () => {
    const shared = "https://www.instagram.com/name.test/reel/Ab-c_D1/?igsh=tracking";
    expect(socialVideoSource(shared)?.url).toBe("https://www.instagram.com/reel/Ab-c_D1/");
    for (const fallback of [false, true]) {
      const fetcher = vi.fn<typeof fetch>();
      if (fallback) fetcher.mockResolvedValueOnce(new Response("<title>Instagram</title>"));
      fetcher.mockResolvedValueOnce(Response.redirect("https://www.instagram.com/p/ab-c_D1/"));
      await expect(fetchSocialVideo(shared, AbortSignal.timeout(2000), fetcher))
        .rejects.toMatchObject({ stage: "post-redirect-video" });
      expect(fetcher).toHaveBeenCalledTimes(fallback ? 2 : 1);
    }
  });
  it("imports only the matching public top-level Instagram widget video", async () => {
    const code = "ABC123";
    const publicPage = "https://www.instagram.com/reel/ABC123/";
    const other = "https://scontent.cdninstagram.com/recommended.mp4";
    const widget = (blocked: boolean, type = "GraphVideo", id = code) =>
      `<script type="application/json">${JSON.stringify({
        contextJSON: JSON.stringify({
          context: { shortcode: code, copyright_blocked: blocked },
          gql_data: { shortcode_media: { __typename: type, shortcode: id, is_video: true, video_url: media } },
          recommended: { __typename: "GraphVideo", is_video: true, video_url: other },
        }),
      })}</script>`;
    const run = (html: string) => {
      const fetcher = vi.fn(async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        if (url.endsWith("/embed/")) return new Response(html);
        if (url === publicPage) return new Response("<title>Instagram</title>");
        if (url === media) return new Response("movie", { headers: { "content-type": "video/mp4" } });
        throw new Error("Unrelated fetch");
      });
      return { result: fetchSocialVideo(publicPage, new AbortController().signal, fetcher), fetcher };
    };
    const valid = run(widget(false));
    expect(await (await valid.result).text()).toBe("movie");
    expect(valid.fetcher.mock.calls.map(([url]) => url)).toEqual([
      "https://www.instagram.com/p/ABC123/embed/", media,
    ]);
    for (const html of [widget(false, "GraphSidecar"), widget(false, "GraphVideo", "different")]) {
      const mismatch = run(html);
      await expect(mismatch.result).rejects.toMatchObject({ stage: "no-published-media" });
      expect(mismatch.fetcher).toHaveBeenCalledTimes(2);
    }
    const blocked = run(widget(true));
    await expect(blocked.result).rejects.toMatchObject({ stage: "post-access-gate" });
    expect(blocked.fetcher).toHaveBeenCalledTimes(1);
  });
  it("uses the requested YouTube player assignment and its public muxed format without evaluating page code", async () => {
    const id = "JOhiWY7XmoY",
      url = "https://rr1.googlevideo.com/desired.mp4";
    const source = `https://www.youtube.com/watch?v=${id}`;
    const player = {
      videoDetails: {
        videoId: id,
        title: 'A title with a closing } and an escaped " mark',
      },
      playabilityStatus: { status: "OK" },
      streamingData: {
        formats: [
          {
            mimeType: "video/webm",
            audioQuality: "AUDIO_QUALITY_MEDIUM",
            url: "https://rr1.googlevideo.com/other.webm",
          },
          {
            mimeType: "video/mp4",
            audioQuality: "AUDIO_QUALITY_MEDIUM",
            signatureCipher: "unusable",
            url,
          },
          {
            mimeType: 'video/mp4; codecs="avc1, mp4a"',
            audioQuality: "AUDIO_QUALITY_MEDIUM",
            url,
          },
        ],
        adaptiveFormats: [
          {
            mimeType: "video/mp4",
            url: "https://rr1.googlevideo.com/picture-only.mp4",
          },
        ],
      },
    };
    const script = (data: unknown) =>
      `<script>var ytInitialPlayerResponse = ${JSON.stringify(data)}; throw new Error("Unrelated script must never run");</script>`;
    const unrelated = { ...player, videoDetails: { videoId: "anotherId01" } };
    const html = script(unrelated) + script(player);
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(new Response(html))
      .mockResolvedValueOnce(
        new Response("requested movie", {
          headers: { "content-type": "video/mp4" },
        })
      );
    expect(
      await (
        await fetchSocialVideo(source, new AbortController().signal, fetcher)
      ).text()
    ).toBe("requested movie");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([source, url]);
    const [webm] = player.streamingData.formats;
    const webmScript = (format: typeof webm) =>
      script({ ...player, streamingData: { formats: [format] } });
    expect(socialMediaCandidates(html, "youtube", id)).toEqual([url, webm.url]);
    const webmFetcher = vi.fn()
      .mockResolvedValueOnce(new Response(webmScript(webm)))
      .mockResolvedValueOnce(new Response("muxed", { headers: { "content-type": "video/webm" } }));
    const video = await fetchSocialVideo(source, AbortSignal.timeout(2000), webmFetcher);
    expect(video.headers.get("content-type")).toBe("video/webm");
    expect(await video.text()).toBe("muxed");
    expect(webmFetcher.mock.calls.map(([url]) => url)).toEqual([source, webm.url]);
    for (const body of [
      webmScript({ ...webm, signatureCipher: "protected" }),
      webmScript({ ...webm, audioQuality: "" }),
      script(unrelated),
      script({ ...player, playabilityStatus: { status: "LOGIN_REQUIRED" } }),
      script({
        ...player,
        streamingData: { adaptiveFormats: player.streamingData.adaptiveFormats },
      }),
      script({
        ...player,
        streamingData: { formats: [player.streamingData.formats[1]] },
      }),
      "<script>var ytInitialPlayerResponse = makePlayer();</script>",
    ])
      expect(socialMediaCandidates(body, "youtube", id)).toEqual([]);
  });

  it("binds a TikTok short link to its canonical item and ignores recommended or unavailable videos", async () => {
    const id = "7644628485444586782",
      mediaUrl = "https://v.tiktokcdn.com/selected.mp4";
    const short = "https://vm.tiktok.com/shortCode/";
    const canonical = `https://www.tiktok.com/@cabinet/video/${id}`;
    const other = {
      id: "1111111111111111111",
      video: { playAddr: "https://v.tiktokcdn.com/recommendation.mp4" },
    };
    const item = { id, video: { playAddr: { UrlList: [mediaUrl] } } };
    const page = (itemStruct: unknown, statusCode = 0) =>
      '<script type="application/json">' +
      JSON.stringify({
        recommendations: [other],
        __DEFAULT_SCOPE__: {
          "webapp.video-detail": { statusCode, itemInfo: { itemStruct } },
        },
      }) +
      "</script>";
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, { status: 302, headers: { location: canonical } })
      )
      .mockResolvedValueOnce(new Response(page(item)))
      .mockResolvedValueOnce(
        new Response("requested movie", {
          headers: { "content-type": "video/mp4" },
        })
      );
    expect(
      await (
        await fetchSocialVideo(short, new AbortController().signal, fetcher)
      ).text()
    ).toBe("requested movie");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      short,
      canonical,
      mediaUrl,
    ]);
    for (const html of [
      page(other),
      page(item, 10216),
      page({ ...item, privateItem: true }),
      '<script type="application/json">' +
        JSON.stringify({ recommendations: [item, other] }) +
        "</script>",
    ])
      expect(socialMediaCandidates(html, "tiktok", id)).toEqual([]);
    const legacy =
      '<script id="SIGI_STATE" type="application/json">' +
      JSON.stringify({ ItemModule: { [other.id]: other, [id]: item } }) +
      "</script>";
    expect(socialMediaCandidates(legacy, "tiktok", id)).toEqual([mediaUrl]);
  });
  it.each([
    ["Video/MP4", "video/mp4"],
    ["video/mp4 ; codecs=avc1", "video/mp4"],
    ["Video/WebM;codecs=vp9", "video/webm"],
    ["text/html; type=video/mp4", null],
    ["video/mp4extra", null],
  ] as const)("checks the exact normalized public media type for %s", async (type, expected) => {
    const source = "https://www.tiktok.com/@cabinet/video/7644628485444586782";
    const target = "https://v.tiktokcdn.com/selected.mp4";
    const page = JSON.stringify({ id: "7644628485444586782", video: { playAddr: target } });
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(`<script type="application/json">${page}</script>`))
      .mockResolvedValueOnce(new Response("requested movie", { headers: { "content-type": type } }));
    const result = fetchSocialVideo(source, new AbortController().signal, fetcher);
    if (expected) {
      const response = await result;
      expect(response.headers.get("content-type")).toBe(expected);
      expect(await response.text()).toBe("requested movie");
    } else {
      await expect(result).rejects.toMatchObject({ stage: "media-type" });
    }
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([source, target]);
  });
  it("binds a slash-terminated share to its YouTube watch ID and stops conflicting redirects", async () => {
    const id = "JOhiWY7XmoY";
    const source = `https://youtu.be/${id}/`;
    const canonical = `https://www.youtube.com/watch?v=${id}`;
    const target = "https://rr1.googlevideo.com/desired.mp4";
    const player = {
      videoDetails: { videoId: id },
      playabilityStatus: { status: "OK" },
      streamingData: {
        formats: [{ mimeType: "video/mp4", audioQuality: "AUDIO_QUALITY_MEDIUM", url: target }],
      },
    };
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: canonical } }))
      .mockResolvedValueOnce(new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify(player)};</script>`))
      .mockResolvedValueOnce(new Response("requested movie", { headers: { "content-type": "Video/MP4" } }));
    expect(await (await fetchSocialVideo(source, new AbortController().signal, fetcher)).text()).toBe("requested movie");
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([source, canonical, target]);
    const location = `https://www.youtube.com/shorts/${id}?v=ol8Iay9O7Tk`;
    const conflict = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location } }));
    await expect(fetchSocialVideo(canonical, new AbortController().signal, conflict))
      .rejects.toMatchObject({ stage: "post-redirect" });
    expect(conflict).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "https://www.youtube.com/watch?v=JOhiWY7XmoY",
      "https://www.youtube.com/shorts/anotherId01",
      "post-redirect-video",
    ],
    [
      "https://www.tiktok.com/@cabinet/video/7644628485444586782",
      "https://www.tiktok.com/@cabinet/video/1111111111111111111",
      "post-redirect-video",
    ],
    [
      "https://www.tiktok.com/@cabinet/video/7644628485444586782",
      "https://www.tiktok.com/login",
      "post-login",
    ],
  ])(
    "stops changed video identity or login before fetching media: %s",
    async (source, location, stage) => {
      const fetcher = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(null, { status: 302, headers: { location } })
        );
      await expect(
        fetchSocialVideo(source, new AbortController().signal, fetcher)
      ).rejects.toMatchObject({ stage });
      expect(fetcher).toHaveBeenCalledTimes(1);
    }
  );

  it("reads OpenGraph and identified public TikTok sources", () => {
    expect(
      socialMediaCandidates(
        `<meta content="${media.replace("&", "&amp;")}" property="og:video:secure_url">`,
        "instagram"
      )
    ).toEqual([media]);
    expect(
      socialMediaCandidates(
        '<script type="application/json">{"id":"12345","video":{"playAddr":"https://v.tiktokcdn.com/clip.mp4"}}</script>',
        "tiktok", "12345"
      )
    ).toEqual(["https://v.tiktokcdn.com/clip.mp4"]);
  });
  it.each([
    "https://localhost/a",
    "https://instagram.com.evil.org/reel/test/",
    "https://user:pass@instagram.com/reel/test/",
    "http://instagram.com/reel/test/",
    "https://instagram.com/accounts/login/",
    "https://instagram.com/profile/",
  ])("rejects non-post or unsafe URLs %s", value =>
    expect(socialVideoSource(value)).toBeUndefined()
  );
  it.each([
    "https://cdninstagram.com.evil.org/a",
    "https://127.0.0.1/a",
    "https://cdninstagram.com:8443/a",
    "https://user:pass@cdninstagram.com/a",
  ])("does not proxy untrusted media hosts %s", value =>
    expect(allowedSocialMediaUrl(value, "instagram")).toBe(false)
  );
  it("streams only validated CDN media with no authentication forwarded", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(`<meta property="og:video" content="${media}">`)
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { "content-type": "video/mp4" },
        })
      );
    const response = await fetchSocialVideo(
      "https://www.instagram.com/reel/ABC123/?igsh=tracking",
      new AbortController().signal,
      fetcher
    );
    expect(fetcher.mock.calls[0][0]).toBe(
      "https://www.instagram.com/p/ABC123/embed/"
    );
    expect(fetcher.mock.calls[1][1].headers).toBeUndefined();
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([
      1, 2, 3,
    ]);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
  it("never follows a CDN redirect into the private network", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(`<meta property="og:video" content="${media}">`)
      )
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://127.0.0.1/private" },
        })
      );
    await expect(
      fetchSocialVideo(
        "https://instagram.com/reel/ABC/",
        new AbortController().signal,
        fetcher
      )
    ).rejects.toThrow("isn't available");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("stops at login walls and cancellation without launching another service", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://www.instagram.com/accounts/login/" },
      })
    );
    await expect(
      fetchSocialVideo(
        "https://instagram.com/reel/ABC/",
        new AbortController().signal,
        fetcher
      )
    ).rejects.toThrow("isn't available");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const abort = new AbortController();
    abort.abort();
    await expect(
      fetchSocialVideo("https://instagram.com/reel/ABC/", abort.signal, fetcher)
    ).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
