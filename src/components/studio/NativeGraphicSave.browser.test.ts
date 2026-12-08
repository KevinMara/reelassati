import { existsSync } from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { beforeAll, beforeEach, afterAll, afterEach, describe, expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH, process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((candidate): candidate is string => !!candidate && existsSync(candidate));

describe.skipIf(!chrome)("delayed native graphic saves in a mounted inspector", { timeout: 20000 }, () => {
  let browser: Browser, page: Page, bundle: string;
  beforeAll(async () => {
    // Let the test settle frames in either order, even after a worker was closed.
    const substitutes: Record<string, string> = {
      "@/lib/native-graphic-renderer": `export class NativeGraphicRenderer {
        closed = false;
        render() { return new Promise(resolve => window.inspector.jobs.push({
          finish: resolve, closed: () => this.closed
        })); }
        close() { this.closed = true; }
      }`,
      "./MotionGraphicLayer": "export const MotionGraphicLayer = () => null;",
      "@/providers/workspace": "export const useWorkspace = () => ({workspace:{assets:[]}});",
      "@/lib/i18n/ui": `export const useUiText = () => key => key;
        export const getUiLocale = () => "en"; export const translateUi = key => key;`,
    };
    const result = await build({
      entryPoints: [path.resolve("scripts/tests/fixtures/native-title-inspector.jsx")],
      tsconfig: "tsconfig.app.json", bundle: true, write: false, jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [{ name: "delayed-native-render", setup(builder) {
        builder.onResolve({ filter: /.*/ }, ({ path: name }) => name in substitutes
          ? { path: name, namespace: "fixture" } : undefined);
        builder.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path: name }) =>
          ({ contents: substitutes[name] }));
      }}],
    });
    bundle = result.outputFiles[0].text;
    browser = await puppeteer.launch({ executablePath: chrome, headless: true,
      args: ["--disable-background-networking", "--disable-sync",
        ...(process.platform === "linux" && process.getuid?.() === 0 ? ["--no-sandbox"] : [])] });
  }, 30000);
  beforeEach(async () => {
    page = await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({ content: bundle });
  });
  afterEach(async () => { await page?.close(); });
  afterAll(async () => { await browser?.close(); }, 60000);

  const open = async (id: "sam" | "lee") => {
    await page.evaluate(`window.inspector.open("${id}")`);
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"));
      buttons.find(button => button.textContent === "Graphic")!.click();
    });
  };
  const badgeSelector = 'aria/Badge[role="textbox"]';
  const enterBadge = async (text: string) => {
    const badge = await page.waitForSelector(badgeSelector, { timeout: 2000 });
    if (!badge) throw new Error("Missing native Badge text field");
    await badge.evaluate(el => (el as HTMLTextAreaElement).select());
    await page.keyboard.press("Backspace");
    await badge.type(text);
  };
  const save = () => page.click('button[type="submit"]');
  const finish = (index: number) => page.evaluate(`window.inspector.jobs[${index}].finish()`);
  const writes = () => page.evaluate("window.inspector.writes");

  it("saves ED to the original clip after selecting an identical sibling and saving QA there", async () => {
    await open("sam"); await enterBadge("ED"); await save();
    await open("lee");
    expect(await page.$eval(badgeSelector, el => (el as HTMLTextAreaElement).value)).toBe("");
    await enterBadge("QA"); await save();
    await finish(1); await finish(0);
    expect(await writes()).toEqual([["lee","QA"], ["sam","ED"]]);
    await open("sam");
    expect(await page.$eval(badgeSelector, el => (el as HTMLTextAreaElement).value)).toBe("ED");
  });

  it.each([[0, 1], [1, 0]])("retains the newer Save when render %i settles before %i", async (a, b) => {
    await open("sam"); await enterBadge("ED"); await save();
    await open("lee"); await open("sam"); await enterBadge("QA"); await save();
    expect(await page.evaluate("window.inspector.jobs[0].closed()")).toBe(true);
    await finish(a); await finish(b);
    expect(await writes()).toEqual([["sam","QA"]]);
  });

  it.each(["lock", "delete", "edit"])("preserves an intervening %s on the original title", async change => {
    await open("sam"); await enterBadge("ED"); await save(); await open("lee");
    const changes = {
      lock: "s.clips.sam = {...s.clips.sam,locked:true}",
      delete: "delete s.clips.sam",
      edit: "s.clips.sam = {...s.clips.sam,graphic:{...s.clips.sam.graphic,text:'New name'}}",
    };
    await page.evaluate(`{ const s = window.inspector; ${changes[change as keyof typeof changes]} }`);
    await finish(0);
    expect(await writes()).toEqual([]);
    expect(await page.evaluate("window.inspector.conflicts")).toHaveLength(1);
    expect(await page.evaluate("window.inspector.clips.lee.graphic.secondaryText")).toBe("");
  });

  it("abandons a closed new preset and still inserts a preset kept open", async () => {
    await page.evaluate("window.inspector.preset()"); await save();
    await page.evaluate("window.inspector.close()");
    expect(await page.evaluate("window.inspector.jobs[0].closed()")).toBe(true);
    await finish(0);
    expect(await writes()).toEqual([]);
    await page.evaluate("window.inspector.preset()"); await save(); await finish(1);
    expect(await writes()).toEqual([["added","Sam Noor"]]);
  });
});
