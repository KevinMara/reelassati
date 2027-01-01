import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, type Asset, type WorkspaceDocument } from "@contracts/workspace";
import { WorkspaceProvider, useWorkspace } from "./workspace";
import type { EditProject } from "@contracts/workspace";
import { PlatformApiError } from "@/lib/platform-api";
import { checkLibrarySource, libraryExportSource, registerLibraryExport } from "@/lib/register-library-export";

const service = vi.hoisted(() => ({
  scope: vi.fn(), read: vi.fn(), save: vi.fn(), brand: "studio",
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ loading: false, user: null, logout: vi.fn() }),
}));
vi.mock("@/lib/i18n/ui", async original => ({
  ...(await original<typeof import("@/lib/i18n/ui")>()),
  useUiText: () => (value: string) => value,
  translateUi: (value: string) => value,
}));
vi.mock("@/lib/workspace-scope", async original => ({
  ...(await original<typeof import("@/lib/workspace-scope")>()),
  selectedBrand: () => service.brand,
}));
vi.mock("@/lib/platform-api", async original => ({
  ...(await original<typeof import("@/lib/platform-api")>()),
  captureUploadRequestScope: service.scope,
  platformApi: { workspace: service.read, saveWorkspace: service.save },
}));

const owner = "library@example.test";
const source = { id: "original", name: "Original.mp4", url: "/original" } as Asset;
const ready = { id: "render", name: "Ready.mp4", url: "/ready" } as Asset;
const stored = (revision = 5, assets = [source], email = owner): WorkspaceDocument =>
  ({ ...createEmptyWorkspace(email), revision, assets });
const answer = (workspace: WorkspaceDocument) => ({ workspace, capabilities: {} });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function open() {
  let api!: ReturnType<typeof useWorkspace>;
  function Probe() { api = useWorkspace(); return null; }
  renderToStaticMarkup(
    <MemoryRouter><WorkspaceProvider><Probe /></WorkspaceProvider></MemoryRouter>
  );
  api.adoptWorkspace(stored());
  return api;
}

describe("Library freshness without writing from the viewing tab", () => {
  beforeEach(() => {
    service.brand = "studio";
    service.scope.mockReset().mockResolvedValue({ ownerEmail: owner, brandId: service.brand, ownerId: "owner" });
    service.read.mockReset();
    service.save.mockReset();
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    vi.stubGlobal("window", new EventTarget());
  });
  afterEach(() => vi.unstubAllGlobals());

  it("pauses paid requests on a workspace conflict and rechecks the identity after refresh", async () => {
    const api = open();
    const scope = { ownerId: "owner", ownerEmail: owner, brandId: service.brand };
    service.read.mockResolvedValue(answer(stored()));
    expect(await api.refresh()).toBe(true);
    expect(api.canSubmitForWorkspace(scope)).toBe(true);
    expect(api.canSubmitForWorkspace({ ...scope, ownerId: "other" })).toBe(false);
    expect(api.canSubmitForWorkspace({ ...scope, ownerEmail: "other@example.test" })).toBe(false);
    service.brand = "changed";
    expect(api.canSubmitForWorkspace(scope)).toBe(false);
    expect(api.canSubmitForWorkspace({ ...scope, brandId: service.brand })).toBe(false);
    service.brand = scope.brandId;
    service.save.mockRejectedValueOnce(new PlatformApiError("newer", 409));
    await expect(api.updateWorkspace(w => w)).rejects.toThrow("newer");
    expect(api.canSubmitForWorkspace(scope)).toBe(false);
    const refresh = api.refresh();
    expect(api.canSubmitForWorkspace(scope)).toBe(false);
    expect(await refresh).toBe(true);
    expect(api.canSubmitForWorkspace(scope)).toBe(true);
  });

  it("binds paid work to the loaded owner and brand across authentication", async () => {
    const api = open();
    const scope = { ownerId: "owner", ownerEmail: owner, brandId: service.brand };
    service.read.mockResolvedValue(answer(stored()));
    expect(await api.refresh()).toBe(true);
    await expect(api.captureForWorkspace()).resolves.toEqual(scope);
    for (const other of [{ ownerId: "new" }, { ownerEmail: "other@example.test" }]) {
      service.scope.mockResolvedValueOnce({ ...scope, ...other });
      await expect(api.captureForWorkspace()).rejects.toMatchObject({ status: 409 });
    }
    service.scope.mockImplementationOnce(async () => {
      service.brand = "changed";
      return { ...scope, brandId: service.brand };
    });
    await expect(api.captureForWorkspace()).rejects.toThrow("intended workspace");
    expect(service.save).not.toHaveBeenCalled();
    service.brand = scope.brandId;
    service.save.mockRejectedValueOnce(new PlatformApiError("newer", 409));
    await expect(api.updateWorkspace(w => w)).rejects.toThrow("newer");
    await expect(api.captureForWorkspace()).rejects.toThrow("prevent an overwrite");
    expect(await api.refresh()).toBe(true);
    await expect(api.captureForWorkspace()).resolves.toEqual(scope);
  });

  it("does not submit even an unchanged document to a newly selected brand at the same revision", async () => {
    const api = open();
    const previous = api.getWorkspaceSnapshot();
    service.brand = "other";
    service.scope.mockResolvedValue({ ownerEmail: owner, brandId: service.brand, ownerId: "owner" });
    service.read.mockResolvedValue(answer(stored(5, [ready])));
    const late = vi.fn((document: WorkspaceDocument) => document);
    await expect(api.updateWorkspace(late)).rejects.toThrow("brand changed");
    await api.retrySave();
    await api.refreshProjectList(new AbortController().signal, "library-import");
    api.adoptWorkspace(stored(5, [ready]));
    expect(api.getWorkspaceSnapshot()).toBe(previous);
    expect(late).not.toHaveBeenCalled();
    expect(service.read).not.toHaveBeenCalled();
    expect(service.save).not.toHaveBeenCalled();

    expect(await api.refresh()).toBe(true);
    service.save.mockResolvedValue(answer(stored(6, [ready])));
    await api.updateWorkspace(w => w);
    expect(service.save).toHaveBeenCalledTimes(1);
    expect(service.save.mock.calls[0][0].assets).toEqual([ready]);
    expect(service.save.mock.calls[0][1].brandId).toBe("other");
  });

  it("retains the authenticated owner even when a later session has the same email", async () => {
    const api = open();
    service.read.mockResolvedValue(answer(stored()));
    expect(await api.refresh()).toBe(true);
    service.scope.mockResolvedValue({ ownerEmail: owner, brandId: service.brand, ownerId: "different" });
    await api.refreshProjectList(new AbortController().signal, "library-import");
    await expect(api.updateWorkspace(w => w)).rejects.toThrow("brand changed");
    expect(service.read).toHaveBeenCalledTimes(1);
    expect(service.save).not.toHaveBeenCalled();
  });

  it("blocks a queued callback and its retry if the brand changes during authentication", async () => {
    const api = open();
    let done!: () => void;
    service.scope.mockReturnValueOnce(new Promise(resolve => {
      done = () => resolve({ ownerEmail: owner, brandId: service.brand, ownerId: "owner" });
    }));
    const first = api.updateWorkspace(w => w);
    const second = api.updateWorkspace(w => w);
    service.brand = "other";
    done();
    await Promise.all([first,second].map(task => expect(task).rejects.toThrow("workspace changed")));
    await api.retrySave();
    expect(service.save).not.toHaveBeenCalled();
  });

  function fixture() {
    const api = open();
    const p = {
      id: "p", title: "Ending", duration: 10, clips: [{ id: "take", assetId: source.id }],
      transcript: [], proposedChanges: [], revisions: [], status: "editing",
    } as unknown as EditProject;
    const sourceFile = { ...source, status: "ready" as const, size: 1254, kind: "video" as const };
    const initial = { ...stored(5, [sourceFile]), projects: [p] };
    const storedFile: Asset = {
      ...ready, id:"delivered", kind:"video", contentType:"video/mp4", size:10564,
      status:"ready", createdAt:"2026-10-12T12:56:00Z",
    };
    const asset = {
      ...storedFile, projectId: p.id, timelineExport: true as const, duration: 10, width: 720, height: 1280,
    };
    api.adoptWorkspace(initial);
    const stop = new AbortController();
    const input = {
      ...api, source: libraryExportSource(p,initial.assets), scope:{ownerEmail:owner,brandId:"studio"},
      signal: stop.signal, assertTarget:vi.fn(),
    };
    const remote = {
      ...initial, revision: 6, assets:[{...storedFile,name:"New name",favorite:true},sourceFile],
      profile: { ...initial.profile, workspaceName:"Later title" },
    };
    const ack = async (w:WorkspaceDocument) => answer({...w,revision:w.revision+1});
    const conflict = new PlatformApiError("newer",409);
    return {api,p,initial,asset,remote,input,ack,conflict,stop};
  }

  it("registers exactly the uploaded movie over a second-tab edit without rolling it back", async () => {
    const {api,initial,asset,remote,input,ack,conflict} = fixture();
    service.read.mockResolvedValueOnce(answer(initial)).mockResolvedValueOnce(answer(remote));
    service.save.mockRejectedValueOnce(conflict).mockImplementationOnce(ack);
    await checkLibrarySource(input);
    const saved = await registerLibraryExport(input,asset);
    expect(saved).toMatchObject({ ...asset,name:"New name",favorite:true });
    expect(service.read).toHaveBeenCalledTimes(2);
    expect(service.save.mock.calls.map(c=>c[0].revision)).toEqual([5,6]);
    const w=api.getWorkspaceSnapshot();
    expect(w.revision).toBe(7);
    expect(w.profile.workspaceName).toBe("Later title");
    expect(w.projects[0].status).toBe("review");
    expect(w.assets.map(a=>a.id)).toEqual([asset.id,source.id]);
    expect(service.save.mock.calls[0][2]).not.toBe(service.save.mock.calls[1][2]);
  });

  it("never marks the remotely revised timeline reviewed for an older file", async () => {
    const {api,asset,remote,input,ack,conflict}=fixture();
    remote.projects[0]={...remote.projects[0],duration:11};
    service.save.mockRejectedValueOnce(conflict).mockImplementationOnce(ack);
    service.read.mockResolvedValueOnce(answer(remote));
    await registerLibraryExport(input,asset);
    expect(api.getWorkspaceSnapshot().projects[0]).toMatchObject({duration:11,status:"editing"});
  });
  it.each(["footage","provenance","removed project","other account","failed read","offline","cancel"])(
    "stops before uploading against changed inputs (%s)",async mode=>{
      const {remote,input,stop}=fixture();
      if(mode==="footage")remote.assets[1]={...remote.assets[1],size:123};
      if(mode==="provenance")remote.assets[1]={...remote.assets[1],provenance:{recordId:"changed"} as Asset["provenance"]};
      if(mode==="removed project")remote.projects=[];
      if(mode==="other account")remote.profile.email="elsewhere@example.test";
      if(mode==="failed read")remote.revision=2;
      if(mode==="cancel")stop.abort();
      if(mode==="offline")service.read.mockRejectedValueOnce(new TypeError("fetch"));
      else service.read.mockResolvedValueOnce(answer(remote));
      await expect(checkLibrarySource(input)).rejects.toThrow();
      expect(service.save).not.toHaveBeenCalled();
    });
  it.each(["removed","changed file","wrong project","different owner","busy","conflict"])(
    "cannot silently restore or overwrite an object after a conflict (%s)", async mode=>{
      const {api,remote,asset,input,conflict,ack}=fixture();
      if(mode==="removed")remote.assets=remote.assets.slice(1);
      if(mode==="changed file")remote.assets[0]={...remote.assets[0],size:345};
      if(mode==="wrong project")remote.assets[0]={...remote.assets[0],projectId:"unrelated"};
      if(mode==="different owner")remote.profile.email="elsewhere@example.test";
      if(mode==="busy")service.read.mockRejectedValueOnce(new Error("offline"));
      else service.read.mockResolvedValueOnce(answer(remote));
      service.save.mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict);
      await expect(registerLibraryExport(input,asset)).rejects.toThrow();
      expect(service.save).toHaveBeenCalledTimes(mode==="conflict"?2:1);
      expect(api.getWorkspaceSnapshot().assets.some(a=>a.timelineExport)).toBe(false);
      if(mode==="conflict"){
        service.save.mockReset().mockImplementationOnce(ack);
        service.read.mockResolvedValueOnce(answer(remote));
        const latest=await registerLibraryExport(input,asset,true);
        expect(latest.timelineExport).toBe(true);
        expect(service.save).toHaveBeenCalledTimes(1);
      }
    });
  it("keeps the existing conflict path when a local edit raced the export",async()=>{
    const {api,asset,input,conflict}=fixture();
    let fail!:(cause:unknown)=>void;
    service.save.mockReturnValueOnce(new Promise((_,reject)=>{fail=reject})).mockRejectedValueOnce(conflict);
    const result=expect(registerLibraryExport(input,asset)).rejects.toThrow("newer");
    await settle();
    const writing=expect(api.updateWorkspace(w=>({...w,projects:[{...w.projects[0],title:"My work"}]}))).rejects.toThrow();
    fail(conflict);
    await Promise.all([result,writing]);
    expect(service.read).not.toHaveBeenCalled();
    expect(api.getWorkspaceSnapshot().projects[0].title).toBe("My work");
    await expect(api.updateWorkspace(w=>w)).rejects.toThrow(/overwrite/);
  });
  it("replays the original write ID after a lost response and never replays the upload",async()=>{
    const {asset,input,ack}=fixture();
    service.save.mockRejectedValueOnce(new TypeError("offline")).mockImplementation(ack);
    await expect(registerLibraryExport(input,asset)).rejects.toThrow("offline");
    const saved=await registerLibraryExport(input,asset);
    expect(saved.timelineExport).toBe(true);
    expect(service.read).not.toHaveBeenCalled();
    expect(service.save).toHaveBeenCalledTimes(2);
    expect(service.save.mock.calls[0][2]).toBe(service.save.mock.calls[1][2]);
  });

  it("finds detached media on entry at the same revision, keeping the board and explicit reads distinct", async () => {
    const api = open();
    const expected = stored(5, [source, ready]);
    service.read.mockResolvedValue(answer(expected));
    const leaveBoard = api.watchProjectList();
    expect(service.read).not.toHaveBeenCalled();
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(api.getWorkspaceSnapshot().assets).toEqual([source]);
    leaveBoard();
    const leaveLibrary = api.watchProjectList("library-view");
    await settle();
    expect(api.getWorkspaceSnapshot().assets).toEqual([source, ready]);
    leaveLibrary();
    const signal = new AbortController().signal;
    expect(await api.refreshProjectList(signal, "analyzer-project")).toBe(expected);
    expect(await api.refreshProjectList(signal, "library-import")).toBe(expected);
    expect(service.read).toHaveBeenCalledTimes(4);
    expect(service.save).not.toHaveBeenCalled();
  });

  it("coalesces visible returns during a slow read, waits for reconnect after an error and stops on navigation", async () => {
    const api = open();
    let finish!: (value: ReturnType<typeof answer>) => void;
    service.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(answer(stored(6, [source, ready])));
    const stop = api.watchProjectList("library-view");
    await settle();
    for (let i = 0; i < 5; i++) document.dispatchEvent(new Event("visibilitychange"));
    expect(service.read).toHaveBeenCalledTimes(1);
    finish(answer(stored()));
    await settle();
    expect(service.read).toHaveBeenCalledTimes(2);
    expect(api.getWorkspaceSnapshot().assets).toEqual([source]);
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(api.getWorkspaceSnapshot().assets).toEqual([source, ready]);
    stop();
    document.dispatchEvent(new Event("visibilitychange"));
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(service.read).toHaveBeenCalledTimes(3);
    expect(service.save).not.toHaveBeenCalled();
  });

  it.each(["leave", "brand", "owner", "older", "adopt"])(
    "ignores a late result after %s",
    async mode => {
      const api = open();
      let finish!: (value: ReturnType<typeof answer>) => void;
      service.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
      const stop = api.watchProjectList("library-view");
      await settle();
      if (mode === "leave") stop();
      if (mode === "brand") service.brand = "other";
      if (mode === "adopt") api.adoptWorkspace(stored(7));
      finish(answer(stored(mode === "older" ? 4 : 9, [source, ready], mode === "owner" ? "other@example.test" : owner)));
      await settle();
      expect(api.getWorkspaceSnapshot().assets).toEqual([source]);
      expect(api.getWorkspaceSnapshot().revision).toBe(mode === "adopt" ? 7 : 5);
      stop();
    }
  );

  it("does not overwrite pending changes, including after a lost acknowledgement", async () => {
    const api = open();
    let finish!: (value: ReturnType<typeof answer>) => void;
    service.read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const stop = api.watchProjectList("library-view");
    await settle();
    const edited = { ...source, name: "My local rename" };
    let fail!: (cause: unknown) => void;
    service.save.mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }));
    const saving = expect(api.updateWorkspace(w => ({ ...w, assets: [edited] }))).rejects.toThrow("offline");
    finish(answer(stored(6, [source, ready])));
    await settle();
    expect(api.getWorkspaceSnapshot().assets).toEqual([edited]);
    document.dispatchEvent(new Event("visibilitychange"));
    await settle();
    fail(new TypeError("offline"));
    await saving;
    window.dispatchEvent(new Event("online"));
    await settle();
    expect(api.getWorkspaceSnapshot().assets).toEqual([edited]);
    expect(service.read).toHaveBeenCalledTimes(1);
    expect(service.save).toHaveBeenCalledTimes(1);
    stop();
  });
});
