import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { testPng } from "./__fixtures__/generated-picture";
import {
  SOUND_EFFECT_MODEL,
  soundEffectCredits,
} from "../contracts/audio-generation";
import { finishSoundEffectAudio } from "./music-generation";
import worker from "./server";
import { ROUTE_MODELS } from "../contracts/model-plan";
import { VOXTRAL_DEFAULT_VOICE_ID } from "../contracts/voices";
import {
  imageCreditCost,
  speechCreditCost,
  ELEVENLABS_LAUNCH_END_MS,
} from "../contracts/billing";

const sqlite = new DatabaseSync(":memory:");
let failFinalCacheWrite = false;
let failMeasuredSettlement = false;
class Statement {
  values: Array<string | number | null> = [];
  constructor(readonly sql: string) {}
  bind(...values: Array<string | number | null>) {
    this.values = values;
    return this;
  }
  async first<T>() {
    return (sqlite.prepare(this.sql).get(...this.values) || null) as T | null;
  }
  async all<T>() {
    return {
      results: sqlite.prepare(this.sql).all(...this.values) as T[],
      success: true,
    };
  }
  execute() {
    if (
      failMeasuredSettlement &&
      /UPDATE credit_ledger SET\s+amount = \?/i.test(this.sql)
    ) {
      failMeasuredSettlement = false;
      throw new Error("Simulated measured settlement failure");
    }
    if (
      failFinalCacheWrite &&
      /UPDATE paid_media_requests SET status='completed'/i.test(this.sql)
    ) {
      failFinalCacheWrite = false;
      throw new Error("Simulated final response cache failure");
    }
    return {
      success: true,
      meta: {
        changes: Number(sqlite.prepare(this.sql).run(...this.values).changes),
      },
    };
  }
  async run() {
    return this.execute();
  }
}
const DB = {
  prepare: (sql: string) => new Statement(sql),
  async batch(statements: Statement[]) {
    sqlite.exec("BEGIN");
    try {
      const result = statements.map(statement => statement.execute());
      sqlite.exec("COMMIT");
      return result;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  },
};
const objects = new Map<string, Uint8Array>();
const env = {
  DB,
  BUCKET: {
    async get(key: string) {
      const bytes = objects.get(key);
      return bytes
        ? {
            size: bytes.length,
            etag: "etag",
            body: new Response(new Uint8Array(bytes).buffer).body,
            arrayBuffer: async () => bytes.slice().buffer,
          }
        : null;
    },
    async put(key: string, value: ArrayBuffer | Uint8Array) {
      objects.set(
        key,
        new Uint8Array(value instanceof Uint8Array ? value : value)
      );
    },
    async delete(key: string) {
      objects.delete(key);
    },
  },
  SUPABASE_URL: "https://auth.example",
  SUPABASE_PUBLISHABLE_KEY: "test-only",
  OPENROUTER_API_KEY: "test-only",
  REEL_MODEL_ROLLOUT: "previous",
  AI_CREDIT_ACCESS_EMAIL: "owner@example.com",
  AI_PROVENANCE_SIGNING_KEY: "test-provenance-key-at-least-32-characters",
  ASSETS: { fetch: () => new Response("static") },
};
let providerCalls = 0;
const providerRequests: Array<Record<string, unknown>> = [];
const privacy = { data_collection: "deny", allow_fallbacks: false };
let providerGate: Promise<void> | undefined;
let providerFailure = false;
let soundResponse: (() => Response) | undefined;
let musicResponse: (() => Response) | undefined;
const soundBytes = new Uint8Array(
  readFileSync(new URL("./__fixtures__/music-mp3-vbr.mp3", import.meta.url))
);
async function request(
  path: string,
  body?: unknown,
  owner = "owner@example.com"
) {
  return worker.fetch(
    new Request(`https://studio.example${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${owner}`,
        "Content-Type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    env as never
  );
}
const balance = () =>
  Number(
    sqlite
      .prepare(
        "SELECT included_balance + topup_balance AS balance FROM credit_accounts WHERE owner_email='owner@example.com'"
      )
      .get()?.balance
  );
const payload = (kind: "image" | "speech", requestId?: string) => ({
  ...(requestId ? { requestId } : {}),
  assetName: `Fixture ${kind}`,
  rightsConfirmed: true,
  ...(kind === "image"
    ? {
        prompt: "An original abstract landscape",
        aspectRatio: "1:1",
        resolution: "1K",
        referenceContainsRealPerson: false,
        realPersonConsentConfirmed: false,
      }
    : { text: "A short original narration.", voice: "English_Graceful_Lady" }),
});
const cost = (kind: "image" | "speech") =>
  kind === "image"
    ? imageCreditCost("1K")
    : speechCreditCost(
        "A short original narration.".length,
        "English_Graceful_Lady"
      );

beforeAll(async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init) => {
      const url = String(input);
      if (url.startsWith("https://auth.example"))
        return Response.json({
          email: new Headers(init?.headers)
            .get("Authorization")
            ?.replace("Bearer ", ""),
        });
      providerCalls++;
      providerRequests.push(await new Response(init?.body ?? "{}").json());
      if (providerGate) await providerGate;
      if (providerFailure)
        return Response.json(
          { error: { message: "Provider unavailable" } },
          { status: 503 }
        );
      if (url.endsWith("/images"))
        return Response.json({
          data: [
            {
              b64_json: testPng(1024, 1024),
            },
          ],
        });
      if (url.endsWith("/audio/transcriptions"))
        return Response.json({
          text: "Hello there",
          words: [
            { word: "Hello", start: 0.1, end: 0.4, speaker_label: "speaker_0" },
            { word: "there", start: 0.5, end: 0.9, speaker_label: "speaker_0" },
          ],
        });
      if (url.endsWith("/chat/completions") && musicResponse) return musicResponse();
      if (url.endsWith("/audio/speech"))
        return soundResponse
          ? soundResponse()
          : new Response(soundBytes.slice(), {
              headers: { "Content-Type": "audio/mpeg" },
            });
      throw new Error(`Unexpected provider URL: ${url}`);
    })
  );
  await request("/api/billing/summary");
  sqlite
    .prepare(
      "UPDATE credit_accounts SET included_balance=10000 WHERE owner_email='owner@example.com'"
    )
    .run();
});
afterAll(() => {
  sqlite.close();
  vi.unstubAllGlobals();
});

describe("durable paid media request IDs on the actual worker", () => {
  it.each(["json", "cut", "empty", "wrong type", "oversize"])(
    "releases the rollback narration hold once for %s and stores no file",
    async failure => {
      const before = balance(), calls = providerCalls;
      const count = () => sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n;
      const initial = count();
      const paid = payload("speech", "reject-previous-" + failure.replace(" ", "-"));
      soundResponse = () => new Response(
        failure === "json" ? '{"error":"no file"}' : failure === "empty" ? null :
          soundBytes.slice(0, failure === "cut" ? -37 : undefined),
        { headers: {
          "Content-Type": failure === "wrong type" ? "application/json" : "audio/mpeg",
          ...(failure === "oversize" ? { "Content-Length": "18000000" } : {}),
        } }
      );
      try {
        expect((await request("/api/ai/speech", paid)).status).toBe(502);
        expect((await request("/api/ai/speech", paid)).status).toBe(502);
        expect(providerCalls).toBe(calls + 1);
        expect(balance()).toBe(before);
        expect(count()).toBe(initial);
      } finally {
        soundResponse = undefined;
      }
    }
  );
  it.each(["audio/mpeg", "audio/mp3", "Audio/MPEG; charset=binary",
    "audio/x-mp3", "application/octet-stream", ""])(
    "keeps one valid rollback MP3 under %s across replay",
    async type => {
      const before = balance(), calls = providerCalls;
      const paid = payload("speech", crypto.randomUUID());
      soundResponse = () => new Response(soundBytes.slice(),
        type ? { headers: { "Content-Type": type } } : {});
      try {
        const first = await request("/api/ai/speech", paid);
        expect(first.status).toBe(201);
        const result = await first.json();
        expect(result).toMatchObject({ asset: { contentType: "audio/mpeg" } });
        expect(await (await request("/api/ai/speech", paid)).json()).toEqual(result);
        expect(providerCalls).toBe(calls + 1);
        expect(balance()).toBe(before - cost("speech"));
      } finally {
        soundResponse = undefined;
      }
    }
  );
  it.each(["previous","owner"])("bills Scribe from measured PCM duration and preserves actual word timestamps (%s)", async phase => {
    const previous=env.REEL_MODEL_ROLLOUT;
    env.REEL_MODEL_ROLLOUT=phase;
    try {
    const bytes = new Uint8Array(44 + 32000 * 61),
      v = new DataView(bytes.buffer);
    const label = (offset: number, text: string) =>
      bytes.set(new TextEncoder().encode(text), offset);
    label(0, "RIFF");
    v.setUint32(4, bytes.length - 8, true);
    label(8, "WAVE");
    label(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, 16000, true);
    v.setUint32(28, 32000, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    label(36, "data");
    v.setUint32(40, bytes.length - 44, true);
    bytes[44] = 1; // Synthetic non-silent PCM. All-zero data must not invoke a provider.
    objects.set("fixture-scribe.wav", bytes);
    sqlite
      .prepare(
        "INSERT INTO assets (id,owner_email,name,kind,content_type,bytes,r2_key,created_at) VALUES (?,?,?,?,?,?,?,?)"
      )
      .run(
        "scribe-source",
        "owner@example.com",
        "speech.wav",
        "audio",
        "audio/wav",
        bytes.length,
        "fixture-scribe.wav",
        new Date().toISOString()
      );
    const before = balance(),
      calls = providerCalls;
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      byte => byte.toString(16).padStart(2, "0")).join("");
    const paid = {
      assetId: "scribe-source", language: "en",
      audioAssetIds: ["scribe-source"], partHashes: [digest],
      requestId: "test-scribe-purchase", acceptedCredits: 4,
    };
    const route = "/api/quoted/ai/transcribe";
    if (phase === "owner") {
      for (const [requestId, acceptedCredits] of [["invalid-price-12345", 2], ["no-price-here-12345", undefined]]) {
        expect((await request(route, { ...paid, requestId, acceptedCredits })).status).toBe(409);
      }
      expect((await request(route, { ...paid, requestId: "missing-digest-1234", partHashes: [] })).status).toBe(422);
      expect((await request(route, { ...paid, requestId: "incorrect-bytes-1234", partHashes: ["f".repeat(64)] })).status).toBe(422);
      expect(balance()).toBe(before);
      expect(providerCalls).toBe(calls);
    }
    const response = phase === "owner" ? await request(route, paid) : await request("/api/ai/transcribe", {
      assetId: "scribe-source", language: "en",
    });
    expect(response.status).toBe(200);
    expect(providerRequests.at(-1)).toMatchObject({
      model: phase==="owner" ? "elevenlabs/scribe-v3" : "elevenlabs/scribe-v2",
      input_audio: { format: "wav", data: Buffer.from(bytes).toString("base64") },
      timestamp_granularities: ["word"],
      provider: {
        options: { elevenlabs: { diarize: true, ...(phase==="previous"?{tag_audio_events: false}:{}) } },
      },
    });
    expect(balance()).toBe(before - 4);
    if(phase==="owner") expect(providerRequests.at(-1)?.provider).toStrictEqual({...privacy,options:{elevenlabs:{diarize:true}}});
    const result = (await response.json()) as {
      segments: Array<{ speaker: string; words: unknown }>;
    };
    expect(result.segments[0].words).toEqual([
      { text: "Hello", start: 0.1, end: 0.4 },
      { text: "there", start: 0.5, end: 0.9 },
    ]);
    expect(result.segments[0].speaker).toBe("speaker_0");
    if (phase === "owner") {
      const replay = await request(route, { ...paid, audioAssetIds: ["temporary-replacement"] });
      expect(replay.headers.get("X-REELassati-Replayed")).toBe("true");
      expect(await replay.json()).toEqual(result);
      for (const changes of [{ language: "it" }, { partHashes: ["b".repeat(64)] }, { assetId: "other" }])
        expect((await request(route, { ...paid, ...changes })).status).toBe(409);
      expect((await request(route, { ...paid, recoverOnly: true, requestId: "never-sent-00000000" })).status).toBe(409);
      bytes[44] = 0;
      const silent = await request("/api/ai/transcribe", { assetId: "scribe-source" });
      expect(silent.status).toBe(422);
      expect(await silent.json()).toMatchObject({ creditReceipt: { status: "released", credits: 0 } });
    }
    expect(
      (
        await request("/api/ai/transcribe", {
          assetId: "scribe-source",
          audioAssetIds: ["scribe-source", "scribe-source"],
        })
      ).status
    ).toBe(422);
    sqlite
      .prepare(
        "UPDATE assets SET content_type='audio/mpeg' WHERE id='scribe-source'"
      )
      .run();
    expect(
      (await request("/api/ai/transcribe", { assetId: "scribe-source" })).status
    ).toBe(422);
    expect(providerCalls).toBe(calls + 1);
    expect(balance()).toBe(before - 4);
    } finally {
      env.REEL_MODEL_ROLLOUT=previous;
      sqlite.prepare("DELETE FROM assets WHERE id='scribe-source'").run();
    }
  });
  it("routes ElevenLabs voices to v4 Turbo at the shown price and replays without a second charge", async () => {
    const before = balance(),
      calls = providerCalls;
    const body = {
      ...payload("speech", "elevenlabs-speech-0123456789"),
      text: "x".repeat(1_000),
      voice: "sarah",
      acceptedCredits: speechCreditCost(1_000, "sarah"),
    };
    const first = await request("/api/ai/speech", body);
    expect(first.status).toBe(201);
    expect(providerRequests.at(-1)).toMatchObject({
      model: "elevenlabs/eleven-v4-turbo",
      voice: "sarah",
      response_format: "mp3",
    });
    expect(balance()).toBe(before - body.acceptedCredits);
    const output = await first.json();
    const again = await request("/api/ai/speech", body);
    expect(await again.json()).toEqual(output);
    expect(providerCalls).toBe(calls + 1);
    expect(balance()).toBe(before - body.acceptedCredits);
    const legacy = await request("/api/ai/speech", {
      ...payload("speech"),
      text: "x".repeat(1_000),
      acceptedCredits: 30,
    });
    expect(legacy.status).toBe(201);
    expect(providerRequests.at(-1)).toMatchObject({
      model: "minimax/speech-2.8-turbo",
      voice: "English_Graceful_Lady",
    });
    expect(balance()).toBe(before - body.acceptedCredits - 30);
  });
  it("rejects unpriced voices and stale quotes before provider usage or credit debit", async () => {
    const before = balance(),
      calls = providerCalls;
    expect(
      (
        await request("/api/ai/speech", {
          ...payload("speech"),
          voice: "sarah",
          acceptedCredits: 30,
        })
      ).status
    ).toBe(409);
    expect(
      (
        await request("/api/ai/speech", {
          ...payload("speech"),
          voice: "unknown-private-voice",
        })
      ).status
    ).toBe(422);
    expect(providerCalls).toBe(calls);
    expect(balance()).toBe(before);
  });

  it("recovers a lost narration at its accepted quote without starting a new purchase after expiry", async () => {
    const before = balance(), calls = providerCalls;
    const clock = vi.spyOn(Date, "now").mockReturnValue(ELEVENLABS_LAUNCH_END_MS - 1000);
    try {
      const input = {
        ...payload("speech", "narration-launch-12345"),
        text: "x".repeat(1000), voice: "sarah", acceptedCredits: 10,
      };
      const path = "/api/quoted/ai/speech";
      const result = await request("/api/ai/speech", input);
      expect(result.status).toBe(201);
      clock.mockReturnValue(ELEVENLABS_LAUNCH_END_MS);
      const replay = await request(path, { ...input, recoverOnly: true });
      expect(replay.status).toBe(201);
      expect(await replay.json()).toEqual(await result.json());
      for (const fields of [
        { voice: "English_CalmWoman" }, { acceptedCredits: 20 },
        { requestId: "never-sent-00000000", acceptedCredits: 20 },
        { requestId: undefined }, { acceptedCredits: undefined },
      ]) expect((await request(path, { ...input, ...fields, recoverOnly: true })).status).toBe(409);
      expect(providerCalls).toBe(calls + 1);
      expect(balance()).toBe(before - 10);
    } finally { clock.mockRestore(); }
  });

  it("rejects an expired launch quote before spending and accepts the reviewed regular rate", async () => {
    const before = balance(),
      calls = providerCalls;
    const clock = vi
      .spyOn(Date, "now")
      .mockReturnValue(ELEVENLABS_LAUNCH_END_MS);
    try {
      const body = {
        ...payload("speech"),
        text: "x".repeat(1_000),
        voice: "sarah",
        acceptedCredits: 10,
      };
      expect((await request("/api/ai/speech", body)).status).toBe(409);
      expect(providerCalls).toBe(calls);
      expect(balance()).toBe(before);
      const response = await request("/api/ai/speech", {
        ...body,
        acceptedCredits: 20,
      });
      expect(response.status).toBe(201);
      expect(providerCalls).toBe(calls + 1);
      expect(balance()).toBe(before - 20);
    } finally {
      clock.mockRestore();
    }
  });

  it.each(["image", "speech"] as const)(
    "replays %s exactly with one provider call, one debit and payload collision rejection",
    async kind => {
      const before = balance();
      const calls = providerCalls;
      const body = payload(kind, `repeat-${kind}-0123456789`);
      const first = await request(`/api/ai/${kind}`, body);
      expect(first.status).toBe(201);
      const result = await first.json();
      expect(balance()).toBe(before - cost(kind));
      const reversed = Object.fromEntries(Object.entries(body).reverse());
      const second = await request(`/api/ai/${kind}`, reversed);
      expect(second.status).toBe(201);
      expect(await second.json()).toEqual(result);
      expect(providerCalls).toBe(calls + 1);
      expect(balance()).toBe(before - cost(kind));
      const collision = await request(`/api/ai/${kind}`, {
        ...body,
        ...(kind === "image"
          ? { prompt: "Different image" }
          : { text: "Different narration" }),
      });
      expect(collision.status).toBe(409);
      expect(providerCalls).toBe(calls + 1);
      expect(balance()).toBe(before - cost(kind));
    }
  );
  it.each(["image", "speech"] as const)(
    "rejects a concurrent %s purchase for the same action",
    async kind => {
      let release!: () => void;
      providerGate = new Promise<void>(resolve => {
        release = resolve;
      });
      const calls = providerCalls;
      const before = balance();
      const body = payload(kind, `concurrent-${kind}-0123456789`);
      const first = request(`/api/ai/${kind}`, body);
      await vi.waitFor(() => expect(providerCalls).toBe(calls + 1));
      const duplicate = await request(`/api/ai/${kind}`, body);
      expect(duplicate.status).toBe(409);
      expect(await duplicate.json()).toMatchObject({ requestInProgress: true });
      release();
      providerGate = undefined;
      expect((await first).status).toBe(201);
      expect(providerCalls).toBe(calls + 1);
      expect(balance()).toBe(before - cost(kind));
    }
  );
  it.each(["image", "speech"] as const)(
    "recovers a prepared %s response after final cache-write failure without buying it again",
    async kind => {
      const calls = providerCalls;
      const before = balance();
      failFinalCacheWrite = true;
      const body = payload(kind, `recover-${kind}-0123456789`);
      expect((await request(`/api/ai/${kind}`, body)).status).toBe(500);
      expect(balance()).toBe(before - cost(kind));
      const recovered = await request(`/api/ai/${kind}`, body);
      expect(recovered.status).toBe(201);
      const result = (await recovered.json()) as { asset: { id: string } };
      expect(result.asset.id).toBeTruthy();
      expect(providerCalls).toBe(calls + 1);
      expect(balance()).toBe(before - cost(kind));
    }
  );
  it("does not replay a failed provider request automatically or retain its credit debit", async () => {
    const calls = providerCalls;
    const before = balance();
    providerFailure = true;
    const body = payload("speech", "failed-speech-0123456789");
    const failed = await request("/api/ai/speech", body);
    expect(failed.status).toBeGreaterThanOrEqual(400);
    providerFailure = false;
    const retry = await request("/api/ai/speech", body);
    expect(retry.status).toBe(failed.status);
    expect(providerCalls).toBe(calls + 1);
    expect(balance()).toBe(before);
  });
  it("isolates owners and routes while preserving legacy calls without IDs", async () => {
    const calls = providerCalls;
    const before = balance();
    const shared = "shared-action-0123456789";
    const image = await request("/api/ai/image", payload("image", shared));
    expect(image.status).toBe(201);
    const speech = await request("/api/ai/speech", payload("speech", shared));
    expect(speech.status).toBe(201);
    const foreign = await request(
      "/api/ai/image",
      payload("image", shared),
      "stranger@example.com"
    );
    expect(foreign.status).toBe(503);
    expect(await foreign.json()).not.toHaveProperty("asset");
    for (const kind of ["image", "speech"] as const) {
      const first = await request(`/api/ai/${kind}`, payload(kind));
      const second = await request(`/api/ai/${kind}`, payload(kind));
      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(
        ((await first.json()) as { asset: { id: string } }).asset.id
      ).not.toBe(((await second.json()) as { asset: { id: string } }).asset.id);
    }
    expect(providerCalls).toBe(calls + 6);
    expect(balance()).toBe(before - 3 * cost("image") - 3 * cost("speech"));
  });
  it("rejects invalid optional IDs before buying generation", async () => {
    const calls = providerCalls;
    const before = balance();
    expect(
      (
        await request("/api/ai/image", {
          ...payload("image"),
          requestId: "bad",
        })
      ).status
    ).toBe(422);
    expect(providerCalls).toBe(calls);
    expect(balance()).toBe(before);
  });
});

const sfxPayload = (id: string) => ({
  kind: "sfx",
  seconds: 0.5,
  text: "A crisp original camera shutter",
  rightsConfirmed: true,
  requestId: id,
  acceptedCredits: 150,
});
describe("specialist audio on the authenticated worker", () => {
  const pilot=async(check:()=>Promise<void>)=>{
    const previous=env.REEL_MODEL_ROLLOUT;
    env.REEL_MODEL_ROLLOUT="owner";
    try {await check();} finally {
      env.REEL_MODEL_ROLLOUT=previous;
      soundResponse=undefined;
      musicResponse=undefined;
    }
  };
  it.each([
    ["cut", "liam"], ["empty", "alice"], ["mime", "lily"], ["html", "george"],
    ["too-large", "charlie"], ["declared", "bella"], ["503", "adam"],
  ])("rejects a %s preview before storage and allows one explicit retry", async (failure, voice) => pilot(async () => {
    const before = balance(), calls = providerCalls;
    const count = () => sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n;
    const initial = count();
    const sample = () => request("/api/voice-preview", { voice });
    soundResponse = () => new Response(
      failure === "empty" ? null : failure === "html" ? "<html>Error</html>"
        : failure === "too-large" ? new Uint8Array(2_000_001)
        : soundBytes.slice(0, failure === "cut" ? -1 : undefined),
      {
        status: failure === "503" ? 503 : 200,
        headers: {
          "Content-Type": failure === "mime" ? "application/json" : "audio/mpeg",
          ...(failure === "declared" ? { "Content-Length": "2000001" } : {}),
        },
      }
    );
    expect((await sample()).status).toBe(failure === "503" ? 503 : 502);
    expect(providerRequests.at(-1)?.provider).toEqual(privacy);
    expect(count()).toBe(initial);
    expect(providerCalls).toBe(calls + 1);
    soundResponse = undefined;
    expect((await sample()).status).toBe(200);
    expect((await sample()).status).toBe(200);
    expect(count()).toBe(Number(initial) + 1);
    expect(providerCalls).toBe(calls + 2);
    expect(balance()).toBe(before);
  }));

  it("shares only a finished sample and retains the lease for an uncertain transport", async () => pilot(async () => {
    const before = balance(), calls = providerCalls;
    const sample = (voice: string) => request("/api/voice-preview", { voice });
    let release!: () => void;
    providerGate = new Promise<void>(resolve => { release = resolve; });
    const first = sample("en_paul_neutral");
    try {
      await vi.waitFor(() => expect(providerCalls).toBe(calls + 1));
      expect((await sample("en_paul_neutral")).status).toBe(409);
    } finally {
      providerGate = undefined;
      release();
    }
    expect((await first).status).toBe(200);
    expect((await sample("en_paul_neutral")).status).toBe(200);
    expect(providerCalls).toBe(calls + 1);
    soundResponse = () => { throw new Error("transport lost"); };
    expect((await sample("gb_jane_neutral")).status).toBeGreaterThanOrEqual(500);
    soundResponse = undefined;
    expect((await sample("gb_jane_neutral")).status).toBe(409);
    expect(providerCalls).toBe(calls + 2);
    expect(balance()).toBe(before);
  }));

  it("does not bypass provider waits or release a successor's preview lease", async () => pilot(async () => {
    const calls = providerCalls;
    for (const [status, voice] of [[429, "jessica"], [503, "harry"], [402, "bill"]] as const) {
      soundResponse = () => Response.json({}, { status, headers: { "Retry-After": "30" } });
      expect((await request("/api/voice-preview", { voice })).status).toBe(status === 402 ? 503 : status);
      expect((await request("/api/voice-preview", { voice })).status).toBe(409);
    }
    soundResponse = () => {
      sqlite.prepare("UPDATE trend_refresh_state SET lease_expires_at='2099-01-01' WHERE refresh_key LIKE 'voice-preview-%'").run();
      return Response.json({}, { status: 503 });
    };
    expect((await request("/api/voice-preview", { voice: "roger" })).status).toBe(503);
    expect((await request("/api/voice-preview", { voice: "roger" })).status).toBe(409);
    expect(providerCalls).toBe(calls + 4);
  }));

  it("reuses proven old MP3s and repairs only an invalid shared sample without touching its original", async () => pilot(async () => {
    const before = balance(), calls = providerCalls;
    async function sample() {
      const result = await request("/api/voice-preview", { voice: "fr_marie_neutral" });
      expect(result.status).toBe(200);
      const { url } = await result.json();
      return new URL(url, "https://studio.example").pathname.split("/").at(-1)!;
    }
    const original = await sample();
    const key = String(sqlite.prepare("SELECT r2_key FROM assets WHERE id=?").get(original)!.r2_key);
    expect(key.endsWith(".verified.mp3")).toBe(true);
    const oldKey = key.replace(".verified.mp3", ".mp3");
    objects.set(oldKey, objects.get(key)!);
    objects.delete(key);
    sqlite.prepare("UPDATE assets SET r2_key=? WHERE id=?").run(oldKey, original);
    sqlite.prepare("UPDATE trend_refresh_state SET lease_expires_at='2001-01-01' WHERE refresh_key=?")
      .run(oldKey.split("/").at(-1)!.slice(0, -4));
    expect(await sample()).toBe(original);
    expect(providerCalls).toBe(calls + 1);
    objects.delete(oldKey);
    expect((await request("/api/voice-preview", { voice: "fr_marie_neutral" })).status).toBe(503);
    expect(providerCalls).toBe(calls + 1);
    const malformed = new TextEncoder().encode("<html>Error</html>");
    objects.set(oldKey, malformed);
    const repaired = await sample();
    expect(repaired).not.toBe(original);
    expect(await sample()).toBe(repaired);
    expect(objects.get(oldKey)).toEqual(malformed);
    expect(providerCalls).toBe(calls + 2);
    expect(balance()).toBe(before);
  }));

  it.each([
    [VOXTRAL_DEFAULT_VOICE_ID,ROUTE_MODELS.narration,5],
    ["gb_jane_neutral",ROUTE_MODELS.narration,5],
    ["gb_oliver_neutral",ROUTE_MODELS.narration,5],
    ["fr_marie_neutral",ROUTE_MODELS.narration,5],
    ["sarah","elevenlabs/eleven-v4-turbo",20],
    ["English_Graceful_Lady","minimax/speech-2.8-turbo",30],
  ] as const)("preserves the reviewed voice %s through quote, actual MPEG delivery and replay",async(voice,model,credits)=>pilot(async()=>{
    const before=balance(),calls=providerCalls;
    const body={...payload("speech","voice-standard-"+voice.replaceAll("_","-")+"-0198"),voice,text:"😀".repeat(1000),acceptedCredits:credits};
    const res=await request("/api/ai/speech",body);
    const data=await res.json();
    expect(res.status,JSON.stringify(data).slice(0,200)).toBe(201);
    expect(data).toMatchObject({asset:{kind:"audio",duration:4,contentType:"audio/mpeg"},creditReceipt:{credits}});
    expect(providerRequests.at(-1)).toMatchObject({model,voice,provider:privacy,response_format:"mp3"});
    const replay=await request("/api/ai/speech",body);
    expect((await replay.json()).asset.id).toBe(data.asset.id);
    expect(providerCalls).toBe(calls+1);
    expect(balance()).toBe(before-credits);
  }));

  it("fails closed without changing a named voice or buying a second attempt when privacy routing is unavailable",async()=>pilot(async()=>{
    const before=balance(),calls=providerCalls;
    const body={
      ...payload("speech","privacy-saved-voice-0123456789"),
      text:"A".repeat(1_000), acceptedCredits:30,
    };
    soundResponse=()=>Response.json({error:{message:"No endpoint with this data policy"}},{status:404});
    const result=await request("/api/quoted/ai/speech",body);
    expect(result.status).toBe(404);
    const failure=await result.json();
    expect(failure).toMatchObject({creditReceipt:{credits:0,status:"released"}});
    expect(JSON.stringify(failure)).not.toContain("No endpoint");
    expect(providerRequests.at(-1)).toMatchObject({
      model:"minimax/speech-2.8-turbo", voice:body.voice, provider:privacy,
    });
    const retry=await request("/api/ai/speech",body);
    expect(await retry.json()).toEqual(failure);
    expect(providerCalls).toBe(calls+1);
    expect(balance()).toBe(before);
  }));

  it.each(["cut","wrong-mime","html"] as const)("does not settle or register %s narration even on an upstream 200",async kind=>pilot(async()=>{
    const before=balance(),count=sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n;
    soundResponse=()=>new Response(kind==="html"?"<html>Error</html>":soundBytes.slice(0,kind==="cut"?-1:undefined),{
      headers:{"Content-Type":kind==="wrong-mime"?"application/json":"audio/mpeg"}
    });
    const res=await request("/api/ai/speech",{
      ...payload("speech","narration-incomplete-0123456789-"+kind),
      voice:VOXTRAL_DEFAULT_VOICE_ID,acceptedCredits:1,
    });
    expect(res.status).toBe(502);
    expect(balance()).toBe(before);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n).toBe(count);
  }));

  it("uses the measured four-second Seed 1.5 return when saving a shorter request",async()=>pilot(async()=>{
    const before=balance(),calls=providerCalls;
    const res=await request("/api/ai/audio",sfxPayload("specialist-effects-0123456789"));
    const data=await res.json();
    expect(res.status,JSON.stringify(data)).toBe(201);
    expect(data).toMatchObject({reservedCredits:150,creditsCharged:5,creditReceipt:{credits:5,status:"settled"},asset:{duration:0.5}});
    expect(providerRequests.at(-1)).toMatchObject({model:"bytedance-seed/seed-audio-1-5",provider:privacy,response_format:"mp3"});
    expect(providerRequests.at(-1)).not.toHaveProperty("voice");
    expect(providerCalls).toBe(calls+1);
    expect(balance()).toBe(before-5);
  }));

  it.each([[3,15],[30,15],[30.5,40],[45,40],[300,40],[300.1,0],[2.99,0]])(
    "quotes %s seconds without contacting the provider", async(seconds,credits)=>pilot(async()=>{
      const calls=providerCalls,before=balance();
      const quote=await request("/api/ai/audio/quote",{seconds,kind:"music"});
      expect(quote.status).toBe(credits?200:422);
      if(credits) expect(await quote.json()).toMatchObject({credits,billing:"fixed"});
      expect(providerCalls).toBe(calls);
      expect(balance()).toBe(before);
    })
  );
  it.each(["error","content_filter","length","tool_calls",null])(
    "releases failed music (%s) and keeps late cost even if all audio arrived",async reason=>pilot(async()=>{
      const before=balance(),calls=providerCalls,count=sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n;
      const body={kind:"music",seconds:3,text:"Test signal",rightsConfirmed:true,
        acceptedCredits:15,requestId:crypto.randomUUID()};
      const frames=[
        {choices:[{index:0,finish_reason:null,delta:{audio:{data:Buffer.from(soundBytes).toString("base64")}}}]},
        {choices:[{index:0,finish_reason:reason,delta:{}}]},
        {choices:[],usage:{cost:0.04}},
      ];
      musicResponse=()=>new Response(frames.map(f=>"data: "+JSON.stringify(f)+"\r\n\r\n").join("")+
        "data: [DONE]\r\n\r\n",{headers:{"Content-Type":"text/event-stream"}});
      const res=await request("/api/ai/audio",body);
      const data=await res.json();
      expect(res.status).toBe(502);
      expect(data.asset).toBeUndefined();
      expect(data.creditReceipt).toMatchObject({credits:0,status:"released"});
      expect(sqlite.prepare("SELECT stage,state,cost_usd FROM ai_provider_usage WHERE reservation_id=?").get(data.creditReceipt.id))
        .toMatchObject({stage:"music",state:"failed",cost_usd:0.04});
      expect(await (await request("/api/ai/audio",body)).json()).toEqual(data);
      expect(providerCalls).toBe(calls+1);
      expect(balance()).toBe(before);
      expect(sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n).toBe(count);
    })
  );

  it.each([3,30.5,45,300])("routes the confirmed %s-second request once and saves the measured excerpt",async seconds=>pilot(async()=>{
    // Use the repository's four-second CBR test signal for transport only.
    // 48 kHz at 128 kbps gives 384 bytes per MP3 frame, 24 ms each.
    const src=readFileSync(new URL("./__fixtures__/music-mp3-cbr.mp3",import.meta.url));
    const pcmFrames=src.subarray(src.length-384*125);
    const clip=Buffer.concat(Array.from({length:Math.ceil((seconds>30?Math.max(seconds,45):30)/3)},()=>pcmFrames));
    const id=seconds>30?ROUTE_MODELS.extendedMusic:ROUTE_MODELS.shortMusic;
    const before=balance(),calls=providerCalls;
    const body={kind:"music",seconds,text:"Original understated score",rightsConfirmed:true,
      acceptedCredits:seconds>30?40:15,requestId:"audio-route-0123456789-"+Math.round(seconds*10)};
    musicResponse=()=>new Response("data: "+JSON.stringify({model:id,choices:[{index:0,delta:{audio:{data:clip.toString("base64")}}}]})+
      "\n\ndata: "+JSON.stringify({model:id,usage:{cost:0.012345},choices:[]})+"\n\ndata: [DONE]\n\n",{headers:{"Content-Type":"text/event-stream"}});
    expect((await request("/api/ai/audio",{...body,acceptedCredits:0})).status).toBe(409);
    expect(providerCalls).toBe(calls);
    const res=await request("/api/ai/audio",body);
    const data=await res.json();
    expect(res.status,JSON.stringify(data).slice(0,250)).toBe(201);
    expect(data.creditReceipt).toMatchObject({credits:body.acceptedCredits,status:"settled"});
    expect(data.asset.duration).toBeGreaterThanOrEqual(seconds);
    expect(data.asset.duration).toBeLessThan(seconds+0.025);
    expect(providerRequests.at(-1)).toMatchObject({model:id,provider:{...privacy,
      max_price:{request:seconds>30?"0.1":"0.04"}},modalities:["text","audio"],audio:{format:"mp3"},stream:true});
    expect(sqlite.prepare("SELECT stage,cost_usd FROM ai_provider_usage WHERE reservation_id=?").get(data.creditReceipt.id))
      .toMatchObject({stage:"music",cost_usd:0.012345});
    const replay = await request("/api/ai/audio",body);
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(data);
    expect((await request("/api/ai/audio", { ...body, text: "Different" })).status).toBe(409);
    expect(providerCalls).toBe(calls+1);
    expect(balance()).toBe(before-body.acceptedCredits);
  }));
});

describe("OpenRouter custom sound effects on the actual worker", () => {
  it("requires the accepted maximum balance before any paid provider call", async () => {
    const before = balance(),
      calls = providerCalls;
    const buckets = sqlite
      .prepare(
        "SELECT included_balance, topup_balance FROM credit_accounts WHERE owner_email='owner@example.com'"
      )
      .get()!;
    sqlite
      .prepare(
        "UPDATE credit_accounts SET included_balance=10, topup_balance=0 WHERE owner_email='owner@example.com'"
      )
      .run();
    try {
      expect(
        (
          await request(
            "/api/ai/audio",
            sfxPayload("seed-sfx-insufficient-0123456789")
          )
        ).status
      ).toBe(402);
      expect(providerCalls).toBe(calls);
      expect(balance()).toBe(10);
    } finally {
      sqlite
        .prepare(
          "UPDATE credit_accounts SET included_balance=?, topup_balance=? WHERE owner_email='owner@example.com'"
        )
        .run(buckets.included_balance, buckets.topup_balance);
    }
    expect(balance()).toBe(before);
  });
  it("quotes a maximum hold with an honest requested-duration estimate without calling a provider", async () => {
    const before = balance(),
      calls = providerCalls;
    const response = await request("/api/ai/audio/quote", {
      kind: "sfx",
      seconds: 5,
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      credits: 150,
      estimatedCredits: 7,
      billing: "measured",
    });
    expect(providerCalls).toBe(calls);
    expect(balance()).toBe(before);
  });
  it("uses the existing key, omits voice/provider options, measures before trimming and returns the unused hold", async () => {
    const before = balance(),
      calls = providerCalls;
    const expected = soundEffectCredits(
      finishSoundEffectAudio(soundBytes.slice().buffer, 0.5).providerDuration
    );
    const body = sfxPayload("seed-sfx-success-0123456789");
    const response = await request("/api/ai/audio", body);
    expect(response.status).toBe(201);
    const result = await response.json();
    expect(result).toMatchObject({
      creditsCharged: expected,
      reservedCredits: 150,
      creditReceipt: { status: "settled", credits: expected },
      asset: {
        kind: "audio",
        contentType: "audio/mpeg",
        duration: 0.5,
        provenance: { origin: "ai-generated" },
      },
    });
    expect(providerRequests.at(-1)).toEqual({
      model: SOUND_EFFECT_MODEL,
      input: expect.stringContaining(body.text),
      response_format: "mp3",
    });
    expect(balance()).toBe(before - expected);
    const replay = await request("/api/ai/audio", body);
    expect(replay.status).toBe(201);
    expect(await replay.json()).toEqual(result);
    expect(providerCalls).toBe(calls + 1);
    expect(balance()).toBe(before - expected);
    const asset = sqlite
      .prepare("SELECT owner_email, r2_key FROM assets WHERE id=?")
      .get(result.asset.id)!;
    expect(asset.owner_email).toBe("owner@example.com");
    expect(objects.has(String(asset.r2_key))).toBe(true);
    const ledger = sqlite
      .prepare(
        "SELECT amount, status, metadata_json, operation_key FROM credit_ledger WHERE id=?"
      )
      .get(result.creditReceipt.id)!;
    expect(ledger.operation_key).toMatch(/^paid-media:audio:[0-9a-f]{64}$/);
    expect(ledger.amount).toBe(-expected);
    expect(ledger.status).toBe("settled");
    expect(JSON.parse(String(ledger.metadata_json))).toMatchObject({
      reservedCredits: 150,
      measuredCredits: expected,
    });
  });
  it("rejects stale accepted cost and oversized prompts before spending", async () => {
    const before = balance(),
      calls = providerCalls;
    expect(
      (
        await request("/api/ai/audio", {
          ...sfxPayload("seed-sfx-stale-0123456789"),
          acceptedCredits: 7,
        })
      ).status
    ).toBe(409);
    expect(
      (
        await request("/api/ai/audio", {
          ...sfxPayload("seed-sfx-long-0123456789"),
          text: "x".repeat(2701),
        })
      ).status
    ).toBe(422);
    expect(providerCalls).toBe(calls);
    expect(balance()).toBe(before);
  });
  it.each(["provider", "invalid", "settlement"])(
    "returns the entire hold and releases no asset after %s failure",
    async failure => {
      const before = balance(),
        count = Number(
          sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n
        );
      providerFailure = failure === "provider";
      soundResponse =
        failure === "invalid"
          ? () =>
              new Response("invalid", {
                headers: { "Content-Type": "audio/mpeg" },
              })
          : undefined;
      failMeasuredSettlement = failure === "settlement";
      try {
        const response = await request(
          "/api/ai/audio",
          sfxPayload(`seed-sfx-${failure}-0123456789`)
        );
        expect(response.status).toBeGreaterThanOrEqual(500);
        expect(balance()).toBe(before);
        expect(
          Number(sqlite.prepare("SELECT COUNT(*) AS n FROM assets").get()!.n)
        ).toBe(count);
      } finally {
        providerFailure = false;
        soundResponse = undefined;
        failMeasuredSettlement = false;
      }
    }
  );
  it("recovers the measured receipt and original asset after a lost effect cache write", async () => {
    const before = balance(), calls = providerCalls;
    const params = sfxPayload("effect-cache-failure-01234");
    failFinalCacheWrite = true;
    expect((await request("/api/ai/audio", params)).status).toBe(500);
    const replay = await request("/api/ai/audio", params);
    expect(replay.status).toBe(201);
    const receipt = await replay.json();
    expect(receipt.creditsCharged).toBeLessThan(150);
    expect(receipt.creditReceipt).toMatchObject({ credits: receipt.creditsCharged, status: "settled" });
    expect(balance()).toBe(before - receipt.creditsCharged);
    expect(providerCalls).toBe(calls + 1);
    expect(await (await request("/api/ai/audio", params)).json()).toEqual(receipt);
  });

  it("claims a duplicate concurrent request once while holding the full maximum", async () => {
    const before = balance(),
      calls = providerCalls;
    let resolve!: () => void;
    providerGate = new Promise<void>(r => {
      resolve = r;
    });
    const body = sfxPayload("seed-sfx-concurrent-0123456789");
    const first = request("/api/ai/audio", body);
    try {
      await vi.waitFor(() => expect(providerCalls).toBe(calls + 1));
      expect(balance()).toBe(before - 150);
      expect((await request("/api/ai/audio", body)).status).toBe(409);
      resolve();
      expect((await first).status).toBe(201);
      expect(providerCalls).toBe(calls + 1);
    } finally {
      resolve();
      providerGate = undefined;
    }
  });
});
