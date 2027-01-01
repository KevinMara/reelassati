import { SocialMetricDot } from "./SocialMetricDot";
import { PublishedEditComparison } from "./LocalEditComparison";
import { getUiLocale, useUiText } from "@/lib/i18n/ui";
import { StudioSelect } from "@/components/ui/studio-select";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid,
} from "recharts";
import {
  SOCIAL_METRICS,
  topSocialPosts,
  type SocialAnalyticsResponse,
  type SocialMetric,
} from "@contracts/social-analytics";
import { platformApi } from "@/lib/platform-api";
import { PostComparison } from "@/components/analytics/PostComparison";

const COLORS = [
  "#a78bfa",
  "#f472b6",
  "#38bdf8",
  "#2dd4bf",
  "#fbbf24",
  "#fb923c",
  "#4ade80",
  "#e879f9",
];
export function SocialPerformance() {
  const ui = useUiText();
  const locale = getUiLocale();
  const metricLabels: Record<SocialMetric, string> = {
    views: ui("Views"),
    reach: ui("Reach"),
    likes: ui("Likes"),
    comments: ui("Comments"),
    shares: ui("Shares"),
    saves: ui("Saves"),
    impressions: ui("Impressions"),
    clicks: ui("Clicks"),
  };
  const [result, setResult] = useState<SocialAnalyticsResponse | null>(null);
  const [days, setDays] = useState(30);
  const [metrics, setMetrics] = useState<SocialMetric[]>(["views", "likes"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    platformApi
      .socialAnalytics()
      .then(data => {
        if (active) setResult(data);
      })
      .catch(() => {
        if (active) setError("Performance could not load. Try syncing again.");
      });
    return () => {
      active = false;
    };
  }, []);
  async function sync() {
    setBusy(true);
    setError("");
    try {
      setResult(await platformApi.socialAnalytics(true));
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Sync failed. Previous results are still shown."
      );
    } finally {
      setBusy(false);
    }
  }
  const data = useMemo(() => {
    const end = new Date();
    end.setUTCHours(0, 0, 0, 0);
    return Array.from({ length: days }, (_, i) => {
      const date = new Date(end);
      date.setUTCDate(date.getUTCDate() - days + 1 + i);
      const day = date.toISOString().slice(0, 10);
      const posts =
        result?.posts.filter(post => post.publishedAt.slice(0, 10) === day) ||
        [];
      return {
        day,
        ...Object.fromEntries(
          SOCIAL_METRICS.map(metric => {
            const known = posts.flatMap(post =>
              post.metrics[metric] === null ? [] : [post.metrics[metric]!]
            );
            return [
              metric,
              known.length ? known.reduce((a, b) => a + b, 0) : null,
            ];
          })
        ),
      };
    });
  }, [days, result]);
  const posts =
    result?.posts.filter(
      post =>
        post.publishedAt.slice(0, 10) >= data[0].day &&
        post.publishedAt.slice(0, 10) <= data[data.length - 1].day
    ) || [];
  const rankedPosts = topSocialPosts(posts, metrics[0]);
  return (
    <section className="mb-6 rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/10 to-surface p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold">{ui("Social performance")}</h2>
          <p className="mt-2 text-sm text-foreground/70">
            {ui(
              "Lifetime results for posts published in the selected period. Reach is summed per post, not deduplicated across people."
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <StudioSelect
            aria-label={ui("Social performance period")}
            value={days}
            onChange={e => setDays(Number(e.target.value))}
            className="rounded-lg border border-border bg-background p-2 text-sm"
          >
            <option value={7}>{ui("7 days")}</option>
            <option value={30}>{ui("30 days")}</option>
            <option value={90}>{ui("90 days")}</option>
          </StudioSelect>
          <button
            type="button"
            onClick={() => void sync()}
            disabled={busy || !result?.configured || !result.connected}
            className="rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {busy ? ui("Syncing…") : ui("Sync results")}
          </button>
        </div>
      </div>
      {result && !busy && !error && <PublishedEditComparison result={result} />}
      <div className="mt-5 flex flex-wrap gap-2">
        {SOCIAL_METRICS.map((metric, i) => (
          <button
            type="button"
            key={metric}
            aria-pressed={metrics.includes(metric)}
            onClick={() =>
              setMetrics(current =>
                current.includes(metric)
                  ? current.length > 1
                    ? current.filter(m => m !== metric)
                    : current
                  : [...current, metric]
              )
            }
            className={`rounded-pill border px-3 py-2 text-sm capitalize ${metrics.includes(metric) ? "border-primary/50 bg-primary/10" : "border-border bg-background"}`}
          >
            <span
              className="mr-2 inline-block h-2 w-2 rounded-full"
              style={{ background: COLORS[i] }}
            />
            {metricLabels[metric]}
          </button>
        ))}
      </div>
      <div
        className="mt-5 h-60"
        aria-label={ui("Social metrics by publication date")}
      >
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            data={data}
            accessibilityLayer
            margin={{ top: 6, left: -15, right: 10 }}
          >
            <CartesianGrid
              vertical={false}
              stroke="currentColor"
              opacity={0.12}
              strokeDasharray="3 5"
            />
            <XAxis
              dataKey="day"
              tickFormatter={day =>
                new Date(`${String(day)}T00:00:00Z`).toLocaleDateString(
                  locale,
                  { month: "short", day: "numeric", timeZone: "UTC" }
                )
              }
              minTickGap={25}
              tick={{ fontSize: 12, fill: "currentColor" }}
            />
            <YAxis
              allowDecimals={false}
              tick={{ fontSize: 12, fill: "currentColor" }}
              domain={[0, "auto"]}
            />
            <Tooltip
              isAnimationActive={false}
              labelFormatter={day =>
                new Date(`${String(day)}T00:00:00Z`).toLocaleDateString(
                  locale,
                  { timeZone: "UTC" }
                )
              }
              formatter={(value, name) => [
                typeof value === "number"
                  ? value.toLocaleString(locale)
                  : value,
                metricLabels[name as SocialMetric] || name,
              ]}
              contentStyle={{
                background: "hsl(var(--background))",
                borderRadius: 12,
              }}
            />
            {metrics.map(metric => (
              <Line
                key={metric}
                dataKey={metric}
                stroke={COLORS[SOCIAL_METRICS.indexOf(metric)]}
                strokeWidth={2.5}
                dot={<SocialMetricDot />}
                connectNulls={false}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-4 flex flex-wrap gap-5">
        {metrics.map(metric => {
          const values = posts.flatMap(post =>
            post.metrics[metric] === null ? [] : [post.metrics[metric]!]
          );
          return (
            <div key={metric}>
              <p className="text-2xl font-semibold">
                {values.length
                  ? values.reduce((a, b) => a + b, 0).toLocaleString(locale)
                  : "—"}
              </p>
              <p className="text-sm capitalize text-foreground/70">
                {metricLabels[metric]}
              </p>
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {ui(error)}
        </p>
      )}
      <p className="mt-4 text-sm text-foreground/70">
        {result?.syncedAt
          ? ui(
              "Last sync: {{date}}. Missing metrics show —. Results can keep growing after publication.",
              { date: new Date(result.syncedAt).toLocaleString(locale) }
            )
          : ui(
              "Connect your accounts and sync to see real results. Missing data is not counted as zero."
            )}
        {result?.partial ? ui(" Showing up to 1,000 recent posts.") : ""}
      </p>
      {!result?.connected && (
        <Link
          to="/dashboard/social"
          className="mt-3 inline-block text-sm font-medium text-primary"
        >
          {ui("Connect social accounts")}
        </Link>
      )}
      <PostComparison posts={result?.posts} />
      {posts.length > 0 && rankedPosts.length === 0 && (
        <p role="status" className="mt-5 text-sm text-foreground/70">
          {ui("{{metric}} · No data for this period", {
            metric: metricLabels[metrics[0]],
          })}
        </p>
      )}
      {rankedPosts.length > 0 && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="mb-3 text-left font-medium">
              {ui("Top posts by {{metric}}", {
                metric: metricLabels[metrics[0]],
              })}
            </caption>
            <thead>
              <tr>
                <th className="py-2">{ui("Post")}</th>
                {metrics.map(metric => (
                  <th className="px-3 capitalize" key={metric}>
                    {metricLabels[metric]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rankedPosts.map(post => (
                <tr className="border-t border-border" key={post.id}>
                  <td className="max-w-xs py-3">
                    {post.url ? (
                      <a
                        className="text-primary"
                        href={post.url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {post.content.slice(0, 90) || post.platform}
                      </a>
                    ) : (
                      post.content.slice(0, 90) || post.platform
                    )}
                    <p className="text-xs text-foreground/65">
                      {new Date(post.publishedAt).toLocaleDateString(locale)} ·{" "}
                      {post.platform}
                      {post.updatedAt &&
                        Date.parse(post.updatedAt) >=
                          Date.parse(post.publishedAt) && (
                          <time dateTime={post.updatedAt}>
                            {" · "}
                            {ui("updated {{date}}", {
                              date: new Date(post.updatedAt).toLocaleDateString(
                                locale
                              ),
                            })}
                          </time>
                        )}
                    </p>
                  </td>
                  {metrics.map(metric => (
                    <td className="px-3" key={metric}>
                      {post.metrics[metric]?.toLocaleString(locale) ?? "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
