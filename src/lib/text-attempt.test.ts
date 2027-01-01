import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { UploadRequestScope } from "./platform-api";

function store() {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
    values,
  };
}
const scope: UploadRequestScope = {
  ownerId: "same-owner",
  ownerEmail: "one@example.test",
  brandId: "brand-alpha",
};
const input = {
  topic: "Sensitive light setup",
  tone: "neutral",
  duration: 30,
  acceptedCredits: 3,
};
const script = "/api/ai/script";

async function tab() {
  vi.resetModules();
  return { ...(await import("./text-attempt")), storage: store() };
}
type Tab = Awaited<ReturnType<typeof tab>>;
function activate(t: Tab) {
  vi.stubGlobal("sessionStorage", t.storage);
  return t;
}
let shared: ReturnType<typeof store>;
beforeEach(() => {
  let serial = Promise.resolve();
  shared = store();
  vi.stubGlobal("localStorage", shared);
  vi.stubGlobal("navigator", {
    locks: {
      request: (_key: string, fn: () => void) => (serial = serial.then(fn, fn)),
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cross-tab reuse of unresolved exact editorial requests", () => {
  it.each([
    script,
    "/api/ai/publication-copy",
    "/api/trends",
    "/api/ai/transcribe",
    "/api/ai/speech",
  ] as const)(
    "reuses a lost result for %s without caching user material or blocking a fresh purchase",
    async path => {
      const a = await tab(),
        b = await tab();
      const open = await activate(a).textAttempt(path, scope, input, 3);
      expect(open.shared).toBe(true);
      expect(shared.length).toBe(1);
      expect(JSON.stringify([...shared.values])).not.toMatch(
        /one@example|same-owner|brand-alpha|Sensitive|neutral/
      );
      const second = await activate(b).textAttempt(path, scope, input, 3);
      expect(second.retry).toBe(true);
      expect(second.fields).toEqual(open.fields);
      activate(a);
      await open.finish();
      expect(shared.length).toBe(0);
      const fresh = await activate(a).textAttempt(path, scope, input, 3);
      expect(fresh.fields.requestId).not.toEqual(open.fields.requestId);
      activate(b);
      await second.finish();
      expect(shared.length).toBe(1);
      const third = await activate(b).textAttempt(path, scope, input, 3);
      expect(third.fields).toEqual(fresh.fields);
    }
  );

  it("serializes concurrent claims by action, editor, brand, full prompt and settings", async () => {
    const a = await tab();
    activate(a);
    const parallel = await Promise.all(
      Array.from({ length: 10 }, () => a.textAttempt(script, scope, input, 3))
    );
    expect(new Set(parallel.map(item => item.fields.requestId))).toHaveLength(
      1
    );
    expect(parallel.filter(item => !item.retry)).toHaveLength(1);
    const b = await tab();
    activate(b);
    const settings = { ...input, duration: 31 },
      prompt = { ...input, topic: input.topic + "!" };
    const cases = await Promise.all([
      b.textAttempt(script, { ...scope, ownerId: "new-user" }, input, 3),
      b.textAttempt(
        script,
        { ...scope, ownerEmail: "two@example.test" },
        input,
        3
      ),
      b.textAttempt(script, { ...scope, brandId: "private" }, input, 3),
      b.textAttempt("/api/trends", scope, input, 3),
      b.textAttempt(script, scope, settings, 3),
      b.textAttempt(script, scope, prompt, 3),
    ]);
    expect(
      new Set([...parallel, ...cases].map(item => item.fields.requestId))
    ).toHaveLength(7);
    const rollback = await b.textAttempt(
      script,
      scope,
      { ...input, acceptedCredits: 5 },
      5
    );
    expect(rollback.fields).toEqual({
      ...parallel[0].fields,
      recoverOnly: true,
    });
    b.clearTextAttempts();
    expect(shared.length).toBe(0);
    expect(b.storage.length).toBe(0);
    expect(
      (await b.textAttempt(script, scope, input, 3)).fields.requestId
    ).not.toBe(parallel[0].fields.requestId);
  });

  it("bounds shared lifetime and preserves same-tab recovery after expiry", async () => {
    const clock = vi.spyOn(Date, "now");
    const now = Date.now();
    clock.mockReturnValue(now);
    const a = await tab(),
      b = await tab();
    const first = await activate(a).textAttempt(script, scope, input, 3);
    clock.mockReturnValue(now + 180_001);
    const other = await activate(b).textAttempt(script, scope, input, 3);
    expect(other.fields.requestId).not.toBe(first.fields.requestId);
    expect(
      (await activate(a).textAttempt(script, scope, input, 3)).fields
    ).toEqual(first.fields);
    await first.finish();
    expect(shared.length).toBe(1);
    expect(JSON.stringify([...shared.values])).toContain(
      other.fields.requestId
    );
  });

  it.each(["/api/ai/image", "/api/ai/image-edit"] as const)(
    "preserves the recent %s handoff across recovery probes without extending it",
    async path => {
      const now = Date.now();
      const clock = vi.spyOn(Date, "now").mockReturnValue(now);
      const a = await tab(),
        b = await tab();
      const first = await activate(a).textAttempt(path, scope, input, 5);
      expect(first.recentHandoff).toBe(false);
      const probe = await activate(b).textAttempt(path, scope, input, 20);
      expect(probe.recentHandoff).toBe(true);
      expect(probe.retry).toBe(true);
      expect(probe.fields).toEqual({ ...first.fields, recoverOnly: true });

      clock.mockReturnValue(now + 179_999);
      expect((await b.textAttempt(path, scope, input, 20)).recentHandoff).toBe(
        true
      );
      clock.mockReturnValue(now + 180_000);
      const expired = await b.textAttempt(path, scope, input, 20);
      expect(expired.recentHandoff).toBe(false);
      expect(expired.fields).toEqual(probe.fields);
      await expired.finish();
      const fresh = await b.textAttempt(path, scope, input, 20);
      expect(fresh.retry).toBe(false);
      expect(fresh.fields.acceptedCredits).toBe(20);
      expect(fresh.fields.requestId).not.toBe(first.fields.requestId);

      // A later probe for A's local ID cannot inherit or retire B's fresh ID.
      const prior = await activate(a).textAttempt(path, scope, input, 5);
      expect(prior.recentHandoff).toBe(false);
      await prior.finish();
      expect(JSON.stringify([...shared.values])).toContain(
        fresh.fields.requestId
      );
    }
  );

  it("survives a hard reload after the shared window without storing script or brand content", async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    const first = await tab();
    const open = await activate(first).textAttempt(script, scope, input, 3);
    expect(open.savedInTab).toBe(true);
    clock.mockReturnValue(now + 180_001);
    const reloaded = await tab();
    activate({ ...reloaded, storage: first.storage });
    const replay = await reloaded.textAttempt(script, scope, input, 3);
    expect(replay.fields).toEqual(open.fields);
    expect(JSON.stringify([...first.storage.values])).not.toMatch(
      /Sensitive|initial|neutral|example|brand-alpha|same-owner/
    );
    for (const changed of [
      { ...scope, ownerId: "other" },
      { ...scope, ownerEmail: "other@example.test" },
      { ...scope, brandId: "another" },
    ]) {
      const next = await reloaded.textAttempt(script, changed, input, 3);
      expect(next.fields.requestId).not.toBe(open.fields.requestId);
    }
    const edited = { ...input, topic: "An edited brief" };
    const other = await reloaded.textAttempt(script, scope, edited, 3);
    expect(other.fields.requestId).not.toBe(open.fields.requestId);
    await replay.finish();
    const fresh = await reloaded.textAttempt(script, scope, input, 3);
    expect(fresh.fields.requestId).not.toBe(open.fields.requestId);
  });

  it("reports failed and silent writes without forgetting an existing request", async () => {
    const t = await tab();
    activate(t);
    const set = vi.spyOn(t.storage, "setItem");
    set.mockImplementationOnce(() => { throw new Error("Quota"); });
    const failed = await t.textAttempt(script, scope, input, 3);
    expect(failed.savedInTab).toBe(false);
    set.mockImplementationOnce(() => undefined);
    const lost = await t.textAttempt(script, scope, input, 3);
    expect(lost.savedInTab).toBe(false);
    const saved = await t.textAttempt(script, scope, input, 3);
    expect(saved.savedInTab).toBe(true);
    expect(saved.fields).toEqual(failed.fields);
    set.mockImplementationOnce(() => { throw new Error("Quota"); });
    expect((await t.textAttempt(script, scope, input, 3)).savedInTab).toBe(true);
  });

  it("falls back to the same tab if storage or locking is blocked", async () => {
    const a = await tab();
    activate(a);
    vi.stubGlobal("navigator", {});
    const first = await a.textAttempt(script, scope, input, 3);
    expect(first.shared).toBe(false);
    expect(shared.length).toBe(0);
    vi.stubGlobal("navigator", {
      locks: { request: () => Promise.reject(new Error("blocked")) },
    });
    vi.stubGlobal("sessionStorage", null);
    expect((await a.textAttempt(script, scope, input, 3)).fields).toEqual(
      first.fields
    );
  });
});
