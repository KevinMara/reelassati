import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import { editorNov1Ui } from "@/lib/i18n/locales/ui-editor-nov1";
import { speechCaptionUi } from "@/lib/i18n/locales/ui-speech-captions";
import {
  applySpeechCaptions,
  speechCaptionDraft,
  speechCaptionStatus,
} from "@/lib/speech-caption-draft";
import { exportSrt } from "@/lib/subtitle-files";
import { SpeechCaptionActions } from "./SpeechCaptionActions";

vi.mock("@/lib/i18n/ui", () => ({ useUiText: () => (text: string) => text }));

function example() {
  const shot = {
    id: "one",
    track: "video",
    assetId: "source",
    duration: 2,
    start: 0,
    inPoint: 0,
    outPoint: 2,
  };
  const words = ["Check", "omit", "Listen", "again"].map((text, i) => ({
    text,
    start: [0.2, 2.2, 4.2, 4.8][i],
    end: [1, 3, 4.8, 5.2][i],
  }));
  const project = {
    id: "edit",
    duration: 3,
    transcript: [],
    revisions: [],
    clips: [
      shot,
      {
        ...shot,
        id: "two",
        start: 2,
        inPoint: 4,
        outPoint: 6,
        duration: 1,
        speed: 2,
      },
    ],
    sourceSpeech: [
      {
        assetId: "source",
        segments: [
          {
            id: "a",
            start: 0,
            end: 3,
            text: "Check omit",
            words: words.slice(0, 2),
          },
          {
            id: "b",
            start: 4,
            end: 6,
            text: "Listen again",
            words: words.slice(2),
          },
        ],
      },
    ],
  } as unknown as EditProject;
  const assets = [
    {
      id: "source",
      kind: "video",
      duration: 6,
      status: "ready",
      url: "local.mp4",
    },
  ] as Asset[];
  const workspace = { assets, projects: [project] };
  const draft = speechCaptionDraft(project, workspace)!;
  let id = 0;
  const apply = () =>
    applySpeechCaptions(project, workspace, draft, () => String(++id));
  return { project, workspace, draft, apply };
}

describe("optional captions from saved speech", () => {
  it("keeps measured words on the edited clock, even after a cut and a speed change", () => {
    const { project, draft, apply } = example();
    const before = structuredClone(project);
    expect(draft.lines.map(row => [row.sourceClipId, row.text])).toEqual([
      ["one", "Check"],
      ["two", "Listen again"],
    ]);
    expect(draft.lines[1].start).toBeCloseTo(2.1);
    expect(draft.lines[1].end).toBeCloseTo(2.6);
    expect(draft.lines[1].words?.[1].start).toBeCloseTo(2.4);
    expect(automaticCaptionProtection(project, ["source"]).covers(0, 3)).toBe(
      true
    );
    expect(apply()).toBeUndefined();
    draft.lines[0].text = "Test";
    expect(exportSrt(draft.lines)).toContain("Test");
    expect(project).toEqual(before);
    draft.checked = true;
    const saved = apply()!;
    expect(saved.transcript[0].text).toBe("Test");
    expect(saved.transcript[0].words).toBeUndefined();
    expect(saved.transcript[1].words).toEqual(draft.lines[1].words);
    expect(saved.transcriptProvenance).toBeUndefined();
    expect(saved.sourceSpeech).toEqual(before.sourceSpeech);
    expect(saved.clips).toEqual(before.clips);
    expect(project).toEqual(before);
  });

  it("does not bypass recorded subtitles even after manual confirmation", () => {
    const { project, workspace } = example();
    project.sourceReviews = [
      { assetId: "source", captions: "present" },
    ] as EditProject["sourceReviews"];
    const draft = speechCaptionDraft(project, workspace)!;
    draft.checked = true;
    expect(speechCaptionStatus(project, draft, draft)).toBe("protected");
    expect(
      applySpeechCaptions(project, workspace, draft, () => "bad")
    ).toBeUndefined();
  });

  it("rechecks the actual timeline, stale speech, and competing captions at save", () => {
    const { project, workspace, draft, apply } = example();
    draft.checked = true;
    project.playhead = 1;
    expect(apply()).toBeTruthy();
    project.clips[0].assetId = "other";
    expect(apply()).toBeUndefined();
    project.clips[0].assetId = "source";
    project.transcript = [draft.lines[0]];
    expect(speechCaptionDraft(project, workspace)).toBeUndefined();
    expect(apply()).toBeUndefined();
    project.transcript = [];
    project.sourceSpeech![0].segments[0].text = "Different";
    expect(apply()).toBeUndefined();
  });

  it("excludes inaudible, rejected, locked and partial words and never invents missing timings", () => {
    const { project, workspace } = example();
    project.clips[1].locked = true;
    const draft = () => speechCaptionDraft(project, workspace);
    expect(draft()?.lines.map(l => l.text)).toEqual(["Check"]);
    project.clips[0].volume = 0;
    expect(draft()).toBeUndefined();
    project.clips[0].volume = 1;
    project.clips[0].muted = true;
    expect(draft()).toBeUndefined();
    project.clips[0].muted = false;
    const s = project.sourceSpeech![0];
    s.provenance = {
      humanReview: { status: "rejected" },
    } as typeof s.provenance;
    expect(draft()).toBeUndefined();
    delete s.provenance;
    s.segments[0].words![0].end = 2.1;
    expect(draft()).toBeUndefined();
    delete s.segments[0].words;
    expect(draft()).toBeUndefined();
  });

  it("rejects collisions and out-of-clip times, discards displaced word clocks", () => {
    const { draft, apply } = example();
    draft.checked = true;
    draft.lines[1].start = 0.1;
    expect(apply()).toBeUndefined();
    draft.lines[1].start = 2.3;
    expect(apply()?.transcript[1].words).toBeUndefined();
    draft.lines[1].end = 3.2;
    expect(apply()).toBeUndefined();
    draft.lines[1].end = Number.NaN;
    expect(apply()).toBeUndefined();
  });

  it("separates download, explicit display consent and cancel on the review panel", () => {
    const { draft } = example();
    const panel = (status: ReturnType<typeof speechCaptionStatus>) =>
      renderToStaticMarkup(
        <SpeechCaptionActions
          draft={draft}
          status={status}
          duration={3}
          busy={false}
          onCancel={vi.fn()}
          onSave={vi.fn()}
          onCheck={vi.fn()}
        />
      );
    expect(panel("ready")).toMatch(/disabled=""[^>]*>Add captions to video/);
    expect(panel("ready")).toContain("Cancel");
    draft.checked = true;
    expect(panel("ready")).not.toContain('disabled=""');
    expect(panel("protected")).toContain("Download SRT");
    expect(panel("protected")).not.toContain("Add captions to video");
    expect(panel("invalid")).not.toContain("Download SRT");
    expect(panel("stale")).not.toContain("Add captions to video");
  });

  it("loads the draft and consent copy for every editor language", () => {
    for (const code of INTERFACE_LANGUAGE_CODES) {
      if (code === "en") continue;
      for (const key of Object.keys(speechCaptionUi("en"))) {
        expect(editorNov1Ui[code][key]).toBeTruthy();
        expect(editorNov1Ui[code][key]).not.toBe(key);
      }
    }
  });
});
