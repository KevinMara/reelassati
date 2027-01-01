import { existsSync } from "node:fs";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find(
  (candidate): candidate is string => !!candidate && existsSync(candidate)
);

it.skipIf(!chrome)(
  "measures the visible title before its first draw and drops obsolete orientations",
  async () => {
    const bundle = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: "jsx",
        contents: `
      import { createRoot } from "react-dom/client";
      import { NativeGraphicLayer } from "./src/components/studio/NativeGraphicLayer";
      const root = createRoot(document.querySelector("main"));
      window.jobs = [];
      window.scrub = (time, x) => root.render(<NativeGraphicLayer time={time}
        clip={{ graphic: { text:"Title", x }, start:1, inPoint:0.25, duration:3, speed:1.5 }} />);
      window.scrub(1, 25);
    `,
      },
      tsconfig: "tsconfig.app.json",
      bundle: true,
      write: false,
      jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [
        {
          name: "delayed-compositor",
          setup(builder) {
            const fixture: Record<string, string> = {
              "@/lib/i18n/ui": "export const useUiText = () => s => s;",
              "@/lib/native-graphic-renderer": `export class NativeGraphicRenderer {
          close() {}
          render(g, elapsed, duration, width, height) {
            return new Promise(resolve => window.jobs.push({ width, height, elapsed, finish() {
              const pixels = new Uint8ClampedArray(width * height * 4);
              pixels.set([g.x,0,0,255]);
              resolve({width,height,pixels});
            }}));
          }
        }`,
            };
            builder.onResolve({ filter: /.*/ }, ({ path }) =>
              path in fixture ? { path, namespace: "fixture" } : undefined
            );
            builder.onLoad(
              { filter: /.*/, namespace: "fixture" },
              ({ path }) => ({ contents: fixture[path] })
            );
          },
        },
      ],
    });
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: [
        "--disable-background-networking",
        "--disable-sync",
        ...(process.platform === "linux" && process.getuid?.() === 0
          ? ["--no-sandbox"]
          : []),
      ],
    });
    try {
      const page = await browser.newPage();
      await page.setOfflineMode(true);
      await page.setContent(`<style>main > div,canvas {width:100%;height:100%}</style>
      <main style="width:180px;height:320px"></main>`);
      await page.addScriptTag({ content: bundle.outputFiles[0].text });
      await page.waitForFunction("window.jobs.length === 1");
      expect(
        await page.evaluate("[jobs[0].width,jobs[0].height,jobs[0].elapsed]")
      ).toEqual([180, 320, 0.25]);
      await page.evaluate(
        "document.querySelector('main').style.cssText='width:320px;height:180px';scrub(2,62)"
      );
      await page.evaluate(
        () =>
          new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(resolve))
          )
      );
      await page.evaluate("jobs[0].finish()");
      await page.waitForFunction("window.jobs.length === 2");
      expect(
        await page.$eval("[aria-busy]", el => el.getAttribute("aria-busy"))
      ).toBe("true");
      expect(
        await page.evaluate("[jobs[1].width,jobs[1].height,jobs[1].elapsed]")
      ).toEqual([320, 180, 1.75]);
      await page.evaluate("jobs[1].finish()");
      await page.waitForSelector("[aria-busy=false]");
      expect(
        await page.$eval("canvas", c => [
          c.width,
          c.height,
          c.getContext("2d")?.getImageData(0, 0, 1, 1).data[0],
        ])
      ).toEqual([320, 180, 62]);
    } finally {
      await browser.close();
    }
  },
  30000
);
