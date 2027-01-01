import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyWorkspace, type ScriptDraft } from "@contracts/workspace";
import { addDeliveredScript } from "./script-delivery";
vi.mock("@/hooks/useAuth", () => ({ useAuth: vi.fn() }));
vi.mock("@/providers/workspace", () => ({ useWorkspace: vi.fn() }));
vi.mock("./platform-api", () => ({ verifyUploadRequestScope: vi.fn() }));
const owner = {
  ownerId: "owner",
  ownerEmail: "owner@example.test",
  brandId: "first",
};
const origin = "Interview script generated";
const result: ScriptDraft = {
  id: "script",
  title: "Luz",
  hook: "Mira",
  body: "Ajusta la luz",
  cta: "",
  fullScript: "Mira. Ajusta la luz",
  platform: "instagram",
  language: "es",
  duration: 30,
  tone: "calm",
  createdAt: new Date().toISOString(),
};
beforeEach(() => {
  vi.stubGlobal("sessionStorage", { getItem: () => owner.brandId });
});
afterEach(() => vi.unstubAllGlobals());
describe("script save recovery", () => {
  it("does not append a second activity on an uncertain same-ID save", () => {
    const start = createEmptyWorkspace(owner.ownerEmail);
    const saved = addDeliveredScript(start, result, owner, origin);
    expect(saved.scripts).toEqual([result]);
    expect(saved.activity.length).toBe(start.activity.length + 1);
    expect(addDeliveredScript(saved, result, owner, origin)).toBe(saved);
    expect(start.scripts).toEqual([]);
  });
  it("keeps a changed script, other brand and other account untouched", () => {
    const saved = addDeliveredScript(
      createEmptyWorkspace(owner.ownerEmail),
      result,
      owner,
      origin
    );
    expect(() =>
      addDeliveredScript(saved, { ...result, body: "Edited" }, owner, origin)
    ).toThrow();
    expect(() =>
      addDeliveredScript(saved, result, { ...owner, brandId: "new" }, origin)
    ).toThrow();
    expect(() =>
      addDeliveredScript(
        saved,
        result,
        { ...owner, ownerEmail: "other@example.test" },
        origin
      )
    ).toThrow();
    expect(saved.scripts).toEqual([result]);
  });
});
