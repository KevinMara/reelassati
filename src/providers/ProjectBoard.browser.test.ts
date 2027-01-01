import { existsSync } from "node:fs";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH, process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));

describe.skipIf(!chrome)("cross-tab project list", { timeout: 20000 }, () => {
  let browser: Browser, page: Page, bundle: string;
  beforeAll(async () => {
    const stubs: Record<string, string> = {
      "@/hooks/useAuth": "export const useAuth = () => ({loading:false, user:window.user})",
      "@/lib/workspace-scope": "export const selectedBrand = () => window.brand",
      "@/lib/i18n/ui": 'export const useUiText = () => k => k, getUiLocale = () => "en", translateUi = k => k',
      "@/lib/platform-api": `
        export class PlatformApiError extends Error {}
        export const captureUploadRequestScope = async () => ({ ownerId: window.user.id, ownerEmail: "a@example.invalid", brandId: window.brand });
        export const verifyUploadRequestScope = async scope => {
          if (scope.ownerId !== window.user.id || scope.brandId !== window.brand) throw Error("changed");
        };
        export const platformApi = {
          myAiCosts: async () => {
            window.reportReads++;
            return {format:"reel-operator-costs-v1", calls:[], receipts:[]};
          },
          workspace: () => new Promise((resolve, reject) => window.reads.push({resolve, reject})),
          saveWorkspace: () => new Promise((resolve, reject) => { window.save = {resolve, reject} })
        };`,
      "@/lib/workspace-load": 'export const loadInitialWorkspace = async () => window.result(1), STORED_WORKSPACE_UNREADABLE = "x"',
      "./ClippingDialog": "export const ClippingDialog = () => null",
      "./TimelinePreview": "export const TimelinePreview = () => null",
      "@/components/ui/compact-select": "export const CompactSelect = () => null",
    };
    const result = await build({
      tsconfig: "tsconfig.app.json", bundle: true, write: false, jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [{ name: "local-projects", setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path }) => path in stubs ? { path, namespace: "stub" } : undefined);
        builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({ contents: stubs[path] }));
      }}],
      stdin: { loader: "jsx", resolveDir: process.cwd(), contents: `
        import { createRoot } from "react-dom/client";
        import { flushSync } from "react-dom";
        import { MemoryRouter } from "react-router-dom";
        import { WorkspaceProvider, useWorkspace, WORKSPACE_SAVES_CHANNEL } from "@/providers/workspace";
        import { ProjectBrowser } from "@/components/studio/ProjectBrowser";
        import { OwnerCostExport } from "@/components/studio/OwnerCostExport";
        const root = createRoot(document.querySelector("main"));
        const peer = new BroadcastChannel(WORKSPACE_SAVES_CHANNEL);
        if (!crypto.randomUUID) crypto.randomUUID = () => "test-id";
        function View({board, busy}) {
          window.api = useWorkspace();
          if (board === "costs") return <OwnerCostExport />;
          return board ? <ProjectBrowser busy={busy} /> : null;
        }
        Object.assign(window, {
          user: {id:"a"}, brand: "first", reads: [],
          result: (revision, email = "a@example.invalid") => ({ capabilities:{}, workspace:{
            revision, profile:{ email }, assets:[], projects:[{ id:"p", title:"P"+revision,
              clips:[], duration:10, updatedAt:"2026-01-01" }] } }),
          show: (board=true,busy=false) => flushSync(() => root.render(
            <MemoryRouter><WorkspaceProvider><View board={board} busy={busy} /></WorkspaceProvider></MemoryRouter>
          )),
          // A later peer on the same event loop confirms delivery before checking the UI.
          hint: (data=null) => new Promise(resolve => {
            const witness = new BroadcastChannel(WORKSPACE_SAVES_CHANNEL);
            witness.onmessage = () => { witness.close(); resolve() };
            peer.postMessage(data);
          }),
          reply: (...args) => window.reads.at(-1).resolve(window.result(...args)),
          online: () => dispatchEvent(new Event("online")),
          edit: () => { void window.api.updateWorkspace(w => ({...w,projects:[]})).catch(() => {}) }
        });
        window.show(false);` },
    });
    bundle = result.outputFiles[0].text;
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, pipe: true, timeout: 50000,
      args: ["--disable-gpu", "--disable-background-networking", "--disable-sync", "--host-resolver-rules=MAP * ~NOTFOUND",
        ...(process.platform === "linux" && process.getuid?.() === 0 ? ["--no-sandbox"] : [])] });
  }, 60000);
  beforeEach(async () => {
    page = await browser.newPage();
    await page.setOfflineMode(true);
    await page.setContent("<main></main>");
    await page.addScriptTag({ content: bundle });
    await page.waitForFunction("window.api && !window.api.loading", { timeout: 4000 });
  });
  afterEach(async () => { await page?.close(); });
  afterAll(async () => { await browser?.close(); }, 60000);

  const run = (action: string) => page.evaluate(`(async () => {
    ${action};
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return [reads.length, api.getWorkspaceSnapshot().revision, document.querySelector("article h3")?.textContent ?? null];
  })()`);

  it("keeps a second download behind the original identity even before an auth redraw", async () => {
    await run(`
      window.reportReads = 0;
      window.downloads = [];
      HTMLAnchorElement.prototype.click = function() { window.downloads.push(this.download); };
      show("costs");
      document.querySelector("main button").click();
    `);
    await page.waitForFunction('document.querySelectorAll("main button").length === 2');
    expect(await page.evaluate('document.querySelector("a[download]")')).toBeNull();
    await run('document.querySelectorAll("main button")[1].click()');
    await page.waitForFunction('window.downloads.length === 2');
    await run('window.user = {id:"new"}; document.querySelectorAll("main button")[1].click()');
    await page.waitForSelector('main [role="alert"]');
    expect(await page.evaluate('[reportReads,downloads.length,downloads[0]===downloads[1],document.querySelectorAll("main button").length]'))
      .toEqual([1, 2, true, 1]);
  });

  it("keeps delayed saves and adoptions with their original brand after a fresh load", async () => {
    await run('window.previous = api; window.brand = "second"; await api.refresh()');
    await run(`
      window.ran = false;
      window.refused = false;
      void previous.updateWorkspace(w => { window.ran = true; return w; })
        .catch(() => { window.refused = true; });
      previous.adoptWorkspace(result(9).workspace);
    `);
    expect(await page.evaluate("[ran, refused, !!window.save, api.getWorkspaceSnapshot().revision]"))
      .toEqual([false, true, false, 1]);
    await run("edit()");
    expect(await run("save.resolve(result(2))")).toEqual([0, 2, null]);
  });

  it("only consumes real save signals on return and stops after a clean read", async () => {
    expect(await run("await hint({revision:99}); show(); online()")).toEqual([0, 1, "P1"]);
    expect(await run("show(false); await hint(); await hint()")).toEqual([0, 1, null]);
    expect(await run("show()")).toEqual([1, 1, "P1"]);
    expect(await run("reply(2)")).toEqual([1, 2, "P2"]);
    expect(await run("show(false); show(); await hint({revision:99}); online()")).toEqual([1, 2, "P2"]);
  });

  it("keeps a missed read through unmount, stale replies and a network failure", async () => {
    expect(await run("show(); await hint()")).toEqual([1, 1, "P1"]);
    expect(await run("show(false); reply(8)")).toEqual([1, 1, null]);
    expect(await run("show(); show(true, true)")).toEqual([1, 1, "P1"]);
    expect(await run("show()")).toEqual([2, 1, "P1"]);
    expect(await run("reply(0)")).toEqual([2, 1, "P1"]);
    expect(await run("online()")).toEqual([3, 1, "P1"]);
    expect(await run("reads.at(-1).reject(new TypeError())")).toEqual([3, 1, "P1"]);
    expect(await run("online()")).toEqual([4, 1, "P1"]);
    expect(await run("reply(2)")).toEqual([4, 2, "P2"]);
  });
  it("rechecks a burst during an accepted read once, including equal revisions", async () => {
    expect(await run("show(); await hint(); await hint(); await hint()")).toEqual([1, 1, "P1"]);
    expect(await run("reply(2)")).toEqual([2, 2, "P2"]);
    expect(await run("reply(2)")).toEqual([2, 2, "P2"]);
    expect(await run("online()")).toEqual([2, 2, "P2"]);
  });

  it("does not replace optimistic edits or echo the local save", async () => {
    await run("show(); await hint()");
    expect(await run("edit()")).toEqual([1, 1, null]);
    expect(await run("reply(7); await hint(); online()")).toEqual([1, 1, null]);
    expect(await run("save.resolve(result(2))")).toEqual([2, 2, "P2"]);
    expect(await run("reply(3)")).toEqual([2, 3, "P3"]);
    await run("edit()");
    expect(await run("save.resolve(result(4))")).toEqual([2, 4, "P4"]);
  });

  it("keeps an uncertain local save on screen", async () => {
    await run("show(); edit()");
    await run("save.reject(new TypeError())");
    expect(await run("await hint(); online()")).toEqual([0, 1, null]);
    expect(await page.evaluate("api.canRetrySave")).toBe(true);
  });

  it("uses the current scope for visibility refreshes and renews only due links at equal revision", async () => {
    await run(`
      window.media = seconds => ({ id:"a", url:"/api/media/a?token=x&expires="+seconds });
      window.now = Math.floor(Date.now()/1000);
      const old = result(1).workspace;
      old.assets = [media(now+3600)];
      api.adoptWorkspace(old);
      show()
    `);
    // Existing renewal timer is still far away. The next valid read can renew the link.
    expect(await run("Date.now = () => (now+3590)*1000; await hint()")).toEqual([1, 1, "P1"]);
    expect(await run(`
      const fresh = result(1);
      fresh.workspace.assets = [media(now+7200)];
      fresh.workspace.projects = [];
      reads[0].resolve(fresh)
    `)).toEqual([1, 1, "P1"]);
    expect(await page.evaluate("api.getWorkspaceSnapshot().assets[0].url === media(now+7200).url")).toBe(true);
    expect(await run("online()")).toEqual([1, 1, "P1"]);
    expect(await run('document.dispatchEvent(new Event("visibilitychange"))')).toEqual([2, 1, "P1"]);
  });

  it("lets a successful Library read satisfy a pending hint without a second fetch", async () => {
    await run('await hint(); window.imported = api.refreshProjectList(new AbortController().signal, "library-import")');
    expect(await run(`
      const incoming = result(1);
      incoming.workspace.projects[0].title = "Imported";
      reads[0].resolve(incoming);
      await imported;
      show()
    `)).toEqual([1, 1, "Imported"]);
  });

  it("rejects foreign results and clears pending signals across sign-out", async () => {
    await run("show(); await hint()");
    expect(await run('reply(4,"other@example.invalid")')).toEqual([1, 1, "P1"]);
    await run("online()");
    expect(await run('window.brand="second"; reply(5)')).toEqual([2, 1, "P1"]);
    await run("show(false); window.user=null; show(false)");
    await run('window.user={id:"b"}; show(false)');
    expect(await run("show(); online()")).toEqual([2, 1, "P1"]);
  });
});
