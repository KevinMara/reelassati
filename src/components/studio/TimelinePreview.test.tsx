import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { NATIVE_GRAPHIC_TEMPLATES } from "@contracts/native-graphics";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { resolveTranscriptPreview } from "@/lib/adjustment-drafts";
import { TimelinePreview } from "./TimelinePreview";

vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (text: string) => text,
}));

const asset: Asset = {
  id: "source",
  name: "Source.mp4",
  kind: "video",
  status: "ready",
  contentType: "video/mp4",
  size: 100,
  duration: 30,
  url: "/source.mp4",
  createdAt: "2026-11-11",
};
const clip = (id: string, patch: Partial<TimelineClip> = {}): TimelineClip => ({
  id,
  assetId: asset.id,
  track: "video",
  label: id,
  start: 0,
  duration: 5,
  inPoint: 0,
  outPoint: 5,
  color: "#fff",
  locked: false,
  ...patch,
});
const render = (clips: TimelineClip[], time: number) =>
  renderToStaticMarkup(
    <TimelinePreview
      project={
        {
          id: "preview-test",
          title: "Preview",
          aspectRatio: "9:16",
          duration: 15,
          clips,
          transcript: [],
        } as unknown as EditProject
      }
      assets={[asset]}
      time={time}
      playing={true}
    />
  );

describe("manual caption preview", () => {
  const text = "parte dal binario 7";
  const line = {
    id: "chat-caption-a", sourceClipId: "take", start: 7.12, end: 8.4, text,
    words: [
      { text: "parte", start: 7.12, end: 7.4 },
      { text: "dal", start: 7.4, end: 7.6 },
      { text: "binario", start: 7.6, end: 8.04 },
      { text: "7", start: 8.04, end: 8.4 },
    ],
    numberReveal: { text, phase: 0.32, confirmationAt: 9.6 },
  };
  const project = {
    id: "captions", duration: 11.52, frameRate: 30, aspectRatio: "1:1",
    clips: [clip("take", { duration: 11.52, outPoint: 11.52 })],
    transcript: [line], captionStyle: "classic",
    sourceSpeech: [{ assetId: asset.id, segments: [line] }],
    sourceReviews: [{ assetId: asset.id, captions: "absent",
      visualProtection: { observedText: [{ start: 9.6, text: "07" }] } }],
  } as unknown as EditProject;
  const draft = { kind: "lines" as const, scope: "p", base: project.transcript,
    draft: [{ ...line, end: 9.6 }] };
  const show = (frame: number, captionDraft?: EditProject["transcript"]) =>
    renderToStaticMarkup(<TimelinePreview project={project} captionDraft={captionDraft}
      assets={[asset]} time={frame / 30} playing={false} />);

  it("previews an end-only change through the last requested frame without moving the spoken reveal", () => {
    const saved = structuredClone(project);
    const { captionDraft } = resolveTranscriptPreview(project, draft, true);
    expect(show(260)).toContain(text);
    expect(show(261)).not.toContain(text);
    expect(show(244, captionDraft)).toContain("visibility:hidden");
    expect(show(245, captionDraft)).toContain(text);
    expect(show(261, captionDraft)).toContain(text);
    expect(show(287, captionDraft)).toContain(text);
    expect(show(288, captionDraft)).not.toContain(text);
    expect(show(287)).not.toContain(text);
    expect(project).toEqual(saved);
  });

  it("moves the start independently and uses the save-time minimum duration and placement", () => {
    const preview = (change: Partial<EditProject["transcript"][number]>) =>
      resolveTranscriptPreview(project, { ...draft, draft: [{ ...line, ...change }] }, true).captionDraft;
    const early = preview({ start: 7 });
    expect(show(209, early)).not.toContain("parte");
    expect(show(210, early)).toContain("parte");
    expect(show(210)).not.toContain("parte");
    expect(preview({ end: 7.13 })).toBeUndefined();
    expect(preview({ end: 8.30 })).toBeUndefined();
    expect(preview({ start: 8.05 })).toBeUndefined();
    const retyped = preview({ words: undefined, end: 9.6 });
    expect(retyped?.[0].words).toEqual(line.words);
    expect(show(244, retyped)).toContain("visibility:hidden");
    expect(show(245, retyped)).toContain(text);
    expect(preview({ words: undefined, end: 8.3 })).toBeUndefined();
    const rewritten = preview({ text: "Other", end: 7.13 })![0];
    expect(rewritten.end).toBeCloseTo(7.22);
    expect(rewritten.numberReveal).toBeUndefined();
    expect(rewritten.words).toBeUndefined();
    expect(preview({ captionSide: "left" })?.[0].captionSide).toBe("left");
    expect(preview({ text: "Other" })).toBeUndefined();
  });

  it("respects a manual reset exactly to the word boundary without losing the reveal", () => {
    const extended = { ...line, end: 9.6 };
    const restored = resolveTranscriptPreview({ ...project, transcript: [extended] }, {
      ...draft, base: [extended], draft: [line],
    }, true).captionDraft;
    expect(restored?.[0].numberReveal).toEqual({ text, phase: 0.32 });
    expect(restored?.[0].words).toEqual(line.words);
    expect(show(244, restored)).toContain("visibility:hidden");
    expect(show(245, restored)).toContain(text);
    expect(show(251, restored)).toContain(text);
    expect(show(252, restored)).not.toContain(text);
  });

  it("uses saved captions for disabled, submitted, invalid or conflicting drafts", () => {
    expect(resolveTranscriptPreview(project, draft, false).captionDraft).toBeUndefined();
    expect(resolveTranscriptPreview(project, undefined, true).captionDraft).toBeUndefined();
    expect(resolveTranscriptPreview(project, { ...draft, submitted: "sent" }, true).captionDraft).toBeUndefined();
    for (const end of [0, NaN, 12]) {
      const bad = { ...draft, draft: [{ ...line, end }] };
      expect(resolveTranscriptPreview(project, bad, true).captionDraft).toBeUndefined();
    }
    const changed = { ...project, transcript: [{ ...line, text: "New" }] };
    for (const enabled of [true, false]) {
      const result = resolveTranscriptPreview(changed, draft, enabled);
      expect(result.transcriptConflict).toBe(true);
      expect(result.captionDraft).toBeUndefined();
    }
  });
});

describe("timeline media composition", () => {
  it("keeps upcoming native artwork and loading messages out of the picture and poster", () => {
    const title = clip("label", { track: "overlay", start: 2, assetId: undefined,
      graphic: normalizeGraphic({ kind: "text", text: "Chapter",
        native: { id: NATIVE_GRAPHIC_TEMPLATES[0].id } }) });
    const early = render([title], 1.5);
    expect(early).toContain('aria-hidden="true" aria-busy="true"');
    expect(early).toContain('visibility:hidden');
    expect(early).not.toContain("Loading animation");
    expect(render([title], 2)).toContain("Loading animation");
    expect(render([{ ...title, hidden: true }], 2)).not.toContain("<canvas");
    const project = { id: "poster", aspectRatio: "9:16", duration: 7,
      clips: [title], transcript: [] } as unknown as EditProject;
    const board = renderToStaticMarkup(
      <TimelinePreview project={project} assets={[]} time={1.5} playing={false} poster />
    );
    expect(board).not.toContain("<canvas");
  });
  it("holds the final project picture at exact and frame-rounded endpoints", () => {
    const clips = [clip("final", { start: 10, inPoint: 10, outPoint: 15 })];
    for (const time of [15, 15.03]) {
      const html = render(clips, time);
      expect(html).toContain('data-preview-clip="final"');
      expect(html).toContain('data-preview-state="active"');
      expect(html).not.toContain("No media at this time");
    }
    expect(render(clips, 15.05)).toContain("No media at this time");
  });
  it("preserves intentional internal and trailing gaps when holding the endpoint", () => {
    const clips = [
      clip("opening"),
      clip("later", { start: 7, duration: 3, inPoint: 7, outPoint: 10 }),
    ];
    expect(render(clips, 6)).toContain("No media at this time");
    expect(render(clips, 15)).toContain("No media at this time");
  });
  it("renders only one video for contiguous pieces while switching the editorial clip", () => {
    const clips = [
      clip("before"),
      clip("after", { start: 5, inPoint: 5, outPoint: 10 }),
    ];
    const before = render(clips, 4.9);
    const after = render(clips, 5);
    expect(before.match(/<video\b/g)).toHaveLength(1);
    expect(after.match(/<video\b/g)).toHaveLength(1);
    expect(before).toContain('data-preview-clip="before"');
    expect(after).toContain('data-preview-clip="after"');
    expect(after).toContain('data-preview-state="active"');
  });

  it("mounts the incoming jump hidden and muted before the cut", () => {
    const html = render(
      [clip("before"), clip("jump", { start: 5, inPoint: 18, outPoint: 23 })],
      4
    );
    const videos = html.match(/<video\b[^>]*>/g) ?? [];
    expect(videos).toHaveLength(2);
    expect(videos[0]).toContain('data-preview-state="active"');
    expect(videos[0]).not.toContain('muted=""');
    expect(videos[1]).toContain('data-preview-state="preload"');
    expect(videos[1]).toContain('muted=""');
    expect(html).toContain("visibility:hidden");
  });

  it("retains concurrent picture and sound layers, and clears completed media", () => {
    const clips = [
      clip("base"),
      clip("upper", { lane: 2 }),
      clip("sound", { track: "audio" }),
    ];
    const active = render(clips, 2);
    expect(active.match(/<video\b/g)).toHaveLength(2);
    expect(active.match(/<audio\b/g)).toHaveLength(1);
    expect(active.indexOf('data-preview-clip="base"')).toBeLessThan(
      active.indexOf('data-preview-clip="upper"')
    );
    const ended = render(clips, 5);
    expect(ended).not.toContain("<video");
    expect(ended).not.toContain("<audio");
  });
  it("preserves visible poster layers and skips hidden, audio and upcoming sources", () => {
    const clips = [
      clip("base"), clip("upper", { lane: 2 }),
      clip("hidden", { lane: 3, hidden: true }),
      clip("sound", { track: "audio" }),
      clip("jump", { start: 5, inPoint: 18, outPoint: 23 }),
    ];
    const project = {
      id: "poster", aspectRatio: "9:16", duration: 10, clips, transcript: [],
    } as unknown as EditProject;
    const renderPaused = (poster: boolean) => renderToStaticMarkup(
      <TimelinePreview project={project} assets={[asset]} time={4}
        playing={false} poster={poster} />
    );
    const still = renderPaused(true);
    expect(still.match(/<video\b/g)).toHaveLength(2);
    expect(still).toContain('data-preview-clip="base"');
    expect(still).toContain('data-preview-clip="upper"');
    expect(still).not.toMatch(/<audio\b|data-preview-state="preload"|data-preview-clip="hidden"/);
    const paused = renderPaused(false);
    expect(paused).toContain("<audio");
    expect(paused).toContain('data-preview-state="preload"');
    expect(paused).toContain('data-preview-clip="jump"');
  });
});

describe("silent audio and the shared playback clock", () => {
  const audio = { ...asset, id: "sound", kind: "audio", url: "/sound.mp3" } as Asset;
  const sound = clip("cue", { track: "audio", lane: 1, assetId: audio.id });
  const preview = (clips: TimelineClip[], settings?: EditProject["trackSettings"], shared = true) =>
    renderToStaticMarkup(
      <TimelinePreview
        project={{
          id: "test", title: "Test", aspectRatio: "9:16", duration: 5,
          transcript: [], clips, trackSettings: settings,
        } as unknown as EditProject}
        assets={[asset, audio]} time={1} playing={true}
        cueClock={shared ? () => undefined : undefined}
      />
    );

  it("keeps silent audio loaded outside readiness without losing muted picture", () => {
    const picture = clip("video", { muted: true });
    const still = 'data-preview-clip="cue" data-preview-state="preload"';
    for (const html of [
      preview([picture, { ...sound, muted: true }]),
      preview([picture, { ...sound, volume: 0 }]),
      preview([picture, sound], [{ kind: "audio", number: 1, gain: 0 }]),
      preview([picture, sound], [{ kind: "video", number: 1, soloSound: true }]),
    ]) {
      expect(html).toContain(still);
      expect(html).toContain('data-preview-clip="video" data-preview-state="active"');
    }
    expect(preview([picture, { ...sound, volume: .01 }])).not.toContain(still);
  });

  it("keeps a paused audition closed inside the effect, then reopens it on resume", () => {
    const cue = { ...sound, start: .95, duration: .27, outPoint: .27, fadeIn: .015, fadeOut: .04 };
    const project = {
      id: "test", title: "Test", aspectRatio: "9:16", duration: 5,
      transcript: [], clips: [clip("video"), cue],
    } as unknown as EditProject;
    const player = (playing: boolean) => renderToStaticMarkup(
      <TimelinePreview
        project={project}
        assets={[asset, { ...audio, variantGroupId: "builtin-audio:zen-copy" }]}
        time={1} playing={playing} cueClock={() => undefined}
      />
    ).match(/<audio[^>]+>/)?.[0];
    const held = player(false);
    expect(held).toContain('data-preview-state="active"');
    expect(held).toContain("muted");
    const resumed = player(true);
    expect(resumed).toContain('data-preview-state="active"');
    expect(resumed).not.toContain("muted");
  });

  it("does not interrupt a continuous split, standalone take or independent preview", () => {
    const picture = clip("video");
    const muted = { ...sound, muted: true };
    const active = 'data-preview-clip="cue" data-preview-state="active"';
    expect(preview([muted])).toContain(active);
    expect(preview([picture, muted], undefined, false)).toContain(active);
    expect(preview([
      picture,
      { ...sound, id: "before", duration: 1, outPoint: 1 },
      { ...muted, start: 1, duration: 1, inPoint: 1, outPoint: 2 },
      { ...sound, id: "after", start: 2, duration: 3, inPoint: 2 },
    ])).toContain(active);
  });
});
