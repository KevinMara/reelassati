import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function source(relativePath: string): string {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function filesUnder(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

describe("platform-wide functional invariants", () => {
  it("keeps public pricing, annual savings, and credit allowances centralized", () => {
    const pricingContract = source("../contracts/pricing.ts");
    const pricingPage = source("./pages/Pricing.tsx");
    const pricingTeaser = source("./sections/PricingTeaser.tsx");
    const server = source("../sites/server.ts");

    expect(pricingContract).toContain("monthlyPrice: 19");
    expect(pricingContract).toContain("annualTotal: 190");
    expect(pricingContract).toContain("monthlyCredits: 1_000");
    expect(pricingContract).toContain("monthlyCredits: 4_000");
    expect(pricingContract).toContain("monthlyCredits: 12_000");
    expect(pricingContract).toContain("singlePlatform: 8");
    expect(pricingContract).toContain("tiktokAndInstagram: 15");
    expect(pricingPage).toContain('from "@contracts/pricing"');
    expect(pricingPage).toContain("ANNUAL_BILLED_MONTHS");
    expect(pricingTeaser).toContain('from "@contracts/pricing"');
    expect(server).toContain('from "../contracts/pricing"');
    expect(server).toContain("customTrendResearchCreditCost(scope.platform)");
  });

  it("keeps user-created events durable and connected to publication planning", () => {
    const calendar = source("./pages/dashboard/CalendarPage.tsx");
    const contract = source("../contracts/workspace.ts");
    const server = source("../sites/server.ts");

    expect(calendar).toContain("New event");
    expect(calendar).toContain("workspace.calendarEvents");
    expect(calendar).toContain("Calendar event created");
    expect(calendar).toContain("Calendar event updated");
    expect(calendar).toContain("Calendar event deleted");
    expect(calendar).toContain("<Dialog");
    expect(calendar).toContain('to="/dashboard/publish"');
    expect(contract).toContain("calendarEvents: CalendarEvent[]");
    expect(server).toContain(
      "calendarEvents: normalizeCalendarEvents(candidate.calendarEvents)"
    );
  });

  it("keeps picker and drag-and-drop behavior on every upload surface", () => {
    const uploadSurfaces = [
      "./pages/ProvenanceDetector.tsx",
      "./pages/dashboard/VoiceNotes.tsx",
      "./pages/dashboard/VideoAnalyzer.tsx",
      "./pages/dashboard/ContentLibrary.tsx",
      "./pages/dashboard/EditorPage.tsx",
    ].map(source);
    const allPages = filesUnder(
      fileURLToPath(new URL("./pages", import.meta.url))
    )
      .filter(path => path.endsWith(".tsx"))
      .map(path => readFileSync(path, "utf8"));

    expect(
      allPages.reduce(
        (count, text) => count + (text.match(/type="file"/g) || []).length,
        0
      )
    ).toBe(6);
    expect(
      uploadSurfaces.reduce(
        (count, text) =>
          count + (text.match(/useFileDropZone\(/g) || []).length,
        0
      )
    ).toBeGreaterThanOrEqual(6);
    for (const text of uploadSurfaces) {
      expect(text).toContain("useFileDropZone(");
      expect(text).toContain("validateFileSelection(");
    }
  });

  it("routes large workspace media through multipart storage", () => {
    const validator = source("./lib/file-validation.ts");
    const client = source("./lib/platform-api.ts");
    const server = source("../sites/server.ts");
    expect(validator).not.toContain("MAX_UPLOAD_BYTES");
    expect(client).toContain("UPLOAD_PART_BYTES");
    expect(client).toContain("/api/assets/uploads");
    expect(server).toContain('from "../contracts/uploads"');
    expect(server).toContain("createMultipartUpload");
    expect(server).toContain("resumeMultipartUpload");
    expect(server).not.toContain("For direct AI analysis, trim or compress");
  });

  it("prevents native buttons from accidentally submitting a surrounding form", () => {
    const componentFiles = filesUnder(
      fileURLToPath(new URL(".", import.meta.url))
    ).filter(path => path.endsWith(".tsx") && !path.endsWith(".test.tsx"));
    const offenders: string[] = [];
    for (const path of componentFiles) {
      const text = readFileSync(path, "utf8");
      for (const match of text.matchAll(
        /<(?:button|motion\.button)\b[\s\S]*?>/g
      )) {
        if (!/\btype\s*=/.test(match[0])) {
          const line = text.slice(0, match.index).split("\n").length;
          offenders.push(`${path}:${line}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps every client API family connected to a Worker route", () => {
    const client = source("./lib/platform-api.ts");
    const server = source("../sites/server.ts");
    const endpointFamilies = Array.from(
      new Set(
        Array.from(client.matchAll(/['"`]\/api\/([a-z-]+)/g), match => match[1])
      )
    );
    expect(endpointFamilies).toEqual(
      expect.arrayContaining([
        "ai",
        "assets",
        "capabilities",
        "compliance",
        "projects",
        "provenance",
        "publishing",
        "referrals",
        "session",
        "support",
        "video",
        "workspace",
      ])
    );
    for (const family of endpointFamilies) {
      if (family === "styles") {
        expect(server).toContain("if (stylePreview) return startStylePreview(");
        continue;
      }
      expect(server).toContain(
        family === "projects" ? "const editBriefMatch" : `/api/${family}`
      );
    }
  });

  it("keeps the official contact flow public, durable, and free of product beta language", () => {
    const app = source("./App.tsx");
    const navbar = source("./components/Navbar.tsx");
    const contact = source("./pages/Support.tsx");
    const api = source("./lib/platform-api.ts");
    const server = source("../sites/server.ts");
    const compliance = source("../contracts/compliance.ts");
    const publicProductSource = [
      app,
      navbar,
      contact,
      api,
      server,
      compliance,
    ].join("\n");

    expect(app).toContain('<Route path="/contact" element={<Support />} />');
    expect(navbar).toContain('<NavItem to="/contact">');
    expect(contact).toContain("REELassati Support");
    expect(contact).toContain("reelassati@gmail.com");
    expect(contact).toContain("https://mail.google.com/mail/");
    expect(contact).toContain("setTicketDraft(result.ticketDraft ?? null)");
    expect(contact).toContain("action.message");
    expect(api).toContain(
      'requestJson<SupportChatResponse>("/api/support/chat"'
    );
    expect(server).toContain("CREATE TABLE IF NOT EXISTS support_tickets");
    expect(server).toContain('"moonshotai/kimi-k2.5"');
    expect(publicProductSource).not.toMatch(
      /\bbeta\b|closed-beta|private-testing/i
    );
  });

  it("keeps product feedback public and the owner inbox protected by the server", () => {
    const app = source("./App.tsx");
    const dashboard = source("./pages/Dashboard.tsx");
    const support = source("./pages/Support.tsx");
    const feedback = source("./components/feedback/FeedbackCenter.tsx");
    const api = source("./lib/platform-api.ts");
    const server = source("../api/support.ts");

    expect(app).toContain('<Route path="/feedback" element={<Feedback />} />');
    expect(dashboard).toContain('to: "/dashboard/feedback"');
    expect(support).toContain('to="/feedback"');
    expect(feedback).toContain("Technical context (captured automatically)");
    expect(feedback).toContain("Feedback inbox");
    expect(api).toContain('"feedback_list"');
    expect(api).toContain('"feedback_update"');
    expect(server).toContain("requireOwner(request, config)");
    expect(server).toContain("FEEDBACK_OWNER_EMAILS");
    expect(server).toContain('category: "in.(bug,feedback)"');
  });

  it("keeps the Vercel client deploy free of accidental legacy functions", () => {
    const vercel = JSON.parse(source("../vercel.json")) as {
      buildCommand?: string;
      outputDirectory?: string;
      rewrites?: Array<{ source?: string; destination?: string }>;
    };
    const packageJson = JSON.parse(source("../package.json")) as {
      scripts?: Record<string, string>;
    };

    expect(vercel.buildCommand).toBe("npm run build:client");
    expect(vercel.outputDirectory).toBe("dist/client");
    expect(packageJson.scripts?.["build:client"]).toBe("vite build");
    expect(vercel.rewrites).not.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ destination: "/api/$1" }),
      ])
    );
    expect(readdirSync(new URL("../api", import.meta.url)).sort()).toEqual([
      "style-preview.ts",
      "support.ts",
      "trends-weekly.ts",
    ]);
    expect(source("../api/support.ts")).toContain(
      "export default { fetch: handleSupport }"
    );
    expect(
      readdirSync(new URL("../legacy-api", import.meta.url)).length
    ).toBeGreaterThan(0);
    expect(vercel).toMatchObject({ crons: [] });
  });

  it("keeps weekly trends internal and charges every completed custom research", () => {
    const trends = source("./pages/dashboard/TrendsPage.tsx");
    const server = source("../sites/server.ts");
    const cron = source("../api/trends-weekly.ts");

    expect(trends).toContain("Weekly viral shorts");
    expect(trends).toContain("credits when completed");
    expect(trends).toContain("All short-form styles");
    expect(trends).toContain("Overall performance");
    expect(trends).toContain("Organic brand posts");
    expect(trends).toContain("trend.brandName");
    expect(trends).not.toMatch(/reload free|0 credits|identical scan/i);
    expect(server).toContain("requireCreditReservation");
    expect(server).toContain('category: "trend-research"');
    expect(server).toContain('"moonshotai/kimi-k2.5"');
    expect(server).toContain('type: "openrouter:web_search"');
    expect(server).toContain("max_uses");
    expect(server).not.toContain("citationFallbackTrendCandidates");
    expect(server).not.toContain("refreshWeeklyTrendFeed");
    expect(server).toContain("automaticResearchEnabled: false");
    expect(server).not.toContain("On-demand weekly trend bootstrap failed");
    expect(server).toContain("TREND_MIN_VIEWS");
    expect(server).toContain("candidate.organicBrandPromotion !== true");
    expect(server).toContain("candidate.paidAd !== false");
    expect(server).toContain('? ["tiktok", "instagram"]');
    expect(server).toContain("return availableCredits(env, user)");
    expect(server).not.toContain("TREND_STARTER_CREDITS");
    expect(server).not.toContain("TREND_PERSONAL_CACHE_MS");
    expect(cron).toContain("automatic-research-disabled");
  });

  it("keeps Analytics grounded while allowing one or several chart metrics", () => {
    const analytics = source("./pages/dashboard/AnalyticsPage.tsx");
    const analyticsData = source("./lib/analytics.ts");

    expect(analytics).toMatch(
      /ui\("Your last"\)[\s\S]{0,40}\{rangeDays\}[\s\S]{0,40}ui\("days"\)/
    );
    expect(analytics).toMatch(
      /aria-label=(?:"Analytics time range"|\{ui\("Analytics time range"\)\})/
    );
    expect(analytics).toContain("setRangeDays(range.days)");
    expect(analytics).toContain("selectedMetrics.map");
    expect(analytics).toContain("aria-pressed={selected}");
    expect(analytics).toContain("current.length === 1");
    expect(analytics).toContain("<LineChart");
    expect(analytics).toContain("Every point comes from your");
    expect(analyticsData).toContain("workspace.assets.forEach");
    expect(analyticsData).toContain("workspace.scripts.forEach");
    expect(analyticsData).not.toMatch(/Math\.random|estimated|mock/i);
  });

  it("uses one server-owned Stripe and credit ledger across paid AI tools", () => {
    const dashboard = source("./pages/Dashboard.tsx");
    const billingPage = source("./pages/dashboard/BillingPage.tsx");
    const api = source("./lib/platform-api.ts");
    const server = source("../sites/server.ts");
    const billing = source("../sites/billing.ts");

    expect(dashboard).toContain('path="/billing"');
    expect(dashboard).toContain("CreditBalanceChip");
    expect(billingPage).toMatch(/Plan credits\s+refresh monthly/);
    expect(billingPage).toContain("purchased top-ups roll over");
    expect(api).toContain('"/api/billing/checkout"');
    expect(api).toContain('"/api/billing/topup-checkout"');
    expect(api).toContain('"/api/billing/portal"');
    expect(billingPage).toContain("automaticCheckout.current === selection");
    expect(billingPage).toContain("void openCheckout(selectedPlan)");
    expect(server).toContain('"/api/billing/stripe-webhook"');
    expect(server).toContain("runPaidAiAction");
    expect(server).toContain("workspace.profile.credits = 0");
    expect(billing).toContain("verifyStripeSignature");
    expect(billing).toContain("operation_key TEXT NOT NULL UNIQUE");
    expect(billing).toContain("releaseCreditReservation");
    expect(billing).not.toContain("VITE_STRIPE_SECRET");
  });

  it("uses public SaaS authentication and sends bearer tokens to the product API", () => {
    const app = source("./App.tsx");
    const auth = source("./hooks/useAuth.tsx");
    const runtime = source("./lib/runtime.ts");
    const api = source("./lib/platform-api.ts");

    expect(runtime).toContain('hostname.endsWith(".vercel.app")');
    expect(runtime).toContain('"https://reelassati.kevinbiz.chatgpt.site"');
    expect(runtime).toContain("VITE_PLATFORM_API_ORIGIN");
    expect(app).toMatch(/if \(!user\) return \(\s*<Navigate to=\{studioSignIn\(location\.pathname, location\.search, intentionalLogout\)\} replace \/>/);
    expect(app).toContain('<Route path="/auth/login" element={<Login />} />');
    expect(source("./pages/Dashboard.tsx")).toContain("resolveSavedProject(");
    expect(auth).toContain("signInWithPassword");
    expect(auth).toContain("signInWithOAuth");
    expect(auth).toContain('"google", "apple", "azure", "github"');
    expect(auth).toContain("Promise.allSettled");
    expect(auth).toContain('event === "PASSWORD_RECOVERY"');
    expect(auth).toContain('"https://www.reelassati.app"');
    expect(auth).toContain(
      "Account services are temporarily unavailable. Please try again in a moment."
    );
    expect(api).toContain(
      "Authorization: `Bearer ${activeSession.access_token}`"
    );
    expect(api).toContain("recoverRejectedSession");
    expect(api).toContain("response.status === 401");
    expect(source("./providers/workspace.tsx")).toContain('"Sign in"');
  });

  it("rejects HTML fallbacks and reports real upload progress", () => {
    const api = source("./lib/platform-api.ts");
    expect(api).toContain('contentType.includes("json")');
    expect(api).toContain("request.upload.onprogress");
    expect(api).toContain("event.lengthComputable");
    expect(api).not.toContain("onProgress?.(5)");
  });

  it("keeps theme state synchronized and applies it before first paint", () => {
    const theme = source("./hooks/useTheme.ts");
    const html = source("../index.html");
    expect(theme).toContain("useSyncExternalStore");
    expect(theme).toContain('window.addEventListener("storage"');
    expect(theme).toContain('media.addEventListener("change"');
    expect(html).toMatch(/localStorage\.getItem\(['"]theme['"]\)/);
    expect(html).toContain("prefers-color-scheme: dark");
  });

  it("keeps route fallbacks, delayed hash targets, and the connected media tray", () => {
    const app = source("./App.tsx");
    const dashboard = source("./pages/Dashboard.tsx");
    const library = source("./pages/dashboard/ContentLibrary.tsx");
    const mediaTray = source("./components/studio/StudioMediaTray.tsx");
    expect(app).toContain("if (retry < 40)");
    expect(app).toContain(
      '<Route path="*" element={<Navigate to="/" replace />} />'
    );
    expect(dashboard).toContain("<StudioMediaTray key={path} />");
    expect(dashboard).toContain('to="/dashboard#recent-activity"');
    expect(dashboard).toContain('id="recent-activity"');
    expect(library).toContain("searchInputRef.current?.focus()");
    expect(mediaTray).toContain("Connected media");
    expect(mediaTray).toContain("/dashboard/edit?asset=");
  });

  it("keeps heavy Studio tools route-split behind an accessible fallback", () => {
    const dashboard = source("./pages/Dashboard.tsx");
    expect(dashboard.replace(/\s+/g, "")).toContain(
      'constEditorPage=lazy(()=>loadEditorModule(()=>import("./dashboard/EditorPage")))'
    );
    expect(dashboard).not.toMatch(/^\s*import\s+.*from\s+["']\.\/dashboard\/EditorPage["']/m);
    expect(dashboard).toContain(
      'const VideoGenerator = lazy(() => import("./dashboard/VideoGenerator"))'
    );
    expect(dashboard).toContain("<Suspense fallback={<StudioPageFallback />}>");
    expect(dashboard).toMatch(
      /aria-label=(?:"Loading Studio tool"|\{ui\("Loading Studio tool"\)\})/
    );
  });

  it("keeps subtle Studio rewards grounded in real workspace activity", () => {
    const dashboard = source("./pages/Dashboard.tsx");
    const momentum = source("./components/studio/WorkspaceMomentum.tsx");
    const progress = source("./lib/workspace-progress.ts");
    const styles = source("./index.css");

    expect(dashboard).toContain("<WorkspaceMomentum");
    expect(momentum).toContain("Weekly momentum");
    expect(momentum).toContain("Time reclaimed · estimate");
    expect(progress).toContain("weekActivity.reduce");
    expect(dashboard).toMatch(
      /aria-label=(?:"Studio setup progress"|\{ui\("Studio setup progress"\)\})/
    );
    expect(dashboard).toContain('className="studio-route-enter"');
    expect(styles).toContain("@media (prefers-reduced-motion: reduce)");
    expect(styles).toContain(".studio-action-card:hover");
    expect(styles).not.toContain("confetti");
  });

  it("keeps clipboard fallback and reliable object-URL downloads", () => {
    const clipboard = source("./lib/clipboard.ts");
    const allSource = filesUnder(fileURLToPath(new URL(".", import.meta.url)))
      .filter(path => /\.(ts|tsx)$/.test(path) && !path.endsWith(".test.ts"))
      .map(path => readFileSync(path, "utf8"))
      .join("\n");
    expect(clipboard).toContain("navigator.clipboard?.writeText");
    expect(clipboard).toContain('document.execCommand("copy")');
    expect((allSource.match(/navigator\.clipboard/g) || []).length).toBe(2);
    expect(source("./providers/workspace.tsx")).toContain(
      "window.setTimeout(() => URL.revokeObjectURL(url), 0)"
    );
    expect(source("./pages/dashboard/EditorPage.tsx")).toContain(
      "window.setTimeout(() => URL.revokeObjectURL(href), 0)"
    );
  });

  it("keeps authoritative reloads and deleted-asset references consistent", () => {
    const workspace = source("./providers/workspace.tsx");
    const server = source("../sites/server.ts");
    const refreshBlock = workspace.slice(
      workspace.indexOf("const refresh = useCallback"),
      workspace.indexOf(
        "useEffect(() =>",
        workspace.indexOf("const refresh = useCallback")
      )
    );
    expect(refreshBlock).toContain("mutationRef.current += 1");
    expect(refreshBlock).toContain("setWorkspaceUnsaved(false)");
    expect(server).toContain("const availableAssetIds = new Set");
    expect(server).toContain("availableAssetIds.has(clip.assetId)");
    expect(server).toContain("availableAssetIds.has(post.mediaAssetId)");
  });

  it("keeps media controls named and provides caption or transcript alternatives", () => {
    const editor = source("./pages/dashboard/EditorPage.tsx");
    const voice = source("./pages/dashboard/VoiceNotes.tsx");
    const video = source("./pages/dashboard/VideoGenerator.tsx");
    expect(editor).toContain("TimelinePreview");
    expect(source("./components/studio/TimelinePreview.tsx")).toContain(
      'kind="captions"'
    );
    expect(voice).toContain("voice-source-description");
    expect(voice).toContain("generated-speech-transcript");
    expect(video).toContain("generated-video-caption-status");
    expect(video).toContain("Clip continuity");
    expect(video).toContain("continuitySourceJobId");
    expect(video).toContain("Continue this clip");
    expect(video).not.toContain("Cost estimate");
    expect(video).not.toContain("Real job tracking");
  });

  it("keeps named image, video, and audio creation connected to Library and Edit", () => {
    const dashboard = source("./pages/Dashboard.tsx");
    const image = source("./pages/dashboard/ImageGenerator.tsx");
    const video = source("./pages/dashboard/VideoGenerator.tsx");
    const voice = source("./pages/dashboard/VoiceNotes.tsx");
    const editor = source("./pages/dashboard/EditorPage.tsx");
    const library = source("./pages/dashboard/ContentLibrary.tsx");
    const api = source("./lib/platform-api.ts");
    const server = source("../sites/server.ts");

    expect(dashboard).toContain('path="/image"');
    expect(dashboard).toContain("creator-tools-navigation");
    expect(image).toContain("Image name");
    expect(image).toContain("platformApi.generateImage");
    expect(video).toContain("Video name");
    expect(voice).toContain("Audio name");
    expect(editor).toContain("EditorCreationDock");
    expect(source("./components/studio/EditorCreationDock.tsx")).toContain(
      "EditorMediaLibrary"
    );
    expect(editor).toContain("addAssetToTimeline");
    expect(editor).toContain("addLibraryAssetAtPlayhead");
    expect(editor).toContain('searchParams.get("asset")');
    expect(image).toMatch(
      /label=(?:"Add image to Edit"|\{ui\("Add image to Edit"\)\})/
    );
    expect(video).toMatch(
      /label=(?:"Add video to Edit"|\{ui\("Add video to Edit"\)\})/
    );
    expect(voice).toMatch(
      /label=(?:"Add audio to Edit"|\{ui\("Add audio to Edit"\)\})/
    );
    expect(library).toMatch(/label=(?:"Use in Edit"|\{ui\("Use in Edit"\)\})/);
    expect(library).toContain("platformApi.renameAsset");
    expect(api).toContain('"/api/ai/image"');
    expect(server).toContain('url.pathname === "/api/ai/image"');
    expect(server).toContain("OPENROUTER_IMAGE_MODEL");
  });

  it("carries saved scripts into video and voice workflows without copying", () => {
    const script = source("./pages/dashboard/ScriptGenerator.tsx");
    const video = source("./pages/dashboard/VideoGenerator.tsx");
    const voice = source("./pages/dashboard/VoiceNotes.tsx");
    const library = source("./pages/dashboard/ContentLibrary.tsx");

    expect(script).toContain('ui("Video Generator")');
    expect(script).toContain('saveEdits("video")');
    expect(script).toContain("Make voiceover");
    expect(video).toContain('searchParams.get("script")');
    expect(video).toContain("scriptForVideo(requestedScript)");
    expect(video).not.toContain("fullScript.slice(");
    expect(video).toContain("template?.buildPrompt(scene)");
    expect(video).toMatch(/<textarea\s+id="director-dialogue"/);
    expect(video).not.toContain("setDuration(next.defaultDuration)");
    expect(video).toContain("!aspectChosen.current");
    expect(video).toContain('clipMode === "new" || seconds >= 4');
    expect(voice).toContain('searchParams.get("script")');
    expect(voice).toContain("requestedScript?.fullScript ??");
    expect(library).toContain("/dashboard/script?script=");
  });

  it("keeps registration terms while analysis starts from a chosen source without repeated declarations", () => {
    const analyzer = source("./pages/dashboard/VideoAnalyzer.tsx");
    const signup = source("./pages/Signup.tsx");
    expect(analyzer).not.toContain("analysisAuthorized");
    expect(analyzer).not.toContain("I'm authorized to provide this video");
    expect(analyzer).not.toContain(
      "I am authorized to import and submit this video"
    );
    expect(analyzer).not.toMatch(/platform\s+terms and privacy information/);
    expect(analyzer).toContain("!sourceReady || analyzing || !analysisReady");
    expect(signup).toContain("termsAccepted");
    expect(signup).toContain('to="/terms"');
    expect(signup).toContain('to="/privacy"');
  });

  it("keeps the editor transport connected to the actual media preview", () => {
    const editor = source("./pages/dashboard/EditorPage.tsx");
    expect(editor).toContain("TimelinePreview");
    const preview = source("./components/studio/TimelinePreview.tsx");
    expect(preview).toContain("createPreviewMediaTransport(media)");
    const transport = source("./lib/preview-media.ts");
    expect(transport).toContain("media.play()");
    expect(transport).toContain("media.pause()");
    expect(transport).toContain("media.currentTime = sourceTime");
    expect(transport).toContain("media.playbackRate =");
    expect(preview).toContain("media.volume =");
  });

  it("keeps referral rewards pending unless billing sends a signed event", () => {
    const referral = source("./pages/dashboard/ReferralPage.tsx");
    const server = source("../sites/server.ts");
    expect(referral).toContain("billingVerificationConfigured");
    expect(referral).toContain(
      "Referral credits activate with verified paid-plan billing."
    );
    expect(server).toContain("REFERRAL_BILLING_WEBHOOK_SECRET");
    expect(server).toContain('request.headers.get("x-reelassati-signature")');
    expect(server).toContain("payment_event_id IS NULL");
    expect(server).toContain("This billing event has already been processed");
  });
});
