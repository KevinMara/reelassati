import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import {
  BILLING_OPERATION_LABELS,
  isBillingInterfaceDescription,
} from "@contracts/billing-ui";
import { useTranslation } from "react-i18next";
import { StudioSelect } from "@/components/ui/studio-select";
import { useWorkspace } from "@/providers/workspace";
import { REVISION_LABEL } from "@contracts/revision-tariff";
import { CreditPlanner } from "@/components/studio/CreditPlanner";
import posthog from "@/lib/posthog";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  Check,
  Coins,
  Gauge,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  AI_CREDIT_COSTS,
  aiCreditCosts,
  SMALL_REVISION_CREDITS,
  speechCreditRate,
  CREDIT_TOP_UPS,
  PLAN_NAME_BY_ID,
  isBillingCycle,
  isPlanId,
  type BillingActivityItem,
  type BillingCycle,
  type BillingSummary,
  type CreditTopUpId,
  type PlanId,
} from "@contracts/billing";
import { PUBLIC_PLAN_PRICING } from "@contracts/pricing";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { platformApi } from "@/lib/platform-api";

const PLAN_IDS: PlanId[] = ["creator", "pro", "studio"];

function formatDate(value: string | null, locale: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function actionLabel(category: string): string {
  return BILLING_OPERATION_LABELS[category] || category.replace(/-/g, " ");
}

export function CreditActivityAmount({
  amount,
  status,
}: Pick<BillingActivityItem, "amount" | "status">) {
  const ui = useUiText();
  const released = amount < 0 && status === "released";
  const reserved = amount < 0 && status === "reserved";
  const pendingOrReleased = released || reserved;
  return (
    <span className="inline-flex max-w-[50%] shrink-0 flex-wrap items-baseline justify-end gap-x-1.5 text-end text-xs font-medium">
      {pendingOrReleased && (
        <span>{released ? ui("No charge") : ui("On hold")}</span>
      )}
      <span
        className={`font-mono ${amount >= 0 ? "text-emerald-500" : released ? "text-foreground/70 line-through" : "text-foreground"}`}
      >
        {amount > 0 ? "+" : ""}
        {(pendingOrReleased ? -amount : amount).toLocaleString(getUiLocale())}
      </span>
    </span>
  );
}

export default function BillingPage() {
  const { capabilities } = useWorkspace();
  const specialist = capabilities.specialistModels === true;
  const rates = aiCreditCosts(specialist);
  const ui = useUiText();
  const { i18n } = useTranslation("ui");
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const [searchParams] = useSearchParams();
  const [summary, setSummary] = useState<BillingSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selectedPlan = searchParams.get("plan") || "";
  const selectedCycle = searchParams.get("cycle") || "";
  const [billingCycle, setBillingCycle] = useState<BillingCycle>(
    isBillingCycle(selectedCycle) ? selectedCycle : "monthly"
  );
  const checkoutState = searchParams.get("checkout");
  const sessionId = searchParams.get("session_id");
  const [paymentState, setPaymentState] = useState<string>("checking");
  const automaticCheckout = useRef<string | null>(null);
  const checkoutInFlight = useRef(false);
  useEffect(() => {
    if (checkoutState !== "success" || !sessionId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const confirm = async () => {
      try {
        const { status } = await platformApi.checkoutStatus(sessionId);
        if (!active) return;
        setPaymentState(status);
        if (status === "complete") {
          const result = await platformApi.billingSummary();
          if (active) setSummary(result.billing);
          return;
        }
        if (status === "expired") return;
      } catch {
        if (!active) return;
        setPaymentState("unconfirmed");
      }
      if (++attempt < 6)
        timer = setTimeout(
          () => void confirm(),
          Math.min(15_000, 2_000 * 2 ** attempt)
        );
    };
    void confirm();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [checkoutState, sessionId]);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await platformApi.billingSummary();
      setSummary(result.billing);
      if (checkoutState === "success" && sessionId) {
        const confirmation = await platformApi
          .checkoutStatus(sessionId)
          .catch(() => null);
        if (confirmation) setPaymentState(confirmation.status);
      }
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Billing details could not be loaded."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    posthog?.capture("plans_viewed");
    let active = true;
    void platformApi
      .billingSummary()
      .then(result => {
        if (active) setSummary(result.billing);
      })
      .catch((cause: unknown) => {
        if (!active) return;
        setError(
          cause instanceof Error
            ? cause.message
            : "Billing details could not be loaded."
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const includedAllocation = summary?.plan?.monthlyCredits || 0;
  const includedPercent = useMemo(
    () =>
      includedAllocation > 0
        ? Math.min(
            100,
            Math.round(
              ((summary?.includedCredits || 0) / includedAllocation) * 100
            )
          )
        : 0,
    [includedAllocation, summary?.includedCredits]
  );

  const openCheckout = useCallback(
    async (planId: PlanId) => {
      if (checkoutInFlight.current) return;
      checkoutInFlight.current = true;
      setBusy(`plan:${planId}`);
      setError(null);
      try {
        const { checkoutUrl } = await platformApi.createSubscriptionCheckout(
          planId,
          billingCycle
        );
        posthog?.capture("checkout_opened", {
          kind: "subscription",
          planId,
          billingCycle,
        });
        window.location.assign(checkoutUrl);
      } catch (cause) {
        checkoutInFlight.current = false;
        setError(
          cause instanceof Error ? cause.message : "Checkout could not open."
        );
        setBusy(null);
      }
    },
    [billingCycle]
  );

  useEffect(() => {
    if (
      loading ||
      !summary?.configured ||
      (summary.canUseCredits && summary.creditAccess !== "operator") ||
      (summary.plan &&
        !["canceled", "incomplete_expired", "inactive"].includes(
          summary.plan.status
        )) ||
      !isPlanId(selectedPlan) ||
      !isBillingCycle(selectedCycle)
    )
      return;

    const selection = `${selectedPlan}:${selectedCycle}`;
    if (automaticCheckout.current === selection) return;
    automaticCheckout.current = selection;
    void openCheckout(selectedPlan);
  }, [loading, selectedCycle, selectedPlan, summary, openCheckout]);

  const openTopUp = async (topUpId: CreditTopUpId) => {
    if (checkoutInFlight.current) return;
    checkoutInFlight.current = true;
    setBusy(`topup:${topUpId}`);
    setError(null);
    try {
      const { checkoutUrl } = await platformApi.createTopUpCheckout(topUpId);
      posthog?.capture("checkout_opened", { kind: "topup", topUpId });
      window.location.assign(checkoutUrl);
    } catch (cause) {
      checkoutInFlight.current = false;
      setError(
        cause instanceof Error ? cause.message : "Checkout could not open."
      );
      setBusy(null);
    }
  };

  const openPortal = async () => {
    setBusy("portal");
    setError(null);
    try {
      const { portalUrl } = await platformApi.createBillingPortal();
      window.location.assign(portalUrl);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Billing portal could not open."
      );
      setBusy(null);
    }
  };

  const claimOwnerRefill = async () => {
    setBusy("owner-refill");
    setError(null);
    try {
      const { billing } = await platformApi.claimOwnerRefill();
      setSummary(billing);
      window.dispatchEvent(new Event("reelassati:credits-changed"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : ui("Save failed")
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-5 flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">
            {ui("Plan & credits")}
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">
            {ui(
              "One transparent REELassati balance for every AI tool. Plan credits refresh monthly; purchased top-ups roll over."
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 self-start rounded-lg border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-primary/40 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          {ui("Refresh")}
        </button>
      </div>

      {checkoutState === "success" && sessionId ? (
        <div
          role="status"
          className={`mb-5 flex items-start gap-3 rounded-xl border p-4 text-sm ${paymentState === "complete" ? "border-emerald-500/25 bg-emerald-500/10" : "border-primary/25 bg-primary/5"}`}
        >
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <p>
            {paymentState === "complete"
              ? ui(
                  "Payment confirmed. Your credits are ready—let’s create something."
                )
              : paymentState === "expired"
                ? ui("This checkout expired. You can start a new purchase.")
                : ui(
                    "Confirming your payment and credits. This page checks automatically; delayed payment methods may take longer."
                  )}
          </p>
        </div>
      ) : null}
      {error ? (
        <div
          role="alert"
          className="mb-5 rounded-xl bg-destructive/10 p-4 text-sm text-destructive"
        >
          {error}
        </div>
      ) : null}
      <PlanChooser
        imageCost={rates.image1K}
        billingCycle={billingCycle}
        setBillingCycle={setBillingCycle}
        selectedPlan={isPlanId(selectedPlan) ? selectedPlan : null}
        busy={busy}
        disabled={!summary?.configured}
        onChoose={openCheckout}
        summary={summary}
        onManage={openPortal}
      />
      {summary?.creditAccess === "operator" && (
        <p
          role="status"
          className="mt-4 rounded-xl border border-primary/30 bg-primary/5 p-4 text-sm"
        >
          {ui(
            "AI access is enabled for this account. Generations use your available credits; no paid subscription is active."
          )}
        </p>
      )}
      {summary?.ownerRefillAvailable && (
        <button
          type="button"
          className="mt-4 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2 text-sm font-medium hover:border-primary focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
          disabled={loading || busy !== null}
          onClick={() => void claimOwnerRefill()}
        >
          {ui("Add credits")} · {new Intl.NumberFormat(locale).format(1000)}
        </button>
      )}

      <section className="mt-5 rounded-lg border border-border bg-surface p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <Sparkles className="h-4 w-4 shrink-0 text-primary" />
          <div>
            <h2 className="text-sm font-medium">{ui("Credit top-ups")}</h2>
            <p className="text-sm text-foreground/70">
              {ui(
                "Extra credits at a lower unit price than any plan. Yours to keep across renewals, with an active subscription."
              )}
            </p>
          </div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {(Object.keys(CREDIT_TOP_UPS) as CreditTopUpId[]).map((id, index) => {
            const pack =
              summary?.topUps.find(item => item.id === id) ||
              CREDIT_TOP_UPS[id];
            const available = summary?.topUps.find(
              item => item.id === id
            )?.available;
            return (
              <article
                key={id}
                className="group rounded-lg border border-border bg-background p-4 text-left transition-colors hover:border-primary/40"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xl font-semibold tabular-nums">
                      {pack.credits.toLocaleString(getUiLocale())}
                    </p>
                    <p className="text-xs text-foreground/70">
                      {ui("credits")}
                    </p>
                  </div>
                  {index === 2 ? (
                    <span className="rounded-md bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
                      {ui("Best credit value")}
                    </span>
                  ) : null}
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <span className="text-sm font-medium">
                    {pack.price.toFixed(2)} USD
                  </span>
                  {busy === `topup:${id}` ? (
                    <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  ) : (
                    <ArrowRight className="h-4 w-4 text-primary transition-transform group-hover:translate-x-0.5" />
                  )}
                </div>
                <p className="mt-2 text-xs text-muted-foreground">
                  {((pack.price / pack.credits) * 1000).toFixed(2)}{" "}
                  {ui("USD per 1,000 credits")}
                </p>
                <p className="mt-2 text-xs leading-relaxed text-foreground/80">
                  {id === "boost"
                    ? ui(
                        "Covers one 15-second 720p video with audio, plus 100 credits."
                      )
                    : id === "momentum"
                      ? ui(
                          "Room for two 15-second 720p videos with audio, plus 200 credits."
                        )
                      : ui(
                          "Room for five 15-second 720p videos with audio, plus 500 credits."
                        )}
                </p>
                <button
                  type="button"
                  onClick={() => void openTopUp(id)}
                  disabled={
                    !summary?.configured ||
                    !summary?.canUseCredits ||
                    !available ||
                    busy !== null
                  }
                  className="mt-3 w-full rounded-lg bg-primary/15 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/25 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {busy === `topup:${id}`
                    ? ui("Opening…")
                    : summary && !summary.configured
                      ? ui("Purchases opening soon")
                      : summary &&
                          (!summary.canUseCredits ||
                            summary.creditAccess === "operator")
                        ? ui("Active plan required")
                        : ui("Add credits")}
                </button>
              </article>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-foreground/65">
          {ui(
            "Displayed prices exclude tax. Applicable VAT or sales tax is calculated and added at checkout from your billing details."
          )}
        </p>
      </section>

      <div className="mt-4 grid gap-4 lg:grid-cols-[.8fr_1.2fr]">
        <section className="relative overflow-hidden rounded-lg border border-primary/15 bg-primary/[0.025] p-5">
          <div className="relative flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-foreground/65">
                {ui("Available now")}
              </p>
              <div className="mt-3 flex items-center gap-3">
                <Coins className="h-5 w-5 text-primary" />
                <span className="text-2xl font-semibold tracking-tight tabular-nums">
                  {loading
                    ? "—"
                    : (summary?.availableCredits || 0).toLocaleString(
                        getUiLocale()
                      )}
                </span>
              </div>
              <p className="mt-2 text-sm text-foreground/70">
                {ui("REELassati credits")}
              </p>
            </div>
            {summary?.plan ? (
              <span className="rounded-pill border border-primary/25 bg-background/70 px-3 py-1.5 text-xs font-medium text-primary backdrop-blur">
                {summary.plan.name} · {summary.plan.status.replace(/_/g, " ")}
              </span>
            ) : null}
          </div>
          {!!summary?.adjustmentDebt && (
            <p className="relative mt-4 text-sm text-foreground/75">
              {summary.adjustmentDebt.toLocaleString(getUiLocale())}{" "}
              {ui(
                "credits deducted for a payment refund or dispute. Your available balance includes this adjustment."
              )}
            </p>
          )}
          <div className="relative mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-xs text-foreground/70">{ui("Plan credits")}</p>
              <p className="mt-1 text-xl font-semibold">
                {(summary?.includedCredits || 0).toLocaleString(getUiLocale())}
              </p>
              <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/10">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-700"
                  style={{ width: `${includedPercent}%` }}
                />
              </div>
            </div>
            <div className="rounded-lg border border-border bg-background/60 p-3">
              <p className="text-xs text-foreground/70">
                {ui("Rollover top-ups")}
              </p>
              <p className="mt-1 text-xl font-semibold">
                {(summary?.topUpCredits || 0).toLocaleString(getUiLocale())}
              </p>
              <p className="mt-3 text-xs text-foreground/70">
                {ui("Extra credits stay in your balance.")}
              </p>
            </div>
          </div>
        </section>
        <UsageChart summary={summary} loading={loading} />
      </div>

      <CreditPlanner specialist={specialist} />

      <div className="mt-4 grid gap-4 lg:grid-cols-[.85fr_1.15fr]">
        <section className="rounded-lg border border-border bg-surface p-5">
          <div className="flex items-center gap-2">
            <Gauge className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-medium">{ui("Credit guide")}</h2>
          </div>
          <p className="mt-2 text-xs text-foreground/60">
            {specialist
              ? ui("Voice costs depend on text length and round up to whole credits, with a minimum of 1. Transcription counts each started minute.")
              : ui("Voice rates: multilingual voices / existing language-specific voices. Voice is charged for the actual text length, rounded up to whole credits (minimum 1). Transcription is charged per started minute.")
            }
          </p>
          <div className="mt-4 space-y-2 text-sm">
            {[
              [ui("Script"), `${rates.script}`],
              [ui("Trend research · one / both platforms"), "8 / 15"],
              [ui("AI edit plan"), `${AI_CREDIT_COSTS.editPlan}`],
              ...(specialist ? [
                [ui(REVISION_LABEL), String(SMALL_REVISION_CREDITS)],
                ["Voxtral · " + ui("Standard narration · 1,000 characters"), String(rates.speechPerThousandCharacters)],
                ["ElevenLabs · " + ui("Voice · each 1,000 characters"), String(speechCreditRate())],
                ["MiniMax · " + ui("Voice · each 1,000 characters"), String(speechCreditRate("English_Graceful_Lady"))],
                [ui("15s video · 720p, no audio").replace("720p", "1080p"), String(rates.video1080pPerSecond * 15)],
                [ui("15s video · 720p with audio").replace("720p", "1080p"), String(rates.video1080pWithAudioPerSecond * 15)],
              ] : []),
              [ui("1K image"), `${rates.image1K}`],
              [ui("2K image"), `${rates.image2K}`],
              ...(specialist ? [] : [[
                ui("Voice · each 1,000 characters"),
                `${speechCreditRate()} / ${speechCreditRate("English_Graceful_Lady")}`,
              ]]),
              [
                ui("Video analysis · minute"),
                `${AI_CREDIT_COSTS.videoAnalysisPerMinute}`,
              ],
              [
                ui("Transcription · minute"),
                `${AI_CREDIT_COSTS.transcriptionPerMinute}`,
              ],
              [
                ui("15s video · 720p, no audio"),
                `${rates.video720pPerSecond * 15}`,
              ],
              [
                ui("15s video · 720p with audio"),
                `${rates.video720pWithAudioPerSecond * 15}`,
              ],
              [
                ui("Continue 15s · 720p / 1080p"),
                `${AI_CREDIT_COSTS.continuation720p15Seconds} / ${AI_CREDIT_COSTS.continuation1080p15Seconds}`,
              ],
            ].map(([label, value]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-4 rounded-lg bg-background px-3 py-2.5"
              >
                <span className="text-foreground/60">{label}</span>
                <span className="shrink-0 whitespace-nowrap font-mono text-xs font-medium text-primary">
                  {value} cr
                </span>
              </div>
            ))}
          </div>
          {speechCreditRate() < AI_CREDIT_COSTS.speechPerThousandCharacters && (
            <p className="mt-3 text-xs text-foreground/60">
              {ui(
                "Voice launch rate through 19 October 2026, 15:00 UTC. After that, multilingual voice costs 20 credits per 1,000 characters, proportional to text length."
              )}
            </p>
          )}
        </section>

        <section className="rounded-lg border border-border bg-surface p-5">
          <h2 className="text-sm font-medium">
            {ui("What can your credits create?")}
          </h2>
          <p className="mt-2 text-sm text-foreground/70">
            {ui("With your current balance, choose up to one of these:")}
          </p>
          <div className="my-4 grid grid-cols-2 gap-3">
            {[
              [ui("scripts"), rates.script],
              [ui("1K images"), rates.image1K],
              [specialist ? ui("Standard narration · 1,000 characters") : ui("1,000-character voice clips"), specialist ? rates.speechPerThousandCharacters : speechCreditRate()],
              [
                ui("15s 720p videos without audio"),
                rates.video720pPerSecond * 15,
              ],
            ].map(([label, cost]) => (
              <div
                key={label}
                className="rounded-lg border border-border bg-background p-3"
              >
                <p className="text-xl font-semibold tabular-nums text-primary">
                  {loading
                    ? "—"
                    : Math.floor(
                        (summary?.availableCredits || 0) / Number(cost)
                      ).toLocaleString(getUiLocale())}
                </p>
                <p className="mt-1 text-sm text-foreground/75">{label}</p>
              </div>
            ))}
          </div>
          <p className="mb-6 text-xs text-foreground/65">
            {ui("Examples are alternatives, not a combined allowance.")}
          </p>
          <h2 className="text-sm font-medium">
            {ui("Recent credit activity")}
          </h2>
          <p className="mt-1 text-xs text-foreground/70">
            {ui(
              "Failed AI jobs are released automatically and do not consume credits."
            )}
          </p>
          <div className="mt-4 divide-y divide-border">
            {loading ? (
              <div className="flex h-28 items-center justify-center">
                <Loader2 className="h-5 w-5 animate-spin text-primary" />
              </div>
            ) : summary?.recentActivity.length ? (
              summary.recentActivity.slice(0, 10).map(item => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {ui(actionLabel(item.category))}
                    </p>
                    <p className="truncate text-xs text-foreground/65">
                      {isBillingInterfaceDescription(
                        item.category,
                        item.description
                      )
                        ? ui(item.description)
                        : item.description}{" "}
                      · {formatDate(item.createdAt, locale)}
                    </p>
                  </div>
                  <CreditActivityAmount amount={item.amount} status={item.status} />
                </div>
              ))
            ) : (
              <div className="py-10 text-center text-sm text-foreground/65">
                {ui("Credit activity will appear here.")}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

function PlanChooser({
  imageCost,
  billingCycle,
  setBillingCycle,
  selectedPlan,
  busy,
  disabled,
  onChoose,
  summary,
  onManage,
}: {
  imageCost: number;
  billingCycle: BillingCycle;
  setBillingCycle: (cycle: BillingCycle) => void;
  selectedPlan: PlanId | null;
  busy: string | null;
  disabled: boolean;
  onChoose: (planId: PlanId) => Promise<void>;
  summary: BillingSummary | null;
  onManage: () => Promise<void>;
}) {
  const ui = useUiText();
  const { i18n } = useTranslation("ui");
  const locale = i18n.resolvedLanguage || i18n.language || "en";
  const manageExisting = Boolean(
    summary?.plan &&
    !["canceled", "incomplete_expired", "inactive"].includes(
      summary.plan.status
    )
  );
  return (
    <section aria-labelledby="plans-title">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="plans-title" className="sr-only">
            {ui("Find your creative pace.")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {ui("One plan. Every creation tool. Room to keep going.")}
          </p>
        </div>
        <div
          className="inline-flex rounded-lg border border-border bg-surface p-1 text-xs"
          role="group"
          aria-label={ui("Billing cycle")}
        >
          {(["monthly", "annual"] as const).map(cycle => (
            <button
              key={cycle}
              type="button"
              aria-pressed={billingCycle === cycle}
              onClick={() => setBillingCycle(cycle)}
              className={`rounded-md px-3 py-1.5 transition-colors ${billingCycle === cycle ? "bg-primary text-primary-foreground" : "text-foreground/75 hover:bg-primary/10"}`}
            >
              {ui(cycle === "annual" ? "Annual" : "Monthly")}
              {cycle === "annual" ? ui(" · 2 months free") : ""}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        {PLAN_IDS.map(planId => {
          const name = PLAN_NAME_BY_ID[planId];
          const plan = PUBLIC_PLAN_PRICING[name];
          const current = summary?.plan?.id === planId && summary.canUseCredits;
          const featured = planId === "pro";
          const annual = billingCycle === "annual";
          const price = annual ? plan.annualTotal / 12 : plan.monthlyPrice;
          return (
            <article
              key={planId}
              className={`relative flex min-w-0 flex-col rounded-lg border p-4 transition-colors sm:p-5 ${featured ? "border-primary/50 bg-primary/[0.04]" : "border-border bg-surface hover:border-primary/40"} ${selectedPlan === planId ? "ring-2 ring-primary/30" : ""}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-lg font-semibold">{name}</h3>
                {(current || featured) && (
                  <span className="rounded-md bg-primary/15 px-2 py-1 text-[11px] font-medium text-primary">
                    {current ? ui("Current plan") : ui("Recommended")}
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                {planId === "creator"
                  ? ui("For one creator finding a consistent rhythm.")
                  : featured
                    ? ui("For frequent creators running several channels.")
                    : ui("For a larger content output across your channels.")}
              </p>
              <p className="mt-4">
                <span className="text-2xl font-semibold tracking-tight tabular-nums">
                  {price.toLocaleString(locale, {
                    maximumFractionDigits: 2,
                  })}
                </span>
                <span className="text-sm text-foreground/70">
                  {" "}
                  {ui("USD / month")}
                </span>
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                {annual
                  ? ui("{{total}} USD billed yearly · save {{saving}} USD", {
                      total: plan.annualTotal.toLocaleString(locale),
                      saving: (plan.monthlyPrice * 2).toLocaleString(locale),
                    })
                  : ui("Billed monthly · cancel renewal anytime")}
              </p>
              <div className="my-4 flex flex-wrap items-baseline gap-x-2 gap-y-1 border-y border-border py-3">
                <p className="text-xl font-semibold tabular-nums text-primary">
                  {plan.monthlyCredits.toLocaleString(locale)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {ui("credits every month")}
                </p>
              </div>
              <ul className="space-y-2 text-xs text-foreground/85">
                {[
                  ui("Brand workspaces: {{count}}", { count: plan.workspaces }),
                  ui("Connected social accounts: {{count}}", {
                    count: plan.socialAccounts,
                  }),
                ].map(detail => (
                  <li key={detail} className="flex gap-2">
                    <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
                    {detail}
                  </li>
                ))}
              </ul>
              <p className="mb-4 mt-3 text-xs leading-relaxed text-muted-foreground">
                {ui("For example: up to")}{" "}
                {Math.floor(
                  plan.monthlyCredits / imageCost
                ).toLocaleString(locale)}{" "}
                {ui("1K images if used only for images.")}
              </p>
              <button
                type="button"
                disabled={
                  (manageExisting ? !summary?.canManageBilling : disabled) ||
                  busy !== null
                }
                onClick={() =>
                  void (manageExisting ? onManage() : onChoose(planId))
                }
                className={`mt-auto flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${featured ? "bg-primary text-primary-foreground hover:bg-primary-hover" : "border border-border bg-background text-foreground hover:border-primary/40"}`}
              >
                {busy === `plan:${planId}` || busy === "portal" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                {busy === `plan:${planId}` || busy === "portal"
                  ? ui("Opening secure checkout…")
                  : disabled && !manageExisting && summary
                    ? ui("Purchases opening soon")
                    : current
                      ? ui("Manage your plan")
                      : manageExisting
                        ? ui("Explore {{name}} in billing", { name })
                        : ui("Choose {{name}}", { name })}
              </button>
            </article>
          );
        })}
      </div>
      <ul
        aria-label={ui("One plan. Every creation tool. Room to keep going.")}
        className="mt-4 grid gap-x-5 gap-y-2 rounded-lg border border-border px-4 py-3 text-xs text-muted-foreground sm:grid-cols-2 lg:grid-cols-3"
      >
        {[
          ui("AI scripts, images, video and voice"),
          ui("Video analysis and custom trend research"),
          ui("Weekly organic short-form trends"),
          ui("Library, MP4 export and content calendar"),
          ui("Optional credit top-ups that roll over"),
        ].map(detail => (
          <li key={detail} className="flex items-start gap-2">
            <Check className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
            {detail}
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {ui(
          "Prices exclude tax; applicable taxes are added at checkout. Annual plans receive credits monthly. Plan credits reset; purchased credits roll over."
        )}
      </p>
      {(summary?.plan || summary?.canManageBilling) && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 text-sm">
          <span>
            {summary.plan ? (
              <>
                {summary.plan.name} · {summary.plan.status.replace(/_/g, " ")} ·{" "}
                {summary.plan.cancelAtPeriodEnd
                  ? ui("Ends")
                  : ui("Period ends")}{" "}
                {formatDate(summary.plan.currentPeriodEnd, locale)}
              </>
            ) : (
              ui("Plan & credits")
            )}
          </span>
          <button
            type="button"
            onClick={() => void onManage()}
            disabled={!summary?.canManageBilling || busy !== null}
            className="font-medium text-primary disabled:opacity-60"
          >
            {ui("Manage plan and invoices")}
          </button>
        </div>
      )}
    </section>
  );
}

const USAGE_CATEGORIES = [
  { key: "video", label: "Video", color: "#9879f5" },
  { key: "image", label: "Images", color: "#e678bd" },
  { key: "speech", label: "Voice", color: "#43bba7" },
  { key: "audio", label: "Music & SFX", color: "#43a9ce" },
  { key: "script", label: "Scripts", color: "#599ce8" },
  { key: "analysis", label: "Analysis", color: "#e5a84e" },
  { key: "transcription", label: "Transcription", color: "#a9bc53" },
  { key: "edit-plan", label: "Editing", color: "#c783ee" },
  { key: "trend-research", label: "Research", color: "#ee8577" },
];
function UsageChart({
  summary,
  loading,
}: {
  summary: BillingSummary | null;
  loading: boolean;
}) {
  const ui = useUiText();
  const locale = getUiLocale();
  const [range, setRange] = useState(30);
  const data = useMemo(() => {
    const end = new Date(summary?.usage?.through || new Date().toISOString());
    end.setUTCHours(0, 0, 0, 0);
    return Array.from({ length: range }, (_, i) => {
      const day = new Date(end);
      day.setUTCDate(day.getUTCDate() - range + 1 + i);
      const date = day.toISOString().slice(0, 10);
      const row: Record<string, string | number> = { date };
      for (const category of USAGE_CATEGORIES) row[category.key] = 0;
      for (const entry of summary?.usage?.daily || [])
        if (entry.date === date) row[entry.category] = entry.credits;
      return row;
    });
  }, [summary?.usage, range]);
  const totals = USAGE_CATEGORIES.map(category => ({
    ...category,
    total: data.reduce((sum, row) => sum + Number(row[category.key] || 0), 0),
  }));
  const total = totals.reduce((sum, category) => sum + category.total, 0);
  return (
    <section
      className="min-w-0 rounded-lg border border-border bg-surface p-5"
      aria-labelledby="usage-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="usage-title" className="text-sm font-medium">
            {ui("Your creative activity")}
          </h2>
          <p className="mt-2 text-2xl font-semibold tabular-nums">
            {loading || !summary?.usage ? "—" : total.toLocaleString(locale)}{" "}
            <span className="text-sm font-normal text-foreground/70">
              {ui("credits used")}
            </span>
          </p>
        </div>
        <StudioSelect
          aria-label={ui("Credit usage time range")}
          value={range}
          onChange={e => setRange(Number(e.target.value))}
          className="rounded-lg border border-border bg-background p-2 text-sm"
        >
          <option value={7}>{ui("Last 7 days")}</option>
          <option value={30}>{ui("Last 30 days")}</option>
        </StudioSelect>
      </div>
      <div
        className="mt-4 h-48"
        role="img"
        aria-label={ui(
          "Daily credit usage by tool over {{days}} days: {{credits}} credits. Exact totals listed below.",
          { days: range, credits: total }
        )}
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            accessibilityLayer
            margin={{ top: 8, right: 4, left: -20, bottom: 0 }}
          >
            <CartesianGrid
              strokeDasharray="3 5"
              vertical={false}
              stroke="currentColor"
              opacity={0.15}
            />
            <XAxis
              dataKey="date"
              tickFormatter={date =>
                new Date(`${String(date)}T00:00:00Z`).toLocaleDateString(
                  locale,
                  { month: "short", day: "numeric", timeZone: "UTC" }
                )
              }
              minTickGap={28}
              tick={{ fill: "currentColor", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              domain={[0, total === 0 ? 10 : "auto"]}
              allowDecimals={false}
              tick={{ fill: "currentColor", fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip
              labelFormatter={date =>
                new Date(`${String(date)}T00:00:00Z`).toLocaleDateString(
                  locale,
                  { timeZone: "UTC" }
                )
              }
              formatter={value =>
                typeof value === "number" ? value.toLocaleString(locale) : value
              }
              contentStyle={{
                background: "hsl(var(--background))",
                border: "1px solid hsl(var(--border))",
                borderRadius: 12,
              }}
            />
            {USAGE_CATEGORIES.map(category => (
              <Bar
                key={category.key}
                name={ui(category.label)}
                dataKey={category.key}
                stackId="usage"
                fill={category.color}
                maxBarSize={22}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {totals.map(category => (
          <div
            key={category.key}
            className="flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 text-foreground/80">
              <span
                className="h-2.5 w-2.5 rounded-sm"
                style={{ background: category.color }}
              />
              {ui(category.label)}
            </span>
            <span className="font-mono">
              {loading || !summary?.usage
                ? "—"
                : category.total.toLocaleString(locale)}
            </span>
          </div>
        ))}
      </div>
      <p className="mt-4 text-xs text-foreground/65">
        {loading
          ? ui("Loading credit usage…")
          : !summary?.usage
            ? ui("Usage could not be loaded. Try Refresh.")
            : total === 0
              ? ui(
                  "No credits used in this period. Your first creation will appear here."
                )
              : ui(
                  "Completed AI actions · UTC dates · failed and pending jobs excluded."
                )}
      </p>
    </section>
  );
}
