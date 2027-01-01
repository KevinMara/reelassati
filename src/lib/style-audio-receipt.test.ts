import { expect, it } from "vitest";
import type { EditorChatMessage } from "@contracts/editor-chat";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { loadUiLocale } from "./i18n/load-ui-locale";
import { savedAutoEditPlan, savedContentDecisions, savedEditorialNotes } from "./autonomous-result-receipt";

const reason = "Kept the protected audio unchanged.";
const purpose = "Preserve the requested sound.";
const authored = "My note. " + reason;
const scene = {
  sceneId: "first", start: 0, end: 4, purpose, reason,
  decision: "preserve" as const, speechIds: [], observationIndexes: [],
  operationIds: [], issues: [],
};
function receipt(count: number): EditorChatMessage {
  return {
    id: "result", role: "assistant", status: "partial", text: "Saved", createdAt: "",
    activity: {
      kind: "auto-edit", steps: [], appliedTypes: ["style"],
      planSummary: "Prepared " + count + (count === 1 ? " change. " : " changes. ") + reason,
      editorialNotes: [
        { kind: "decision", text: reason },
        { kind: "decision", text: authored },
        { kind: "question", text: reason },
      ],
      editorialCoverage: { version: 1, status: "partial", scenes: [
        scene, { ...scene, sceneId: "last", reason: authored },
      ] },
    },
  };
}

it.each(INTERFACE_LANGUAGE_CODES)("renders only fixed Style audio decisions in %s without rewriting saved text", async code => {
  const catalog = await loadUiLocale(code);
  const ui = (key: string) => catalog[key] ?? key;
  if (code !== "en") for (const key of [reason, purpose, "Prepared changes", "Edit plan"]) {
    expect(ui(key).trim()).toBeTruthy();
    expect(ui(key)).not.toBe(key);
  }
  for (const n of [1, 2, 12]) {
    const message = receipt(n);
    const plan = savedAutoEditPlan(message, ui);
    expect(plan).toContain(ui(reason));
    expect(plan?.startsWith(ui("Edit plan") + ": ")).toBe(true);
    if (code === "de") {
      expect(ui("Plan")).toBe("Tarif");
      expect(ui("Edit plan")).toBe("Schnittplan");
      expect(plan).not.toContain("Tarif");
    }
    expect(plan).toContain(code === "en" ? "Prepared " + n + " change" : ui("Prepared changes") + " (" + n + ")");
    expect(savedEditorialNotes(message, ui)?.map(v => v.text)).toEqual([ui(reason), authored, reason]);
    const scenes = savedContentDecisions(message, ui)?.scenes;
    expect(scenes?.[0]).toEqual({ ...scene, reason: ui(reason), purpose: ui(purpose) });
    expect(scenes?.[1]).toEqual(message.activity?.editorialCoverage?.scenes[1]);
    expect(message).toEqual(receipt(n));
  }
});

it("leaves quoted text, user requests and unmatched decisions in their original language", () => {
  const ui = (key: string) => "T[" + key + "]";
  const original = receipt(1);
  const activity = original.activity!;
  for (const message of [
    { ...original, role: "user" as const },
    { ...original, status: "running" as const },
    { ...original, activity: { ...activity, planSummary: authored } },
    { ...original, activity: { ...activity, planSummary: "Prepared 1 changes. " + reason } },
    { ...original, activity: { ...activity, planSummary: "Prepared 1 change. " + reason + " Keep this." } },
    { ...original, activity: { ...activity, editorialNotes: [{ kind: "decision" as const, text: authored }] } },
  ]) {
    expect(savedAutoEditPlan(message, ui)).toContain(message.activity!.planSummary!);
    expect(savedEditorialNotes(message, ui)).toBe(message.activity!.editorialNotes);
    expect(savedContentDecisions(message, ui)).toBe(message.activity!.editorialCoverage);
  }
});
