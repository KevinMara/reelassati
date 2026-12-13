import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { EditProject } from "@contracts/workspace";
import { dialogueRecording, reviewedDialogueForPlan } from "@contracts/reviewed-dialogue";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { editorNov1Ui } from "@/lib/i18n/locales/ui-editor-nov1";
import { reviewedDialogueUi } from "@/lib/i18n/locales/ui-reviewed-dialogue";
import { readDialogueFile, ReviewedDialogueFile } from "./ReviewedDialogueFile";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));

const source = {
  id: "c1", track: "video" as const, assetId: "video-1",
  label: "Talk", color: "#222", locked: false,
  start: 0, inPoint: 0, outPoint: 3, duration: 3,
};
const project: EditProject = {
  id: "p1", title: "Test", template: "blank", status: "editing",
  platform: "instagram", aspectRatio: "9:16", duration: 3, playhead: 0,
  createdAt: "2026-12-13", updatedAt: "2026-12-13",
  proposedChanges: [], qualitySignals: [], revisions: [],
  clips: [source],
  transcript: [],
  sourceReviews: [{
    assetId: "video-1", captions: "present", captionNote: "Visible text.",
    reviewedAt: "2026-12-13", summary: "Talk", audio: "present",
    audioNote: "One speaker.", moments: [],
  }],
  sourceSpeech: [{
    assetId: "video-1",
    segments: [{ id: "s1", text: "mistaken", start: 0.1, end: 0.8 }],
  }],
};
const text = "One to four. Deuxième partie.";
const srt = "1\n00:00:00,000 --> 00:00:01,030\n<i>One</i> to four.\n\n2\n00:00:01,030 --> 00:00:02,800\nDeuxième\npartie.";
const reference = { assetId: "video-1", text };
describe("reviewed dialogue for auto-edit", () => {
  it.each([
    ["sub.SRT", srt],
    ["sub.vtt", "WEBVTT\n\n" + srt.replaceAll(",", ".")],
  ])("reads %s only as words and leaves measured speech and overlays alone", async (name, value) => {
    const before = structuredClone(project);
    expect(await readDialogueFile(new File([value], name), project)).toEqual(reference);
    expect(project).toEqual(before);
    expect(reviewedDialogueForPlan(project, { ...reference, start: 0, end: 1, prompt: "go" })).toEqual(reference);
  });

  it("rejects partial, oversized, mixed, trimmed and invalid selections", async () => {
    for (const [file, value] of [
      ["raw.txt", srt],
      ["sub.srt", srt + "\n\ninvalid block"],
      ["sub.srt", srt.replace("02,800", "04,800")],
      ["sub.srt", srt.replace("partie.", "x".repeat(12_001))],
      ["sub.srt", srt.replace("partie.", "\uFFFD")],
      ["sub.srt", srt + " ".repeat(2_000_001)],
    ]) {
      expect(await readDialogueFile(new File([value], file), project)).toBeUndefined();
    }
    for (const overwrite of [
      { transcript: [{ text: "Manual" }] },
      { clips: [{ ...source, muted: true }] },
      { clips: [{ ...source, volume: 0 }] },
      { clips: [{ ...source, inPoint: 0.5 }] },
      { clips: [{ ...source, speed: 2 }] },
      { clips: [source, { ...source, id: "c2" }] },
      { clips: [source, { ...source, id: "dub", track: "audio" }] },
    ]) expect(dialogueRecording({ ...project, ...overwrite } as EditProject)).toBeUndefined();
  });

  it("uses the source clock and excludes competing audible footage even on an overlay", () => {
    const dub = { ...source, id: "c2", track: "overlay" as const, assetId: "second" };
    expect(dialogueRecording({ ...project, clips: [source, dub] })).toBeUndefined();
    expect(dialogueRecording({ ...project, clips: [source, { ...dub, hidden: true }] })).toBeUndefined();
    expect(dialogueRecording({ ...project, clips: [source, { ...dub, muted: true }] })?.assetId).toBe("video-1");
    expect(dialogueRecording({ ...project, clips: [{ ...source, outPoint: 1 }] })).toBeUndefined();
    expect(dialogueRecording({ ...project, clips: [{ ...source, duration: Infinity }] })).toBeUndefined();
  });

  it("shows a readable, cancellable preview and the import failure state", () => {
    const preview = (value: typeof reference | undefined) => renderToStaticMarkup(
      <ReviewedDialogueFile disabled={false} dialogue={{
        available: true, select: async () => {}, clear: () => {},
        choice: { scope: "form", reference: value },
      }} />
    );
    expect(preview(reference)).toContain(text);
    expect(preview(reference)).toContain("Cancel");
    expect(preview(undefined)).toContain('role="alert"');
  });

  it("covers every locale and keeps reviewed dialogue distinct from visible captions", () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      for (const key of [
        "Reviewed dialogue (SRT/VTT)",
        "This edit used a dialogue file.",
        "Continue without the file",
        "Reel uses the words for this edit only. No captions are added.",
        "Choose a valid SRT or VTT for this video with up to 12,000 characters.",
      ]) {
        // English uses literal keys with no lazy-loaded catalog.
        if (code === "en") expect(reviewedDialogueUi(code)[key]).toBe(key);
        else {
          expect(editorNov1Ui[code][key]).toBeTruthy();
          expect(editorNov1Ui[code][key]).not.toBe(key);
        }
      }
    }
  });
});
