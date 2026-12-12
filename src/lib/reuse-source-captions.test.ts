import { describe, it, expect } from "vitest";
import type { EditProject } from "@contracts/workspace";
import {
  sameRecordingCaptions,
  withSelectedCaptions,
} from "./reuse-source-captions";

const clip = {
  id: "target",
  assetId: "a",
  track: "video",
  start: 0,
  duration: 12,
  inPoint: 0,
  outPoint: 12,
};
const base = {
  id: "a",
  title: "New",
  clips: [clip],
  transcript: [],
  sourceSpeech: [
    {
      assetId: "a",
      segments: [{ id: "s", start: 0.3, end: 1.9, text: "draft" }],
    },
  ],
} as unknown as EditProject;
const saved = {
  ...base,
  id: "b",
  title: "Reviewed",
  clips: [{ ...base.clips[0], id: "original" }],
  transcript: [
    {
      id: "old",
      sourceClipId: "original",
      start: 0.4,
      end: 1.9,
      text: "Manual correction",
    },
  ],
};
const [choice] = sameRecordingCaptions(base, [saved]);
describe("caption selection in Auto-edit", () => {
  it("copies only selected display lines and retains independent audio evidence", () => {
    const ready = withSelectedCaptions(base, choice, () => "new");
    expect(ready.transcript).toEqual([
      {
        id: "new",
        sourceClipId: "target",
        start: 0.4,
        end: 1.9,
        text: "Manual correction",
      },
    ]);
    expect(ready.sourceSpeech).toEqual(base.sourceSpeech);
    expect(saved.transcript[0].id).toBe("old");
    expect(base.transcript).toHaveLength(0);
  });
  it("rejects other sources, changed clocks, recuts and dubbing", () => {
    for (const delta of [
      { assetId: "b" },
      { start: 1 },
      { speed: 0.5 },
      { outPoint: 11 },
      { muted: true },
    ]) {
      expect(
        sameRecordingCaptions(base, [
          { ...saved, clips: [{ ...saved.clips[0], ...delta }] },
        ])
      ).toEqual([]);
    }
    expect(
      sameRecordingCaptions(base, [
        { ...saved, clips: [...saved.clips, ...base.clips] },
      ])
    ).toEqual([]);
    expect(
      sameRecordingCaptions(base, [
        {
          ...saved,
          clips: [...saved.clips, { ...base.clips[0], track: "audio" }],
        },
      ])
    ).toEqual([]);
  });
  it("does not overwrite manual or burned-in text, accept overlaps or cross clip owners", () => {
    expect(
      sameRecordingCaptions({ ...base, transcript: saved.transcript }, [saved])
    ).toEqual([]);
    expect(
      sameRecordingCaptions(base, [
        { ...saved, transcript: [...saved.transcript, ...saved.transcript] },
      ])
    ).toEqual([]);
    expect(
      sameRecordingCaptions(base, [
        {
          ...saved,
          transcript: [{ ...saved.transcript[0], sourceClipId: "other" }],
        },
      ])
    ).toEqual([]);
    expect(() =>
      withSelectedCaptions(
        {
          ...base,
          sourceReviews: [
            { assetId: "a", captions: "present" },
          ] as EditProject["sourceReviews"],
        },
        choice,
        () => "new"
      )
    ).toThrow();
  });
});
