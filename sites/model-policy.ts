import { ROUTE_MODELS } from "../contracts/model-plan";

interface RolloutSettings {
  REEL_MODEL_ROLLOUT?: string;
  AI_CREDIT_ACCESS_EMAIL?: string;
  COMPLIANCE_OPERATOR_OWNER_EMAIL?: string;
}

/** Start with the site's designated testing account only. The explicit
 * previous setting is a rollback, including for the owner. This is a product
 * choice, never an authorization, billing exemption or entitlement. */
export function specialistModels(
  env: RolloutSettings,
  user: { email: string }
): boolean {
  const phase = env.REEL_MODEL_ROLLOUT?.trim() || "owner";
  if (phase === "all") return true;
  if (phase !== "owner") return false;
  const owner =
    env.AI_CREDIT_ACCESS_EMAIL?.trim() ||
    env.COMPLIANCE_OPERATOR_OWNER_EMAIL?.trim();
  return Boolean(
    owner?.includes("@") &&
    owner.toLowerCase() === user.email.trim().toLowerCase()
  );
}

export type SpecialistRole =
  | "footage"
  | "export-review"
  | "creative"
  | "creative-background"
  | "analyzer"
  | "shortlist"
  | "execute"
  | "revise"
  | "script"
  | "copy"
  | "research"
  | "support";

// OpenRouter ProviderPreferences uses decimal strings in USD per million tokens.
const perMillion = (prompt: number, completion: number) => ({
  prompt: String(prompt),
  completion: String(completion),
});

// Enforce the caller's data policy without guessing a provider-specific
// slug or substituting a different voice if the chosen route is unavailable.
export const audioProviderPolicy = {
  data_collection: "deny",
  allow_fallbacks: false,
} as const;

/** Keep one provider attempt per call. The director sees original material.
 * Flash has no native audio input, and is never the sound or export judge.
 * No custom temperature or top_p on Moonshot. Reasoning defaults to max
 * there, so set it explicitly even for routine low-latency tasks. */
export function specialistRoute(
  role: SpecialistRole,
  effort: "low" | "high" = "low"
) {
  const omni = role === "footage" || role === "export-review";
  const flex = role === "creative-background";
  const direct =
    flex || role === "creative" || role === "analyzer" || role === "shortlist";
  const model = omni
    ? ROUTE_MODELS.source
    : direct
      ? ROUTE_MODELS.direction
      : ROUTE_MODELS.execution;
  return {
    model,
    provider: {
      allow_fallbacks: false,
      require_parameters: true,
      data_collection: "deny",
      only: omni
        ? ["alibaba"]
        : flex
          ? ["google-ai-studio/flex"]
          : direct
            ? ["google-ai-studio", "google-vertex/global"]
            : ["moonshotai"],
      max_price: omni
        ? perMillion(0.15, 0.47)
        : flex
          ? perMillion(1.5, 7.5)
          : direct
            ? perMillion(3, 15)
            : perMillion(0.3, 1.2),
    },
    ...(direct ? { service_tier: flex ? "flex" : "default" } : {}),
    reasoning: {
      effort: direct && effort === "low" ? "medium" : effort,
      exclude: true,
    },
  };
}
