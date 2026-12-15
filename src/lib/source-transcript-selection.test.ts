import { describe, expect, it } from "vitest";
import type { Asset, EditProject } from "@contracts/workspace";
import { savedSourceSpeech, type SourceSpeech } from "@contracts/source-speech";
import {
  LOCAL_SPEECH_MODEL,
  LOCAL_WORD_RECOGNITION,
} from "@contracts/local-speech-model";
import { sourceSpeechCache } from "./local-speech-cache";
import { clippingSpeech, createClippingProject } from "./clipping-project";
import {
  captionChoiceCurrent,
  sameRecordingCaptions,
  withSelectedCaptions,
} from "./reuse-source-captions";

const asset = {
  id: "take",
  name: "Test",
  kind: "video",
  duration: 22,
  status: "ready",
} as Asset;
const fresh = createClippingProject({
  asset,
  start: 12,
  end: 16,
  title: "Short",
});
const take = (
  id: string,
  text: string,
  status: "approved" | "not-reviewed" | "rejected" | "reviewed" = "not-reviewed"
): SourceSpeech => ({
  assetId: asset.id,
  localRecognition: {
    language: "en",
    revision: LOCAL_WORD_RECOGNITION.revision,
  },
  provenance: {
    origin: "ai-assisted",
    operation: "transcription",
    provider: "Local browser",
    model: LOCAL_SPEECH_MODEL.id,
    marking: { status: "verified" },
    recordId: id,
    humanReview: { status },
  } as SourceSpeech["provenance"],
  segments: [{ id: "s", text, start: 12.5, end: 14 }],
});
const donor = (row: SourceSpeech): EditProject => ({
  ...fresh,
  id: crypto.randomUUID(),
  sourceSpeech: [row],
});
const machine = take("old", "Draft");
const approved = take("verified", "Verified", "approved");
const stale = take("signed", "Stale");
const rejected = take("signed", "Stale", "rejected");

describe("automatic source transcript selection", () => {
  it("uses a single approved clean source on a new edit, without overriding an owned or manually imported record", () => {
    const projects = [donor(machine), donor(approved)];
    const snapshot = structuredClone(projects);
    expect(sourceSpeechCache(fresh, asset, projects)).toEqual({
      saved: approved,
      refresh: false,
    });
    expect(clippingSpeech({ projects }, asset.id)).toBe(approved);
    const short = createClippingProject({
      asset,
      start: 12,
      end: 16,
      title: "Short",
      sourceSpeech: clippingSpeech({ projects }, asset.id),
    });
    expect(short.transcript[0]).toMatchObject({
      text: "Verified",
      start: 0.5,
      end: 2,
    });
    expect(short.sourceSpeech?.[0].segments).toEqual(approved.segments);
    expect(short.transcriptProvenance).toBeUndefined();
    expect(savedSourceSpeech(donor(machine), asset.id, projects)).toBe(machine);
    const manual = { ...machine, provenance: undefined };
    expect(clippingSpeech({ projects }, asset.id, manual)).toBe(manual);
    expect(
      savedSourceSpeech(fresh, asset.id, [donor(manual), ...projects])
    ).toBe(manual);
    const reviewed = take("read", "Reviewed", "reviewed");
    expect(
      savedSourceSpeech(fresh, asset.id, [donor(reviewed), ...projects])
    ).toBe(reviewed);
    expect(projects).toEqual(snapshot);
  });

  it("keeps conflicting approvals, stale excerpts and other assets out of the automatic override", () => {
    for (const bad of [
      { ...approved, assetId: "another" },
      { ...approved, range: { start: 0, end: 16 } },
      { ...approved, segments: [...approved.segments, ...approved.segments] },
      {
        ...approved,
        provenance: {
          ...approved.provenance!,
          marking: {
            ...approved.provenance!.marking,
            status: "pending" as const,
          },
        },
      },
    ])
      expect(
        clippingSpeech({ projects: [donor(machine), donor(bad)] }, asset.id)
      ).toBe(machine);
    const projects = [
      donor(machine),
      donor(approved),
      donor(take("other", "Alternative", "approved")),
    ];
    expect(savedSourceSpeech(fresh, asset.id, projects)).toBe(machine);
  });

  it("rejects mismatched full receipts in both orders, even for an explicit stale selection", () => {
    for (const other of [
      take("verified", "Changed", "approved"),
      take("verified", "Changed"),
      { ...approved, segments: [{ ...approved.segments[0], start: 13 }] },
    ]) {
      for (const rows of [[approved, other], [other, approved]]) {
        const projects = rows.map(donor);
        expect(savedSourceSpeech(fresh, asset.id, projects)).toBeUndefined();
        expect(clippingSpeech({ projects }, asset.id)).toBeUndefined();
        expect(clippingSpeech({ projects }, asset.id, approved)).toBeUndefined();
        expect(sourceSpeechCache(fresh, asset, [...projects, donor(machine)]).saved).toBe(machine);
      }
    }
    const same = structuredClone(approved);
    const short = { ...take("verified", "An excerpt"), range: { start: 12, end: 15 } };
    expect(clippingSpeech({ projects: [machine, approved, same, short].map(donor) }, asset.id))
      .toBe(approved);
  });

  it("does not borrow anonymous, empty, overlapping or rejected segments", () => {
    for (const bad of [
      take("", "Anonymous approval", "approved"),
      take("", "Anonymous rejection", "rejected"),
      { ...approved, segments: [] },
      { ...approved, segments: [{ ...approved.segments[0], id: "" }] },
      { ...approved, segments: [{ ...approved.segments[0], start: NaN }] },
      { ...approved, segments: [...approved.segments, { ...approved.segments[0], id: "two", start: 13 }] },
    ]) {
      const projects = [donor(bad)];
      expect(savedSourceSpeech(fresh, asset.id, projects)).toBeUndefined();
      expect(clippingSpeech({ projects }, asset.id)).toBeUndefined();
      expect(clippingSpeech({ projects }, asset.id, bad)).toBeUndefined();
    }
  });

  it("rejects copies of the same receipt before filtering by model revision or creating a short", () => {
    const older = {
      ...machine,
      localRecognition: { language: "en", revision: "legacy" },
      segments: [
        {
          id: "s",
          start: 0,
          end: 5,
          text: "How did those clips sound",
          words: ["How", "did", "those", "clips", "sound"].map(
            (text, index) => ({ text, start: index, end: index + 1 })
          ),
        },
      ],
    };
    const projects = [donor(older), donor(stale), donor(rejected)];
    expect(sourceSpeechCache(fresh, asset, projects)).toEqual({
      saved: older,
      refresh: true,
    });
    expect(
      clippingSpeech({ projects: projects.slice(1) }, asset.id)
    ).toBeUndefined();
    expect(clippingSpeech({ projects }, asset.id, stale)).toBeUndefined();
    expect(
      clippingSpeech(
        {
          projects: [donor(stale)],
          analyzerReports: [
            { assetId: asset.id, sourceSpeech: rejected } as never,
          ],
        },
        asset.id
      )
    ).toBeUndefined();
    expect(
      clippingSpeech(
        { projects: [donor(stale), donor(rejected), donor(approved)] },
        asset.id
      )
    ).toBe(approved);
  });
});

describe("explicit same-source subclip captions", () => {
  const shot = { ...fresh, clips: [{ ...fresh.clips[0], start: 2 }] };
  const source = {
    ...fresh,
    id: "parent",
    title: "Long take",
    duration: 11,
    clips: [
      {
        ...fresh.clips[0],
        id: "original",
        inPoint: 10,
        outPoint: 19,
        start: 1.5,
        duration: 9,
      },
    ],
    transcript: [
      {
        id: "before",
        sourceClipId: "original",
        text: "Before",
        start: 2,
        end: 3.5,
      },
      {
        id: "inside",
        sourceClipId: "original",
        text: "My correction",
        start: 4,
        end: 5.5,
      },
      {
        id: "after",
        sourceClipId: "original",
        text: "After",
        start: 7.5,
        end: 9,
      },
    ],
  };
  it("projects complete owner-bound lines only when selected, never borrowing a foreign clock or signature", () => {
    const before = structuredClone({ shot, source });
    const [option] = sameRecordingCaptions(shot, [source]);
    expect(option.lines).toEqual([
      {
        id: "inside",
        text: "My correction",
        sourceClipId: shot.clips[0].id,
        start: 2.5,
        end: 4,
      },
    ]);
    const measured = { ...shot, sourceSpeech: [machine] };
    const result = withSelectedCaptions(measured, option, () => "new");
    expect(result.transcript[0]).toMatchObject({
      id: "new",
      text: "My correction",
      start: 2.5,
      end: 4,
    });
    expect(result.transcript[0].words).toBeUndefined();
    expect(result.transcriptProvenance).toBeUndefined();
    expect(result.sourceSpeech).toBe(measured.sourceSpeech);
    expect({ shot, source }).toEqual(before);
    expect(() =>
      withSelectedCaptions(
        { ...measured, clips: [{ ...shot.clips[0], start: 3 }] },
        option,
        () => "x"
      )
    ).toThrow();
  });
  it("refuses a stale picker choice even when the displayed project ID never changed", () => {
    const selected = { ...source, transcriptProvenance: approved.provenance };
    const [choice] = sameRecordingCaptions(shot, [selected]);
    expect(captionChoiceCurrent(shot, [structuredClone(selected)], choice)).toBe(true);
    const edited = { ...selected, transcript: [
      { ...source.transcript[1], text: "Other wording" },
    ] };
    const rejectedCopy = donor(take("verified", "Rejected later", "rejected"));
    for (const projects of [
      [], [edited], [selected, rejectedCopy], [selected, edited],
      [{ ...selected, transcriptProvenance: take("replacement", "Content", "approved").provenance }],
      [{ ...selected, transcriptProvenance: take("verified", "Text", "rejected").provenance }],
    ]) expect(captionChoiceCurrent(shot, projects, choice)).toBe(false);
    expect(captionChoiceCurrent(shot, [edited], sameRecordingCaptions(shot, [edited])[0])).toBe(true);
  });

  it("rejects partial lines, unbound captions, empty intervals, dub or speed changes and unapproved machine wording", () => {
    const one = source.transcript[1];
    for (const donor of [
      { ...source, transcript: [{ ...one, start: 3 }] },
      { ...source, transcript: [{ ...one, end: 8 }] },
      { ...source, transcript: [{ ...one, sourceClipId: undefined }] },
      { ...source, transcript: [{ ...one, id: "" }] },
      { ...source, transcriptProvenance: take("", "Anonymous", "approved").provenance },
      { ...source, transcript: [source.transcript[0]] },
      { ...source, clips: [{ ...source.clips[0], speed: 2, duration: 4.5 }] },
      { ...source, clips: [{ ...source.clips[0], assetId: "similar-name" }] },
      { ...source, transcriptProvenance: machine.provenance },
      { ...source, transcriptProvenance: rejected.provenance },
    ])
      expect(sameRecordingCaptions(shot, [donor])).toEqual([]);
    expect(
      sameRecordingCaptions(shot, [
        { ...source, transcriptProvenance: approved.provenance },
      ])
    ).toHaveLength(1);
    const reused = { ...source, transcriptProvenance: approved.provenance };
    const veto = take("verified", "Verified", "rejected");
    expect(sameRecordingCaptions(shot, [reused, donor(veto)])).toEqual([]);
    expect(
      sameRecordingCaptions(shot, [reused], [reused, donor(veto)])
    ).toEqual([]);
    expect(
      sameRecordingCaptions(shot, [
        reused,
        { ...source, id: "other", transcriptProvenance: veto.provenance },
      ])
    ).toEqual([]);
    expect(
      sameRecordingCaptions({ ...shot, transcript: source.transcript }, [
        source,
      ])
    ).toEqual([]);
  });
});
