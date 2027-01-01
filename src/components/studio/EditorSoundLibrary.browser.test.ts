import { existsSync } from "node:fs";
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
].find((path): path is string => !!path && existsSync(path));

it.skipIf(!chrome)(
  "inserts saved sounds once per receipt from the audio dock only",
  async () => {
    const stubs: Record<string, string> = {
      "@/lib/i18n/ui": `export const useUiText=()=> (s,v)=>s.replace("{{name}}",v?.name),
      getUiLocale=()=>"en", translateUi=s=>s;`,
      "@/providers/workspace": `export const useWorkspace=()=>({workspace:window.ws,capabilities:{uploads:false}});`,
      "./workspace-scope": "export const selectedBrand=()=> 'default';",
      "@/lib/workspace-scope": "export const selectedBrand=()=> 'default';",
      "./SharedCatalogLibrary": "export const SharedCatalogLibrary=()=>null;",
    };
    const built = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: "tsx",
        contents: `
        import {createRoot} from "react-dom/client";
        import {EditorCreationDock} from "./src/components/studio/EditorCreationDock";
        import {EditorSoundLibrary} from "./src/components/studio/EditorSoundLibrary";
        const sound={id:"saved",name:"Check.mp3",kind:"audio",status:"ready"};
        window.ws={profile:{email:"qa@example.test"},jobs:[],projects:[],assets:[sound]};
        window.calls=[];
        const insert=(asset,position)=>new Promise((resolve,reject)=>{
          window.calls.push([asset===sound,position]);
          window.finish=resolve;
          window.fail=()=>reject(new Error("Please retry"));
        });
        const root=createRoot(document.querySelector("main"));
        window.standalone=()=>root.render(<EditorSoundLibrary/>);
        root.render(<EditorCreationDock activeTool="audio" project={{id:"p"}} playhead={4} onInsert={insert}/>);
      `,
      },
      tsconfig: "tsconfig.app.json",
      bundle: true,
      write: false,
      jsx: "automatic",
      define: {
        "process.env.NODE_ENV": '"production"',
        "import.meta.env": "{}",
      },
      plugins: [
        {
          name: "local-sound-files",
          setup(builder) {
            builder.onResolve({ filter: /^(?:@\/|\.\/)/ }, ({ path }) =>
              stubs[path] ? { path, namespace: "stub" } : undefined
            );
            builder.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
              contents: stubs[path],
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
      await page.setViewport({ width: 360, height: 800, hasTouch: true });
      await page.setContent("<main></main>");
      await page.addScriptTag({ content: built.outputFiles[0].text });
      const files = "::-p-text(My audio files)";
      const add = 'button[aria-label="Add Check.mp3 to timeline"]';
      const preview = 'button[aria-label="Preview Check.mp3"][draggable=true]';
      await page.locator("::-p-text(Music & SFX)").click();
      await page.locator(files).click();
      await page.waitForSelector(preview);
      expect(await page.$eval(add, b => b.textContent)).toBe("Add to timeline");
      await page.focus(add);
      await page.keyboard.press("Enter");
      await page.waitForSelector(add + ":disabled");
      await page.tap(add);
      expect(await page.evaluate("window.calls")).toEqual([[true, "playhead"]]);
      await page.evaluate("window.fail()");
      await page.waitForSelector(add + ":enabled");
      expect(await page.$eval("[role=alert]", p => p.textContent)).toBe(
        "Please retry"
      );
      await page.tap(add);
      await page.waitForSelector(add + ":disabled");
      await page.evaluate("window.finish()");
      await page.waitForSelector(add + ":enabled");
      expect(await page.evaluate("window.calls")).toHaveLength(2);
      expect(await page.$eval("[role=status]", p => p.textContent)).toBe(
        "Added to timeline"
      );
      await page.evaluate("window.standalone()");
      await page.locator(files).click();
      await page.waitForSelector(preview);
      expect(await page.$(add)).toBeNull();
    } finally {
      await browser.close();
    }
  },
  90000
);
