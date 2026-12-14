import type { Asset, EditOperation, TimelineClip } from "./workspace";

export type SourceEvidence = {
  assetId: string;
  input: "original" | "stills" | "indirect";
  times?: number[];
};
export type CatalogSelection = {
  considered: string[];
  unavailable: string[];
  replacements: { rejected: string; selected: string }[];
  verified: string[];
};
type Event = {
  item: string;
  operation: string;
  from: number;
  to: number;
  phase: "planned" | "withdrawn" | "applied" | "omitted";
  clips?: string[];
};
export type EditDecisionEvidence = {
  version: 1;
  sources: SourceEvidence[];
  catalog: CatalogSelection;
  events: Event[];
};

/** A diagnostic receipt. Never use a receipt to authorize a media read,
 * pay for a job, repeat a command or establish that a film was rendered. */
const key = (x: unknown): x is string =>
  typeof x === "string" && /^[a-z0-9._:-]{1,160}$/i.test(x);
const stock = (x: unknown): x is string =>
  key(x) && /^stock-[0-9a-f]{24}$/.test(x);
const time = (x: unknown): x is number =>
  typeof x === "number" && Number.isFinite(x) && x >= 0;
const object = (x: unknown) =>
  x && typeof x === "object" ? (x as Record<string, unknown>) : {};
const list = (x: unknown, n = 256): unknown[] =>
  Array.isArray(x) ? x.slice(0, n) : [];
const distinct = (a: string[]) => [...new Set(a)];
export function readDecisionEvidence(
  input: unknown
): EditDecisionEvidence | undefined {
  const v = object(input);
  if (v.version !== 1 || !Array.isArray(v.sources) || !Array.isArray(v.events))
    return;
  const sources: SourceEvidence[] = [];
  for (const raw of list(v.sources, 500)) {
    const { assetId, input, times } = object(raw);
    if (!key(assetId)) continue;
    if (input === "original" || input === "indirect")
      sources.push({ assetId, input });
    if (input === "stills") {
      const samples = list(times, 18).filter(time);
      if (samples.length) sources.push({ assetId, input, times: samples });
    }
  }
  const c = object(v.catalog);
  const considered = distinct(list(c.considered).filter(stock));
  const eligible = new Set(considered);
  const unavailable = distinct(
    list(c.unavailable)
      .filter(stock)
      .filter(id => eligible.has(id))
  );
  const rejectedIds = new Set(unavailable);
  const verified = distinct(
    list(c.verified)
      .filter(stock)
      .filter(id => eligible.has(id) && !rejectedIds.has(id))
  );
  const candidates = new Set(verified);
  const replacements = list(c.replacements, 48).flatMap(x => {
    const { rejected, selected } = object(x);
    return stock(rejected) &&
      stock(selected) &&
      rejectedIds.has(rejected) &&
      candidates.has(selected)
      ? [{ rejected, selected }]
      : [];
  });
  const events: Event[] = [];
  for (const raw of list(v.events, 128)) {
    const { operation, item, from, to, phase, clips } = object(raw);
    if (
      !key(operation) ||
      !stock(item) ||
      !candidates.has(item) ||
      !time(from) ||
      !time(to) ||
      to < from ||
      (phase !== "withdrawn" &&
        phase !== "planned" &&
        phase !== "omitted" &&
        phase !== "applied")
    )
      continue;
    events.push({
      operation,
      item,
      from,
      to,
      phase,
      ...(phase === "applied"
        ? { clips: distinct(list(clips, 32).filter(key)) }
        : {}),
    });
  }
  return {
    version: 1,
    sources,
    catalog: { considered, unavailable, replacements, verified },
    events,
  };
}

export function planningEvidence(
  sources: SourceEvidence[],
  catalog: CatalogSelection,
  proposed: EditOperation[],
  approved: EditOperation[]
) {
  const events: Event[] = [];
  const facts = (op: EditOperation) =>
    op.parameters?.colorLut?.id ??
    (op.parameters?.assetId?.startsWith("shared:")
      ? op.parameters.assetId.slice(7)
      : undefined);
  const add = (op: EditOperation, phase: Event["phase"]) => {
    const item = facts(op);
    if (item)
      events.push({
        item,
        operation: op.id,
        from: op.start,
        to: op.end,
        phase,
      });
  };
  for (const op of proposed)
    if (!approved.some(a => a.id === op.id && facts(a) === facts(op)))
      add(op, "withdrawn");
  for (const op of approved) add(op, "planned");
  return readDecisionEvidence({ version: 1, sources, catalog, events });
}

/** Compare each operation with the immediately preceding timeline snapshot.
 * Reusing an asset elsewhere does not turn a rejected cue into a placement. */
export function appliedEvidence(
  input: unknown,
  before: TimelineClip[],
  steps: { clips: TimelineClip[]; operation: string }[],
  assets: Asset[]
) {
  const receipt = readDecisionEvidence(input);
  if (!receipt) return;
  const items = new Map(assets.map(a => [a.id, a.catalog?.id]));
  for (const e of receipt.events) {
    if (e.phase !== "planned") continue;
    const i = steps.findIndex(s => s.operation === e.operation);
    if (i < 0) {
      e.phase = "omitted";
      continue;
    }
    const carries = (c: TimelineClip) =>
      c.colorLut?.id === e.item ||
      (c.assetId && items.get(c.assetId) === e.item);
    const previous = new Map(
      (steps[i - 1]?.clips ?? before).map(c => [c.id, c])
    );
    e.phase = "applied";
    e.clips = steps[i].clips
      .filter(c => {
        if (!carries(c)) return false;
        const prior = previous.get(c.id);
        return (
          !prior ||
          !carries(prior) ||
          c.start !== prior.start ||
          c.duration !== prior.duration ||
          JSON.stringify(c.colorLut) !== JSON.stringify(prior.colorLut)
        );
      })
      .map(c => c.id);
  }
  return readDecisionEvidence(receipt);
}
