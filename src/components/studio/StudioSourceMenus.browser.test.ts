import { existsSync } from "node:fs";
import { build } from "esbuild";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path): path is string => !!path && existsSync(path));

describe.skipIf(!chrome)("Studio source menus", () => {
  let browser: Browser, page: Page;
  const errors: string[] = [];
  beforeAll(async () => {
    const stubs = {
      "@/lib/i18n/ui":
        'export const useUiText = () => s => s, getUiLocale = () => "en", translateUi = s => s;',
      "@/providers/workspace":
        "export const useWorkspace = () => ({workspace:window.ws, capabilities:{}, getWorkspaceSnapshot:()=>window.ws});",
      "@/lib/workspace-scope": 'export const selectedBrand = () => "test";',
      "@/lib/media-metadata":
        "export const resolveVideoMetadata = () => new Promise(()=>{});",
      "./ReferenceStylePanel": "export const ReferenceStylePanel = () => null;",
      "./EditStyleTemplates": "export const EditStyleTemplates = () => null;",
    };
    const built = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: "tsx",
        contents: `
          import {createRoot} from "react-dom/client";
          import {MemoryRouter} from "react-router-dom";
          import {ClippingDialog} from "./src/components/studio/ClippingDialog";
          import {AutonomousEditor} from "./src/components/studio/AutonomousEditor";
          const clip={id:"source",track:"video",assetId:"video",inPoint:0,outPoint:4,start:0,duration:4};
          const project={id:"current",duration:4,aspectRatio:"9:16",clips:[clip],transcript:[],proposedChanges:[]};
          const other={...project,id:"other",title:"Earlier captions",transcript:[{id:"a",text:"A familiar line",start:0,end:1}]};
          const item={id:"video",name:"Original.mp4",duration:4,kind:"video",status:"ready",url:"blob:sample"};
          window.ws={profile:{email:"fixture@example.invalid"},assets:[item],projects:[project,other]};
          const root=createRoot(document.querySelector("main"));
          window.openMenu=which=>root.render(<MemoryRouter>{which==="Specs"?
            <AutonomousEditor project={project} open onOpenChange={()=>{}} onBusyChange={()=>{}} activityHost={null}/>:
            <ClippingDialog disabled={false} onOpenShort={()=>{}}/>}</MemoryRouter>);
        `,
      },
      tsconfig: "tsconfig.app.json",
      bundle: true,
      write: false,
      jsx: "automatic",
      define: {
        "process.env.NODE_ENV": JSON.stringify("production"),
        "import.meta.env": "{}",
      },
      plugins: [
        {
          name: "isolated-source-menu",
          setup(builder) {
            builder.onResolve({ filter: /^(?:@\/|\.\/)/ }, ({ path }) =>
              Object.hasOwn(stubs, path)
                ? { path, namespace: "stub" }
                : undefined
            );
            builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
              contents: stubs[path as keyof typeof stubs],
            }));
          },
        },
      ],
    });
    browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      timeout: 60000,
      args: [
        "--disable-background-networking",
        "--disable-sync",
        ...(process.platform === "linux" && process.getuid?.() === 0
          ? ["--no-sandbox"]
          : []),
      ],
    });
    page = await browser.newPage();
    page.on("pageerror", error => errors.push(String(error)));
    await page.setOfflineMode(true);
    await page.setContent("<main></main>");
    await page.addScriptTag({ content: built.outputFiles[0].text });
  }, 90000);
  afterAll(async () => {
    await browser?.close();
  }, 60000);

  it.each([
    ["Create shorts", "Source video", "Choose a video", "Original.mp4"],
    [
      "Specs",
      "Captions from the same recording",
      "Automatic",
      "Earlier captions",
    ],
  ])(
    "selects and clears %s without closing the dialog",
    async (entry, label, empty, name) => {
      await page.evaluate(
        which =>
          (window as unknown as { openMenu: (s: string) => void }).openMenu(
            which
          ),
        entry
      );
      await page.waitForFunction(
        text =>
          [...document.querySelectorAll("button")].some(
            b => b.textContent?.trim() === text
          ),
        { timeout: 5000 },
        entry
      );
      await page.evaluate(
        text =>
          [...document.querySelectorAll("button")]
            .find(b => b.textContent?.trim() === text)
            ?.click(),
        entry
      );
      const trigger = `[role=combobox][aria-label="${label}"]`;
      const expectText = async (name: string) => {
        await page.waitForFunction(
          (selector, text) =>
            document.querySelector(selector)?.textContent?.trim() === text,
          { timeout: 5000 },
          trigger,
          name
        );
      };
      await expectText(empty);
      expect(
        await page.$$eval("select", els =>
          els.some(e => !e.hidden && e.getAttribute("aria-hidden") !== "true")
        )
      ).toBe(false);
      for (const [key, text] of [
        ["End", name],
        ["Home", empty],
      ] as const) {
        await page.focus(trigger);
        await page.keyboard.press("Enter");
        await page.waitForSelector("[role=listbox]", { timeout: 5000 });
        await page.keyboard.press(key);
        await page.waitForFunction(
          t => document.activeElement?.textContent?.trim() === t,
          { timeout: 5000 },
          text
        );
        await page.keyboard.press("Enter");
        await expectText(text);
        if (entry === "Specs")
          expect(
            await page.evaluate(() =>
              document.body.textContent?.includes("A familiar line")
            )
          ).toBe(text === name);
      }
      await page.focus(trigger);
      await page.keyboard.press("Enter");
      await page.waitForSelector("[role=listbox]", { timeout: 5000 });
      await page.keyboard.press("Escape");
      await page.waitForSelector("[role=listbox]", {
        hidden: true,
        timeout: 5000,
      });
      expect(await page.$("[role=dialog]")).toBeTruthy();
      await expectText(empty);
      expect(errors).toEqual([]);
    },
    30000
  );
});
