import { ROUTE_MODELS, PREVIOUS_EDIT_MODEL } from "../contracts/model-plan";
import { SOUND_EFFECT_MODEL } from "../contracts/audio-generation";
import {
  ELEVENLABS_SPEECH_MODEL,
  LEGACY_SPEECH_MODEL,
  TRANSCRIPTION_MODEL,
} from "../contracts/voices";
import type { SpecialistRole } from "./model-policy";
import { videoAvailable } from "./picture-generation";

// No free-form slugs from environment overrides, provider envelopes or stored
// JSON. A new endpoint, model or routing parameter needs explicit review.
const models = new Set<string>([
  ...Object.values(ROUTE_MODELS),
  PREVIOUS_EDIT_MODEL,
  SOUND_EFFECT_MODEL,
  ELEVENLABS_SPEECH_MODEL,
  LEGACY_SPEECH_MODEL,
  TRANSCRIPTION_MODEL,
  "moonshotai/kimi-k2.5",
  "moonshotai/kimi-k3.1-pro",
  "google/gemini-3-flash-preview",
  "qwen/qwen-image-3-pro",
  "kwaivgi/kling-v3.0-std",
]);
export function meteredModel(value: unknown) {
  if (typeof value !== "string" || value.length > 96 || value.trim() !== value)
    return null;
  const base = value.replace(
    /-20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/,
    ""
  );
  return models.has(base) ||
    videoAvailable({ OPENROUTER_VIDEO_MODEL: base }, false)
    ? value
    : null;
}

export const meteredRoles = [
  "footage",
  "export-review",
  "creative",
  "creative-background",
  "analyzer",
  "shortlist",
  "execute",
  "revise",
  "script",
  "copy",
  "research",
  "support",
] satisfies SpecialistRole[];
const endpoints = [
  "chat/completions",
  "audio/transcriptions",
  "audio/speech",
  "images",
  "videos",
];
const tiers = ["auto", "default", "flex", "priority", "scale", "ultrafast"];
const providers = [
  "alibaba",
  "google-ai-studio/flex",
  "google-ai-studio",
  "google-vertex/global",
  "moonshotai",
];
const allow = (v: unknown, values: readonly string[]) =>
  typeof v === "string" && values.includes(v) ? v : null;
const flag = (v: unknown) => (typeof v === "boolean" ? v : null);
function list(v: unknown) {
  if (!Array.isArray(v) || !v.length || v.length > providers.length)
    return null;
  const names: string[] = [];
  for (const value of v) {
    const name = allow(value, providers);
    if (!name) return null;
    names.push(name);
  }
  return names;
}
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

// Read these scalar fields directly from the outgoing object. Never enumerate
// it, parse the request stream, or retain any nested input object.
function requestFields(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = record(value);
  const reasoning = record(body.reasoning);
  const provider = record(body.provider);
  return {
    model: meteredModel(body.model),
    service_tier: allow(body.service_tier, tiers),
    reasoning: {
      effort: allow(reasoning.effort, ["low", "medium", "high"]),
      enabled: flag(reasoning.enabled),
    },
    provider: {
      only: list(provider.only),
      order: list(provider.order),
      allow_fallbacks: flag(provider.allow_fallbacks),
      require_parameters: flag(provider.require_parameters),
      data_collection: allow(provider.data_collection, ["deny", "allow"]),
    },
    stream: flag(body.stream),
  };
}

// A stream can repeat an envelope, report only usage at the end, or
// contradict a previous field. Never select one of two conflicting values.
function reportedField(validate: (v: unknown) => string | null) {
  let value: string | null = null;
  let ambiguous = false;
  return {
    observe(raw: unknown) {
      if (raw == null || ambiguous) return;
      const next = validate(raw);
      if (next === null || (value !== null && value !== next)) ambiguous = true;
      value = next;
    },
    get: () => (ambiguous ? null : value),
  };
}

export function meterRoute() {
  let role: string | null = null;
  let request: ReturnType<typeof requestFields> = null;
  let endpoint: string | null = null;
  const model = reportedField(meteredModel);
  const tier = reportedField(v => allow(v, tiers));
  return {
    body<T extends object>(body: T, dispatch?: SpecialistRole): T {
      role = allow(dispatch, meteredRoles);
      try {
        request = requestFields(body);
      } catch {
        request = null;
      }
      return body;
    },
    sent(target: unknown) {
      endpoint =
        endpoints.find(
          path => target === "https://openrouter.ai/api/v1/" + path
        ) ?? null;
    },
    observe(row: Record<string, unknown>) {
      model.observe(row.model);
      tier.observe(row.service_tier);
    },
    json() {
      return JSON.stringify({
        v: 1,
        endpoint,
        role,
        request,
        reported: { model: model.get(), service_tier: tier.get() },
      });
    },
  };
}

// Re-apply the same projection at export. Unknown historical settings stay
// null, even when today's routing policy would choose just one value.
export function readMeterRoute(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 1536) return null;
  try {
    const saved = record(JSON.parse(raw));
    if (saved.v !== 1) return null;
    const reported = record(saved.reported);
    return {
      endpoint: allow(saved.endpoint, endpoints),
      role: allow(saved.role, meteredRoles),
      request: requestFields(saved.request),
      reported: {
        model: meteredModel(reported.model),
        service_tier: allow(reported.service_tier, tiers),
      },
    };
  } catch {
    return null;
  }
}
