import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { LOCAL_MULTILINGUAL, LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { automaticCaptionProtection } from "@contracts/automatic-caption-protection";
import { editorNov1Ui } from "@/lib/i18n/locales/ui-editor-nov1";
import { speechCaptionUi } from "@/lib/i18n/locales/ui-speech-captions";
import {
  applySpeechCaptions,
  captionsNeedListening,
  speechCaptionDraft,
  speechCaptionStatus,
  previewSpeechCaptions,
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
  function tutorial() {
    const { workspace, project } = example();
    project.duration = 2;
    project.clips = [{ ...project.clips[0], fit: "contain" }];
    project.aspectRatio = "16:9";
    const draft = speechCaptionDraft(project, workspace)!;
    const show = () => previewSpeechCaptions(project, speechCaptionDraft(project, workspace), draft);
    const apply = () => applySpeechCaptions(project, workspace, draft, () => "saved");
    return { project, workspace, draft, apply, show };
  }

  it("shows draft words over the original picture before confirmation while save remains gated", () => {
    const { project, draft, show, apply } = tutorial();
    const before = structuredClone(project);
    const original = show()!;
    expect(original.clips).toBe(project.clips);
    expect(original.transcript).toEqual(draft.lines);
    expect(original.captionAppearance).toBeUndefined();
    expect(apply()).toBeUndefined();
    draft.lines[0].text = "  Look here.  ";
    expect(show()!.transcript[0]).toMatchObject({ text: "Look here.", words: undefined });
    expect(project).toEqual(before);
    draft.checked = true;
    expect(apply()!.transcript[0]).toEqual({ ...show()!.transcript[0], id: "saved" });
    expect(project).toEqual(before);
  });

  it("recovers measured words only on a full revert of the same draft line", () => {
    const { draft, show, apply } = tutorial();
    const [row] = draft.lines;
    const saved = structuredClone(row);
    expect(saved.words?.length).toBeGreaterThan(0);
    row.words = undefined;
    row.text = "A replacement";
    expect(show()!.transcript[0].words).toBeUndefined();
    row.text = saved.text;
    expect(show()!.transcript[0].words).toEqual(saved.words);
    draft.checked = true;
    expect(apply()!.transcript[0].words).toEqual(saved.words);
    row.start = 0;
    expect(show()!.transcript[0].words).toBeUndefined();
    row.start = saved.start;
    row.end += 0.1;
    expect(show()!.transcript[0].words).toBeUndefined();
    row.end = saved.end;
    row.id = "different";
    expect(apply()!.transcript[0].words).toBeUndefined();
    expect(row.words).toBeUndefined();
  });

  it("fits one steady picture above a user-selected caption area without changing speech or time", () => {
    const { project, draft, show, apply } = tutorial();
    const before = structuredClone(project);
    draft.belowPicture = true;
    const preview = show()!;
    const visual = preview.clips[0].visual!;
    expect(visual.scale).toBeLessThan(1);
    expect(visual.scale).toBeGreaterThanOrEqual(0.73);
    expect(50 + visual.y - visual.scale * 50).toBeGreaterThanOrEqual(0);
    expect(preview.clips[0]).toEqual({ ...project.clips[0], visual });
    expect(preview.transcript).toEqual(draft.lines);
    expect(preview.sourceSpeech).toBe(project.sourceSpeech);
    expect(preview.captionAppearance).toMatchObject({ position: "bottom", fontId: "roboto-bold" });
    expect(apply()).toBeUndefined();
    draft.checked = true;
    expect(apply()).toEqual({ ...preview, transcript: [{ ...preview.transcript[0], id: "saved" }] });
    expect(project).toEqual(before);
    draft.belowPicture = false;
    expect(show()!.clips).toBe(project.clips);
  });

  it("rechecks the caption look, current source, exact layout and word boundaries", () => {
    for (const change of [
      { frameRate: 60 }, { aspectRatio: "9:16" }, { captionStyle: "classic" },
      { captionAppearance: { position: "top" } },
      { editStyleTemplate: { id: "manual" } },
    ]) {
      const { project, draft, show, apply } = tutorial();
      draft.belowPicture = true;
      draft.checked = true;
      Object.assign(project, change);
      expect(show()).toBeUndefined();
      expect(apply()).toBeUndefined();
    }
    for (const delta of [
      { locked: true }, { hidden: true }, { fit: "cover" }, { visual: {} },
    ]) {
      const { project, draft, show, apply } = tutorial();
      draft.belowPicture = true;
      draft.checked = true;
      Object.assign(project.clips[0], delta);
      expect(show()).toBeUndefined();
      expect(apply()).toBeUndefined();
    }
    for (const text of ["", "one\ntwo\nthree", "x".repeat(90), "日本語"]) {
      const { draft, show, apply } = tutorial();
      draft.lines[0].text = text;
      draft.belowPicture = true;
      draft.checked = true;
      expect(show()).toBeUndefined();
      expect(apply()).toBeUndefined();
      draft.belowPicture = false;
      if (text) expect(show()!.transcript[0].text).toBe(text);
    }
  });
  it("warns only for included, unreviewed multilingual words and never approves the source", () => {
    const { project, workspace, draft } = example();
    expect(draft.multilingualReview).toBeUndefined();
    const row = project.sourceSpeech![0];
    project.sourceSpeech!.push({ ...row, assetId: "unused", multilingualReview: true });
    expect(speechCaptionDraft(project, workspace)?.multilingualReview).toBeUndefined();
    row.multilingualReview = true;
    const copy = speechCaptionDraft(project, workspace)!;
    expect(copy.multilingualReview).toBe(true);
    expect(copy.checked).toBe(false);
    expect(speechCaptionStatus(project, copy, draft)).toBe("stale");
    delete row.multilingualReview;
    row.localRecognition = LOCAL_MULTILINGUAL;
    row.provenance = {
      recordId: "test", operation: "transcription", origin: "ai-assisted",
      provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, marking: {status: "verified"},
    } as never;
    expect(speechCaptionDraft(project, workspace)?.multilingualReview).toBe(true);
    expect(row.provenance).not.toHaveProperty("humanReview");
  });

  it("keeps a listening reminder on recognized captions of a multilingual short", () => {
    const { project, workspace } = example();
    const speech = project.sourceSpeech![0];
    speech.multilingualReview = true;
    const caption = { ...speech.segments[0], sourceClipId: "one" };
    expect(captionsNeedListening(project, [caption], workspace)).toBe(true);
    expect(captionsNeedListening(project, [{ ...caption, sourceClipId: "other" }], workspace)).toBe(false);
    expect(captionsNeedListening(project, [{ ...caption, text: "New wording" }], workspace)).toBe(false);
    expect(captionsNeedListening(project, [], workspace)).toBe(false);
  });

  it("requires another check when a matching signed parent supplies a missing caution", () => {
    const { project, workspace } = example();
    const row = project.sourceSpeech![0];
    row.parentSpeechRecordId = "parent";
    row.range = {start: 0, end: 6};
    const initial = speechCaptionDraft(project, workspace)!;
    expect(initial.multilingualReview).toBeUndefined();
    workspace.projects.push({
      ...project, id: "original", sourceSpeech: [{
        assetId: row.assetId, segments: row.segments, localRecognition: LOCAL_MULTILINGUAL,
        provenance: {
          recordId: "parent", operation: "transcription", origin: "ai-assisted",
          provider: "Local browser", model: LOCAL_SPEECH_MODEL.id, marking: {status: "verified"},
        } as never,
      }],
    });
    const current = speechCaptionDraft(project, workspace)!;
    expect(current.multilingualReview).toBe(true);
    expect(speechCaptionStatus(project, current, initial)).toBe("stale");
    expect(row.multilingualReview).toBeUndefined();
  });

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
    const panel = (status: ReturnType<typeof speechCaptionStatus> | "overflow") =>
      renderToStaticMarkup(
        <SpeechCaptionActions
          draft={draft}
          status={status}
          duration={3}
          busy={false}
          onCancel={vi.fn()}
          onSave={vi.fn()}
          onRemoveFit={vi.fn()}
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
    expect(panel("overflow")).not.toContain("Add captions to video");
    expect(panel("overflow")).toContain("These captions don’t fit below the picture.");
    expect(panel("overflow")).toContain("Fit the picture above the captions");
    expect(panel("overflow")).toContain("Download SRT");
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
