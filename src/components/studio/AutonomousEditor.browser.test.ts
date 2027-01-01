import { existsSync } from "node:fs";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { expect, it } from "vitest";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { VISUAL_PAUSE_HELD } from "@contracts/editor-errors";
import { editorReceiptUi } from "@/lib/i18n/locales/ui-editor-receipts";
import { frameRetryUi } from "@/lib/i18n/locales/ui-frame-retry";

const coverageError =
  "The sampled frames did not cover this timeline. Retry with full video.";
const localCoverageError =
  "Could not read all the frames on this device. You can try sampled frames again.";

it("includes the frame choice, limitations, receipt and coverage error in every editor locale", () => {
  expect(Object.keys(frameRetryUi.en)).toContain(coverageError);
  expect(Object.keys(frameRetryUi.en)).toContain(localCoverageError);
  for (const code of INTERFACE_LANGUAGE_CODES) {
    const translations: Record<string, string> = editorReceiptUi[code];
    for (const key of Object.keys(frameRetryUi.en)) {
      expect(translations[key]).toBeTruthy();
      if (code !== "en") expect(translations[key]).not.toBe(key);
    }
  }
});

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path): path is string => !!path && existsSync(path));

// Exercise the actual editor, retry restoration, deadlines, cache and still
// sampler offline. Replace the decoder, provider and persistent workspace.
const runEditor =
  (testCase: "retry" | "protected-picture" | "mute" | "pillarbox") =>
  async () => {
    const built = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: "tsx",
        contents: `
        import {createRoot} from "react-dom/client";
        import {AutonomousEditor} from "./src/components/studio/AutonomousEditor";
        import {analyzerActionLines} from "./contracts/analyzer-report";
        import {VIDEO_ANALYSIS_SCHEMA_VERSION} from "./contracts/video-analysis";
        import {normalizeEditorChatState} from "./contracts/editor-chat-state";
        import {autoEditDirectionInput,autoEditOptionInputs} from "./src/lib/auto-edit-direction";
        const root=createRoot(document.querySelector("main"));
        let session=0, open=true;
        const show=()=>root.render(<AutonomousEditor key={session} open={open} project={window.ws.projects[0]}
          retryActivityId={window.retry} onOpenChange={v=>{open=v;show()}} onBusyChange={busy=>{if(!busy)window.done++}}
          activityHost={null} onFinished={()=>{}}/>);
        window.reopen=()=>{open=true;show()};
        window.retryLatest=(remount=true)=>{
          const project=window.ws.projects[0];
          project.editorChat=normalizeEditorChatState(JSON.parse(JSON.stringify(project.editorChat)));
          window.retry=project.editorChat.messages.at(-1).id;
          if(remount)session++;window.reopen();
        };
        window.dismiss=()=>{open=false;show()};
        window.configure=(scenario="ok")=>{
          window.done=0;window.sent=[];window.reviewCalls=0;window.scenario=scenario;window.serviceChecks=[];
          window.retry=scenario==="new"?undefined:"failed";
          window.caps={ai:true,analysis:true,editingModel:"moonshotai/kimi-k3",
            analysisSchemaVersion:VIDEO_ANALYSIS_SCHEMA_VERSION,analysisTransportVersion:"foreground-v1",
            editPlanTransportVersion:"foreground-v1",timedFramePlanningVersion:scenario==="legacy"?undefined:"frames-v1"};
          const createdAt=new Date().toISOString();
          const grade=scenario.startsWith("grade");
          window.preparedFrom=null;
          const input={id:"failed-input",role:"user",text:scenario==="estimate"?"Estimate credits":"Montaggio automatico AI",
            createdAt,inputDetails:[autoEditDirectionInput(grade?"Only grade seconds 3–6":"Automatic"),...autoEditOptionInputs({
              duration:{mode:"range",minimumSeconds:4,maximumSeconds:8},ending:grade,stock:grade,captions:grade||scenario==="unverified"})]};
          const failure={id:"failed",role:"assistant",createdAt,text:"Busy",status:"failed",
            rateLimitRetryAt:scenario==="other-error"?undefined:Date.now()+(scenario==="waiting"?60000:-5000),
            creditReceipts:[{id:"old-review",status:"released",credits:0}],creditReceiptsComplete:true,
            activity:{kind:"auto-edit",steps:[]}};
          if(scenario==="unconfirmed")failure.creditReceiptsComplete=false;
          if(scenario==="no-receipt")failure.creditReceipts=[];
          if(scenario==="reserved"||scenario==="settled")failure.creditReceipts[0].status=scenario;
          if(scenario==="unrelated")failure.rateLimitAction="other";
          const asset={id:"asset",status:"ready",name:"Source",duration:8,width:640,height:360,
            kind:scenario==="photo"?"image":"video",size:500,contentType:"video/mp4",url:"blob:offline"};
          if(scenario==="large-limit")Object.assign(asset,{createdAt,size:80*1024*1024});
          const clip={id:"clip",assetId:asset.id,label:"Source",start:0,inPoint:0,outPoint:8,duration:8,
            speed:1,track:"video",volume:1,hidden:scenario==="hidden",locked:scenario==="grade-locked"};
          const project={id:"project",title:"Test",platform:"instagram",aspectRatio:"9:16",duration:8,playhead:0,
            clips:[clip],transcript:[],proposedChanges:[],revisions:[],qualitySignals:[],
            editorChat:{mode:"ask",messages:[input,failure],maxCredits:200}};
          if(scenario.startsWith("boxed")){
            window.retry=undefined;window.scans=0;project.template="blank";project.editorChat.messages=[];
            asset.createdAt=createdAt;
            if(scenario==="boxed-framed")clip.fit="contain";
            if(scenario==="boxed-retry"){
              window.retry="failed";
              input.inputDetails=[autoEditDirectionInput("Automatic"),...autoEditOptionInputs({
                duration:{mode:"none"},ending:true,captions:false,stock:false})];
              project.editorChat.messages=[input,failure];
            }
          }
          if(scenario==="grade-analyzer")project.analyzerOptimization={
            version:1,assetId:asset.id,createdAt,sourceDuration:8,brief:"ANALYZER OPTIMIZATION BRIEF"
          };
          if(scenario==="protected-picture")project.sourceReviews=[{
            assetId:asset.id,reviewedAt:createdAt,summary:"A brief confirmation.",moments:[],
            captions:"absent",captionNote:"",audio:"absent",audioNote:"",
            visualProtection:{version:1,sourceDuration:8,coverage:"partial",reviewedRanges:[],regions:[],
              observedText:[{id:"proof",text:"Saved",start:1,end:2,confidence:0.95}]}
          }];
          window.ws={assets:[asset],projects:[project],brandKit:{name:"Test Brand",voice:"clear",audience:"makers"},
            profile:{email:"qa@example.invalid",contentLanguage:"en"},analyzerReports:[]};
          if(scenario.startsWith("selected-")){
            window.retry=undefined;
            const actions=[{id:"middle",label:"Light",observation:"Dim light",action:"Lift exposure",
              priority:"high",confidence:0.9,reason:"Readability",start:3,end:6}];
            window.ws.analyzerReports.push({assetId:asset.id,platform:project.platform,duration:8,result:{
              provenance:{recordId:"record",operation:"video-analysis"},recommendations:actions}});
            project.analyzerOptimization={version:1,assetId:asset.id,sourceDuration:8,createdAt,
              brief:["ANALYZER OPTIMIZATION BRIEF",...analyzerActionLines(actions,true,false),"Context"].join("\\n\\n"),
              selection:{recordId:"record",platform:project.platform,actions}};
          }
          session++;window.reopen();
        };
        window.configure();
        window.messages=()=>window.ws.projects[0].editorChat.messages;
        window.choice=()=>[...document.querySelectorAll("label")].find(l=>l.textContent.includes("Sampled frames for this retry"))?.querySelector("input");
        window.clickAction=(prefix)=>[...document.querySelectorAll("button")].find(b=>b.textContent.trim().startsWith(prefix)).click();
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
          name: "offline-editor",
          setup(builder) {
            const mocks = new Set([
              "@/providers/workspace",
              "@/lib/platform-api",
              "@/lib/workspace-scope",
              "@/lib/autonomous-preparation",
              "@/lib/i18n/ui",
              "@/components/ui/dialog",
              "@/lib/analyze-media",
              "@/lib/local-transcription",
              "@/lib/measure-label-changes",
              "@/lib/shot-light",
              "./ReferenceStylePanel",
              "./EditStyleTemplates",
              "./ReviewedDialogueFile",
              "@/lib/autonomous-source-metadata",
            ]);
            builder.onResolve({ filter: /.*/ }, args => {
              if (
                (args.importer.endsWith("AutonomousEditor.tsx") &&
                  mocks.has(args.path)) ||
                (args.importer.endsWith("pillarbox-fit.ts") && args.path === "./pillarbox-scan") ||
                (args.importer.endsWith("planning-stills.ts") &&
                  args.path === "./timeline-media")
              )
                return { path: "offline", namespace: "test" };
            });
            builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
              contents: `
            export const Dialog=({open,children})=>open?children:null,DialogTitle="h1",DialogContent="div",DialogDescription="p";
            export const ReferenceStylePanel=()=>null,EditStyleTemplates=()=>null,ReviewedDialogueFile=()=>null,useReviewedDialogue=()=>({});
            export const getUiLocale=()=>"en",useUiText=()=>key=>key;
            export const selectedBrand=()=>"brand";
            export const useWorkspace=()=>({workspace:window.ws,capabilities:window.caps,getWorkspaceSnapshot:()=>window.ws,
              canSubmitForWorkspace:scope=>window.scenario!=="stale-document"&&scope.ownerId==="owner"&&
                scope.ownerEmail===window.ws.profile.email&&scope.brandId===selectedBrand(),
              updateWorkspace:async fn=>window.ws=fn(window.ws)});
            export const captureUploadRequestScope=async()=>({ownerId:"owner",ownerEmail:"qa@example.invalid",brandId:"brand"});
            export const verifyUploadRequestScope=async()=>{};
            export const resolveAutonomousSourceMetadata=async()=>[],mergeAutonomousSourceMetadata=assets=>assets;
            export const createAutonomousPreparationCache=()=>({}),savedSourceSpeech=()=>undefined;
            export const findSavedAutonomousReview=()=>undefined;
            export const prepareAutonomousSources=async({project,sourceMode,sources,transcribe,review})=>{
              window.preparedFrom=sourceMode??"full";
              if(["review-limit","large-limit"].includes(window.scenario)&&!sourceMode)await review(sources[0]);
              if(window.scenario==="local-speech"||window.scenario==="swallowed"){
                try{await transcribe(sources[0])}catch(e){if(window.scenario!=="swallowed")throw e}
              }
              return {working:structuredClone(project),unverifiedPictures:window.scenario==="unverified"?["asset"]:[]};
            };
            export const transcribeMediaLocally=async()=>{throw new Error("Unusable speech timing")};
            export const analyzeMedia=async(...args)=>{
              window.reviewCalls++;
              if(window.scenario==="large-limit")args[9](new Blob(["checked"],{type:"video/mp4"}),8);
              args[8]({id:"released-review",status:"released",credits:0});
              throw Object.assign(new PlatformApiError("Busy"),{status:429,reason:"provider_rate_limited"});
            };
            export const measureLabelChanges=async()=>[],measureShotLight=async(...args)=>{
              if(window.scenario.startsWith("boxed"))args[5]?.();
              return "";
            };
            export const inspectPillarbox=async()=>{
              window.scans++;
              if(window.scenario==="boxed-followup")window.messages().push({
                id:"next",role:"user",text:"Keep the framing.",createdAt:new Date().toISOString()
              });
              return {columns:192,frames:240};
            };
            export const TIMELINE_MEDIA_LIMITS={imageBytes:50000,videoBytes:50000,sourcePixels:1000000,videoSeconds:30,decoders:2};
            export const cachedTimelineThumbnails=()=>undefined;
            export const timelineThumbnails=async(_,times)=>["missing","swallowed"].includes(window.scenario)?[]:
              times.map(sourceTime=>({sourceTime,url:"data:image/jpeg;base64,/9j/TEST"}));
            export class PlatformApiError extends Error {}
            export const platformApi={verifyPlanningService:async (scope,signal,specialist)=>{
              signal.throwIfAborted();
              window.serviceChecks.push([scope.ownerId,scope.brandId,specialist,window.reviewCalls]);
            },generateEditPlan:async (req,options)=>{
              window.sent.push(req);
              if(window.scenario==="released-timeout"||window.scenario==="unknown-timeout"){
                const released=window.scenario==="released-timeout";
                options.onCreditReceipt(released?{id:"plan-timeout",credits:0,status:"released"}:undefined);
                throw Object.assign(new PlatformApiError("The edit plan is incomplete. No edit was applied."),{
                  status:504,...(released?{releasedPlanTimeoutReceiptId:"plan-timeout"}:{})
                });
              }
              if(window.scenario.startsWith("boxed")){
                options.onCreditReceipt?.(window.scenario==="boxed-stale" ? undefined :
                  {id:"plan-1",status:"settled",credits:5});
                return {changes:[{id:"grade",type:"style",label:"Contrast",reason:"Match exposure",start:0,end:8,
                  targetClipIds:["clip"],status:"proposed",parameters:{contrast:1.04}}],
                  summary:"Adjusted the contrast.",provenance:{}};
              }
              if(window.scenario.startsWith("grade")||window.scenario==="protected-picture"||window.scenario.startsWith("selected-")){
                const changes=[{id:"color-only",label:"Selective exposure",reason:"Match this shot",type:"style",start:3,end:6,
                  targetClipIds:["clip"],status:"proposed",parameters:{exposure:0.25}}];
                if(window.scenario==="protected-picture")changes.push({id:"cut-proof",type:"silence",label:"Remove pause",
                  reason:"No speech",start:1,end:2,targetClipIds:["clip"],status:"proposed"});
                if(window.scenario==="grade-extra")changes.push({id:"unwanted",type:"audio",start:0,end:2,status:"proposed",targetClipIds:["clip"],parameters:{volume:0.2}});
                if(window.scenario==="selected-leak")changes.push({...changes[0],id:"unwanted",start:0,end:2});
                return {changes,summary:"Adjusted light.",provenance:{}};
              }
              if(window.scenario==="server")throw {status:422,reason:"edit_frame_coverage"};
              if(window.scenario==="limit")throw {status:429,reason:"provider_rate_limited"};
              if(window.scenario==="unverified")return {changes:[{id:"covered",type:"caption",start:0,end:2,status:"proposed",parameters:{text:"Duplicate"}}],summary:"Added duplicate captions",provenance:{}};
              return {changes:[],summary:"Complete",provenance:{}};
            }};
          `,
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
      const pageErrors: string[] = [];
      page.on("pageerror", error => pageErrors.push(String(error)));
      await page.setOfflineMode(true);
      await page.setContent("<main></main>");
      await page.addScriptTag({ content: built.outputFiles[0].text });
      const render = async (command: string) => {
        await page.evaluate(command);
        await page.evaluate(
          "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))"
        );
      };
      const waitDone = async (n: number) => {
        await page.waitForFunction("window.done === " + n, { timeout: 10000 });
      };
      await page.waitForFunction("Boolean(window.choice())", {
        timeout: 10000,
      });
      if (testCase === "pillarbox") {
        const note = "Enlarged the picture by trimming only the black side borders.";
        const project = async () => await page.evaluate("window.ws.projects[0]") as import("@contracts/workspace").EditProject;
        for (const scenario of ["boxed", "boxed-estimate", "boxed-stale", "boxed-followup", "boxed-framed", "boxed-directed", "boxed-retry"]) {
          await render("window.configure('" + scenario + "')");
          const cached = scenario === "boxed-estimate" || scenario === "boxed-stale";
          const applied = scenario === "boxed" || scenario === "boxed-estimate";
          if (cached) {
            await page.type("textarea", "Fai tu");
            await page.evaluate("window.clickAction('Estimate credits')");
            await waitDone(1);
            await page.waitForFunction(
              "[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Build my edit')&&!b.disabled)"
            );
            const preview = await project();
            expect(preview.clips[0].visual).toBeUndefined();
            expect(preview.revisions).toHaveLength(0);
            expect(preview.editorChat?.messages.at(-1)?.status).toBe("ready");
            expect(preview.editorChat?.messages.at(-1)?.activity?.notices ?? []).not.toContain(note);
            const copy = await page.evaluate("document.body.innerText");
            expect(copy).toContain(scenario === "boxed-stale" ? "Credit total unavailable" : "Credits used · 5");
            expect(copy).toMatch(/Build my edit\s*· 0 credits/);
            expect(copy).not.toMatch(/5–5|15–15/);
          }
          if (scenario === "boxed-stale")
            await render("window.messages().push({id:'later',role:'user',text:'Keep my framing.',createdAt:new Date().toISOString()})");
          if (scenario === "boxed-directed") await page.type("textarea", "Keep the original framing.");
          await page.evaluate("window.clickAction('Build my edit')");
          await waitDone(cached ? 2 : 1);
          const saved = await project();
          const reply = saved.editorChat?.messages.filter(m => m.role === "assistant").at(-1);
          // The stub supplies no scene decisions. Keep that warning even if the picture fits.
          expect(reply?.status, scenario).toBe("partial");
          expect(reply?.activity?.notices).toContain("Content decisions need review: 1.");
          expect(saved.clips[0].visual?.scale, scenario).toBe(applied ? 2.3 : undefined);
          expect(saved.clips[0].contrast).toBe(1.04);
          expect(saved.revisions).toHaveLength(2);
          expect(saved.revisions[0].clips[0].visual).toBeUndefined();
          expect(saved.revisions[1].autoEditKeys).toHaveLength(1);
          expect(saved.proposedChanges.map(c => [c.id, c.parameters, c.status]))
            .toEqual([["grade", { contrast: 1.04 }, "accepted"]]);
          expect(reply?.activity?.appliedTypes).toEqual(["style"]);
          expect(reply?.activity?.notices?.includes(note) ?? false).toBe(applied);
          if (applied) expect(reply?.activity?.planSummary).toBeUndefined();
          expect(await page.evaluate("[window.sent.length,window.reviewCalls,window.scans]"))
            .toEqual([1, 0, cached || applied || scenario === "boxed-followup" ? 1 : 0]);
        }
        expect(pageErrors).toEqual([]);
        return;
      }
      if (testCase === "mute") {
        await render("window.configure('new');window.caps.ai=false;window.reopen()");
        await page.type("textarea", "Mute only the selected sound.");
        expect(await page.evaluate("document.body.innerText")).toContain("Select a clip on the timeline");
        expect(await page.evaluate("document.body.innerText")).not.toContain("Build my edit");
        await page.$eval("textarea", node => node.select());
        await page.keyboard.press("Backspace");
        await page.type("textarea", "Silenzia solo da 3 a 2 secondi.");
        expect(await page.evaluate("document.body.innerText")).toContain("one valid sound interval");
        expect(await page.evaluate("document.body.innerText")).not.toContain("Build my edit");
        await page.$eval("textarea", node => node.select());
        await page.keyboard.press("Backspace");
        await page.type("textarea", "Mute only from 2 to 3 seconds.");
        expect(await page.evaluate("document.body.innerText")).toContain("0 credits");
        expect(await page.evaluate("document.body.innerText")).not.toContain("Estimate credits");
        await page.evaluate("window.clickAction('Mute ')");
        await waitDone(1);
        const saved = await page.evaluate("window.ws.projects[0]") as import("@contracts/workspace").EditProject;
        expect(saved.clips).toHaveLength(1);
        expect(saved.clips[0].audioMix?.gainKeys.map(k => k.gain)).toEqual([1,0,0,1]);
        expect(saved.revisions).toHaveLength(2);
        expect(saved.editorChat?.messages.at(-1)).toMatchObject({
          status: "completed", usedCredits: 0, activity: { appliedTypes: ["audio"] },
        });
        await render("window.configure('new');window.caps.ai=false;window.reopen()");
        await page.type("textarea",'Add only the caption "Look here" from 2 to 4 seconds.');
        expect(await page.evaluate("document.body.innerText")).toContain("0 credits");
        expect(await page.evaluate("document.body.innerText")).not.toContain("Estimate credits");
        await page.evaluate("window.clickAction('Add captions')");
        await waitDone(1);
        const captioned = await page.evaluate("window.ws.projects[0]") as import("@contracts/workspace").EditProject;
        expect(captioned.transcript).toMatchObject([{start:2,end:4,text:"Look here"}]);
        expect(captioned.editorChat?.messages.at(-1)).toMatchObject({
          status: "completed", usedCredits: 0, activity: { appliedTypes: ["caption"] },
        });
        expect(await page.evaluate("[window.sent.length,window.reviewCalls]")).toEqual([0,0]);
        expect(pageErrors).toEqual([]);
        return;
      }
      if (testCase === "protected-picture") {
        await render("window.configure('protected-picture')");
        await page.evaluate("window.clickAction('Build my edit')");
        await waitDone(1);
        const saved = await page.evaluate("window.ws.projects[0]") as import("@contracts/workspace").EditProject;
        const receipt = saved.editorChat?.messages.at(-1);
        expect(receipt?.activity?.notices).toContain(VISUAL_PAUSE_HELD);
        expect(saved.duration).toBe(8);
        expect(saved.clips.map(c => [c.start, c.duration, c.exposure ?? 0]))
          .toEqual([[0, 3, 0], [3, 3, 0.25], [6, 2, 0]]);
        expect(saved.proposedChanges.map(c => [c.id, c.status]))
          .toEqual([["color-only", "accepted"]]);
        expect(pageErrors).toEqual([]);
        return;
      }
      for (const scenario of [
        "new",
        "estimate",
        "other-error",
        "unconfirmed",
        "no-receipt",
        "reserved",
        "settled",
        "unrelated",
        "waiting",
        "legacy",
        "photo",
        "hidden",
      ]) {
        await render("window.configure('" + scenario + "')");
        expect(await page.evaluate("Boolean(window.choice())"), scenario).toBe(
          false
        );
        expect(await page.evaluate("window.sent.length")).toBe(0);
      }
      await render("window.configure('stale-document')");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(1);
      expect(await page.evaluate("window.messages().at(-1).status")).toBe("failed");
      expect(await page.evaluate("window.messages().at(-1).text")).toContain("Reopen the intended workspace");
      expect(await page.evaluate("window.preparedFrom")).toBeNull();
      expect(await page.evaluate("window.reviewCalls")).toBe(0);
      expect(await page.evaluate("window.serviceChecks")).toEqual([]);
      expect(await page.evaluate("window.sent")).toEqual([]);
      await render("window.configure()");
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      expect(
        await page.evaluate("document.querySelector('textarea').value")
      ).toBe("Automatic");
      await render("window.choice().click()");
      await render("window.dismiss()");
      await render("window.reopen()");
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(1);
      expect(
        await page.evaluate("window.sent.map(req=>req.sourceMode??'full')")
      ).toEqual(["full"]);
      await render("window.configure()");
      await render("window.choice().click()");
      expect(await page.evaluate("window.sent.length")).toBe(0);
      expect(await page.evaluate("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('Estimate credits'))")).toBe(false);
      await render("window.choice().click()");
      await page.evaluate("window.clickAction('Estimate credits')");
      await waitDone(1);
      expect(await page.evaluate("window.preparedFrom")).toBe("full");
      expect(
        await page.evaluate("window.sent.map(req=>req.sourceMode??'full')")
      ).toEqual(["full"]);
      expect(await page.evaluate("window.messages().at(-1).status")).toBe(
        "ready"
      );
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      await render("window.choice().click()");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(2);
      expect(await page.evaluate("window.preparedFrom")).toBe("timed-frames");
      expect(await page.evaluate("window.sent.length")).toBe(2);
      // Check the quoted profile before a paid source review. No new
      // review or preflight is needed for the explicit sampled retry.
      expect(await page.evaluate("window.serviceChecks")).toEqual([["owner","brand",false,0]]);
      const plan = await page.evaluate("window.sent.at(-1)");
      expect(plan).toMatchObject({
        sourceMode: "timed-frames",
        effort: "max",
        model: "moonshotai/kimi-k3",
        stock: false,
        captionStyling: false,
        contentReview: true,
        range: { start: 0, end: 8 },
        selectedClipIds: [],
      });
      expect(
        await page.evaluate("window.sent.at(-1).sourceStills.length")
      ).toBeGreaterThanOrEqual(3);
      expect(await page.evaluate("window.sent.at(-1).command")).toContain(
        "Test Brand"
      );
      expect(await page.evaluate("window.sent.at(-1).command")).toContain(
        "Style: Automatic."
      );
      expect(
        await page.evaluate("window.messages().at(-1).activity.steps")
      ).toContain("Reel planned from sampled frames.");
      expect(
        await page.evaluate("window.messages().at(-2).inputDetails")
      ).toContainEqual({
        label: "Edit plan",
        value: "Sampled frames for this retry",
      });
      expect(
        await page.evaluate("JSON.stringify(window.messages())")
      ).not.toContain("base64");
      await render("window.reopen()");
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      await render("window.configure('unverified')");
      await render("window.choice().click()");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(1);
      expect(await page.evaluate("window.sent.at(-1).captionStyling")).toBe(true);
      expect(await page.evaluate("window.messages().at(-1).activity.steps"))
        .toContain("Automatic captions are skipped where existing text cannot be checked.");
      expect(await page.evaluate("window.ws.projects[0].proposedChanges")).toEqual([]);
      expect(await page.evaluate("window.ws.projects[0].transcript")).toEqual([]);
      expect(await page.evaluate("JSON.stringify(window.messages().at(-1))")).not.toContain("Added duplicate captions");
      await render("window.configure('grade-locked')");
      expect(await page.evaluate("[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Build my edit')).disabled")).toBe(true);
      expect(await page.evaluate("window.sent.length")).toBe(0);
      for (const scenario of ["grade-extra", "grade", "grade-sampled", "grade-analyzer"]) {
        await render("window.configure('" + scenario + "')");
        if (scenario === "grade-sampled") await render("window.choice().click()");
        await page.evaluate("window.clickAction('Build my edit')");
        await waitDone(1);
        expect(await page.evaluate("window.preparedFrom")).toBeNull();
        const request = await page.evaluate("window.sent.at(-1)") as { command:string; sourceMode?:string };
        expect(request).toMatchObject({
          range:{start:3,end:6},stock:false,catalogMedia:false,captionStyling:false,transitionPlanning:false,
          contentReview:true,graphicRequest:"Only grade seconds 3–6",
        });
        expect(request.command).not.toContain("AUTONOMOUS COMPLETE EDIT");
        expect(request.sourceMode).toBe(scenario==="grade-sampled"?"timed-frames":undefined);
        const saved = await page.evaluate("window.ws.projects[0]") as import("@contracts/workspace").EditProject;
        expect(saved.duration).toBe(8);
        expect(saved.transcript).toEqual([]);
        if(scenario==="grade-extra"){
          expect(saved.clips).toHaveLength(1);
          expect(saved.clips[0].volume).toBe(1);
          expect(saved.proposedChanges).toEqual([]);
          expect(saved.editorChat?.messages.at(-1)?.text).toContain("The plan changed more");
        }else{
          const activity = saved.editorChat?.messages.at(-1);
          expect(activity?.status).toBe("completed");
          expect(activity?.activity?.editorialCoverage).toBeUndefined();
          expect(activity?.text).not.toContain("Partial edit");
          expect(saved.clips.map(c => [c.start, c.duration, c.exposure ?? 0, c.volume]),
            scenario + " " + saved.editorChat?.messages.at(-1)?.text)
            .toEqual([[0,3,0,1],[3,3,0.25,1],[6,2,0,1]]);
        }
      }
      for (const scenario of ["selected-leak", "selected-light"]) {
        await render("window.configure('" + scenario + "')");
        await page.evaluate("window.clickAction('Build my edit')");
        await waitDone(1);
        const request = await page.evaluate("window.sent.at(-1)") as { command:string };
        expect(request).toMatchObject({ contentReview:true, captionStyling:false, transitionPlanning:false });
        expect(request.command).toContain('"clipId":"clip","start":3,"end":6');
        expect(request.command).not.toContain("AUTONOMOUS COMPLETE EDIT");
        const saved = await page.evaluate("window.ws.projects[0]") as import("@contracts/workspace").EditProject;
        expect(saved.duration).toBe(8);
        expect(saved.clips.map(c => [c.start, c.duration, c.exposure ?? 0]),
          scenario + " " + saved.editorChat?.messages.at(-1)?.text)
          .toEqual(scenario === "selected-light" ? [[0,3,0],[3,3,0.25],[6,2,0]] : [[0,8,0]]);
        if (scenario === "selected-leak") {
          expect(saved.proposedChanges).toEqual([]);
          expect(saved.editorChat?.messages.at(-1)?.text).toContain("This change needs an explicit timeline decision.");
        }
      }
      expect(await page.evaluate("document.body.innerText")).not.toContain("Stills have no sound.");
      // The large source becomes eligible only in the same editor, after
      // verification and a confirmed release. Explicit consent still applies.
      await render("window.configure('large-limit')");
      expect(await page.evaluate("document.body.innerText")).toContain("Stills have no sound.");
      expect(await page.evaluate("Boolean(window.choice())")).toBe(false);
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(1);
      await render("window.retryLatest(false)");
      expect(await page.evaluate("window.choice()?.checked")).toBe(false);
      expect(await page.evaluate("window.sent.length")).toBe(0);
      await render("window.choice().click()");
      const frameNote = await page.evaluate("document.body.innerText");
      expect(frameNote).toContain("It skips a new audio review.");
      expect(frameNote).not.toContain("Leave off for full video.");
      expect(frameNote).not.toContain("Large videos are reviewed");
      await page.evaluate("window.clickAction('Continue edit')");
      await waitDone(2);
      expect(await page.evaluate("window.reviewCalls")).toBe(1);
      expect(await page.evaluate("window.sent[0]?.sourceMode")).toBe("timed-frames");
      expect(await page.evaluate("window.sent[0].sourceStills.length")).toBeGreaterThan(2);
      expect(await page.evaluate("JSON.stringify(window.sent).includes('blob:')")).toBe(false);
      await render("window.configure('large-limit')");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(1);
      await render("window.retryLatest(false)");
      await render("window.choice().click()");
      await render("window.realNow=Date.now; Date.now=()=>window.realNow()+601000; window.reopen()");
      expect(await page.evaluate("window.choice()?.checked")).toBe(true);
      await page.evaluate("window.clickAction('Continue edit')");
      await render("Date.now=window.realNow");
      expect(await page.evaluate("[window.reviewCalls,window.sent.length,window.done]")).toEqual([1,0,1]);
      // Follow the failed activity's own Retry through a remount. The sampled
      // choice is offered again after a local failure, never submitted for us.
      await render("window.configure('review-limit')");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(1);
      await render("window.retryLatest()");
      expect(await page.evaluate("window.messages().at(-1).rateLimitAction")).toBe("source-review");
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      await render("window.scenario='local-speech'; window.choice().click()");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(2);
      expect(await page.evaluate("window.messages().at(-1).text")).toBe(
        "Reel couldn't read the audio. Please try again."
      );
      await render("window.retryLatest()");
      expect(await page.evaluate("Boolean(window.choice())")).toBe(true);
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      expect(await page.evaluate("window.sent.length")).toBe(0);
      expect(await page.evaluate("window.reviewCalls")).toBe(1);
      // Repeated local failures refer directly to the released Build. Removing
      // its receipt or losing its history must close the option after reload.
      await render("window.choice().click()");
      await page.evaluate("window.clickAction('Build my edit')");
      await waitDone(3);
      await render("window.retryLatest()");
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      expect(await page.evaluate("window.messages().at(-1).sampledRetryOf===window.messages().at(-5).id")).toBe(true);
      await render("window.historyCopy=structuredClone(window.ws.projects[0].editorChat);window.messages().at(-5).creditReceipts=[];window.retryLatest()");
      expect(await page.evaluate("Boolean(window.choice())")).toBe(false);
      await render("window.ws.projects[0].editorChat=structuredClone(window.historyCopy);window.messages().splice(-6,2);window.retryLatest()");
      expect(await page.evaluate("Boolean(window.choice())")).toBe(false);
      await render("window.ws.projects[0].editorChat=window.historyCopy;window.retryLatest()");
      expect(await page.evaluate("window.choice().checked")).toBe(false);
      expect(await page.evaluate("window.sent.length")).toBe(0);
      await render("window.scenario='ok';window.choice().click()");
      await page.evaluate("window.clickAction('Build my edit');window.clickAction('Build my edit')");
      await waitDone(4);
      expect(await page.evaluate("window.sent.map(req=>req.sourceMode)")).toEqual(["timed-frames"]);
      expect(await page.evaluate("window.reviewCalls")).toBe(1);
      for (const scenario of ["released-timeout", "unknown-timeout"]) {
        await render("window.configure('" + scenario + "')");
        await page.evaluate("window.clickAction('Build my edit')");
        await waitDone(1);
        const released = scenario === "released-timeout";
        expect(await page.evaluate("window.messages().at(-1).status")).toBe("failed");
        expect(await page.evaluate("window.messages().at(-1).rateLimitRetryAt")).toBeUndefined();
        expect(await page.evaluate("window.messages().at(-1).releasedPlanTimeoutReceiptId"))
          .toBe(released ? "plan-timeout" : undefined);
        await render("window.retry=window.messages().at(-1).id; window.reopen()");
        expect(await page.evaluate("Boolean(window.choice())")).toBe(released);
        if (released) expect(await page.evaluate("window.choice().checked")).toBe(false);
        expect(await page.evaluate("window.sent.map(req=>req.sourceMode??'full')")).toEqual(["full"]);
      }
      for (const scenario of ["missing", "swallowed", "server", "limit"]) {
        const preflight = scenario === "missing" || scenario === "swallowed";
        await render("window.configure('" + scenario + "')");
        await render("window.choice().click()");
        await page.evaluate("window.clickAction('Build my edit')");
        await waitDone(1);
        expect(await page.evaluate("window.sent.length")).toBe(
          preflight ? 0 : 1
        );
        if (scenario !== "limit")
          expect(await page.evaluate("window.messages().at(-1).text")).toBe(
            preflight ? localCoverageError : coverageError
          );
        await render("window.reopen()");
        expect(await page.evaluate("window.choice().checked")).toBe(false);
        expect(await page.evaluate("window.sent.length")).toBe(
          preflight ? 0 : 1
        );
        await render("window.retryLatest()");
        expect(await page.evaluate("Boolean(window.choice())")).toBe(preflight);
        if (!preflight) continue;
        expect(await page.evaluate("window.choice().checked")).toBe(false);
        expect(await page.evaluate("window.messages().at(-1).sampledRetryOf")).toBe("failed");
        expect(await page.evaluate("window.sent.length")).toBe(0);
        await render("window.choice().click()");
        await page.evaluate("window.clickAction('Build my edit')");
        await waitDone(2);
        await render("window.retryLatest()");
        expect(await page.evaluate("Boolean(window.choice())")).toBe(false);
        expect(await page.evaluate("window.sent.length")).toBe(0);
      }
      expect(pageErrors).toEqual([]);
    } finally {
      await browser.close();
    }
  };

it.skipIf(!chrome)(
  "uses sampled frames only for one explicit Build retry",
  runEditor("retry"),
  90000
);

it.skipIf(!chrome)(
  "saves a style edit without leaving a protected picture cut pending",
  runEditor("protected-picture"),
  90000
);

it.skipIf(!chrome)(
  "offers a timed mute with no AI service, review or planner charge",
  runEditor("mute"),
  90000
);

it.skipIf(!chrome)(
  "applies a verified phone fit only to the current Build and keeps the grade proposal unchanged",
  runEditor("pillarbox"),
  90000
);
