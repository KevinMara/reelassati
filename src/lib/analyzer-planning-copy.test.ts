import { afterEach, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { createAnalyzerCopies, takeAnalyzerCopy } from "./analyzer-planning-copy";

const scope = { ownerId: "owner", ownerEmail: "demo@example.invalid", brandId: "a", projectId: "cut" };
const asset: Asset = {
  id: "original", name: "Take", createdAt: "today", kind: "video", status: "ready",
  duration: 85, size: 96 * 1024 * 1024, url: "media", contentType: "video/webm",
};
const file = new Blob([new Uint8Array(64)], { type: "video/mp4" });

afterEach(() => vi.useRealTimers());

it("hands off only the confirmed source to this user, workspace, project and report once", () => {
  const session = createAnalyzerCopies();
  session.stage(asset, scope, "review", file, 85);
  session.handOff(asset, {...scope,brandId:"b"}, "review");
  expect(takeAnalyzerCopy(asset, scope, "review")).toBeUndefined();
  session.handOff(asset, scope, "review");
  session.clear();
  for (const other of [
    { ownerId: "other" }, { ownerEmail:"other@example.invalid" }, { brandId: "b" }, { projectId: "copy" },
  ]) expect(takeAnalyzerCopy(asset, { ...scope, ...other }, "review")).toBeUndefined();
  expect(takeAnalyzerCopy(asset, scope, "older")).toBeUndefined();
  expect(takeAnalyzerCopy({ ...asset, createdAt: "replaced" }, scope, "review")).toBeUndefined();
  expect(takeAnalyzerCopy({ ...asset, url: "renewed" }, scope, "review")).toBe(file);
  expect(takeAnalyzerCopy(asset, scope, "review")).toBeUndefined();
});

it("does not extend the expiry or retain failed, mismatched and abandoned copies", () => {
  vi.useFakeTimers();
  const session = createAnalyzerCopies();
  for (const [valid, duration] of [[file, 84], [new Blob([file]), 85]] as const) {
    session.stage(asset, scope, "review", valid, duration);
    session.handOff(asset, scope, "review");
    expect(takeAnalyzerCopy(asset, scope, "review")).toBeUndefined();
  }
  session.stage(asset, scope, "abandoned", file, 85);
  session.clear();
  session.handOff(asset, scope, "abandoned");
  expect(takeAnalyzerCopy(asset, scope, "abandoned")).toBeUndefined();
  session.stage(asset, scope, "current", file, 85);
  vi.advanceTimersByTime(590_000);
  session.handOff(asset, scope, "current");
  vi.advanceTimersByTime(10_001);
  expect(takeAnalyzerCopy(asset, scope, "current")).toBeUndefined();
});
