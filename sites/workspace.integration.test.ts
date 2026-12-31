import { beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import worker from "./server";
import { createEmptyWorkspace, type EditProject, type WorkspaceDocument } from "../contracts/workspace";
import {
  captureEditStyle,
  normalizeEditStyleTemplate,
  savedStyleCaptionTreatment,
} from "../contracts/edit-style-template";
import { publishAutonomousSteps } from "../src/lib/autonomous-live-publish";
import { restoreEditorRevision } from "../src/lib/editor-history";
import { currentEditBrief } from "../src/lib/current-edit-brief";
import { captureEditBlueprint } from "../contracts/edit-template-blueprint";
import { saveWorkspaceStyle, selectProjectEditingStyle } from "../src/components/styles/style-workspace";

const sqlite = new DatabaseSync(":memory:");
class Statement {
  values: Array<string | number | null> = [];
  constructor(readonly sql: string) {}
  bind(...values: Array<string | number | null>) {
    this.values = values;
    return this;
  }
  async first<T>() {
    return (sqlite.prepare(this.sql).get(...this.values) || null) as T | null;
  }
  async all<T>() {
    return {
      results: sqlite.prepare(this.sql).all(...this.values) as T[],
      success: true,
    };
  }
  async run() {
    const result = sqlite.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }
}
const DB = {
  prepare: (sql: string) => new Statement(sql),
  async batch(statements: Statement[]) {
    sqlite.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      sqlite.exec("COMMIT");
      return results;
    } catch (e) {
      sqlite.exec("ROLLBACK");
      throw e;
    }
  },
};
const env = {
  DB,
  BUCKET: { put: vi.fn(async () => null), delete: vi.fn(async () => undefined) },
  SUPABASE_URL: "https://auth.example",
  SUPABASE_PUBLISHABLE_KEY: "test",
  AI_PROVENANCE_SIGNING_KEY: "test-only-key",
  ASSETS: { fetch: () => new Response("static") },
};
async function request(
  path: string,
  brand = "default",
  method = "GET",
  body?: unknown,
  owner = "owner@example.com"
) {
  return worker.fetch(
    new Request(`https://studio.example${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${owner}`,
        "Content-Type": "application/json",
        "X-Reelassati-Brand": brand,
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env as never
  );
}
beforeAll(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (_url, init) => {
        return new Response(
          JSON.stringify({
            email: init.headers.Authorization.replace("Bearer ", ""),
          }),
          { headers: { "Content-Type": "application/json" } }
        );
      }
    )
  );
});
afterAll(() => {
  sqlite.close();
  vi.unstubAllGlobals();
});

describe("real SQLite workspace separation", () => {
  it("serves only the current Auto-edit decisions after save, Undo, reopen and Redo", async () => {
    const owner = "timeline-undo@example.com";
    const load = async () => (await (await request("/api/workspace", "default", "GET", undefined, owner)).json())
      .workspace as ReturnType<typeof createEmptyWorkspace>;
    let workspace = await load();
    const before: EditProject = {
      id: "undo-grade", title: "Test", template: "blank", status: "editing", platform: "instagram",
      aspectRatio: "1:1", duration: 10, playhead: 0, createdAt: "", updatedAt: "",
      transcript: [], proposedChanges: [], qualitySignals: [], revisions: [],
      clips: [{ id: "source", track: "video", label: "Shot", start: 0, duration: 10,
        inPoint: 0, outPoint: 10, color: "#123456", locked: false }],
    };
    workspace.projects = [before];
    const save = async (value: typeof workspace) => {
      const result = await request("/api/workspace", "default", "PUT", { workspace: value }, owner);
      expect(result.status).toBe(200);
      workspace = await load();
      return workspace;
    };
    const download = async () => {
      const project = workspace.projects[0];
      const receipt = await currentEditBrief(project, () => workspace.projects[0], async () =>
        (await request("/api/projects/undo-grade/edit-brief", "default", "GET", undefined, owner)).json(),
        new AbortController().signal);
      expect(receipt).toBeDefined();
      return receipt!.brief.project as Record<string, unknown>;
    };
    await save(workspace);
    const initial = await download();
    const grade: EditProject["proposedChanges"][number] = {
      id: "op", type: "style", label: "Grade", reason: "Requested", confidence: 1,
      intensity: "light", start: 0, end: 10, targetClipIds: ["source"], parameters: { contrast: 1.04 },
      status: "accepted", reviewedAt: "2026-09-10T00:00:00Z",
    };
    await publishAutonomousSteps({
      original: workspace.projects[0],
      steps: [{ label: "Grade", project: { ...workspace.projects[0],
        clips: [{ ...before.clips[0], contrast: 1.04 }], proposedChanges: [grade] } }],
      update: fn => save(fn(workspace)),
      checkpoint: vi.fn(), onStep: vi.fn(),
    });
    const applied = await download();
    expect(applied.acceptedChanges).toEqual([grade]);
    const history = workspace.projects[0].revisions;
    await save({ ...workspace, projects: [restoreEditorRevision(workspace.projects[0], 0)] });
    expect(await download()).toEqual(initial);
    expect(workspace.projects[0].proposedChanges).toEqual([grade]);
    expect(workspace.projects[0].revisions).toEqual(history);
    await save({ ...workspace, projects: [restoreEditorRevision(workspace.projects[0], 1)] });
    expect(await download()).toEqual(applied);
  });

  it("accepts a negotiated gzip save and recognizes the same write in ordinary JSON", async () => {
    const owner = "large-save@example.com";
    const { workspace, workspaceSaveGzip } = await (await request("/api/workspace", "default", "GET", undefined, owner)).json();
    expect(workspaceSaveGzip).toBe(true);
    const body = { workspace, writeId: "compressed-format-first-save" };
    const put = async (bytes: Blob) => worker.fetch(new Request("https://studio.example/api/workspace", {
      method: "PUT", headers: { Authorization: `Bearer ${owner}`, "Content-Type": "application/gzip" }, body: bytes,
    }), env as never);
    const gzip = (value: string) => new Response(new Blob([value]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    const saved = await put(await gzip(JSON.stringify(body)));
    expect(saved.status).toBe(200);
    const revision = (await saved.json()).workspace.revision;
    const repeated = await request("/api/workspace", "default", "PUT", body, owner);
    expect((await repeated.json()).workspace.revision).toBe(revision);
    expect((await put(new Blob(["damaged transfer"]))).status).toBe(400);
    expect((await put(await gzip(" ".repeat(16_002_000)))).status).toBe(413);
  });
  it("logs only a safe failure stage when the signed-in social importer is denied a public post", async () => {
    const remote = vi.mocked(fetch);
    const previous = remote.getMockImplementation()!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    remote.mockImplementation(async (input, init) => {
      if (String(input).startsWith("https://www.facebook.com/"))
        return new Response("private response body", { status: 429 });
      return previous(input, init);
    });
    try {
      const response = await request("/api/imports/social-video", "default", "POST", {
        url: "https://www.facebook.com/sample/videos/654321/?token=private",
      });
      const posts = remote.mock.calls.filter(([url]) => String(url).startsWith("https://www.facebook.com/"));
      expect(posts).toHaveLength(1);
      expect(posts[0][0]).toBe("https://www.facebook.com/sample/videos/654321/");
      expect(Object.fromEntries(new Headers(posts[0][1]?.headers))).toEqual({
        accept: "text/html",
        "user-agent": "REELassati/1.0 (https://www.reelassati.app/)",
      });
      expect(response.status).toBe(422);
      expect(await response.text()).toContain("This video isn't available right now");
      expect(warn.mock.calls).toContainEqual(["REELassati public social import failed", {
        provider: "facebook", stage: "post-status", httpStatus: 429,
      }]);
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/654321|private|sample\/videos|token=/);
    } finally {
      remote.mockImplementation(previous);
      warn.mockRestore();
    }
  });
  it("publishes a style MP4 after the save request ends without replacing the open workspace revision", async () => {
    const owner = "detached-style@example.com";
    const response = await request("/api/workspace", "default", "GET", undefined, owner);
    const { workspace } = await response.json() as { workspace: ReturnType<typeof createEmptyWorkspace> };
    const project: EditProject = {
      id: "timeline", title: "Timeline", template: "blank", status: "editing",
      platform: "instagram", aspectRatio: "9:16", duration: 2, playhead: 0,
      createdAt: "", updatedAt: "", transcript: [], proposedChanges: [],
      qualitySignals: [], revisions: [], clips: [
        { id: "source", assetId: "style-owned-video", track: "video", label: "Owned footage",
          start: 0, duration: 2, inPoint: 0, outPoint: 2, color: "#123456", locked: false },
      ],
    };
    sqlite.prepare(`INSERT INTO assets
      (id, owner_email, name, kind, content_type, bytes, r2_key, created_at, brand_id)
      VALUES ('style-owned-video', ?, 'Source.mp4', 'video', 'video/mp4', 16, 'style-test/input', '', 'default')`
    ).run(owner);
    workspace.editStyleTemplates = [normalizeEditStyleTemplate({
      id: "render-test", name: "Render test", source: "edit",
      profile: captureEditStyle(project), blueprint: captureEditBlueprint(project),
    })!];
    const stored = await request("/api/workspace", "default", "PUT", { workspace }, owner);
    expect(stored.status).toBe(200);
    const version = (await stored.json()).workspace.revision;
    const path = "/api/styles/render-test/preview";
    const queued = await request(path, "default", "POST", undefined, owner);
    expect(queued.status).toBe(202);
    const { dispatch } = await queued.json();
    const executionTicket = "5".repeat(64);
    expect((await request(path, "default", "POST", undefined, "different@example.com")).status).toBe(404);
    const call = (action: string, method: string, body?: Uint8Array<ArrayBuffer>) => worker.fetch(
      new Request(`https://studio.example/api/internal/style-preview/${dispatch.id}/${action}`, {
        method, body: action === "claim" ? JSON.stringify({ executionTicket }) : body,
        headers: {
          Authorization: `Bearer ${action === "claim" ? dispatch.ticket : executionTicket}`,
          ...(action === "claim" ? { "Content-Type": "application/json" } : {}),
          ...(body ? { "Content-Type": "video/mp4", "Content-Length": String(body.length) } : {}),
        },
      }), env as never
    );
    const claimed = await call("claim", "POST");
    expect(claimed.status).toBe(200);
    expect((await claimed.json()).project.duration).toBe(2);
    expect((await call("claim", "POST")).status).toBe(404);
    expect((await call("assets/unrelated", "GET")).status).toBe(404);
    const container = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
    expect((await call("result", "PUT", container)).status).toBe(204);
    expect((await call("result", "PUT", container)).status).toBe(204);
    expect(env.BUCKET.put).toHaveBeenCalledTimes(1);
    const after = await request("/api/workspace", "default", "GET", undefined, owner);
    const reopened = (await after.json()).workspace;
    expect(reopened.revision).toBe(version);
    expect(reopened.editStyleTemplates[0].referenceAssetId).toBe(dispatch.id);
    expect(reopened.assets.find((asset: { id: string }) => asset.id === dispatch.id)?.name).toBe("Render test.mp4");
  });


  describe("versioned Style MP4 saves", () => {
    async function fixture(key: string) {
      const owner = `detached-${key}@example.com`;
      const read = async () => (await (await request("/api/workspace", "default", "GET", undefined, owner))
        .json() as { workspace: WorkspaceDocument }).workspace;
      const save = async (workspace: WorkspaceDocument) => {
        expect((await request("/api/workspace", "default", "PUT", { workspace }, owner)).status).toBe(200);
      };
      const source = `owned-${key}`;
      const project: EditProject = {
        id: "timeline", title: "Timeline", template: "blank", status: "editing", platform: "instagram",
        aspectRatio: "9:16", duration: 2, playhead: 0, createdAt: "", updatedAt: "",
        transcript: [], proposedChanges: [], qualitySignals: [], revisions: [],
        clips: [{ id: "picture", assetId: source, track: "video", label: "Camera", start: 0,
          duration: 2, inPoint: 0, outPoint: 2, color: "#123456", locked: false, brightness: 0.1 }],
      };
      const workspace = await read();
      sqlite.prepare(`INSERT INTO assets
        (id, owner_email, name, kind, content_type, bytes, r2_key, created_at, brand_id)
        VALUES (?, ?, 'Camera.mp4', 'video', 'video/mp4', 16, ?, '', 'default')`
      ).run(source, owner, "original/" + source);
      workspace.editStyleTemplates = [normalizeEditStyleTemplate({
        id: "private-version", name: "Original", source: "edit",
        profile: captureEditStyle(project), blueprint: captureEditBlueprint(project),
      })!];
      await save(workspace);
      const path = "/api/styles/private-version/preview";
      const progress = async () => (await request(path, "default", "GET", undefined, owner)).json();
      const start = async () => {
        const queued = await request(path, "default", "POST", undefined, owner);
        expect(queued.status).toBe(202);
        const { dispatch, recovery } = await queued.json() as { dispatch: { id: string; ticket: string }; recovery: string };
        const token = "6".repeat(64);
        const call = (action: string, method: string, body?: Uint8Array<ArrayBuffer>) => worker.fetch(
          new Request(`https://studio.example/api/internal/style-preview/${dispatch.id}/${action}`, {
            method, body: action === "claim" ? JSON.stringify({ executionTicket: token }) : body,
            headers: { Authorization: `Bearer ${action === "claim" ? dispatch.ticket : token}`,
              "Content-Type": body ? "video/mp4" : "application/json",
              ...(body ? { "Content-Length": String(body.length) } : {}) },
          }), env as never
        );
        expect((await call("claim", "POST")).status).toBe(200);
        const container = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);
        const recover = async (account = owner, brand = "default") =>
          (await request(path, brand, "DELETE", { ...dispatch, recovery }, account)).json();
        const report = (percent: unknown, ticket = token) => worker.fetch(
          new Request(`https://studio.example/api/internal/style-preview/${dispatch.id}/progress`, {
            method: "POST", body: JSON.stringify({ percent }),
            headers: { Authorization: `Bearer ${ticket}`, "Content-Type": "application/json" },
          }), env as never
        );
        return { id: dispatch.id, recover, report, oldTicket: dispatch.ticket,
          result: () => call("result", "PUT", container), fail: () => call("failure", "POST") };
      };
      return { read, save, source, start, progress, first: await start() };
    }

    it("persists only measured monotone progress under the current worker claim", async () => {
      const { first, progress, read } = await fixture("progress");
      const before = await read();
      const lease = () => sqlite.prepare("SELECT expires_at FROM style_preview_renders WHERE id = ?").get(first.id);
      const original = lease();
      expect(await progress()).toEqual({ status: "rendering", jobId: first.id });
      expect((await first.report(50, first.oldTicket)).status).toBe(404);
      for (const invalid of [0, -1, 100, 101, 42.5, "52", null]) {
        expect((await first.report(invalid)).status).toBe(400);
      }
      for (const value of [27, 62, 18, 62]) expect((await first.report(value)).status).toBe(204);
      expect(await progress()).toEqual({ status: "rendering", jobId: first.id, percent: 62 });
      expect(lease()).toEqual(original);
      const current = await read();
      expect(current.revision).toBe(before.revision);
      expect(current.editStyleTemplates).toEqual(before.editStyleTemplates);
      expect(current.assets.map(a => a.id)).toEqual(before.assets.map(a => a.id));
      const put = env.BUCKET.put.mockImplementationOnce(async () => {
        expect(await progress()).toEqual({ status: "saving", jobId: first.id, percent: 62 });
        expect((await first.report(92)).status).toBe(409);
        return null;
      });
      expect((await first.result()).status).toBe(204);
      expect((await first.report(92)).status).toBe(409);
      expect(put).toHaveBeenCalled();
      expect(await progress()).toMatchObject({ status: "ready", asset: { id: first.id } });
      expect(await progress()).not.toHaveProperty("percent");
    });

    it("isolates failed, replaced, expired and changed previews from stale progress", async () => {
      const { first, start, progress, read, save } = await fixture("progress-retry");
      await first.report(75);
      await first.fail();
      expect(await progress()).toEqual({ jobId: first.id, status: "failed" });
      expect((await first.report(80)).status).toBe(409);
      const retry = await start();
      expect(await progress()).toEqual({ jobId: retry.id, status: "rendering" });
      await retry.report(34);
      expect(await progress()).toEqual({ jobId: retry.id, status: "rendering", percent: 34 });
      sqlite.prepare("UPDATE style_preview_renders SET expires_at = 0 WHERE id = ?").run(retry.id);
      expect((await retry.report(59)).status).toBe(404);
      expect(await progress()).toEqual({ jobId: retry.id, status: "failed" });
      const w = await read();
      w.editStyleTemplates![0].blueprint!.clips[0].saturation = 0.6;
      await save(w);
      expect(await progress()).toEqual({ status: "missing" });
    });

    it("reconciles an accepted launch only for the same owner, workspace, draft, sources and job", async () => {
      const { read, save, first, source } = await fixture("receipt");
      expect(await first.recover()).toMatchObject({ status: "rendering", jobId: first.id });
      expect(await first.recover("other@example.com")).toEqual({ status: "released" });
      expect(await first.recover(undefined, "another")).not.toMatchObject({ jobId: first.id });
      const draft = await read();
      draft.editStyleTemplates![0].name = "Another draft";
      await save(draft);
      expect(await first.recover()).toEqual({ status: "released" });
      const restored = await read();
      restored.editStyleTemplates![0].name = "Original";
      await save(restored);
      sqlite.prepare("UPDATE assets SET r2_key = 'replaced' WHERE id = ?").run(source);
      expect(await first.recover()).toEqual({ status: "released" });
      sqlite.prepare("UPDATE assets SET r2_key = ? WHERE id = ?").run("original/" + source, source);
      expect((await first.result()).status).toBe(204);
      expect(await first.recover()).toMatchObject({ status: "ready", jobId: first.id, asset: { id: first.id } });
    });

    it("does not mistake a replacement in progress for the interrupted request", async () => {
      const { first, start, progress } = await fixture("retry");
      expect((await first.fail()).status).toBe(204);
      const next = await start();
      expect(await progress()).toMatchObject({ status: "rendering" });
      expect(await first.recover()).toEqual({ status: "released" });
      expect(await next.recover()).toMatchObject({ status: "rendering", jobId: next.id });
    });

    it.each(["removed", "changed"])("drops the stale upload when the design is %s during storage", async kind => {
      const { read, save, first, source } = await fixture(kind);
      env.BUCKET.put.mockImplementationOnce(async () => {
        const current = await read();
        if (kind === "removed") current.editStyleTemplates = [];
        else current.editStyleTemplates![0].blueprint!.clips[0].brightness = 0.2;
        await save(current);
        return null;
      });
      expect((await first.result()).status).toBe(422);
      expect(env.BUCKET.delete).toHaveBeenCalledWith("style-previews/" + first.id + ".mp4");
      const reopened = await read();
      expect(reopened.assets.map(a => a.id)).toEqual([source]);
      expect(reopened.editStyleTemplates?.[0]?.referenceAssetId).toBeUndefined();
      if (kind === "changed") expect(reopened.editStyleTemplates![0].blueprint!.clips[0].brightness).toBe(0.2);
    });

    it("keeps a successful re-upload when the expired first save finishes late", async () => {
      const { read, start, first, source, progress } = await fixture("expired");
      let replacement = "";
      env.BUCKET.put.mockImplementationOnce(async () => {
        sqlite.prepare("UPDATE style_preview_renders SET expires_at = 0 WHERE id = ?").run(first.id);
        const next = await start();
        replacement = next.id;
        expect((await next.result()).status).toBe(204);
        return null;
      });
      expect((await first.result()).status).toBe(422);
      expect(replacement).not.toBe("");
      expect(env.BUCKET.delete).toHaveBeenCalledWith("style-previews/" + first.id + ".mp4");
      expect(env.BUCKET.delete).not.toHaveBeenCalledWith("style-previews/" + replacement + ".mp4");
      const reopened = await read();
      expect(reopened.assets.map(a => a.id).sort()).toEqual([source, replacement].sort());
      expect(reopened.editStyleTemplates![0].referenceAssetId).toBe(replacement);
      expect(await progress()).toMatchObject({ status: "ready", asset: { id: replacement } });
    });

    it("keeps the approved title and settings through an independent save and a lost commit response", async () => {
      const { read, save, first, progress } = await fixture("lost");
      const originalBatch = DB.batch;
      const batch = vi.spyOn(DB, "batch").mockImplementation(async statements => {
        const result = await originalBatch(statements);
        if (statements.some(s => s.sql.includes("INSERT INTO assets"))) throw new Error("Reply lost");
        return result;
      });
      try {
        env.BUCKET.put.mockImplementationOnce(async () => {
          const current = await read();
          current.editStyleTemplates![0].name = "Final title";
          current.brandKit.name = "Retained";
          await save(current);
          return null;
        });
        expect((await first.result()).status).toBe(204);
        expect((await first.result()).status).toBe(204);
        const reopened = await read();
        expect(reopened.brandKit.name).toBe("Retained");
        expect(reopened.editStyleTemplates![0].referenceAssetId).toBe(first.id);
        expect(await progress()).toMatchObject({ status: "ready", asset: { id: first.id, name: "Final title.mp4" } });
        expect(env.BUCKET.delete).not.toHaveBeenCalledWith("style-previews/" + first.id + ".mp4");
      } finally { batch.mockRestore(); }
    });

    it("forgets a stale generated link while preserving direct references and earlier Library versions", async () => {
      const { read, save, source, first, progress, start } = await fixture("reference");
      expect((await first.result()).status).toBe(204);
      const previous = await read();
      expect(previous.editStyleTemplates![0].referenceAssetId).toBe(first.id);
      previous.editStyleTemplates![0].blueprint!.clips[0].brightness = 0.25;
      await save(previous);
      expect((await read()).editStyleTemplates![0].referenceAssetId).toBeUndefined();
      expect(await progress()).toMatchObject({ status: "missing" });
      const second = await start();
      expect((await second.result()).status).toBe(204);
      const revised = await read();
      expect(revised.editStyleTemplates![0].referenceAssetId).toBe(second.id);
      expect(revised.assets.map(a => a.id)).toContain(first.id);
      await save(revised);
      sqlite.prepare("DELETE FROM assets WHERE id = ?").run(second.id);
      expect(await progress()).toMatchObject({ status: "missing" });
      const direct = await read();
      direct.editStyleTemplates![0].referenceAssetId = source;
      await save(direct);
      expect(await progress()).toMatchObject({ status: "ready", asset: { id: source } });
      expect((await read()).editStyleTemplates![0].referenceAssetId).toBe(source);
    });
  });

  it("acknowledges a lost save response once and rejects changed or superseded replays", async () => {
    const owner = "save-recovery@example.com";
    const initial = await request(
      "/api/workspace",
      "default",
      "GET",
      undefined,
      owner
    );
    const { workspace } = (await initial.json()) as {
      workspace: ReturnType<typeof createEmptyWorkspace>;
    };
    workspace.brandKit.name = "First save";
    const body = { workspace, writeId: "save-recovery-first-write" };
    const first = await request(
      "/api/workspace",
      "default",
      "PUT",
      body,
      owner
    );
    expect(first.status).toBe(200);
    const committed = (await first.json()) as { workspace: typeof workspace };
    // Simulate the response disappearing after the database commit.
    const replay = await request(
      "/api/workspace",
      "default",
      "PUT",
      body,
      owner
    );
    expect(replay.status).toBe(200);
    const recovered = (await replay.json()) as { workspace: typeof workspace };
    expect(recovered.workspace.revision).toBe(committed.workspace.revision);
    expect(recovered.workspace.brandKit.name).toBe("First save");
    const altered = {
      ...body,
      workspace: {
        ...workspace,
        brandKit: { ...workspace.brandKit, name: "Different payload" },
      },
    };
    expect(
      (await request("/api/workspace", "default", "PUT", altered, owner)).status
    ).toBe(409);
    const second = {
      workspace: {
        ...recovered.workspace,
        brandKit: { ...workspace.brandKit, name: "Newer save" },
      },
      writeId: "save-recovery-second-write",
    };
    expect(
      (await request("/api/workspace", "default", "PUT", second, owner)).status
    ).toBe(200);
    expect(
      (await request("/api/workspace", "default", "PUT", body, owner)).status
    ).toBe(409);
    const latest = (await (
      await request("/api/workspace", "default", "GET", undefined, owner)
    ).json()) as { workspace: typeof workspace };
    expect(latest.workspace.brandKit.name).toBe("Newer save");
  });

  it("keeps a caption switch off through a Styles save, server reload and project selection, then honors its revision", async () => {
    const owner = "style-captions@example.com";
    const read = async () => {
      const response = await request("/api/workspace", "default", "GET", undefined, owner);
      expect(response.status).toBe(200);
      return (await response.json()).workspace as WorkspaceDocument;
    };
    const persist = async (workspace: WorkspaceDocument) => {
      const response = await request("/api/workspace", "default", "PUT", { workspace }, owner);
      expect(response.status).toBe(200);
      return read();
    };
    const donor: EditProject = {
      id: "original", title: "Caption study", template: "blank", status: "editing",
      platform: "instagram", aspectRatio: "16:9", duration: 10, playhead: 0,
      createdAt: "", updatedAt: "", proposedChanges: [], qualitySignals: [], revisions: [],
      captionStyle: "classic", captionAppearance: { fontId: "roboto-bold", size: 6.1 },
      transcript: [{ id: "speech", text: "Original words", start: 0, end: 2 }],
      clips: [{ id: "video", assetId: "original-asset", track: "video", start: 0,
        duration: 10, inPoint: 0, outPoint: 10, label: "Footage", locked: false, color: "#123456" }],
    };
    const template = {
      id: "native", name: "Look", source: "edit" as const,
      profile: captureEditStyle(donor), blueprint: captureEditBlueprint(donor),
    };
    const first = await read();
    first.projects = [{ ...donor, id: "new", referenceStyleBrief: "Earlier example" }];
    first.editStyleTemplates = [template];
    const draft = structuredClone(template);
    draft.profile.captionTreatment = undefined;
    const saved = await persist(saveWorkspaceStyle(first, { kind: "editing", value: draft }, "update"));
    const selected = await persist(selectProjectEditingStyle(saved, template.id, "new"));
    const active = selected.projects[0].editStyleTemplate!;
    expect(active.profile.disabledTreatments).toEqual(["captions"]);
    expect(active.blueprint).toEqual(template.blueprint);
    expect(selected.projects[0].referenceStyleBrief).toBeUndefined();
    expect(savedStyleCaptionTreatment(active)).toBeUndefined();

    const edited = structuredClone(active);
    edited.profile.captionTreatment = { preset: "classic", appearance: {
      wrap: "phrase-v1", fontId: "notosansdevanagari-semibold", size: 5.4, position: "top",
    } };
    const changed = await persist(saveWorkspaceStyle(selected, { kind: "editing", value: edited }, "update"));
    expect(savedStyleCaptionTreatment(changed.projects[0].editStyleTemplate)).toBeUndefined();
    const reselected = await persist(selectProjectEditingStyle(changed, template.id, "new"));
    const revised = reselected.projects[0].editStyleTemplate!;
    expect(savedStyleCaptionTreatment(revised)).toMatchObject(edited.profile.captionTreatment);
    expect(revised.blueprint).toEqual(template.blueprint);
    expect(revised.profile.disabledTreatments).toBeUndefined();
  });

  it("persists multiple style examples, folders and project selection through server save/reload", async () => {
    const owner = "multiple-style-examples@example.com";
    const initial = await request(
      "/api/workspace",
      "default",
      "GET",
      undefined,
      owner
    );
    const { workspace } = (await initial.json()) as {
      workspace: ReturnType<typeof createEmptyWorkspace>;
    };
    const project: EditProject = {
      id: "style-project",
      title: "Private source title",
      template: "blank",
      status: "editing",
      platform: "instagram",
      aspectRatio: "9:16",
      duration: 10,
      playhead: 0,
      createdAt: "",
      updatedAt: "",
      transcript: [],
      proposedChanges: [],
      qualitySignals: [],
      revisions: [],
      clips: [
        {
          id: "footage",
          assetId: "owned-video",
          track: "video",
          start: 0,
          duration: 10,
          inPoint: 0,
          outPoint: 10,
          label: "Private source",
          locked: false,
          color: "#123456",
        },
      ],
    };
    const blueprint = captureEditBlueprint(project);
    const template = normalizeEditStyleTemplate({
      id: "many-examples",
      name: "Shared visual style",
      source: "edit",
      folder: "Education",
      contentType: "Interview",
      language: "Italian",
      profile: captureEditStyle(project),
      blueprint,
      examples: [
        {
          id: "reference-one",
          name: "First.mp4",
          source: "reference",
          assetId: "video-one",
        },
        {
          id: "reference-two",
          name: "Second.mp4",
          source: "reference",
          assetId: "video-two",
        },
        {
          id: "native-example",
          name: "Saved project",
          source: "edit",
          projectId: project.id,
          profile: captureEditStyle(project),
          blueprint,
        },
      ],
    })!;
    workspace.editStyleTemplates = [template];
    workspace.projects = [
      { ...project, editStyleTemplate: structuredClone(template) },
    ];
    const saved = await request(
      "/api/workspace",
      "default",
      "PUT",
      { workspace },
      owner
    );
    expect(saved.status).toBe(200);
    const loaded = (await (
      await request("/api/workspace", "default", "GET", undefined, owner)
    ).json()) as { workspace: typeof workspace };
    expect(loaded.workspace.editStyleTemplates).toEqual([template]);
    expect(loaded.workspace.projects[0].editStyleTemplate).toEqual(template);
    loaded.workspace.editStyleTemplates![0].examples!.splice(1, 1);
    expect(
      (
        await request(
          "/api/workspace",
          "default",
          "PUT",
          { workspace: loaded.workspace },
          owner
        )
      ).status
    ).toBe(200);
    const reloaded = (await (
      await request("/api/workspace", "default", "GET", undefined, owner)
    ).json()) as { workspace: typeof workspace };
    expect(
      reloaded.workspace.editStyleTemplates![0].examples!.map(
        example => example.id
      )
    ).toEqual(["reference-one", "native-example"]);
    expect(reloaded.workspace.editStyleTemplates![0].blueprint).toEqual(
      blueprint
    );
    expect(
      reloaded.workspace.projects[0].editStyleTemplate!.examples
    ).toHaveLength(3);
  });

  it("preserves the original workspace while creating isolated brands and enforcing plan limits", async () => {
    expect((await request("/api/workspace")).status).toBe(200);
    // Billing initializes from the real schema before activating a test entitlement.
    await request("/api/billing/summary");
    sqlite
      .prepare(
        "INSERT INTO billing_accounts(owner_email, plan_id, billing_cycle, status, stripe_subscription_id, current_period_end, created_at, updated_at) VALUES (?, 'pro', 'monthly', 'active', 'sub_test', ?, ?, ?)"
      )
      .run(
        "owner@example.com",
        new Date(Date.now() + 86400000 * 30).toISOString(),
        new Date().toISOString(),
        new Date().toISOString()
      );
    const prepared = vi.spyOn(DB, "prepare");
    const navigation = await request("/api/brands");
    expect(navigation.status).toBe(200);
    expect((await navigation.json()).limit).toBe(3);
    // Navigating between brands must not initialize credits, scan their usage
    // ledger, or probe the payment provider.
    expect(
      prepared.mock.calls.some(([sql]) =>
        /credit_accounts|credit_ledger|stripe_events/i.test(sql)
      )
    ).toBe(false);
    prepared.mockRestore();
    const first = await request("/api/brands", "default", "POST", {
      name: "Brand A",
    });
    expect(first.status).toBe(201);
    const { id } = (await first.json()) as { id: string };
    const brand = await request("/api/workspace", id);
    expect(brand.status).toBe(200);
    const { workspace } = (await brand.json()) as {
      workspace: ReturnType<typeof createEmptyWorkspace>;
    };
    expect(workspace.brandKit.name).toBe("Brand A");
    workspace.brandKit.voice = "Brand A voice";
    expect(
      (await request("/api/workspace", id, "PUT", { workspace })).status
    ).toBe(200);
    const primary = (await (await request("/api/workspace")).json()) as {
      workspace: ReturnType<typeof createEmptyWorkspace>;
    };
    expect(primary.workspace.brandKit.voice).toBe("");
    expect(
      (
        await request(
          "/api/workspace",
          id,
          "GET",
          undefined,
          "other@example.com"
        )
      ).status
    ).toBe(404);
    expect(
      (await request("/api/brands", "default", "POST", { name: "Brand B" }))
        .status
    ).toBe(201);
    expect(
      (
        await request("/api/brands", "default", "POST", {
          name: "Over allowance",
        })
      ).status
    ).toBe(409);
    const now = new Date().toISOString();
    sqlite
      .prepare(
        "INSERT INTO assets(id,owner_email,brand_id,name,kind,content_type,bytes,r2_key,created_at) VALUES ('asset_a',?,?, 'A.mp4','video','video/mp4',1,'a',?)"
      )
      .run("owner@example.com", id, now);
    const scoped = (await (await request("/api/workspace", id)).json()) as {
      workspace: ReturnType<typeof createEmptyWorkspace>;
    };
    expect(scoped.workspace.assets.map(a => a.id)).toEqual(["asset_a"]);
    expect(scoped.workspace.assets[0].url).toMatch(
      /^\/api\/media\/asset_a\?expires=/
    );
    expect((await request("/api/assets/asset_a")).status).toBe(404);
    const defaultAfter = (await (await request("/api/workspace")).json()) as {
      workspace: ReturnType<typeof createEmptyWorkspace>;
    };
    expect(defaultAfter.workspace.assets).toEqual([]);
  });

  it("keeps expired and unpaid accounts at one workspace without changing credit balances", async () => {
    const now = new Date().toISOString();
    for (const [owner, status, end] of [
      [
        "expired@example.com",
        "active",
        new Date(Date.now() - 86400000).toISOString(),
      ],
      [
        "unpaid@example.com",
        "inactive",
        new Date(Date.now() + 86400000).toISOString(),
      ],
    ]) {
      sqlite
        .prepare(
          "INSERT INTO billing_accounts(owner_email,plan_id,billing_cycle,status,current_period_end,created_at,updated_at) VALUES (?,'studio','monthly',?,?,?,?)"
        )
        .run(owner, status, end, now, now);
      const result = await request(
        "/api/brands",
        "default",
        "GET",
        undefined,
        owner
      );
      expect(result.status).toBe(200);
      expect((await result.json()).limit).toBe(1);
      expect(
        sqlite
          .prepare(
            "SELECT COUNT(*) AS count FROM credit_accounts WHERE owner_email=?"
          )
          .get(owner)?.count
      ).toBe(0);
    }
  });
});
