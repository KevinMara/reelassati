import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import postcss from "postcss";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import tailwindcss from "tailwindcss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH, process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path): path is string => !!path && existsSync(path));

// Two yellow 32×32 frames at 2 fps, VP9. The real browser must decode the file.
const video = "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAHNEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHGTbuMU6uEElTDZ1OsggETTbuMU6uEHFO7a1OsggG37AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmoCrXsYMPQkBNgIRMYXZmV0GETGF2ZkSJiECPQAAAAAAAFlSua8iuAQAAAAAAAD/XgQFzxYgAAAAAAAAAAZyBACK1nIN1bmSIgQCGhVZfVlA5g4EBI+ODhB3NZQDgkLCBILqBIJqBAlWwhFW5gQESVMNn1HNz0WPAi2PFiAAAAAAAAAABZ8icRaOHRU5DT0RFUkSHj0xhdmMgbGlidnB4LXZwOWfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDEuMDAwMDAwMDAwAB9DtnXG54EAo6yBAACAgkmDQgAB8AH2ADgkHBhKAAAwYAAAEN//+7rfP/////UiN////0gAAKOTgQH0AIYAQJKcAFAAAAMgAABDQBxTu2uRu4+zgQC3iveBAfGCAWzwgQM=";

// A one-second, 32×32 VP9 MP4, two yellow frames with no audio stream.
const videoOnly = "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAvZtb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACRXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAIAAAACAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAb1tZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAABAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAFobWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABKHN0YmwAAACoc3RzZAAAAAAAAAABAAAAmHZwMDkAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAIAAgAEgAAABIAAAAAAAAAAEPTGF2YyBsaWJ2cHgtdnA5AAAAAAAAAAAAAAAAAAAAAAAY//8AAAAUdnBjQwEAAAAACoICAgIAAAAAAApmaWVsAQAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAABuAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAAgAAIAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAACgAAAAPAAAAFHN0Y28AAAAAAAAAAQAAAyIAAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAAA/bWRhdIJJg0IAAfAB9gA4JBwYXgAAMGAAABDf//tjIP/////Cg0////o0AACGAECSnABRgAADIAAAQ0A=";

describe.skipIf(!chrome)("Library and Analyzer video links", () => {
  let browser: Browser, page: Page;
  let bundle: string, dialogCss: string;
  beforeAll(async () => {
    const stubs = `
      import {editorNov1Ui} from "./src/lib/i18n/locales/ui-editor-nov1";
      import {editorReceiptUi} from "./src/lib/i18n/locales/ui-editor-receipts";
      import {italianUi} from "./src/lib/i18n/locales/ui-it";
      import {comparisonUi} from "./src/lib/i18n/locales/ui-post-comparison";
      import {analyzerUi} from "./src/lib/i18n/locales/ui-analyzer";
      import {VIDEO_ANALYSIS_SCHEMA_VERSION} from "./contracts/video-analysis";
      import {createElement} from "react";
      const source=(id,duration,patch={})=>({id,duration,name:"Imported video.webm",kind:"video",
        status:"ready",url:"https://fixture.invalid/api/media/"+id, ...patch});
      const ws={profile:{email:"fixture@example.invalid"},assets:[
        source("film",89.9),source("speaker",55.5),source("pending",100,{status:"processing"}),
        source("offsite",100,{url:"https://outside.invalid/api/media/offsite"}),
        source("different",100,{url:"https://fixture.invalid/api/assets/other"}),
        source("audio",30,{kind:"audio"}),
      ],projects:[],activity:[]};
      if (document.querySelector("main[data-entry]")) {
        const shot={start:0,end:2,role:"hook",roleReason:"Question",label:"Opening",attention:80,
          clarity:80,processingLoad:30,stimulation:20,confidence:.8,visualEvidence:"Tool on table.",
          audioEvidence:"No verified audio.",strength:"Tool visible.",improvement:"More contrast.",rationale:"Readability."};
        ws.assets.push(source("saved",6));
        ws.analyzerReports = [{assetId:"saved", duration:6, platform:"tiktok", createdAt:"2026-01-01",
          result:{summary:"Originale del cliente", provenance:{recordId:"fixture"}, changes:[],
            insights:[shot,{...shot,start:2,end:6,role:"payoff"}]}}];
      }
      const scope={ownerEmail:ws.profile.email,ownerId:"local",brandId:"fixture"};
      window.probe={saved:[],timeline:[],requests:0,uploads:0,analysis:0};
      export const platformApiUrl=path=>"https://fixture.invalid"+path;
      crypto.randomUUID ??= () => "local-event";
      export const getUiLocale = () => document.documentElement.lang || "it";
      export const useUiText = () => {
        const code = getUiLocale(), comparison = comparisonUi(code);
        return (key, vars) => comparison[key]?.replace("{{action}}",vars?.action) ||
          (["Optimize this video","Saved analysis"].includes(key) && analyzerUi[code][key]) ||
          editorNov1Ui.it[key] || editorReceiptUi.it[key] || (key==="Cancel" ? italianUi.Cancel : key);
      };
      export const translateUi = useUiText();
      export const useTranslation = () => ({i18n:{language:getUiLocale()}});
      export const useWorkspace = () => ({
        refreshProjectList:async()=>ws,
        workspace:ws,updateWorkspace:async update=>{
          Object.assign(ws,update(ws));
          window.probe.saved.push(ws.assets[0]);
          return ws;
        },
        capabilities:{analysis:true,uploads:true,analysisTransportVersion:"foreground-v1",
          analysisSchemaVersion:VIDEO_ANALYSIS_SCHEMA_VERSION}
      });
      const fail = () => { throw Error("Unexpected request"); };
      export const requestLibraryVideoRange = fail;
      export const analyzeMedia = () => {window.probe.analysis++;fail()}, transcribeMediaLocally = fail;
      export const captureUploadRequestScope = async () => scope, selectedBrand = () => "fixture",
        verifyUploadRequestScope = async current => { if(current!==scope) fail() }, PlatformApiError = Error;
      export const platformApi = {
        fetchSocialVideo:async url=>{
          window.probe.requests++;
          if (new URL(url).hostname==="www.instagram.com")
            return new Response(Uint8Array.from(atob("${videoOnly}"), c=>c.charCodeAt(0)),
              {headers:{"Content-Type":"video/mp4"}});
          return new Response(null,{status:422});
        },
        uploadAsset:async(file,kind,progress,_,options)=>{
          await verifyUploadRequestScope(options.scope);
          window.probe.uploads++;progress(100);
          return {id:crypto.randomUUID(),name:file.name,size:file.size,kind,status:"ready",
            contentType:file.type,url:URL.createObjectURL(file)};
        }
      };
      export const AnalysisReview = () => null, StudioSelect = props => createElement("select",props),
        AiProvenanceBadge = () => null;
      const icon = () => null;
      export const XIcon = icon, VolumeX = props => createElement("svg",props);
      export {icon as ArrowRight, icon as Download, icon as AlertCircle, icon as Check, icon as ChevronRight, icon as Film, icon as Gauge,
        icon as Link2, icon as Loader2, icon as Search, icon as Sparkles, icon as Upload, icon as WandSparkles};
      export default {};
    `;
    const result = await build({
      stdin: {
        resolveDir: process.cwd(), loader: "tsx",
        contents: `
          import {createRoot} from "react-dom/client";
          import {useState} from "react";
          import {MemoryRouter,useLocation} from "react-router-dom";
          import VideoAnalyzer from "./src/pages/dashboard/VideoAnalyzer";
          import {DirectVideoImport} from "./src/components/studio/DirectVideoImport";
          const entry = document.querySelector("main").dataset.entry;
          function Query(){return <output hidden id="query">{useLocation().search}</output>}
          function Analyzer(){
            const [ar,setAr]=useState(false);
            return <>
              {entry && <button id="switch-locale" onClick={()=>{
                document.documentElement.lang=ar?"it":"ar";
                document.documentElement.dir=ar?"ltr":"rtl";
                setAr(!ar);
              }}>Locale</button>}
              <VideoAnalyzer/>
            </>;
          }
          createRoot(document.querySelector("main")).render(<MemoryRouter initialEntries={[entry || "/"]}>
            {entry && <Query/>}
            <DirectVideoImport onUpload={()=>{}} onImported={asset=>window.probe.saved.push(asset)}
              onInsertSaved={asset=>window.probe.timeline.push(asset.id)}/>
            <Analyzer/>
          </MemoryRouter>);
        `,
      },
      tsconfig: "tsconfig.app.json", bundle: true, write: false, jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [{ name: "no-remote-actions", setup(builder) {
        const replaced = new Set([
          "react-i18next", "lucide-react", "@/providers/workspace", "@/lib/i18n/ui", "@/lib/platform-api",
          "@/lib/posthog", "./i18n/ui", "./platform-api", "@/lib/workspace-scope", "@/lib/runtime",
          "@/lib/analyze-media", "@/lib/local-transcription", "./AnalysisReview", "@/lib/timeline-media",
          "@/components/ui/studio-select", "@/components/compliance/AiProvenanceBadge",
        ]);
        builder.onResolve({ filter: /^(?:@\/|\.\/|react-i18next|lucide-react)/ }, ({path}) =>
          replaced.has(path) ? { path: "stub", namespace: "fixture" } : undefined);
        builder.onLoad({ filter: /.*/, namespace: "fixture" },
          () => ({ contents: stubs, resolveDir: process.cwd() }));
      }}],
    });
    browser = await puppeteer.launch({ executablePath: chrome, headless: true, timeout: 60000,
      args: ["--disable-background-networking", "--disable-sync",
        ...(process.platform === "linux" && process.getuid?.() === 0 ? ["--no-sandbox"] : [])] });
    page = await browser.newPage();
    await page.setOfflineMode(true);
    await page.setContent("<main></main>");
    bundle = result.outputFiles[0].text;
    await page.addScriptTag({ content: bundle });
    // Generate the dialog's real sizing and wrapping utilities, not a mock layout.
    const content = ["src/components/ui/dialog.tsx", "src/hooks/useVideoOnlyChoice.tsx"]
      .map(file => ({ raw: readFileSync(join(process.cwd(), file), "utf8"), extension: "tsx" }));
    dialogCss = (await postcss([tailwindcss({ content })])
      .process("@tailwind base; @tailwind utilities;", { from: undefined })).css;
    await page.click('[data-tour="analysis-source"] button[aria-pressed=false]');
  }, 90000);
  afterAll(async () => { await browser?.close(); }, 60000);

  it("keeps a single removable Optimize test from upload to saved analysis", async () => {
    const tab = await browser.newPage();
    try {
      await tab.setOfflineMode(true);
      await tab.setViewport({ width: 360, height: 800 });
      await tab.setContent('<main data-entry="/?asset=film&amp;experiment=opening&amp;keep=1"></main>');
      await tab.addScriptTag({ content: bundle });
      await tab.waitForSelector("#existing-video");
      const note = "Si applica solo a «Ottimizza questo video».";
      const count = () => tab.$eval("main", (el, label) => el.innerText.split(label).length - 1, note);
      const focus = () => tab.$eval("#analysis-direction", el => (el as HTMLTextAreaElement).value);
      expect(await count()).toBe(1);
      expect(await focus()).toBe("");
      await tab.select("#existing-video", "speaker");
      expect(await count()).toBe(1);
      await tab.click("button:has(> strong)");
      await tab.waitForFunction(() => document.body.innerText.includes("Originale del cliente"));
      expect(await count()).toBe(1);
      await tab.click('button[aria-expanded="false"]');
      await tab.waitForSelector("#optimization-saved");
      expect(await tab.$eval("#optimization-saved", el => (el as HTMLTextAreaElement).value))
        .toContain("EDITORIAL TEST at 0.00–2.00s");
      const status = () => tab.$eval('p[role="status"]', el => el.textContent);
      expect(await status()).toBe("Analisi salvate");
      await tab.click("#switch-locale");
      expect(await status()).toBe("التحليلات المحفوظة");
      expect(await tab.$eval("main", el => el.innerText)).toContain("Originale del cliente");
      await tab.click("#switch-locale");
      await tab.select("#existing-video", "speaker");
      await tab.type("#analysis-direction", "Only my direction");
      await tab.waitForFunction(() => !document.body.innerText.includes("Originale del cliente"));
      expect(await count()).toBe(1);
      await tab.click('[role="note"] button');
      await tab.waitForFunction(() => document.querySelector("#query")?.textContent === "?asset=film&keep=1");
      expect(await count()).toBe(0);
      expect(await focus()).toBe("Only my direction");
      expect(await tab.$eval("#existing-video", el => (el as HTMLSelectElement).value)).toBe("speaker");
      expect(await tab.evaluate("window.probe")).toMatchObject({analysis:0, uploads:0, requests:0});
    } finally { await tab.close(); }
  }, 30000);

  it.each([
    ["Library", 'input[aria-label="Link video"]', 'button[aria-label="Importa"]'],
    ["Analyzer", "#public-video-url", '[data-tour="analysis-run"]'],
  ])("%s waits for input, explains an incomplete link and accepts both kinds", async (_, selector, button) => {
    const status = () => page.$eval(selector, el => {
      const field = el as HTMLInputElement;
      return {
        invalid: field.getAttribute("aria-invalid") === "true",
        message: document.getElementById(field.getAttribute("aria-describedby") || "")?.textContent,
        raw: document.body.innerText.includes("Social video pages are unsupported"),
      };
    });
    const disabled = () => page.$eval(button, el => (el as HTMLButtonElement).disabled);
    const paste = (value: string) => page.$eval(selector, (el, text) => {
      const input = el as HTMLInputElement;
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste" }));
    }, value);
    await page.focus(selector);
    await page.keyboard.sendCharacter("https://www.youtube.com/watch?v=");
    expect(await disabled()).toBe(true);
    expect(await status()).toMatchObject({ invalid: false, raw: false });
    await page.keyboard.press("Tab");
    expect(await status()).toMatchObject({ invalid: true, message: expect.stringMatching(/^Incolla il link HTTPS completo/), raw: false });
    await page.focus(selector);
    await page.keyboard.type("J");
    expect((await status()).invalid).toBe(false);
    await page.keyboard.press("Enter");
    expect((await status()).invalid).toBe(true);
    await paste("https://www.youtube.com/watch?v=JOhiWY7XmoY");
    expect(await disabled()).toBe(false);
    expect((await status()).invalid).toBe(false);
    await paste("https://www.tiktok.com/@cabinet/video/");
    expect(await status()).toMatchObject({ invalid: true, raw: false });
    await paste("https://www.tiktok.com/@cabinet/video/7644628485444586782");
    expect(await disabled()).toBe(false);
    await paste("https://cdn.test.org/clip.webm");
    expect(await disabled()).toBe(false);
    expect((await status()).invalid).toBe(false);
    await paste("");
    await page.keyboard.press("Tab");
    expect(await disabled()).toBe(true);
    expect((await status()).invalid).toBe(false);
  }, 30000);

  const youtube = "https://www.youtube.com/watch?v=JOhiWY7XmoY";
  const tiktok = "https://www.tiktok.com/@cabinet/video/7644628485444586782";
  it.each([
    ["Library", youtube, "film"],
    ["Library", tiktok, "speaker"],
    ["Analyzer", youtube, "film"],
    ["Analyzer", tiktok, "speaker"],
  ])("%s lets the owner choose %s from Library without inferring a match", async (surface, url, selected) => {
    const library = surface === "Library";
    const field = library ? 'input[aria-label="Link video"]' : "#public-video-url";
    const action = library ? 'button[aria-label="Importa"]' : '[data-tour="analysis-run"]';
    const picker = 'select[aria-label="Or select a saved video"]';
    if (!library && !(await page.$(field)))
      await page.click('[data-tour="analysis-source"] button[aria-pressed=false]');
    const snapshot = () => page.evaluate("window.probe") as Promise<{
      requests: number; uploads: number; analysis: number; timeline: string[]; saved: unknown[];
    }>;
    const before = await snapshot();
    await page.focus(field);
    await page.keyboard.sendCharacter(url);
    await page.click(action);
    await page.waitForSelector('button[aria-describedby]');
    expect(await page.$eval(picker, el => Array.from((el as HTMLSelectElement).options)
      .map(o => o.value))).toEqual(["", "film", "speaker"]);
    expect(await page.$("video[preload=none]")).toBeNull();
    await page.select(picker, selected);
    const preview = "video[preload=none]";
    await page.waitForSelector(preview);
    expect(await page.$eval(preview, e => (e as HTMLVideoElement).src)).toBe("https://fixture.invalid/api/media/" + selected);
    const expected = { ...before, requests: before.requests + 1 };
    expect(await snapshot()).toEqual(expected);
    await page.$eval(preview, e => (e.nextElementSibling as HTMLButtonElement).click());
    await page.waitForSelector(picker, { hidden: true });
    expect(await snapshot()).toEqual({
      ...expected, timeline: library ? [...before.timeline, selected] : before.timeline,
    });
    if (library) expect(await page.$eval(field, e => (e as HTMLInputElement).value)).toBe("");
    else expect(await page.$eval("#existing-video", e => (e as HTMLSelectElement).value)).toBe(selected);
  }, 30000);
  it.each([
    ["Library", "YouTube", youtube],
    ["Library", "TikTok", tiktok],
    ["Analyzer", "TikTok", tiktok],
    ["Analyzer", "YouTube", youtube],
  ])("%s accepts an original for %s without another lookup or analysis", async (surface, platform, url) => {
    const library = surface === "Library";
    const field = library ? 'input[aria-label="Link video"]' : "#public-video-url";
    const action = library ? 'button[aria-label="Importa"]' : '[data-tour="analysis-run"]';
    if (!library && !(await page.$(field)))
      await page.click('[data-tour="analysis-source"] button[aria-pressed=false]');
    const counts = () => page.evaluate("window.probe") as Promise<{
      requests: number; uploads: number; analysis: number;
    }>;
    const before = await counts();
    await page.focus(field);
    await page.keyboard.sendCharacter(url + (url.includes("?") ? "&" : "?") + "tracking=private");
    await page.click(action);
    const button = 'button[aria-describedby]';
    await page.waitForSelector(button);
    expect(await page.$eval(button, e => e.textContent)).toBe("Carica il video originale");
    expect(await page.$eval(button, e => e.parentElement?.textContent)).toContain(platform);
    const [chooser] = await Promise.all([page.waitForFileChooser(), page.click(button)]);
    await chooser.cancel();
    expect((await counts()).uploads).toBe(before.uploads);
    const choose = (encoded: string) => page.$eval('input[accept*=".webm"]', (el, data) => {
      const input = el as HTMLInputElement;
      const transfer = new DataTransfer();
      const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
      transfer.items.add(new File([bytes], "My original.webm", { type: "video/webm" }));
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, encoded);
    await choose(btoa("<html>login required</html>"));
    await page.waitForFunction(() => document.body.innerText.includes("Scegli un file MP4"));
    expect((await counts()).uploads).toBe(before.uploads);
    await choose(video);
    await page.waitForSelector(button, { hidden: true });
    expect(await counts()).toMatchObject({
      requests: before.requests + 1, uploads: before.uploads + 1, analysis: 0,
    });
    const saved = await page.evaluate("window.probe.saved.at(-1)");
    expect(saved).toMatchObject({ name: "My original.webm", duration: 1, width: 32, height: 32 });
    expect(JSON.stringify(saved)).not.toContain("private");
    if (library)
      expect(await page.$eval(field, el => (el as HTMLInputElement).value)).toBe("");
    else
      expect(await page.evaluate(() => document.body.innerText)).toContain("My original.webm");
  }, 45000);

  it.each(["Library", "Analyzer"].flatMap(surface =>
    ["original", "keep", "cancel", "escape"].map(choice => [surface, choice])
  ))("%s asks before saving a video-only post · %s", async (surface, choice) => {
    const mobile = await browser.newPage();
    try {
      await mobile.setOfflineMode(true);
      mobile.setDefaultTimeout(7500);
      await mobile.setViewport({ width: 360, height: 640 });
      await mobile.setContent("<main></main>");
      await mobile.addStyleTag({ content: dialogCss });
      await mobile.addScriptTag({ content: bundle });
      const library = surface === "Library";
      const field = library ? 'input[aria-label="Link video"]' : "#public-video-url";
      const action = library ? 'button[aria-label="Importa"]' : '[data-tour="analysis-run"]';
      if (!library)
        await mobile.click('[data-tour="analysis-source"] button[aria-pressed=false]');
      await mobile.focus(field);
      await mobile.keyboard.sendCharacter("https://www.instagram.com/reel/AbcXYZ12_3-/?tracking=private");
      await mobile.focus(action);
      await mobile.keyboard.press("Enter");

      const dialog = '[role="dialog"]';
      const focused = () => mobile.evaluate(() => document.activeElement?.textContent);
      const state = () => mobile.evaluate("window.probe");
      const pending = { requests: 1, uploads: 0, analysis: 0, timeline: [], saved: [] };
      await mobile.waitForSelector(dialog, { visible: true, timeout: 10000 });
      await mobile.waitForFunction(() => document.activeElement ===
        document.querySelector('[role="dialog"] button'), { timeout: 5000 });
      expect(await state()).toEqual(pending);
      expect(await mobile.$eval(dialog, el => {
        const label = (name: string) => document.getElementById(el.getAttribute(name) || "")?.textContent;
        const box = el.getBoundingClientRect();
        return {
          title: label("aria-labelledby"), detail: label("aria-describedby"),
          buttons: Array.from(el.querySelectorAll("button"), button => button.textContent),
          fits: innerWidth === 360 && box.left >= 0 && box.right <= innerWidth &&
            box.top >= 0 && box.bottom <= innerHeight && el.scrollWidth <= el.clientWidth &&
            Array.from(el.querySelectorAll("button")).every(button => {
              const rect = button.getBoundingClientRect();
              return rect.height >= 36 && rect.top >= box.top && rect.bottom <= box.bottom &&
                rect.left >= box.left && rect.right <= box.right && button.scrollWidth <= button.clientWidth;
            }),
        };
      })).toEqual({
        title: "Nessuna traccia audio",
        detail: "Questa copia non ha una traccia audio. Se il post ha l’audio, carica il video originale per conservarlo.",
        buttons: ["Carica il video originale", "Usa senza audio", "Annulla"],
        fits: true,
      });

      if (choice === "original") {
        const [picker] = await Promise.all([
          mobile.waitForFileChooser({ timeout: 5000 }),
          // Chrome can dispatch Enter before picker interception is enabled.
          // Read focus in the renderer after registering the listener.
          focused().then(label => {
            expect(label).toBe("Carica il video originale");
            return mobile.keyboard.press("Enter");
          }),
        ]);
        await picker.cancel();
        expect(await state()).toEqual(pending);
        await mobile.$eval(dialog + ' input[type="file"]', (el, data) => {
          const transfer = new DataTransfer();
          const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
          transfer.items.add(new File([bytes], "My original.webm", { type: "video/webm" }));
          (el as HTMLInputElement).files = transfer.files;
          el.dispatchEvent(new Event("change", { bubbles: true }));
        }, video);
      } else if (choice === "escape") {
        await mobile.keyboard.press("Escape");
      } else {
        await mobile.keyboard.press("Tab");
        expect(await focused()).toBe("Usa senza audio");
        if (choice === "cancel") {
          await mobile.keyboard.press("Tab");
          expect(await focused()).toBe("Annulla");
        }
        await mobile.keyboard.press("Enter");
      }
      await mobile.waitForSelector(dialog, { hidden: true, timeout: 5000 });
      if (choice === "cancel" || choice === "escape") {
        await mobile.waitForSelector(action + ":enabled", { timeout: 5000 });
        expect(await state()).toEqual(pending);
        return;
      }
      await mobile.waitForFunction("window.probe.saved.length > 0", { timeout: 10000 });
      if (!library) await mobile.waitForSelector("#existing-video", { timeout: 5000 });
      const original = choice === "original";
      expect(await state()).toEqual({
        ...pending, uploads: 1,
        saved: [expect.objectContaining({
          name: original ? "My original.webm" : "Imported video.mp4",
          contentType: original ? "video/webm" : "video/mp4",
          size: Buffer.from(original ? video : videoOnly, "base64").length, duration: 1,
        })],
      });
    } finally {
      await mobile.close();
    }
  }, 30000);

  it("removes the original upload option when the post changes", async () => {
    const field = 'input[aria-label="Link video"]';
    await page.focus(field);
    await page.keyboard.sendCharacter(youtube);
    await page.click('button[aria-label="Importa"]');
    await page.waitForSelector('button[aria-describedby]');
    await page.select('select[aria-label="Or select a saved video"]', "film");
    await page.waitForSelector("video[preload=none]");
    await page.focus(field);
    await page.keyboard.press("Backspace");
    expect(await page.$('button[aria-describedby]')).toBeNull();
    expect(await page.$("video[preload=none]")).toBeNull();
  });
});
