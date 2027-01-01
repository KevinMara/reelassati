import { describe, expect, it } from "vitest";
import {
  acceptsEditingProfile,
  executionModel,
  PREVIOUS_EDIT_MODEL,
  ROUTE_MODELS,
} from "../contracts/model-plan";
import {
  specialistModels,
  specialistRoute,
  type SpecialistRole,
} from "./model-policy";

describe("coordinated model rollout", () => {
  const user = { email: "owner@example.com" };
  const env = {
    AI_CREDIT_ACCESS_EMAIL: " Owner@example.com ",
    COMPLIANCE_OPERATOR_OWNER_EMAIL: "other@example.com",
  };
  it("uses only the designated owner unless the server explicitly expands the rollout", () => {
    expect(specialistModels(env, user)).toBe(true);
    expect(specialistModels(env, { email: "other@example.com" })).toBe(false);
    expect(specialistModels({}, user)).toBe(false);
    expect(
      specialistModels({ COMPLIANCE_OPERATOR_OWNER_EMAIL: user.email }, user)
    ).toBe(true);
    expect(
      specialistModels(
        { ...env, REEL_MODEL_ROLLOUT: "all" },
        { email: "customer@example.com" }
      )
    ).toBe(true);
    for (const phase of ["previous", "ALL", "false", "unknown", "pilot"]) {
      expect(
        specialistModels({ ...env, REEL_MODEL_ROLLOUT: phase }, user)
      ).toBe(false);
    }
  });
  it("requires a fresh quote at each profile crossing", () => {
    expect(acceptsEditingProfile({})).toBe(false);
    for (const specialistModels of [true, false]) {
      const editingModel = executionModel(specialistModels);
      expect(acceptsEditingProfile({ specialistModels, editingModel })).toBe(
        true
      );
      expect(
        acceptsEditingProfile({
          specialistModels: !specialistModels,
          editingModel,
        })
      ).toBe(false);
    }
    expect(acceptsEditingProfile({ editingModel: PREVIOUS_EDIT_MODEL })).toBe(
      true
    );
  });
  const cases: [SpecialistRole[], string, number, number][] = [
    [["footage", "export-review"], "qwen/qwen3.8-omni-flash", 0.15, 0.47],
    [["creative", "analyzer", "shortlist"], "google/gemini-4-neon", 3, 15],
    [["creative-background"], "google/gemini-4-neon", 1.5, 7.5],
    [
      ["execute", "revise", "script", "copy", "research", "support"],
      "moonshotai/kimi-k3.2-flash",
      0.3,
      1.2,
    ],
  ];
  for (const [roles, model, prompt, completion] of cases)
    for (const role of roles) {
      it("keeps the approved " + role + " route, caps and data choices", () => {
        const route = specialistRoute(role, "high");
        expect(route).toMatchObject({
          model,
          reasoning: { effort: "high", exclude: true },
          provider: {
            allow_fallbacks: false,
            require_parameters: true,
            data_collection: "deny",
            max_price: {
              prompt: String(prompt),
              completion: String(completion),
            },
          },
        });
        expect(route.model).not.toBe(PREVIOUS_EDIT_MODEL);
        if (role === "creative-background") {
          expect(route.service_tier).toBe("flex");
          expect(route.provider.only).toEqual(["google-ai-studio/flex"]);
        } else {
          expect(route.service_tier).toBe(
            model === ROUTE_MODELS.direction ? "default" : undefined
          );
          expect(route.provider.only.every(id => !id.includes("flex"))).toBe(
            true
          );
        }
      });
    }
});
