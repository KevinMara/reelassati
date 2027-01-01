import { describe, it, expect, vi } from "vitest";
import { createEmptyWorkspace, type EditProject } from "@contracts/workspace";
import { libraryExportSource } from "./register-library-export";
import { exportRevision } from "@contracts/export-review";
import {
  createLocalEditComparison,
  type LocalDelivery,
} from "./local-edit-comparison";

const scope = {
  ownerId: "person",
  ownerEmail: "owner@example.com",
  brandId: "first",
};
function workspaceForComparison() {
  const session = createLocalEditComparison();
  const workspace = createEmptyWorkspace(scope.ownerEmail);
  const createdAt = "2026-01-01T00:00:00Z";
  const project: EditProject = {
    id: "draft",
    title: "Sensitive",
    template: "blank",
    status: "editing",
    duration: 7,
    playhead: 0,
    platform: "instagram",
    aspectRatio: "9:16",
    createdAt,
    updatedAt: createdAt,
    proposedChanges: [],
    revisions: [],
    qualitySignals: [],
    transcript: [],
    clips: [
      {
        id: "clip",
        track: "video",
        assetId: "footage",
        duration: 7,
        inPoint: 0,
        outPoint: 7,
        label: "Raw",
        start: 0,
        locked: false,
        color: "#111",
      },
    ],
  };
  workspace.projects = [project];
  const asset = {
    id: "saved",
    name: "Private",
    kind: "video",
    url: "Private URL",
    size: 5,
    duration: 7,
    createdAt,
    contentType: "video/mp4",
    status: "ready",
    projectId: project.id,
    timelineExport: true,
  } as const;
  workspace.assets = [
    { ...asset, id: "footage", timelineExport: undefined },
    asset,
  ];
  const render = (): LocalDelivery => ({
    file: new Blob(["ABCDE"], { type: "video/mp4" }),
    scope: { ...scope },
    source: libraryExportSource(project, workspace.assets),
    revision: exportRevision(project),
    asset,
  });
  const held = render();
  const run = new AbortController();
  const context = { scope: { ...scope }, workspace };
  const entry = {
    consent: true as const,
    verdict: "unrated" as const,
    project: structuredClone(project),
    current: vi.fn(() => context),
    delivery: vi.fn(() => held),
    signal: run.signal,
  };
  return { session, entry, workspace, project, held, render, run, context };
}

describe("local choices are ephemeral and explicit", () => {
  it("does no work before opt-in and keeps the original entirely unchanged", async () => {
    const { entry, session, workspace } = workspaceForComparison();
    const before = JSON.stringify(workspace);
    expect(await session.record({ ...entry, consent: false as never })).toBe(
      false
    );
    expect(entry.current).not.toHaveBeenCalled();
    expect(entry.delivery).not.toHaveBeenCalled();
    const notify = vi.fn(),
      stop = session.subscribe(notify);
    expect(await session.record(entry)).toBe(true);
    expect(await session.record(entry)).toBe(true);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(session.read()).toHaveLength(1);
    expect(session.read()[0]).toMatchObject({
      verdict: "unrated",
      delivery: { sha: expect.stringMatching(/^[a-f0-9]{64}$/) },
    });
    expect(JSON.stringify(session.read())).not.toMatch(
      /Sensitive|Private|@example|ABCDE|footage|first|draft/
    );
    await session.record({ ...entry, verdict: "keep" });
    expect(session.read()).toHaveLength(1);
    expect(session.read()[0].verdict).toBe("keep");
    expect(JSON.stringify(workspace)).toBe(before);
    stop();
    session.clear();
    expect(session.read()).toEqual([]);
    expect(createLocalEditComparison().read()).toEqual([]);
  });
  it("keeps two real edits apart and never attaches an old render after a change", async () => {
    const { entry, session, project, workspace, render } =
      workspaceForComparison();
    expect(await session.record({ ...entry, verdict: "redo" })).toBe(true);
    project.clips[0].volume = 0.7;
    const second = {
      ...entry,
      verdict: "corrected" as const,
      project: structuredClone(project),
    };
    expect(await session.record(second)).toBe(false);
    expect(await session.record({ ...second, delivery: () => undefined })).toBe(
      true
    );
    expect(session.read().map(v => v.verdict)).toEqual(["redo", "corrected"]);
    expect(session.read()[1].delivery).toBeUndefined();
    project.clips[0].volume = 0.4;
    expect(
      await session.record({ ...entry, project, delivery: () => undefined })
    ).toBe(false);
    session.clear();
    expect(
      await session.record({ ...entry, project, delivery: () => undefined })
    ).toBe(true);
    project.clips[0].volume = 0.6;
    workspace.assets[0].size++;
    expect(await session.record({ ...entry, project, delivery: render })).toBe(
      false
    );
  });
  it("protects the saved choice against a new export of the same version with different bytes", async () => {
    const { entry, session, held } = workspaceForComparison();
    await session.record(entry);
    const before = session.read();
    held.file = new Blob(["12345"], { type: "video/mp4" });
    expect(await session.record({ ...entry, verdict: "keep" })).toBe(false);
    expect(session.read()).toBe(before);
  });
  const changes: Record<
    string,
    (x: ReturnType<typeof workspaceForComparison>) => unknown
  > = {
    project: x => (x.project.id = "different"),
    "signed user": x => (x.context.scope.ownerId = "changed"),
    brand: x => (x.context.scope.brandId = "changed"),
    workspace: x => (x.workspace.profile.email = "other@example.com"),
    "exported revision": x => (x.held.revision = "different"),
    "file type": x => (x.held.file = new Blob(["ABCDE"])),
    "stale saved asset": x =>
      (x.workspace.assets[1] = { ...x.workspace.assets[1], size: 12 }),
    source: x => x.workspace.assets[0].size++,
    timeline: x => (x.project.clips[0].volume = 0.1),
    "duplicate asset": x =>
      x.workspace.assets.push({ ...x.workspace.assets[0] }),
    "duplicate project": x => x.workspace.projects.push({ ...x.project }),
  };
  it.each(Object.keys(changes))("rejects a stale %s", async key => {
    const x = workspaceForComparison();
    changes[key](x);
    expect(await x.session.record(x.entry)).toBe(false);
    expect(x.session.read()).toEqual([]);
  });
  it.each(["clear", "abort", "brand", "project", "source", "newer"])(
    "stops a late digest after %s",
    async key => {
      const x = workspaceForComparison();
      let release!: () => void, started!: () => void;
      const gate = new Promise<void>(r => {
          release = r;
        }),
        pending = new Promise<void>(r => {
          started = r;
        });
      const oldSlice = x.held.file.slice.bind(x.held.file);
      vi.spyOn(x.held.file, "slice").mockImplementation((a, b) => {
        const part = oldSlice(a, b),
          read = part.arrayBuffer.bind(part);
        vi.spyOn(part, "arrayBuffer").mockImplementation(async () => {
          started();
          await gate;
          return read();
        });
        return part;
      });
      const running = x.session.record(x.entry);
      await pending;
      if (key === "clear") x.session.clear();
      if (key === "abort") x.run.abort();
      if (key === "brand") x.context.scope = { ...scope, brandId: "other" };
      if (key === "project") x.project.clips[0].volume = 0.9;
      if (key === "source") x.workspace.assets[0].size++;
      if (key === "newer")
        await x.session.record({
          ...x.entry,
          verdict: "reject",
          delivery: () => undefined,
        });
      release();
      expect(await running).toBe(false);
      expect(x.session.read().map(v => v.verdict)).toEqual(
        key === "newer" ? ["reject"] : []
      );
    }
  );
});

it("withholds the same film presented as another version", async () => {
  const x = workspaceForComparison();
  expect(await x.session.record(x.entry)).toBe(true);
  x.project.clips[0].volume = 0.3;
  expect(
    await x.session.record({
      ...x.entry,
      project: x.project,
      delivery: x.render,
    })
  ).toBe(false);
  expect(x.session.read()).toHaveLength(1);
});
