import type { readMeterRoute } from "./provider-usage-route";

type Event = {
  callSha256: string;
  invocationSha256: string;
  receiptSha256: string | null;
  utc: string | null;
  operation: string | null;
  requestedModel: string | null;
  stage: string | null;
  routing: ReturnType<typeof readMeterRoute>;
  tokens: { input: number | null; cacheRead: number | null };
};

type CacheSample = {
  model: string;
  stage: string;
  requests: number;
  measured: number;
  withReads: number;
  invalid: number;
  inputTokens: number | null;
  readTokens: number | null;
};

const windowMs = 5 * 60_000;
const count = (value: number | null): value is number =>
  value !== null && Number.isSafeInteger(value) && value >= 0;

function observe(group: CacheSample, event: Event) {
  group.requests++;
  const { input, cacheRead } = event.tokens;
  if (input === null || cacheRead === null) return;
  if (
    !count(input) ||
    !count(cacheRead) ||
    cacheRead > input ||
    !Number.isSafeInteger((group.inputTokens ?? 0) + input) ||
    !Number.isSafeInteger((group.readTokens ?? 0) + cacheRead)
  ) {
    group.invalid++;
    return;
  }
  group.measured++;
  group.inputTokens = (group.inputTokens ?? 0) + input;
  group.readTokens = (group.readTokens ?? 0) + cacheRead;
  if (cacheRead) group.withReads++;
}

function describe(group: Event[]) {
  return {
    calls: group.map(c => c.callSha256),
    requests: group.length,
    invocations: new Set(group.map(c => c.invocationSha256)).size,
    linkedReservations: new Set(
      group.flatMap(c => (c.receiptSha256 ? [c.receiptSha256] : []))
    ).size,
    startDeltaMs: Date.parse(group.at(-1)!.utc!) - Date.parse(group[0].utc!),
  };
}

/** Only the operator's bounded, already filtered call window is used here.
 * Neither input identifiers nor policy strings are ever returned. A second
 * invocation can be intentional (e.g. comparing two ideas or retrying).
 * Do not block it, merge invoices, or reuse its result on this basis. */
export function usageEfficiency(
  calls: readonly Event[],
  identity: (i: number) => { policy: unknown; digest: unknown }
) {
  const repeats = new Map<string, Event[]>();
  const cache = new Map<string, CacheSample>();
  let comparableRequests = 0;
  // Indices also break time ties in the original deterministic SQL order.
  const sorted = calls
    .map((c, i) => ({ c, i }))
    .sort((a, b) => (a.c.utc ?? "").localeCompare(b.c.utc ?? "") || a.i - b.i);
  for (const { c, i } of sorted) {
    const { routing, stage, requestedModel: model } = c;
    if (
      !model ||
      !stage ||
      routing?.endpoint !== "chat/completions" ||
      routing.request?.model !== model ||
      !routing.role
    )
      continue;
    const series = JSON.stringify([model, stage]);
    const group = cache.get(series) ?? {
      model,
      stage,
      requests: 0,
      measured: 0,
      withReads: 0,
      invalid: 0,
      inputTokens: null,
      readTokens: null,
    };
    observe(group, c);
    cache.set(series, group);

    if (
      !c.operation ||
      !c.utc ||
      !Number.isFinite(Date.parse(c.utc)) ||
      new Date(c.utc).toISOString() !== c.utc
    )
      continue;
    const { policy, digest } = identity(i);
    if (
      typeof policy !== "string" ||
      !policy.trim() ||
      policy.length > 128 ||
      typeof digest !== "string" ||
      !/^[0-9a-f]{64}$/.test(digest)
    )
      continue;
    comparableRequests++;
    const key = JSON.stringify([
      digest,
      policy,
      c.operation,
      stage,
      routing.role,
      routing.request,
    ]);
    const batch = repeats.get(key);
    if (batch) batch.push(c);
    else repeats.set(key, [c]);
  }
  const repeatInputs: ReturnType<typeof describe>[] = [];
  const push = (group: Event[]) => {
    if (group.length > 1) {
      const match = describe(group);
      if (match.invocations > 1) repeatInputs.push(match);
    }
  };
  for (const records of repeats.values()) {
    let group: Event[] = [];
    for (const c of records) {
      // Partition the stream without counting overlapping windows twice.
      if (
        group.length &&
        Date.parse(c.utc!) - Date.parse(group[0].utc!) > windowMs
      ) {
        push(group);
        group = [];
      }
      group.push(c);
    }
    push(group);
  }
  return {
    windowMs,
    comparableRequests,
    repeatInputs,
    cache: [...cache.values()],
  };
}
