import { describe, expect, it } from "vitest";
import { clipSelectionConflict } from "@contracts/editor-chat-targets";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { uiLocales } from "./i18n/locales/ui";
import { editorChatBlockedReason, editorChatClipDetails, editorChatClipSelection, editorChatInterval, editorChatTargetContext } from "./editor-chat-target";

const clips = ["first", "second", "third"].map((id, index) => ({
  id, label: "Source", track: "video" as const, color: "blue", locked: false,
  start: index * 7, duration: 7, inPoint: 0, outPoint: 7,
}));

describe("chat interval targeting", () => {
  it("translates only the selection warning and preserves the exact submitted label", () => {
    const label = `Save style: “${clipSelectionConflict}” — 海辺`;
    for (const language of INTERFACE_LANGUAGE_CODES) {
      if (language === "en") continue;
      const translated = uiLocales[language][clipSelectionConflict];
      expect(translated).toBeTruthy();
      expect(translated).not.toBe(clipSelectionConflict);
      const ui = (key: string) => {
        expect(key).toBe(clipSelectionConflict);
        return translated;
      };
      expect(editorChatBlockedReason(`${label}: ${clipSelectionConflict}`, ui)).toBe(`${label}: ${translated}`);
      expect(editorChatBlockedReason(clipSelectionConflict, ui)).toBe(translated);
      expect(editorChatBlockedReason(label, ui)).toBe(label);
      expect(editorChatBlockedReason("Save style", ui)).toBe("Save style");
    }
  });
  it("distinguishes simultaneous two-view targets after one is removed from chat", () => {
    const paired = [clips[0], { ...clips[0], id: "lower", lane: 2, muted: true }];
    const labels = editorChatClipDetails(paired, ["lower", "first"])!;
    expect(labels[0].value).toBe("Video 2 · Source · 0.0–7.0s, Video 1 · Source · 0.0–7.0s");
    const single = editorChatClipDetails(paired, ["lower"])!;
    expect(single[0].value).toBe("Video 2 · Source · 0.0–7.0s");
    expect(editorChatClipDetails(clips, ["first"])![0].value).toBe("Source · 0.0–7.0s");
  });
  it("keeps all highlighted clips until removed, preserving exclusions on additive selection", () => {
    const ids = ["second", "first", "second"];
    const selection = editorChatClipSelection(clips, ids, []);
    expect(selection.clips).toEqual(clips.slice(0, 2));
    expect(editorChatTargetContext(undefined, ids).selectedClipIds).toEqual(["second", "first"]);
    const excluded = editorChatClipSelection(clips, ids, ["first"]);
    expect(excluded.clips).toEqual([clips[1]]);
    const more = editorChatClipSelection(clips, ["third", ...ids], excluded.excluded);
    expect(more.clips).toEqual(clips.slice(1));
    expect(editorChatTargetContext({ range: { start: 7, end: 7.04 } }, ids).selectedClipIds).toBeUndefined();
    const removed = editorChatClipSelection(clips, ids, ["first", "second"]);
    expect(removed.clips).toEqual([]);
    expect(editorChatTargetContext(undefined, []).selectedClipIds).toBeUndefined();
    const cleared = editorChatClipSelection(clips, [], removed.excluded);
    expect(editorChatClipSelection(clips, ids, cleared.excluded)).toEqual(selection);
  });
  it("shows individual frames and fine edit boundaries without floating point artifacts", () => {
    expect(editorChatInterval({ start: 7, end: 7.04 })).toBe("7.0–7.04s");
    expect(editorChatInterval({ start: 0.1 + 0.2, end: 7.953333 })).toBe("0.3–7.953333s");
  });
  it("targets a section without restricting it to a previously selected clip", () => {
    const context = editorChatTargetContext(
      { range: { start: 10, end: 20 }, section: { id: "body", label: "Body" } },
      "old-hook-clip"
    );
    expect(context.selectedClipIds).toBeUndefined();
    expect(context.range).toEqual({ start: 10, end: 20 });
    expect(context.sectionReference).toEqual({
      name: "Body",
      text: JSON.stringify({
        timelineSection: { id: "body", label: "Body", start: 10, end: 20 },
      }),
    });
  });
  it("replaces section context when the user chooses an ordinary time range", () => {
    const context = editorChatTargetContext(
      { range: { start: 2, end: 5 } },
      "old-clip"
    );
    expect(context.sectionReference).toBeUndefined();
    expect(context.selectedClipIds).toBeUndefined();
    expect(context.range).toEqual({ start: 2, end: 5 });
  });
  it("removes both section evidence and bounds when the target is cleared", () => {
    expect(editorChatTargetContext(undefined, "clip")).toEqual({
      range: undefined,
      sectionReference: undefined,
      selectedClipIds: ["clip"],
    });
  });
});
