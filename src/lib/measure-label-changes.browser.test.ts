import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((s): s is string => !!s && existsSync(s));

// A regular MP4 has the presentation table that a fragmented pipe lacks.
function fixture(fps: number) {
  const dir = mkdtempSync(join(tmpdir(), "reel-label-"));
  const file = join(dir, "title.mp4");
  try {
    execFileSync("ffmpeg", [
      "-v", "error", "-f", "lavfi", "-i", `color=black:s=640x360:r=${fps}:d=7`,
      "-vf", "drawbox=x=50:y=123:w=300:h=24:color=white:t=fill:enable='gte(t,5)'",
      "-c:v", "libx264", "-threads", "1", "-bf", "0", file,
    ]);
    return readFileSync(file).toString("base64");
  } finally {
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  }
}

it.skipIf(!chrome || spawnSync("ffmpeg", ["-version"]).status !== 0)(
  "locates a split label on the first presented picture of a low-rate recording",
  async () => {
    const built = await build({
      entryPoints: ["src/lib/measure-label-changes.ts"],
      alias: { "@": resolve("src"), "@contracts": resolve("contracts") },
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      globalName: "labels",
      define: { "import.meta.env": "{}" },
      plugins: [{
        name: "offline",
        setup(b) {
          b.onResolve({ filter: /platform-api$/ }, () => ({ path: "api", namespace: "offline" }));
          b.onLoad({ filter: /.*/, namespace: "offline" }, () => ({ contents: "export const platformApi = {}" }));
        },
      }],
    });
    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args: [
        "--disable-background-networking", "--disable-sync",
        ...(process.platform === "linux" && process.getuid?.() === 0 ? ["--no-sandbox"] : []),
      ],
    });
    try {
      const page = await browser.newPage();
      await page.setOfflineMode(true);
      await page.setContent("<main></main>");
      await page.addScriptTag({ content: built.outputFiles[0].text });
      for (const fps of [6, 12]) {
        const result = await page.evaluate(async data => {
          const blob = new Blob([Uint8Array.from(atob(data), c => c.charCodeAt(0))], { type: "video/mp4" });
          const url = "https://fixture.invalid/title.mp4";
          let requests = 0;
          window.fetch = async input => {
            if (++requests > 1 || input !== url) throw Error("Unexpected request");
            return new Response(blob);
          };
          const asset = {
            id: "source", kind: "video", status: "ready", url,
            contentType: blob.type, duration: 7, size: blob.size,
          };
          const observedText = [
            { id: "old", regionId: "r2", start: 0, end: 4.666, text: "Checking the input", confidence: 0.98 },
            { id: "new", regionId: "r3", start: 4.666, end: 7, text: "Input level confirmed", confidence: 0.98 },
          ];
          const regions = observedText.map(({ regionId, start, end }, i) => ({
            id: regionId, kind: "text", start, end, confidence: 0.95,
            rect: { x: 0.07, y: 0.33, width: i ? 0.5 : 0.45, height: 0.1 },
          }));
          const project = {
            duration: 7,
            clips: [{ id: "main", assetId: asset.id, track: "video", start: 0, inPoint: 0, duration: 7, outPoint: 7 }],
            sourceReviews: [{ assetId: asset.id, visualProtection: { coverage: "complete", regions, observedText } }],
          };
          const { labels } = window as unknown as {
            labels: { measureLabelChanges(p: unknown, a: unknown[], signal: AbortSignal): Promise<unknown> };
          };
          const measured = await labels.measureLabelChanges(project, [asset], new AbortController().signal);
          return { measured, requests, videos: document.querySelectorAll("video").length };
        }, fixture(fps));
        expect(result).toEqual({
          measured: [{ clipId: "main", textId: "new", sourceTime: 5 }],
          requests: 1,
          videos: 0,
        });
      }
    } finally {
      await browser.close();
    }
  },
  60000
);
