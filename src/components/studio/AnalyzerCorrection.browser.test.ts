import { existsSync, readFileSync } from "node:fs";
import { build } from "esbuild";
import postcss from "postcss";
import puppeteer, { type Page, type Browser } from "puppeteer-core";
import tailwindcss from "tailwindcss";
import loadConfig from "tailwindcss/loadConfig";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { uiLocales } from "@/lib/i18n/locales/ui";

const action = "Replace this text only · no AI credits";
const overlap = "The words share an area with other content. Place the graphic manually.";
const unverified = "Could not verify the text position and timing. Place the graphic manually.";
const changed = "Your edit changed. Please try again with the current timeline.";
const fresh = ["New text", action, overlap, unverified];

it.each(INTERFACE_LANGUAGE_CODES)("uses the Analyzer dictionary and English fallback for %s", code => {
  for (const key of fresh) {
    const translation = uiLocales[code][key];
    if (code === "en") expect(translation ?? key).toBe(key);
    else {
      expect(translation?.trim()).toBeTruthy();
      expect(translation).not.toBe(key);
    }
  }
});

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH, process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path): path is string => !!path && existsSync(path));

// Four-second 270 × 480 VP9 test card at 25 fps. READ MORE appears only at 1–3 s.
const film = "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";
describe.skipIf(!chrome)("Analyzer to Auto-edit, local correction only", () => {
  let browser: Browser, page: Page;
  const errors: string[] = [];
  const requests: string[] = [];
  const render = async (js: string) => {
    await page.evaluate(js);
    await page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
  };
  const button = "fieldset button:last-child";
  const input = "fieldset input:not([type])";
  beforeAll(async () => {
    const bundle = await build({
      stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
        import {createRoot} from "react-dom/client";
        import {MemoryRouter} from "react-router-dom";
        import {AnalyzerWorkspace} from "./src/components/studio/AnalyzerWorkspace";
        import {AutonomousEditor} from "./src/components/studio/AutonomousEditor";
        import {VIDEO_ANALYSIS_SCHEMA_VERSION} from "./contracts/video-analysis";
        import {buildAnalyzerOptimization} from "./contracts/analyzer-report";
        crypto.randomUUID ??= () => "local-insertion";
        window.fetch = () => { window.remote++; throw Error("offline"); };
        const asset = { id:"video", name:"Label.webm", duration:4, width:270, height:480, status:"ready",
          kind:"video", size:window.movie.length, contentType:"video/webm",
          url:URL.createObjectURL(new Blob([Uint8Array.from(atob(window.movie), c=>c.charCodeAt(0))], {type:"video/webm"})) };
        const root = createRoot(document.querySelector("main"));
        let session = 0;
        window.caps = {ai:true,analysis:true,editingModel:"moonshotai/kimi-k3",analysisSchemaVersion:VIDEO_ANALYSIS_SCHEMA_VERSION,
          analysisTransportVersion:"foreground-v1",editPlanTransportVersion:"foreground-v1"};
        window.remote = 0;
        window.make = (mode = "ok") => {
          const rec = { id:"two", start:0.995, end:3.245, label:"Fix the last button",
            observation:'The button says "READ MORE".', action:"Replace it with proposed words.",
            reason:"Test label", priority:"high",confidence:0.95 };
          const text = {id:"word",text:"READ MORE",start:1,end:3,confidence:1,regionId:"box"};
          const visualProtection = { version:1, sourceDuration:4, coverage:"complete", reviewedRanges:[{start:0,end:4}],
            regions:[{ id:"box",kind:"text",start:1,end:3,confidence:1,
              rect:{x:.30,y:mode==="wrong"?.12:.525,width:.40,height:.055} }],
            observedText:mode==="shared"?[text,{...text,id:"other",text:"HEADING"}]:[text] };
          const result = { provenance:{operation:"video-analysis",recordId:"report"},summary:"Review",schemaVersion:VIDEO_ANALYSIS_SCHEMA_VERSION,
            recommendations:[{...rec,id:"one",label:"Opening",action:"Unselected opening",start:0,end:.9},rec],
            insights:[{ start:0,end:4,role:"hook",label:"Card",roleReason:"Introduction",
              attention:70,stimulation:50,processingLoad:30,clarity:80,confidence:1,visualEvidence:"Button",
              audioEvidence:"None",strength:"Stable",improvement:"Update",rationale:"Readability" }],
            review:{visualProtection} };
          const report = { assetId:asset.id, duration:4, platform:"instagram",createdAt:"test",result };
          window.log={confirmed:0,saves:0,finish:0,mode};
          window.ws={assets:[asset],projects:[],analyzerReports:[report],profile:{email:"qa@example.invalid",contentLanguage:"en"},
            brandKit:{name:"Test",voice:"clear",audience:"makers"}};
          const save=async(label, transform)=>{
            window.log.confirmed++;
            const project=structuredClone(window.ws.projects[0]);
            if (mode==="stale") project.clips[0].locked=true;
            const updated=transform(project,window.ws);
            if (mode==="failed") throw Object.assign(Error("write failed"),{status:401});
            if (mode==="shifted") updated.clips.at(-1).graphic.y=36;
            window.ws.projects[0]=JSON.parse(JSON.stringify(updated));
            window.log.saves++;
            show(window.ws.projects[0]);
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            return window.ws;
          };
          const show=project=>root.render(<AutonomousEditor key={session} project={project} open={true}
            activityHost={null} onOpenChange={()=>{}} onBusyChange={()=>{}} saveCorrection={save}
            onFinished={()=>window.log.finish++}/>);
          const enter=async optimization=>{
            const project={id:"project",title:"Test",platform:"instagram",aspectRatio:"9:16",duration:4,playhead:0,
              clips:[{id:"clip",assetId:asset.id,label:"Video",track:"video",lane:1,start:0,inPoint:0,outPoint:4,
                speed:1,duration:4,volume:1,locked:false,fit:"contain"}],transcript:[],proposedChanges:[],revisions:[],
              qualitySignals:[],analyzerOptimization:JSON.parse(JSON.stringify(optimization))};
            window.ws.projects=[project];
            session++;
            show(project);
            return project.id;
          };
          if(mode==="choose") root.render(<MemoryRouter key={++session}><AnalyzerWorkspace asset={asset}
            result={result} platform="instagram" onCreateProject={enter}/></MemoryRouter>);
          else enter(buildAnalyzerOptimization({...result,assetId:asset.id,sourceName:asset.name,
            duration:4,platform:report.platform,selectedRecommendationIds:["two"],reportRecordId:"report"}));
        };
      ` },
      tsconfig: "tsconfig.app.json", bundle: true, write: false, jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production"), "import.meta.env":"{}", "import.meta.url":'"about:blank"' },
      plugins:[{ name:"offline",setup(builder){
        const onlyEditor = new Set(["@/providers/workspace","@/lib/platform-api","@/lib/workspace-scope",
          "./ReferenceStylePanel","./EditStyleTemplates","./ReviewedDialogueFile","@/components/ui/dialog"]);
        builder.onResolve({ filter: /.*/ }, ({path,importer})=>{
          if ((importer.endsWith("AutonomousEditor.tsx") && onlyEditor.has(path)) ||
              (importer.endsWith("AnalyzerWorkspace.tsx") && path==="./AnalysisReview") ||
              path.endsWith("i18n/ui")) return { path:"offline",namespace:"offline" };
        });
        builder.onLoad({filter:/.*/,namespace:"offline"},()=>({contents:`
          export const Dialog=({open,children})=>open?children:null,DialogTitle="h1",DialogContent="div",DialogDescription="p";
          export const AnalysisReview=()=>null,ReferenceStylePanel=()=>null,EditStyleTemplates=()=>null,
            ReviewedDialogueFile=()=>null,useReviewedDialogue=()=>({});
          export const getUiLocale=()=>window.locale,useUiText=()=>key=>window.labels[key]||key,translateUi=key=>key;
          export const selectedBrand=()=>"brand";
          export const useWorkspace=()=>({workspace:window.ws,capabilities:window.caps,getWorkspaceSnapshot:()=>window.ws});
          const denied=()=>{window.remote++;throw Error("offline")};
          export const captureUploadRequestScope=denied,verifyUploadRequestScope=denied,platformApi=new Proxy({},{get:()=>denied});
          export class PlatformApiError extends Error {}
        `}));
      }}],
    });
    browser = await puppeteer.launch({ executablePath:chrome, headless:true, timeout:60000,
      args:["--disable-background-networking","--disable-sync",
        ...(process.platform==="linux" && process.getuid?.()===0?["--no-sandbox"]:[])] });
    page = await browser.newPage();
    page.on("pageerror", e=>errors.push(String(e)));
    page.on("request", r=>{ if(/^https?:/.test(r.url())) requests.push(r.resourceType()); });
    await page.setOfflineMode(true);
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><main></main>');
    const content = ["AnalyzerWorkspace","AutonomousEditor","AnalyzerCorrection","TimelinePreview","MotionGraphicLayer"].map(component=>({
      raw: readFileSync("src/components/studio/"+component+".tsx","utf8"),extension:"tsx",
    }));
    const config=loadConfig(process.cwd()+"/tailwind.config.js");
    const styles=["src/index.css","src/studio.css"]
      .map(file=>readFileSync(file,"utf8").replace(/@font-face\s*\{[^}]*\}/g,"")).join("\n");
    const css=(await postcss([tailwindcss({...config,content})]).process(styles,{from:undefined})).css;
    await page.addStyleTag({content:css});
    await page.evaluate(movie=>Object.assign(window,{movie,locale:"en",labels:{}}) && true,film);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
  },120000);
  afterAll(async ()=>{ await browser?.close(); },60000);

  async function start(mode: string, locale="en") {
    const labels=uiLocales[locale];
    await page.evaluate(({labels,locale})=>{
      Object.assign(window,{labels,locale});
      document.documentElement.dir=locale==="ar"?"rtl":"ltr";
    },{labels,locale});
    await render("window.make("+JSON.stringify(mode)+")");
    expect(errors).toEqual([]);
  }

  async function expand() {
    await page.focus("section > details:first-of-type > summary");
    await page.keyboard.press("Enter");
    await page.waitForFunction(key => document.querySelector("fieldset") ||
      [...document.querySelectorAll("details [role=status]")].some(el =>
        el.textContent === ((window as unknown as { labels: Record<string, string> }).labels[key] || key)),
      {timeout: 20000}, unverified);
  }

  async function typeLabel() {
    expect(await page.$eval(input,el=>(el as HTMLInputElement).value)).toBe("");
    await page.focus(input);
    await page.keyboard.sendCharacter("MORE INFO");
    await page.waitForSelector("[data-preview-readiness=ready]",{timeout:10000});
    expect(await page.evaluate("window.log.confirmed")).toBe(0);
  }

  it("transfers one choice, previews real frames and only saves after explicit confirmation",async()=>{
    await start("choose");
    await render("document.getElementById('analysis-improvement-0').click()");
    await render("[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Optimize this video').click()");
    expect(await page.evaluate("window.ws.projects[0].analyzerOptimization.selection.actions")).toMatchObject([
      {id:"two",start:0.995,end:3.245}]);
    expect(await page.evaluate("document.querySelector('textarea').value")).not.toContain("Unselected opening");
    await expand();
    await typeLabel();
    await page.click("fieldset input[type=checkbox]");
    expect(await page.$eval(button,e=>(e as HTMLButtonElement).disabled)).toBe(true);
    await page.click("fieldset input[type=checkbox]");
    await render("document.querySelector('fieldset button:last-child').click();document.querySelector('fieldset button:last-child').click()");
    await page.waitForFunction("window.log.finish===1",{timeout:3000});
    expect(await page.evaluate("window.log")).toMatchObject({confirmed:1,saves:1,finish:1});
    expect(await page.evaluate("window.ws.projects[0].clips.map(c=>[c.start,c.duration,c.graphic?.text||''])"))
      .toEqual([[0,4,""],[1,2,"MORE INFO"]]);
    expect(errors).toEqual([]);
  },45000);

  it.each(["stale","failed","shifted"])("shows an unsuccessful %s confirmation and withholds success",async mode=>{
    await start(mode);
    await expand();
    await typeLabel();
    await page.click(button);
    await page.waitForSelector("section [role=alert]",{timeout:3000});
    expect(await page.evaluate("document.body.innerText")).toContain(mode==="failed"?"Sign in again to save your changes.":changed);
    expect(await page.evaluate("window.log.finish")).toBe(0);
    if(mode!=="shifted")expect(await page.evaluate("window.log.saves")).toBe(0);
  },30000);

  it("blocks confirmation while the source preview is unavailable",async()=>{
    await start("ok");
    await expand();
    await typeLabel();
    await render("const video=document.querySelector('[data-preview-canvas] video'); Object.defineProperty(video,'readyState',{configurable:true,value:0});video.dispatchEvent(new Event('waiting'))");
    expect(await page.$eval(button,e=>(e as HTMLButtonElement).disabled)).toBe(true);
    await page.click(button);
    expect(await page.evaluate("window.log.confirmed")).toBe(0);
  },30000);

  it.each(["once", "stuck"])("handles a previous picture after a label seek (%s)", async mode => {
    await start("ok");
    // Simulate seeked firing before Chrome replaces the decoder surface.
    // Return the previous real picture with its original timestamp and pixels.
    await page.evaluate(stuck => {
      const Native = VideoFrame;
      let previous: VideoFrame | undefined;
      const test = { reads: 0, restore: () => { window.VideoFrame = Native; previous?.close(); } };
      Object.assign(window, { staleLabel: test });
      window.VideoFrame = new Proxy(Native, {
        construct(target, args) {
          const video = args[0];
          if (video instanceof HTMLVideoElement && previous && video.currentTime === 2 &&
              (stuck || !test.reads)) {
            test.reads++;
            return previous.clone();
          }
          const frame = Reflect.construct(target, args) as VideoFrame;
          if (video instanceof HTMLVideoElement && video.currentTime === 1.05) {
            previous?.close();
            previous = frame.clone();
          }
          return frame;
        },
      });
    }, mode === "stuck");
    try {
      await expand();
      if (mode === "stuck") {
        expect(await page.evaluate("document.body.innerText")).toContain(unverified);
        expect(await page.$("fieldset")).toBeNull();
      } else {
        expect(await page.$(input)).not.toBeNull();
      }
      expect(await page.evaluate("window.staleLabel.reads")).toBe(mode === "stuck" ? 5 : 1);
      expect(await page.evaluate("window.log.saves")).toBe(0);
    } finally {
      await page.evaluate("window.staleLabel.restore()");
    }
  }, 30000);

  it("rechecks the same source after a transient decode failure on an explicit reopen", async()=>{
    await start("ok");
    await render("window.actualFrame=window.VideoFrame; window.VideoFrame=class {constructor(){throw Error('decode unavailable')}}");
    try {
      await expand();
      expect(await page.evaluate("document.body.innerText")).toContain(unverified);
      expect(await page.$("fieldset")).toBeNull();
    } finally {
      await render("window.VideoFrame=window.actualFrame;document.querySelector('section > details').open=false");
    }
    await expand();
    await typeLabel();
    expect(await page.evaluate("window.log.saves")).toBe(0);
  },45000);

  it("keeps a shared region on hold with no action",async()=>{
    await start("shared","it");
    expect(await page.evaluate("document.body.innerText")).toContain(uiLocales.it[overlap]);
    expect(await page.$("fieldset")).toBeNull();
    expect(await page.evaluate("window.log.confirmed")).toBe(0);
  });
  it("refuses a blank region even when the report calls it complete",async()=>{
    await start("wrong");
    await expand();
    expect(await page.evaluate("document.body.innerText")).toContain(unverified);
    expect(await page.$("fieldset")).toBeNull();
    expect(await page.evaluate("window.log.confirmed")).toBe(0);
  },30000);

  it.each(["it","fr","ar"])("keeps the confirmation within a 360 px viewport in %s",async code=>{
    await page.setViewport({width:360,height:720});
    await start("ok",code);
    await expand();
    await typeLabel();
    if (process.env.ANALYZER_UI_SHOTS) {
      const area = await page.$("fieldset");
      await area?.screenshot({path:(process.env.ANALYZER_UI_SHOTS + "/" + code + ".png") as `${string}.png`});
    }
    expect(await page.$eval(button,e=>e.textContent)).toBe(uiLocales[code][action]);
    expect(await page.evaluate("document.querySelector('fieldset').innerText")).toContain(uiLocales[code]["Review on the timeline"]);
    const bounds=await page.$eval(button,e=>{ const rect=e.getBoundingClientRect();return [rect.left,rect.right]; });
    expect(await page.$$eval('fieldset bdi[dir="ltr"]', nodes => nodes.map(n => [n.textContent, getComputedStyle(n).direction])))
      .toEqual([["1–3s","ltr"],["1–3s","ltr"]]);
    expect(bounds[0]).toBeGreaterThanOrEqual(0);
    expect(bounds[1]).toBeLessThanOrEqual(360);
    expect(await page.evaluate("window.log.confirmed")).toBe(0);
  },30000);

  it("avoids remote requests, provider calls and uncaught errors",async()=>{
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
    expect(await page.evaluate("window.remote")).toBe(0);
  });
});
