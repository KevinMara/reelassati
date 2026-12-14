import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { it, expect } from "vitest";
import { editorSourceMedia } from "../../sites/editor-source-media";
import { encodeEditRequest } from "@contracts/planning-footage";
import type { EditProject } from "@contracts/workspace";
const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((s): s is string => !!s && existsSync(s));

it.skipIf(!chrome || spawnSync("ffmpeg", ["-version"]).status !== 0)(
  "delivers actual decoded timestamps and server-readable pixels without a running compositor",
  async () => {
    const source = process.env.REEL_SAMPLE_MP4;
    const bytes = source
      ? readFileSync(source)
      : spawnSync("ffmpeg", [
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "testsrc2=s=320x180:r=25:d=10.76",
          "-threads",
          "1",
          "-c:v",
          "libx264",
          "-g",
          "50",
          "-movflags",
          "frag_keyframe+empty_moov",
          "-bf",
          "0",
          "-f",
          "mp4",
          "pipe:1",
        ]).stdout;
    expect(bytes.length).toBeGreaterThan(0);
    const duration = 10.773333;
    const project = {
      duration,
      clips: [
        {
          id: "sole",
          assetId: "source",
          track: "video",
          start: 0,
          duration,
          speed: 1,
          inPoint: 0,
          outPoint: duration,
        },
      ],
    } as EditProject;
    const built = await build({
      stdin: {
        contents: `
        import {planningStills} from "./src/lib/planning-stills";
        import {timelineThumbnails} from "./src/lib/timeline-media";
        window.check = async (data, project) => {
          const blob = new Blob([Uint8Array.from(atob(data), c=>c.charCodeAt(0))], {type:"video/mp4"});
          const asset = {kind:"video",contentType:blob.type,status:"ready",id:"source",url:"https://fixture.invalid/sample",size:blob.size,duration:project.duration};
          let fetched=0;
          window.fetch=async (url)=>{
            if (url!==asset.url || ++fetched>1) throw Error("Unexpected request");
            return new Response(blob);
          };
          let failure="", reads=0;
          // In an occluded tab callbacks may never be presented.
          HTMLVideoElement.prototype.requestVideoFrameCallback = () => ++reads;
          try {
            const result=await planningStills(project,[asset],new AbortController().signal,async(...args)=>{
              try{return await timelineThumbnails(...args)}catch(e){failure=e.name+": "+e.message; throw e}
            },"timed-frames",{start:7.25,end:7.35});
            if (fetched!==1) throw Error("Expected one bounded media fetch");
            return {result,failure,reads,leaked:document.querySelectorAll("video").length};
          } finally {delete window.fetch;}
        };`,
        resolveDir: process.cwd(),
      },
      alias: { "@": resolve("src"), "@contracts": resolve("contracts") },
      bundle: true,
      write: false,
      platform: "browser",
      format: "iife",
      define: { "import.meta.env": "{}" },
      plugins: [
        {
          name: "offline",
          setup(b) {
            b.onResolve({ filter: /platform-api$/ }, () => ({
              path: "api",
              namespace: "offline",
            }));
            b.onLoad({ filter: /.*/, namespace: "offline" }, () => ({
              contents: "export const platformApi = {}",
            }));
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
      await page.setContent("<main></main>");
      await page.addScriptTag({ content: built.outputFiles[0].text });
      const { result, failure, reads, leaked } = await page.evaluate(
        (data, p) =>
          (
            window as unknown as {
              check: (
                s: string,
                p: EditProject
              ) => Promise<{
                failure: string;
                reads: number;
                leaked: number;
                result: import("@contracts/planning-footage").PlannerStill[];
              }>;
            }
          ).check(data, p),
        bytes.toString("base64"),
        project
      );
      expect(failure).toBe("");
      expect(leaked).toBe(0);
      expect(reads).toBe(0);
      expect(result).toHaveLength(18);
      const times = result.map(f => f.sourceTime);
      expect(times[0]).toBeLessThan(0.13);
      expect(times.at(-1)).toBeGreaterThan(10.5);
      // The unmodified 18-picture spacing skips this entire interval.
      expect(times.some(t => t >= 7.25 && t < 7.35)).toBe(true);
      for (const t of times)
        expect(Math.abs(t * 25 - Math.round(t * 25))).toBeLessThan(0.001);
      expect(new Set(result.map(f => f.url)).size).toBe(18);
      const packet = JSON.parse(
        encodeEditRequest(
          { project, sourceStills: result, sourceMode: "timed-frames" },
          "sample"
        )
      );
      const parts = await editorSourceMedia(
        project,
        {
          owned: async () => ({
            content_type: "video/mp4",
            bytes: bytes.length,
            r2_key: "not-requested",
          }),
          read: async () => {
            throw Error("unexpected original request");
          },
        },
        new AbortController().signal,
        [],
        { start: 0, end: duration },
        packet.sourceStills,
        [],
        "timed-frames"
      );
      expect(parts.filter(p => p.type === "image_url")).toHaveLength(18);
    } finally {
      await browser.close();
    }
  },
  90000
);
