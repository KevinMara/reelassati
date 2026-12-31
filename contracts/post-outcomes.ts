import type { SocialPostMetrics } from "./social-analytics";
import {
  isComparisonPlatform,
  nextExperiment,
  type ComparisonOutcome,
  type EditorialExperiment,
  type PostSignals,
  type ResultDirection,
} from "./editorial-experiments";

// Local, owner-confirmed observations. The social API reports totals but cannot
// certify that a post was organic, comparable, or cleared for this analysis.
const columns = [
  "post_id",
  "creator",
  "platform",
  "topic",
  "format",
  "language",
  "seconds",
  "published_at",
  "measured_at",
  "reach",
  "shares",
  "non_follower_reach",
  "original_id",
  "distribution",
  "permission",
] as const;
const HOUR = 3600000;
const DAY = 24 * HOUR;
const minimumPeers = 5;
export const MAX_COHORT_BYTES = 2_000_000;
const maxObservations = 2500;

function timestamp(text: string) {
  const match =
    /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)$/i.exec(
      text
    );
  if (!match) return NaN;
  const day = Date.parse(match[1]);
  if (
    !Number.isFinite(day) ||
    new Date(day).toISOString().slice(0, 10) !== match[1]
  )
    return NaN;
  return Date.parse(text);
}
function count(text: string) {
  if (!text) return null;
  const parsed = Number(text);
  return /^\d+$/.test(text) && Number.isSafeInteger(parsed) ? parsed : NaN;
}
function token(text: string) {
  // Fixed machine-readable tags. Never interpret spreadsheet expressions.
  return /^[\p{L}\d][\p{L}\p{N}_. -]{0,79}$/u.test(text) ? text : "";
}
function field(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : "";
}

/** No captions, URLs, credentials or profile names in the downloadable sheet. */
export function cohortTemplate(
  posts: readonly SocialPostMetrics[] = []
): string {
  const lines = [columns.join(",")];
  for (const post of posts.slice(0, maxObservations)) {
    if (!Number.isFinite(timestamp(post.publishedAt))) continue;
    const platform =
      post.platform === "Multiple platforms" ? "" : token(post.platform);
    const measured =
      post.updatedAt && Number.isFinite(timestamp(post.updatedAt))
        ? post.updatedAt
        : "";
    lines.push(
      [
        token(post.id) && post.id.length <= 77 ? "id-" + post.id : "",
        "",
        platform,
        "",
        "",
        "",
        "",
        post.publishedAt,
        measured,
        field(post.metrics.reach),
        field(post.metrics.shares),
        "",
        "",
        "",
        "",
      ].join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}

type Observation = {
  post: string;
  creatorGroup: string;
  identity: string;
  comparisonGroup: string;
  original: string;
  platform: string;
  published: number;
  measured: number;
  seconds: number;
  age: 24 | 168;
  reach: number;
  nonFollowers: number | null;
  shares: number | null;
  perThousand: number | null;
};
export type CohortMetric = {
  measured: number;
  median: number;
  peers: number;
  mad: number;
  direction: ResultDirection;
};
export type CohortComparison = {
  post: string;
  platform: string;
  published: number;
  age: 24 | 168;
  reach: CohortMetric;
  nonFollowers?: CohortMetric;
  measuredNonFollowers: number | null;
  measuredSharesPerThousand: number | null;
  rawShares: number | null;
  sharesPerThousand?: CohortMetric;
  experiment: EditorialExperiment;
  earlierWeak?: PostSignals;
};

function signals(row: CohortComparison): PostSignals {
  return {
    reach: row.reach.direction,
    nonFollowers: row.nonFollowers?.direction,
    shares: row.sharesPerThousand?.direction,
  };
}

export function comparisonOutcome(row: CohortComparison): ComparisonOutcome | undefined {
  const { platform, age, earlierWeak } = row;
  if (!isComparisonPlatform(platform)) return;
  return { platform, age, ...signals(row), earlierWeak };
}
export interface CohortReport {
  rows: number;
  invalid: number;
  excluded: number;
  repeated: number;
  insufficient: number;
  comparisons: CohortComparison[];
}

function readRow(
  parts: string[],
  now: number
): Observation | "invalid" | "excluded" {
  if (parts.length !== columns.length) return "invalid";
  const [
    post,
    creator,
    platform,
    topic,
    format,
    language,
    secondsRaw,
    publishedAt,
    measuredAt,
    reached,
    shared,
    nonFollowerReach,
    original,
    distribution,
    permission,
  ] = parts;
  if (
    permission.toLowerCase() !== "yes" ||
    distribution.toLowerCase() !== "organic"
  )
    return "excluded";
  if (
    ![post, creator, platform, topic, format, language, original].every(token)
  )
    return "invalid";
  const seconds = Number(secondsRaw);
  const published = timestamp(publishedAt);
  const measured = timestamp(measuredAt);
  const reach = count(reached);
  const shares = count(shared);
  const nonFollowers = count(nonFollowerReach);
  if (
    !/^\d+(?:\.\d+)?$/.test(secondsRaw) ||
    seconds <= 0 ||
    seconds > 86_400 ||
    !Number.isFinite(published) ||
    !Number.isFinite(measured) ||
    measured <= published ||
    measured > now ||
    reach === null ||
    !Number.isFinite(reach) ||
    Number.isNaN(shares) ||
    Number.isNaN(nonFollowers) ||
    (nonFollowers !== null && nonFollowers > reach)
  )
    return "invalid";
  const hours = (measured - published) / HOUR;
  const age =
    Math.abs(hours - 24) <= 1 ? 24 : Math.abs(hours - 168) <= 4 ? 168 : 0;
  if (!age) return "excluded";
  const creatorGroup = JSON.stringify([creator, platform.toLowerCase()]);
  const cohort = [
    creatorGroup,
    ...[topic, format, language].map(s => s.toLowerCase()),
  ];
  return {
    post,
    creatorGroup,
    identity: JSON.stringify([...cohort, original, published, seconds]),
    comparisonGroup: JSON.stringify([...cohort, age]),
    original,
    platform: platform.toLowerCase(),
    published,
    measured,
    seconds,
    age,
    reach,
    nonFollowers,
    shares,
    perThousand: shares !== null && reach > 0 ? (shares / reach) * 1000 : null,
  };
}

function median(values: number[]) {
  const ordered = [...values].sort((a, b) => a - b);
  const i = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[i] : (ordered[i] + ordered[i - 1]) / 2;
}

// Descriptive flag only. A 3-MAD or 25% gap (whichever is larger),
// with a floor for near-zero baselines. No significance or causal claim.
function compare(
  measured: number | null,
  samples: (number | null)[],
  floor: number
): CohortMetric | undefined {
  const observed = samples.filter((x): x is number => x !== null);
  if (measured === null || observed.length < minimumPeers) return undefined;
  const center = median(observed);
  const mad = median(observed.map(x => Math.abs(center - x)));
  const gap = Math.max(3 * mad, 0.25 * center, floor);
  return {
    measured,
    median: center,
    peers: observed.length,
    mad,
    direction:
      measured >= center + gap
        ? "higher"
        : measured <= center - gap
          ? "lower"
          : "similar",
  };
}

function comparison(
  target: Observation,
  peers: Observation[]
): CohortComparison | undefined {
  const reach = compare(
    target.reach,
    peers.map(p => p.reach),
    10
  );
  if (!reach) return;
  const nonFollowers = compare(
    target.nonFollowers,
    peers.map(p => p.nonFollowers),
    10
  );
  const sharesPerThousand = compare(
    target.perThousand,
    peers.map(p => p.perThousand),
    1
  );
  // When the content spreads but recipients rarely forward it, test a
  // more useful ending. Otherwise hold the payoff fixed and test the entry.
  const experiment = nextExperiment({
    reach: reach.direction,
    nonFollowers: nonFollowers?.direction,
    shares: sharesPerThousand?.direction,
  });
  return {
    post: target.post,
    platform: target.platform,
    published: target.published,
    age: target.age,
    reach,
    nonFollowers,
    measuredNonFollowers: target.nonFollowers,
    measuredSharesPerThousand: target.perThousand,
    rawShares: target.shares,
    sharesPerThousand,
    experiment,
  };
}

/** Count a post once per observation window and a distinct original once
 * per cohort. Exclude ambiguous IDs and outcomes recorded after a new opening
 * would have been chosen. Return all eligible targets, including losses. */
export function comparePostOutcomes(
  csv: string,
  now = Date.now()
): CohortReport | undefined {
  if (
    !Number.isFinite(now) ||
    csv.length > MAX_COHORT_BYTES ||
    new TextEncoder().encode(csv).byteLength > MAX_COHORT_BYTES
  )
    return;
  const lines = csv
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\n|\r/)
    .filter(s => s.trim());
  if (lines.length < 2 || lines.length > maxObservations + 1) return;
  const sep = lines[0].includes("\t")
    ? "\t"
    : lines[0].includes(";")
      ? ";"
      : ",";
  // This template has no free text columns or multiline values. Accept quoted
  // spreadsheet cells, reject embedded delimiters and quotes.
  const cells = (s: string) =>
    s.split(sep).map(x =>
      x
        .trim()
        .replace(/^"([^"]*)"$/, "$1")
        .trim()
    );
  if (cells(lines[0]).join(",") !== columns.join(",")) return;
  const report: CohortReport = {
    rows: lines.length - 1,
    invalid: 0,
    excluded: 0,
    repeated: 0,
    insufficient: 0,
    comparisons: [],
  };
  const snapshots = new Map<string, Observation>();
  const identities = new Map<string, string>();
  const measurements = new Map<string, string>();
  const disallowed = new Set<string>();
  const postKey = (row: Observation) =>
    JSON.stringify([row.creatorGroup, row.post]);
  for (const line of lines.slice(1)) {
    const parts = cells(line);
    const row = readRow(parts, now);
    if (typeof row === "string") {
      report[row]++;
      // Never let an additional permissive snapshot override an explicit hold.
      if (
        parts.length === columns.length &&
        (parts[13].toLowerCase() !== "organic" ||
          parts[14].toLowerCase() !== "yes")
      ) {
        const creatorGroup = JSON.stringify([parts[1], parts[2].toLowerCase()]);
        disallowed.add(JSON.stringify([creatorGroup, parts[0]]));
      }
      continue;
    }
    // Validate the full history before selecting a window's earliest reading.
    // A discarded later snapshot can still conflict with another at that instant.
    const post = postKey(row);
    const instant = JSON.stringify([post, row.measured]);
    const counts = JSON.stringify([row.reach, row.shares, row.nonFollowers]);
    if (
      (identities.has(post) && identities.get(post) !== row.identity) ||
      (measurements.has(instant) && measurements.get(instant) !== counts)
    ) {
      disallowed.add(post);
    }
    identities.set(post, row.identity);
    measurements.set(instant, counts);
    const key = JSON.stringify([post, row.age]);
    const old = snapshots.get(key);
    if (old) {
      report.repeated++;
      // Keep the first known observation in the window, never the best one.
      if (old.measured <= row.measured) continue;
    }
    snapshots.set(key, row);
  }
  const groups = new Map<string, Observation[]>();
  const weak = new Map<Observation, PostSignals>();
  const seen = new Set<string>();
  const sorted = [...snapshots.values()].sort(
    (a, b) =>
      a.published - b.published ||
      a.measured - b.measured ||
      a.post.localeCompare(b.post)
  );
  for (const row of sorted) {
    if (disallowed.has(postKey(row))) {
      report.excluded++;
      continue;
    }
    // A translated post can be evidence in its own language, never a peer
    // in the source language. Count one original per matched cohort.
    const source = JSON.stringify([row.comparisonGroup, row.original]);
    if (seen.has(source)) {
      report.repeated++;
      continue;
    }
    seen.add(source);
    const group = groups.get(row.comparisonGroup) ?? [];
    const peers = group.filter(
      peer =>
        peer.measured <= row.published &&
        row.published - peer.published <= 90 * DAY &&
        Math.min(peer.seconds, row.seconds) >=
          0.8 * Math.max(peer.seconds, row.seconds)
    );
    const result = comparison(row, peers);
    if (result) {
      // Only a prior eligible peer can supply a counterexample. Never borrow
      // losses from a different creator, cohort, window or a later reading.
      for (let i = peers.length - 1; i >= 0; i--) {
        const previous = weak.get(peers[i]);
        if (previous) {
          result.earlierWeak = previous;
          break;
        }
      }
      const current = signals(result);
      if (Object.values(current).includes("lower")) weak.set(row, current);
      report.comparisons.push(result);
    } else report.insufficient++;
    group.push(row);
    groups.set(row.comparisonGroup, group);
  }
  report.comparisons.reverse();
  return report;
}
