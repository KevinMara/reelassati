import { describe, it, expect } from "vitest";
import {
  parseSocialPost,
  socialPagination,
  topSocialPosts,
} from "./social-analytics";
it("follows pagination over short and empty intermediate pages", () => {
  expect(socialPagination({ pages: 4 }, 2, 0).hasMore).toBe(true);
  expect(socialPagination({ pages: 4 }, 3, 5).hasMore).toBe(true);
  expect(socialPagination({ pages: 4 }, 4, 100).hasMore).toBe(false);
  expect(socialPagination(null, 1, 100).hasMore).toBe(true);
  expect(socialPagination({ pages: "nan" }, 1, 3).hasMore).toBe(false);
});
describe("social performance evidence", () => {
  it("preserves zero and missing metrics as different states", () => {
    const p = parseSocialPost({
      id: "p",
      publishedAt: "2026-09-01T00:00:00Z",
      analytics: { views: 0, likes: 12, reach: null, clicks: -1, shares: "23" },
      platformPostUrl: "javascript:bad",
    });
    expect(p?.metrics.views).toBe(0);
    expect(p?.metrics.likes).toBe(12);
    expect(p?.metrics.reach).toBeNull();
    expect(p?.metrics.clicks).toBeNull();
    expect(p?.metrics.shares).toBeNull();
    expect(p?.url).toBeUndefined();
  });
  it("rejects undated records instead of plotting them as recent", () => {
    expect(
      parseSocialPost({ id: "p", analytics: { views: 100000 } })
    ).toBeNull();
  });
});

describe("top posts for the selected metric", () => {
  function post(id: string, views: number | null, likes: number | null) {
    return parseSocialPost({
      id,
      publishedAt: "2026-09-01T00:00:00Z",
      analytics: { views, likes },
    })!;
  }

  it("does not rank posts with only secondary metrics", () => {
    const posts = [post("a", null, 2), post("b", null, 8)];
    expect(topSocialPosts(posts, "views")).toEqual([]);
    expect(topSocialPosts(posts, "likes").map(p => p.id)).toEqual(["b", "a"]);
    expect(posts.map(p => p.id)).toEqual(["a", "b"]);
  });

  it("keeps measured zero and never fills spare places with unknowns", () => {
    const posts = [
      post("missing", null, 100),
      post("zero", 0, 0),
      post("first", 12, null),
    ];
    expect(topSocialPosts(posts, "views").map(p => p.id)).toEqual([
      "first",
      "zero",
    ]);
    expect(posts.reduce((n, p) => n + (p.metrics.likes ?? 0), 0)).toBe(100);
  });

  it("returns at most five posts in descending order", () => {
    const posts = [null, 4, 6, 1, 2, 5, 3].map((views, i) =>
      post(String(i), views, null)
    );
    expect(topSocialPosts(posts, "views").map(p => p.metrics.views)).toEqual([
      6, 5, 4, 3, 2,
    ]);
  });
});
