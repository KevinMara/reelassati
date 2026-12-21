import { describe, expect, it } from "vitest";
import { createEmptyWorkspace, type Asset } from "@contracts/workspace";
import { nextMediaLinkRefresh, renewDueWorkspaceMediaLinks, renewWorkspaceMediaLinks } from "./workspace-media-links";

const asset = (id = "a", expires = 1000): Asset => ({
  id, name: "My renamed clip", kind: "video", contentType: "video/mp4", size: 42,
  url: `https://media.example/api/media/${id}?expires=${expires}&token=signature`,
  status: "ready", createdAt: "2026-11-13", folderId: "local-folder",
});
describe("workspace media renewal", () => {
  it("renews only links without overwriting unsaved edits or importing deleted files", () => {
    const current = { ...createEmptyWorkspace("creator@example.com"), assets: [asset()], revision: 4 };
    const fresh = { ...asset("a", 2000), name: "Old server name", folderId: "old-folder" };
    const renewed = renewWorkspaceMediaLinks(current, [fresh, asset("deleted", 2000)]);
    expect(renewed.assets).toEqual([{ ...current.assets[0], url: fresh.url }]);
    expect(renewed.projects).toBe(current.projects);
    expect(renewed.revision).toBe(4);
  });
  it("does not replace a changed source or roll a fresher signature back", () => {
    const current = { ...createEmptyWorkspace("creator@example.com"), assets: [asset("a", 2000)] };
    expect(renewWorkspaceMediaLinks(current, [asset("a", 1000)])).toBe(current);
    expect(renewWorkspaceMediaLinks(current, [{ ...asset("a", 3000), url: asset("other", 3000).url }])).toBe(current);
    expect(renewWorkspaceMediaLinks(current, [{ ...asset("a", 3000), url: "https://other.example/api/media/a?expires=3000&token=x" }])).toBe(current);
  });
  it("schedules before expiry and recognizes already expired links", () => {
    expect(nextMediaLinkRefresh([asset()], 900000)).toBe(40000);
    expect(nextMediaLinkRefresh([asset()], 1000000)).toBe(0);
    expect(nextMediaLinkRefresh([{ ...asset(), url: "blob:local" }])).toBeNull();
  });

  it("uses an equal revision to renew only due links and keeps local content", () => {
    const current = { ...createEmptyWorkspace("me@example.com"), assets: [asset(), asset("b", 2000)], revision: 7 };
    const incoming = {
      ...createEmptyWorkspace("me@example.com"), revision: 7,
      assets: [{ ...asset("a", 3000), name: "Old name" }, asset("b", 3000), asset("deleted", 3000)],
    };
    expect(renewDueWorkspaceMediaLinks(current, incoming, 939999)).toBe(current);
    const next = renewDueWorkspaceMediaLinks(current, incoming, 940000);
    expect(next.assets).toEqual([{ ...current.assets[0], url: incoming.assets[0].url }, current.assets[1]]);
    expect(next.assets[1]).toBe(current.assets[1]);
    expect(next.projects).toBe(current.projects);
    expect(next.revision).toBe(7);
    expect(renewDueWorkspaceMediaLinks(next, incoming, 1000000)).toBe(next);
  });

  it("does not rotate unrelated URLs for missing, stale or mismatched sources", () => {
    const current = { ...createEmptyWorkspace("me@example.com"), assets: [asset(), asset("b", 2000)] };
    const fresh = asset("a", 3000);
    for (const replacement of [
      [], [asset("a", 1060)], [{ ...fresh, url: asset("another", 3000).url }],
      [{ ...fresh, url: fresh.url.replace("media.example", "other.example") }],
    ]) {
      const read = { ...current, assets: [...replacement, asset("b", 3000)] };
      expect(renewDueWorkspaceMediaLinks(current, read, 1000000)).toBe(current);
    }
    const other = { ...createEmptyWorkspace("other@example.com"), assets: [fresh] };
    expect(renewDueWorkspaceMediaLinks(current, other, 1000000)).toBe(current);
  });
});
