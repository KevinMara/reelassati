import { beforeEach, expect, it, vi } from "vitest";
import type { WorkspaceDocument } from "@contracts/workspace";
import { saveReferenceDirection } from "./AutonomousEditor";

const { capture, verify, brand } = vi.hoisted(() => ({
  capture: vi.fn(), verify: vi.fn(), brand: vi.fn(),
}));
vi.mock("@/lib/platform-api", () => ({
  captureUploadRequestScope: capture,
  verifyUploadRequestScope: verify,
  PlatformApiError: class extends Error {},
  platformApi: {},
}));
vi.mock("@/lib/workspace-scope", () => ({ selectedBrand: brand }));
const scope = { projectId: "edit", ownerEmail: "a@example.com", brandId: "one" };

function fixture() {
  const data = {
    profile: { email: scope.ownerEmail },
    projects: [
      { id: scope.projectId, referenceStyleBrief: "previous" },
      { id: "another", referenceStyleBrief: "separate" },
    ],
  } as WorkspaceDocument;
  const writes: Array<string | undefined> = [];
  let workspace = data;
  let generation = 0;
  const store = {
    getWorkspaceSnapshot: () => workspace,
    updateWorkspace: vi.fn(async (change: WorkspaceDocument | ((w: WorkspaceDocument) => WorkspaceDocument)) => {
      workspace = typeof change === "function" ? change(workspace) : change;
      writes.push(workspace.projects[0].referenceStyleBrief);
      return workspace;
    }),
  };
  return {
    ...store, writes, data, cancel: () => { generation++; },
    save(brief: string) {
      const id = ++generation;
      return saveReferenceDirection(brief, scope, store, () => id === generation);
    },
  };
}

beforeEach(() => {
  capture.mockReset().mockResolvedValue(scope);
  verify.mockReset().mockResolvedValue(undefined);
  brand.mockReset().mockReturnValue(scope.brandId);
});

it.each(["", "obsolete"])("drops a delayed selection %j after a newer action", async old => {
  const f = fixture();
  let release!: () => void;
  verify.mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
  const pending = f.save(old);
  await Promise.resolve();
  const next = old ? "" : "measured";
  await f.save(next);
  release();
  await pending;
  expect(f.writes).toEqual([next || undefined]);
  expect(f.getWorkspaceSnapshot().projects[1].referenceStyleBrief).toBe("separate");
});

it("rejects a changed brand, owner, project, template or refreshed reference before mutation", async () => {
  for (const change of ["brand", "owner", "removed", "template", "refresh"]) {
    const f = fixture();
    brand.mockReturnValue(scope.brandId);
    verify.mockImplementationOnce(async () => {
      if (change === "brand") brand.mockReturnValue("two");
      if (change === "owner") f.data.profile.email = "b@example.com";
      if (change === "removed") f.data.projects.shift();
      if (change === "template") Object.assign(f.data.projects[0], { editStyleTemplate: { id: "new" } });
      if (change === "refresh") f.data.projects[0].referenceStyleBrief = "newer";
    });
    await expect(f.save("stale")).rejects.toThrow("changed");
    expect(f.writes).toEqual([]);
  }
});

it("discards a late capture on unmount and propagates save errors without repeating analysis", async () => {
  const f = fixture();
  const pending = f.save("discard");
  f.cancel();
  await pending;
  expect(verify).not.toHaveBeenCalled();
  capture.mockResolvedValueOnce({ ...scope, ownerEmail: "other@example.com" });
  await expect(f.save("stale")).rejects.toThrow("workspace changed");
  f.updateWorkspace.mockRejectedValueOnce(new Error("offline"));
  await expect(f.save("measured")).rejects.toThrow("offline");
  expect(f.writes).toEqual([]);
  await f.save("measured");
  expect(f.writes).toEqual(["measured"]);
});

it("replaces a previously selected Style only on the chosen project when the direct reference saves", async () => {
  const f = fixture();
  const prior = { id: "native" };
  Object.assign(f.data.projects[0], { editStyleTemplate: prior, referenceStyleBrief: undefined });
  Object.assign(f.data.projects[1], { editStyleTemplate: prior });
  await f.save("Direct cut rhythm");
  const [active, other] = JSON.parse(JSON.stringify(f.getWorkspaceSnapshot())).projects;
  expect(active.referenceStyleBrief).toBe("Direct cut rhythm");
  expect(active).not.toHaveProperty("editStyleTemplate");
  expect(other.editStyleTemplate).toEqual(prior);
  expect(f.data.projects[0].editStyleTemplate).toBe(prior);
});
