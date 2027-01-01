import { describe, expect, it } from "vitest";
import { videoEndpoint } from "./picture-generation";

const base = "https://openrouter.ai/api/v1";
const id = "gen-vid-1789480874-Ab3dEf9hIjKlMnOpQrSt";
const eu = "https://eu.openrouter.ai/api/v1/videos/" + id;
const us = "https://us.openrouter.ai/api/v1/videos/" + id;

describe("regional URLs on an issued video job", () => {
  it.each([
    eu.replace("eu.", "fr."),
    eu.replace("eu.", "eu.foo."),
    eu.replace(".ai/", ".ai.example/"),
    eu.replace("https:", "http:"),
    eu.replace(".ai/", ".ai:8443/"),
    eu.replace("eu.", "person:key@eu."),
    eu.replace("eu.", "person@eu."),
    eu.replace("/api/v1/", "/api/v2/"),
    eu.replace("/videos/", "/images/"),
    eu.replace(id, "other"),
    eu + "/content",
    eu + "#unexpected",
    "/api/v1/videos/" + id,
  ])("rejects %s", url => {
    expect(() => videoEndpoint(base, id, "status", url)).toThrow();
  });

  it("keeps historical paths and query strings without inferring a region", () => {
    expect(videoEndpoint(base, "old", "status")).toBe(base + "/videos/old");
    expect(videoEndpoint(base, "old", "content")).toBe(
      base + "/videos/old/content"
    );
    expect(() =>
      videoEndpoint(base, "old", "status", eu.replace(id, "old"))
    ).toThrow();
    expect(() => videoEndpoint(base, id, "content", us + "/content")).toThrow();
    expect(() =>
      videoEndpoint(base, id, "content", eu + "/content", us)
    ).toThrow();
    expect(() => videoEndpoint(base, id, "status", eu, us)).toThrow();
    expect(() =>
      videoEndpoint(base, id, "content", eu + "/content", eu + "a")
    ).toThrow();
    expect(() =>
      videoEndpoint("https://example.invalid", id, "status", eu)
    ).toThrow();
    expect(videoEndpoint(base, id, "content", undefined, eu + "?q=1")).toBe(
      eu + "/content"
    );
    const returned = us + "/content?index=2&format=mp4";
    expect(videoEndpoint(base, id, "content", returned, us)).toBe(returned);
  });
});
