import { existsSync } from "node:fs";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH, process.env.CHROME_PATH,
  "/usr/bin/chromium", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
].find((path): path is string => !!path && existsSync(path));

it.skipIf(!chrome)("holds a saved Style at its opening frame while the first source is loading", async () => {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(), loader: "tsx",
      contents: [
        'import {createRoot} from "react-dom/client";',
        'import {SavedStylePreview} from "@/components/studio/SavedStylePreview";',
        'const clip={id:"opening",track:"video",assetId:"a",label:"opening",start:0,duration:1,inPoint:0,outPoint:1,locked:false,color:"#abc"};',
        'const asset={id:"a",kind:"image",status:"ready",url:"https://fixture.invalid/opening.png"};',
        'const blueprint={version:1,duration:1,frameRate:30,aspectRatio:"9:16",clips:[clip],transcript:[]};',
        'createRoot(document.querySelector("main")).render(<SavedStylePreview blueprint={blueprint} assets={[asset]}/>);',
      ].join("\n"),
    },
    tsconfig: "tsconfig.app.json", jsx: "automatic", bundle: true, write: false,
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": "{}" },
    logLevel: "error",
  });
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    await page.setOfflineMode(true);
    await page.setRequestInterception(true);
    const source = page.waitForRequest("https://fixture.invalid/opening.png");
    await page.setContent("<main></main>");
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const pending = await source;
    const play = "section button[aria-label='Play preview']";
    const pause = "section button[aria-label='Pause preview']";
    const range = "section input[type='range']";
    const time = () => page.$eval(range, input => Number((input as HTMLInputElement).value));
    await page.click(play);
    await page.waitForSelector(pause);
    await page.evaluate(() => new Promise<void>(resolve => {
      const start = performance.now();
      const frame = () => {
        if (performance.now() - start > 240) resolve();
        else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    }));
    expect(await time()).toBe(0);
    await page.click(pause);
    await pending.respond({
      status: 200, contentType: "image/png",
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64"),
    });
    await page.waitForFunction(() => document.querySelector("img")?.naturalWidth === 1);
    expect(await time()).toBe(0);
    await page.click(play);
    await page.waitForFunction(() => document.querySelector("input")?.value === "1");
    await page.waitForSelector(play);
    await page.click(play);
    await page.waitForFunction(() => Number(document.querySelector("input")?.value) < 1);
    await page.click(pause);
    await page.focus(range);
    await page.keyboard.press("Home");
    expect(await time()).toBe(0);
  } finally {
    await browser.close();
  }
}, 30_000);
