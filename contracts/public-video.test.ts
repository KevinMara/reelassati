import { describe, expect, it } from "vitest";
import { directVideoType, validateDirectVideoUrl, validateVideoImportUrl } from "./public-video";

describe("final direct video sources", () => {
  it("accepts public post links for importing while keeping the direct-file validator strict", () => {
    const post = "https://www.instagram.com/reel/DZJzU9rAQqX/";
    expect(validateVideoImportUrl(post)).toBeNull();
    expect(validateDirectVideoUrl(post)).toBeTruthy();
    expect(validateVideoImportUrl("https://www.instagram.com/accounts/login/")).toBeTruthy();
  });
  it("accepts Instagram creator shares without treating profiles or gates as public clips", () => {
    for (const route of ["p", "reel", "reels", "tv"]) {
      const post = "https://instagram.com/creator.name_1/" + route + "/Ab-c_D1/?igsh=share";
      expect(validateVideoImportUrl(post)).toBeNull();
      expect(validateDirectVideoUrl(post)).toBeTruthy();
    }
    for (const path of ["account/", "accounts/login/", "challenge/reel/A", "login/p/A",
      "accounts/reel/A", "a..b/reel/A", "a/b/reel/A", "user/p/A/extra", "name%2Fname/p/A"])
      expect(validateVideoImportUrl("https://www.instagram.com/" + path)).toBeTruthy();
  });
  it("requires one unambiguous YouTube watch ID before offering import", () => {
    const watch = "https://www.youtube.com/watch?v=JOhiWY7XmoY";
    expect(validateVideoImportUrl(watch + "&t=1")).toBeNull();
    expect(validateVideoImportUrl(watch + "&v=JOhiWY7XmoY")).toBeTruthy();
    expect(validateVideoImportUrl(watch + "&v=ol8Iay9O7Tk")).toBeTruthy();
  });
  it.each([
    "https://youtu.be/JOhiWY7XmoY/",
    "https://www.youtube.com/shorts/JOhiWY7XmoY",
    "https://m.youtube.com/embed/JOhiWY7XmoY/",
  ])("accepts a single consistent video ID in a YouTube share link %s", path => {
    expect(validateVideoImportUrl(path + "?si=tracking")).toBeNull();
    expect(validateVideoImportUrl(path + "?v=JOhiWY7XmoY")).toBeNull();
    for (const query of ["?v=", "?v=ol8Iay9O7Tk", "?v=JOhiWY7XmoY&v=JOhiWY7XmoY"])
      expect(validateVideoImportUrl(path + query)).toBeTruthy();
  });
  it.each(["https://127.0.0.1/a.mp4", "https://2130706433/a.mp4", "https://0x7f000001/a.mp4", "https://127.1/a.mp4", "https://[::1]/a.mp4", "https://[::ffff:127.0.0.1]/a.mp4", "https://printer.local/a.mp4", "https://secret.internal/a.mp4", "https://localhost./a.mp4", "https://user:secret@cdn.test.org/a.mp4", "http://cdn.test.org/a.mp4", "https://cdn.test.org:9443/a.mp4", "https://youtube.com/watch?v=1", "https://sub.tiktok.com/a.mp4", "https://cdn.test.org/page.html", "https://cdn.test.org/?video=a.mp4"])("rejects unsafe or non-file URL %s", url => { expect(validateDirectVideoUrl(url)).toBeTruthy(); });
  it("accepts a final signed file without exposing its query in metadata", () => { expect(validateDirectVideoUrl("https://cdn.test.org/clip.MP4?sig=private#fragment")).toBeNull(); });
  it("distinguishes video container signatures from HTML and audio-only ISO files", () => {
    expect(directVideoType(new TextEncoder().encode("<!doctype html><html>video.mp4</html>"))).toBeNull();
    expect(directVideoType(new Uint8Array([0,0,0,24,102,116,121,112,105,115,111,109]))).toBe("video/mp4");
    expect(directVideoType(new Uint8Array([0,0,0,24,102,116,121,112,113,116,32,32]))).toBe("video/quicktime");
    expect(directVideoType(new Uint8Array([0,0,0,24,102,116,121,112,77,52,65,32]))).toBeNull();
    expect(directVideoType(new Uint8Array([0x1a,0x45,0xdf,0xa3,...new TextEncoder().encode("\0\0webm\0\0")]))).toBe("video/webm");
  });
});
