import chromium from "@sparticuz/chromium-min";
import { waitUntil } from "@vercel/functions";
import { randomBytes } from "node:crypto";
import puppeteer from "puppeteer-core";

const sites = "https://reelassati.kevinbiz.chatgpt.site";
const app = "https://www.reelassati.app";
const chromiumPack = "https://github.com/Sparticuz/chromium/releases/download/v158.0.0/chromium-v158.0.0-pack.x64.tar";
const allowedOrigins = new Set([app, sites, "https://reelassati.app", "https://reelassati.vercel.app"]);

async function render(callback: string, ticket: string, job: object) {
  try {
    const browser = await puppeteer.launch({
      executablePath: await chromium.executablePath(chromiumPack),
      args: chromium.args,
      headless: "shell",
      protocolTimeout: 280_000,
      timeout: 15_000,
    });
    try {
      const page = await browser.newPage();
      await page.setRequestInterception(true);
      page.on("request", request => {
        const url = new URL(request.url());
        if (
          url.origin === app ||
          url.origin === sites ||
          ["blob:", "data:"].includes(url.protocol)
        ) void request.continue();
        else void request.abort();
      });
      const response = await page.goto(`${app}/style-preview-renderer.html`, {
        timeout: 15_000,
        waitUntil: "load",
      });
      if (!response?.ok()) throw new Error("Style renderer could not load");
      await page.evaluate(async input => {
        const renderer = globalThis as unknown as {
          renderSavedStyle(input: object): Promise<void>;
        };
        await renderer.renderSavedStyle(input);
      }, { ...job, callback, ticket });
    } finally {
      await browser.close();
    }
  } catch {
    // Keep exception messages and any browser output out of deployment logs.
    await fetch(`${callback}/failure`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ticket}` },
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    }).catch(() => undefined);
  }
}

async function fetchStylePreview(request: Request) {
  const origin = request.headers.get("Origin");
  const reply = (status: number) => new Response(null, {
    status,
    headers: origin && allowedOrigins.has(origin) ? {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      Vary: "Origin",
    } : { Vary: "Origin" },
  });
  if (origin && !allowedOrigins.has(origin)) return reply(403);
  if (request.method === "OPTIONS") return reply(204);
  if (request.method !== "POST") return reply(405);
  const length = Number(request.headers.get("Content-Length"));
  if (length > 1024) return reply(400);
  const contents = await request.text().catch(() => "");
  if (!contents || contents.length > 1024) return reply(400);
  let body: {
    id?: string;
    ticket?: string;
  } | null = null;
  try {
    body = JSON.parse(contents);
  } catch {
    return reply(400);
  }
  if (
    typeof body?.id !== "string" || !/^[0-9a-f-]{36}$/.test(body.id) ||
    typeof body.ticket !== "string" || !/^[0-9a-f]{64}$/.test(body.ticket)
  ) return reply(400);
  const callback = `${sites}/api/internal/style-preview/${body.id}`;
  const executionTicket = randomBytes(32).toString("hex");
  const claim = await fetch(`${callback}/claim`, {
    method: "POST",
    headers: { Authorization: `Bearer ${body.ticket}`, "Content-Type": "application/json" },
    body: JSON.stringify({ executionTicket }),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!claim?.ok) {
    console.warn("Style preview claim failed", { status: claim?.status ?? null });
    return reply(claim?.status ?? 503);
  }
  const job = await claim.json() as object;
  waitUntil(render(callback, executionTicket, job));
  return reply(202);
}

export default { fetch: fetchStylePreview };
