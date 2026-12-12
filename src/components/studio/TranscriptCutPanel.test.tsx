import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { TranscriptCutPanel } from "./TranscriptCutPanel";

vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (text: string, values?: Record<string, string>) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, key) => values?.[key] ?? key),
}));

function renderPanel(withCaption: boolean) {
  const clip = {
    id: "original",
    assetId: "source",
    track: "video",
    label: "Talk",
    start: 0,
    duration: 2,
    inPoint: 0,
    outPoint: 2,
  };
  const project = {
    id: "test",
    duration: 4,
    clips: [clip, { ...clip, id: "repeat", start: 2 }],
    transcript: withCaption
      ? [
          {
            id: "corrected",
            sourceClipId: "original",
            start: 0.2,
            end: 0.6,
            text: "Revised",
            words: [{ text: "Revised", start: 0.2, end: 0.6 }],
          },
        ]
      : [],
    sourceSpeech: [
      {
        assetId: "source",
        segments: [
          {
            id: "speech",
            start: 0.2,
            end: 0.6,
            text: "Spoken",
            words: [{ text: "Spoken", start: 0.2, end: 0.6 }],
          },
        ],
      },
    ],
  } as EditProject;
  const assets = [
    {
      id: "source",
      kind: "video",
      status: "ready",
      duration: 2,
      url: "blob:local",
    },
  ] as Asset[];
  return renderToStaticMarkup(
    <TranscriptCutPanel
      project={project}
      assets={assets}
      onCut={vi.fn()}
      canRestore={false}
      onRestore={vi.fn()}
    />
  );
}

describe("transcript cutting panel", () => {
  it("shows each audible occurrence even with captions off", () => {
    const html = renderPanel(false);
    expect(html).toContain("Select Spoken, 0.20 to 0.60 seconds");
    expect(html).toContain("Select Spoken, 2.20 to 2.60 seconds");
    expect(html).not.toContain("Word cuts need measured word timings");
  });

  it("uses the corrected caption on its occurrence only", () => {
    const html = renderPanel(true);
    expect(html).toContain("Select Revised, 0.20 to 0.60 seconds");
    expect(html).not.toContain("Select Spoken, 0.20 to 0.60 seconds");
    expect(html).toContain("Select Spoken, 2.20 to 2.60 seconds");
  });
});
