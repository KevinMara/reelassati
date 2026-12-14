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
  it("rechecks the actual picture under chosen lines without blocking a hidden or later inset", () => {
    const inset = {
      ...base.clips[0], id: "inset", assetId: "old", lane: 2, muted: true,
    };
    const visible = {
      ...base, clips: [...base.clips, inset],
      sourceReviews: [{ assetId: "old", captions: "present" }] as EditProject["sourceReviews"],
    };
    expect(sameRecordingCaptions(visible, [saved])).toHaveLength(0);
    expect(() => withSelectedCaptions(visible, choice, () => "new")).toThrow();
    for (const safe of [
      { ...visible, clips: [base.clips[0], { ...inset, hidden: true }] },
      { ...visible, clips: [base.clips[0], { ...inset, start: 1.9 }] },
      { ...visible, trackSettings: [{ kind: "video" as const, number: 1, soloPicture: true }] },
    ]) {
      expect(sameRecordingCaptions(safe, [saved])).toHaveLength(1);
      expect(withSelectedCaptions(safe, choice, () => "new").transcript[0].text)
        .toBe("Manual correction");
    }
  });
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
  it("uses the current source clock for matching selected lines across speech segments", () => {
    const prepared = {
      ...base,
      clips: [
        { ...clip, start: 2, inPoint: 4, outPoint: 12, speed: 2, duration: 4 },
      ],
      sourceSpeech: [
        {
          assetId: "a",
          segments: [
            {
              id: "1",
              start: 4,
              end: 5,
              text: "say one",
              words: [
                { text: "say", start: 4, end: 4.5 },
                { text: "one", start: 4.5, end: 5 },
              ],
            },
            {
              id: "2",
              start: 5,
              end: 6,
              text: "two",
              words: [{ text: "two", start: 5, end: 6 }],
            },
          ],
        },
      ],
    } as unknown as EditProject;
    const [shifted] = sameRecordingCaptions(prepared, [
      {
        ...prepared,
        id: "review",
        transcript: [{ id: "old", text: "One two.", start: 2.25, end: 3 }],
      },
    ]);
    const take = (text: string, start = 2.25) =>
      withSelectedCaptions(
        prepared,
        {
          ...shifted,
          lines: [{ ...choice.lines[0], text, start, end: 3 }],
        },
        () => "x"
      ).transcript[0];
    expect(take("One\ntwo.")).toMatchObject({
      text: "One\ntwo.",
      words: [
        { text: "One", start: 2.25, end: 2.5 },
        { text: "two.", start: 2.5, end: 3 },
      ],
    });
    for (const change of [
      { assetId: "replacement" },
      { inPoint: 5, outPoint: 13 },
    ]) {
      expect(() =>
        withSelectedCaptions(
          {
            ...prepared,
            clips: [{ ...prepared.clips[0], ...change }],
          },
          shifted,
          () => "stale"
        )
      ).toThrow();
    }
    expect(take("One three.").words).toBeUndefined();
    expect(take("One two.", 2.26).words).toBeUndefined();
    expect(take("One two.", 2).words).toBeUndefined();
    expect(take("one two one").words).toBeUndefined();
    expect(take("one two", 2.25).words).toHaveLength(2);
    expect(prepared.sourceSpeech?.[0].segments[0].words?.[1].text).toBe("one");
  });
  it("does not copy a voice from an audible overlay in either project", () => {
    const mix = (p: EditProject, muted = false): EditProject => ({
      ...p,
      clips: [
        ...p.clips,
        { ...p.clips[0], id: "over", assetId: "b", track: "overlay", muted },
      ],
    });
    expect(sameRecordingCaptions(base, [mix(saved)])).toHaveLength(0);
    expect(sameRecordingCaptions(mix(base), [saved])).toHaveLength(0);
    expect(
      sameRecordingCaptions(mix(base, true), [mix(saved, true)])
    ).toHaveLength(1);
    expect(() =>
      withSelectedCaptions(mix(base), choice, () => "new")
    ).toThrow();
  });
  it("keeps the original speech selectable through a silent picture-in-picture", () => {
    const inset = { ...saved.clips[0], id: "detail", lane: 2, muted: true };
    const clips = [...saved.clips, inset];
    expect(sameRecordingCaptions(base, [{ ...saved, clips }])).toHaveLength(1);
    expect(
      sameRecordingCaptions(base, [
        {
          ...saved,
          clips: [...saved.clips, { ...inset, muted: false }],
        },
      ])
    ).toHaveLength(0);
    expect(
      sameRecordingCaptions(base, [
        {
          ...saved,
          clips: [...saved.clips, { ...inset, primaryFootage: true }],
        },
      ])
    ).toHaveLength(0);
    expect(() =>
      withSelectedCaptions(
        { ...base, clips: [{ ...base.clips[0], duration: 1, outPoint: 1 }] },
        choice,
        () => "new"
      )
    ).toThrow();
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
