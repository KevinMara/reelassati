import { existsSync } from "node:fs";
import { build } from "esbuild";
import puppeteer from "puppeteer-core";
import { expect, it } from "vitest";
import { cohortTemplate } from "../../../contracts/post-outcomes";

const chrome = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path): path is string => !!path && existsSync(path));

it.skipIf(!chrome)(
  "takes a local outcome through the Analyzer test and back to explicitly selected recommendations",
  async () => {
    const built = await build({
      stdin: {
        resolveDir: process.cwd(),
        loader: "tsx",
        contents: `
      import {useState} from "react";
      import {createRoot} from "react-dom/client";
      import {MemoryRouter, Routes, Route} from "react-router-dom";
      import {ComparisonProvider} from "./src/components/analytics/ComparisonProvider";
      import {PostComparison} from "./src/components/analytics/PostComparison";
      import {AnalyzerWorkspace} from "./src/components/studio/AnalyzerWorkspace";
      const shot={start:0,end:2,role:"hook",roleReason:"Question",label:"Introduction",attention:80,clarity:80,processingLoad:30,stimulation:20,confidence:.8,visualEvidence:"The presenter holds a tool.",audioEvidence:"No verified audio.",strength:"Tool visible.",improvement:"Unrelated instruction",rationale:"More contrast."};
      const action={id:"start",start:0,end:2,label:"First scene",observation:"Crowded introduction",action:"Simplify the opening.",reason:"One focus.",priority:"high",confidence:.85};
      const report={provenance:{recordId:"comparison-report"},summary:"A demonstration",insights:[shot,{...shot,start:2,end:6,role:"payoff"}],
        recommendations:[{...action,action:"Simplify the opening. ".repeat(600)},{...action,id:"finish",start:2,end:6,action:"Keep the result longer."}]};
      function RefreshCoach() {
        const [view,setView]=useState(0);
        return <><button id="refresh" onClick={()=>setView(view+1)}>Refresh</button>
          <PostComparison key={view} coach/></>;
      }
      createRoot(document.querySelector("main")).render(<MemoryRouter><ComparisonProvider><Routes>
        <Route path="/" element={<PostComparison/>}/>
        <Route path="/dashboard/coaching" element={<RefreshCoach/>}/>
        <Route path="/dashboard/analyze" element={<AnalyzerWorkspace asset={{id:"source",duration:6,name:"demo"}} result={report} platform="instagram" onCreateProject={async({brief})=>{window.saved=brief;return "edit";}}/>}/>
        <Route path="/dashboard/edit" element={<p>Editor</p>}/>
      </Routes></ComparisonProvider></MemoryRouter>);
    `,
      },
      tsconfig: "tsconfig.app.json",
      bundle: true,
      write: false,
      jsx: "automatic",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      plugins: [
        {
          name: "offline",
          setup(builder) {
            builder.onResolve(
              {
                filter:
                  /^(?:@\/lib\/(?:i18n\/ui|timeline-media)|\.\/AnalysisReview)$/,
              },
              () => ({ path: "stub", namespace: "test" })
            );
            builder.onLoad({ filter: /.*/, namespace: "test" }, () => ({
              contents: `
        export const useUiText=()=>key=>key, getUiLocale=()=>"en", AnalysisReview=()=>null;
        export const timelineWaveform=()=>{throw Error("Unexpected audio access")};
      `,
            }));
          },
        },
      ],
    });
    const browser = await puppeteer.launch({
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
    try {
      const page = await browser.newPage();
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(String(error)));
      await page.setOfflineMode(true);
      await page.setContent("<main></main>");
      await page.addScriptTag({ content: built.outputFiles[0].text });
      await page.waitForSelector("summary", { timeout: 5000 }).catch(error => {
        expect(failures).toEqual([]);
        throw error;
      });
      await page.click("summary");
      const csv = (shares: number) =>
        cohortTemplate() +
        Array.from({ length: 6 }, (_, i) => {
          const date = Date.UTC(2025, 9, 1 + i * 3);
          return [
            "p" + i,
            "private-owner",
            "instagram",
            "food",
            "demo",
            "it",
            30,
            new Date(date).toISOString(),
            new Date(date + 86400000).toISOString(),
            i === 5 ? 2000 : 1000,
            i === 5 ? shares : 10,
            "",
            "original" + i,
            "organic",
            "yes",
          ].join(",");
        }).join("\n");
      const box = "input[type=checkbox]";
      const included = () => page.$eval(box, el => (el as HTMLInputElement).checked);
      const compare = async (data: string) => {
        await page.$eval(
          "input[type=file]",
          (node, data) => {
            const transfer = new DataTransfer();
            transfer.items.add(new File([data], "local.csv"));
            (node as HTMLInputElement).files = transfer.files;
            node.dispatchEvent(new Event("change", { bubbles: true }));
          },
          data
        );
        await page.waitForSelector("table");
        expect(await included()).toBe(false);
      };
      await compare(csv(2));
      await page.click(box);
      const links = await page.$$eval("a", els =>
        els.map(e => e.getAttribute("href"))
      );
      expect(links).toEqual([
        "/dashboard/script?experiment=payoff",
        "/dashboard/analyze?experiment=payoff",
        "/dashboard/coaching?experiment=payoff",
      ]);
      expect(await page.$eval("main", root => root.textContent)).not.toContain(
        "private-owner"
      );
      await page.click("a[href*='coaching']");
      // The source also has open details and an Analyzer link. Wait for the
      // route change before checking which CSV data survived the handoff.
      await page.waitForSelector("a[href*='coaching']", { hidden: true });
      await page.waitForSelector("details[open] a[href*='analyze']");
      expect(await page.$("table")).toBeNull();
      expect(await page.$$eval("a", els => els.map(e => e.getAttribute("href")))).toEqual(links.slice(0, 2));
      expect(await page.$eval("main", root => root.textContent)).not.toContain("private-owner");
      await page.click(box);
      await page.click("#refresh");
      expect(await page.$eval(box, el => (el as HTMLInputElement).checked)).toBe(false);
      expect(await page.$eval("main", el => el.textContent)).toContain("Hypothesis only");
      await page.click(box);
      await page.click("#refresh");
      expect(await page.$eval(box, el => (el as HTMLInputElement).checked)).toBe(true);

      // Replacing a comparison inside Coach supersedes the older URL test.
      // Refresh keeps only the derived signals and this row's explicit choice.
      await compare(csv(60));
      await page.click("#refresh");
      expect(await page.$("table")).toBeNull();
      expect(await included()).toBe(false);
      expect(await page.$("a[href$='experiment=opening']")).not.toBeNull();
      expect(await page.$eval("main", el => el.textContent)).toContain("Hypothesis only");
      await page.click(box);
      await page.click("#refresh");
      expect(await included()).toBe(true);
      expect(await page.$eval("main", el => el.textContent)).toContain("Above median");
      expect(await page.$eval("main", el => el.textContent)).not.toContain("private-owner");
      await compare(csv(2));
      await page.click(box);
      await page.click("#refresh");
      expect(await included()).toBe(true);
      expect(await page.$("a[href$='experiment=payoff']")).not.toBeNull();
      await page.click("a[href*='analyze']");
      const button = async (name: string) => {
        await page.waitForFunction(
          label =>
            Array.from(document.querySelectorAll("button")).some(
              button => button.textContent?.trim() === label
            ),
          {},
          name
        );
        await page.evaluate(
          label =>
            Array.from(document.querySelectorAll("button"))
              .find(button => button.textContent?.trim() === label)!
              .click(),
          name
        );
      };
      await button("Optimization brief");
      await page.waitForSelector("#optimization-source");
      const brief = () =>
        page.$eval(
          "#optimization-source",
          element => (element as HTMLTextAreaElement).value
        );
      expect(await brief()).toContain("EDITORIAL TEST at 2.00–6.00s");
      expect(await brief()).toContain("Prior organic post vs matched medians at 24 h");
      expect(await brief()).toContain("shares per 1,000 reached lower");
      expect(await brief()).not.toContain("private-owner");
      await button("Remove");
      await page.waitForSelector("input[type=checkbox]");
      await page.waitForSelector('[role="alert"]');
      expect(await page.$eval('[role="alert"]', el=>el.textContent)).toBe("Choose fewer improvements to continue.");
      const creationControls = () => page.$$eval("button", els =>
        els.filter(el => ["Optimize this video","Create optimization project"].includes(el.textContent?.trim() || ""))
           .map(el => el.disabled));
      expect(await creationControls()).toEqual([true, true]);
      await page.$eval("input[type=checkbox]", item =>
        (item as HTMLInputElement).click()
      );
      await page.waitForSelector('[role="alert"]', { hidden:true });
      expect(await creationControls()).toEqual([false, false]);
      const selected = await brief();
      expect(selected).toContain("Keep the result longer.");
      expect(selected).not.toContain("Simplify the opening.");
      expect(selected).not.toContain("EDITORIAL TEST");
      expect(selected).not.toContain("Prior organic post");
      await button("Optimize this video");
      await page.waitForFunction(
        () => document.querySelector("main")?.textContent === "Editor"
      );
      expect(
        await page.evaluate(() => (window as Window & { saved?: string }).saved)
      ).toBe(selected);
      expect(failures).toEqual([]);
    } finally {
      await browser.close();
    }
  },
  120000
);
