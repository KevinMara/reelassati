import { describe, expect, it } from "vitest";
import type { Asset, TranscriptSegment } from "@contracts/workspace";
import { captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { createClippingProject } from "./clipping-project";
import { freshShortCaptionLayout } from "./short-caption-layout";
import { renderFontIds } from "./editor-fonts";
import { captionAssEvents, captionAssStyle, captionTextCss } from "@/lib/caption-rendering";
import { captionRuns } from "@contracts/caption-runs";
import { applyAutonomousCaptionTreatment } from "@contracts/editorial-captions";

const asset = {
  id: "wide", kind: "video", name: "Test", status: "ready", width: 640, height: 360,
  duration: 80, contentType: "video/mp4", size: 100, url: "/video", createdAt: "",
} as Asset;
const clock = [
  { id: "intro", start: 20, end: 22.64, text: "Which setting should I open?" },
  { id: "one", start: 23, end: 25.71, text: "Open the picture settings." },
  { id: "two", start: 26.4, end: 30, text: "Check the edges and keep all four corners visible." },
];
const fresh = (segments: TranscriptSegment[], media = asset) => createClippingProject({
  asset: media, start: 20, end: 30, title: "Test",
  sourceSpeech: { assetId: asset.id, segments },
});

describe("editable caption layout for new contained wide shots", () => {
  it("keeps a place name together from short creation through save, reposition and export", () => {
    const text = "Yo nací en los Estados Unidos,";
    const p = fresh([{ ...clock[0], text }]);
    const saved = JSON.parse(JSON.stringify(p)) as typeof p;
    const moved = applyAutonomousCaptionTreatment(saved, {
      preset: "classic", appearance: { position: "bottom", margin: 22 },
    });
    expect(moved.captionAppearance).toMatchObject({ wrap: "phrase-v1", position: "bottom", size: 6.2 });
    for (const q of [p, saved, moved]) {
      expect(q.transcript[0].text).toBe(text);
      const style = getCaptionPreset(q.captionStyle, q.captionAppearance);
      expect(captionRuns(q.transcript[0], style, 1)[0].text).toBe("Yo nací en\nlos Estados Unidos,");
      expect(captionAssEvents(q.transcript, q.captionStyle, q.duration, q.captionAppearance))
        .toContain("Yo nací en\\Nlos Estados Unidos,");
    }
  });
  it("uses the top band and actual subtitle clocks without covering the picture", () => {
    const original = JSON.stringify(clock);
    const p = JSON.parse(JSON.stringify(fresh(clock))) as ReturnType<typeof fresh>;
    expect(p.clips).toHaveLength(1);
    expect(p.clips[0]).toMatchObject({ fit: "contain", start: 0, inPoint: 20, outPoint: 30 });
    expect(p.captionAppearance).toMatchObject({ position: "top", fontId: "roboto-bold", size: 6.2 });
    const preset = getCaptionPreset(p.captionStyle, p.captionAppearance);
    expect(p.transcript.map(s => s.text)).toEqual(clock.map(s => s.text));
    expect(p.transcript.every(s => !s.words && captionLines(s.text, preset).split("\n").length <= 2)).toBe(true);
    const ass = captionAssEvents(p.transcript, p.captionStyle, p.duration, p.captionAppearance);
    expect(ass).toContain("0:00:06.40,0:00:10.00");
    expect(ass).toContain("visible.");
    expect(p.sourceSpeech?.[0].segments).toEqual(clock);
    expect(JSON.stringify(clock)).toBe(original);
    expect(freshShortCaptionLayout(p, asset)).toBeUndefined();
  });

  it("keeps a long timed caption intact when there is no evidence for a split", () => {
    const text = "Open the picture settings. Check the edges and keep all four corners visible.";
    const p = fresh([{ ...clock[0], text, end: 30 }]);
    expect(p.transcript).toHaveLength(1);
    expect(p.transcript[0]).toMatchObject({ text, start: 0, end: 10 });
    expect(p.transcript[0].words).toBeUndefined();
    expect(p.captionAppearance?.size).toBe(4.8);
  });

  it("preserves measured words, authored controls and incompatible sources", () => {
    const p = fresh([{ id: "s", start: 21, end: 22, text: "Go.",
      words: [{ text: "Go.", start: 21.1, end: 21.6 }] }]);
    expect(p.transcript[0].words?.[0].start).toBeCloseTo(1.1);
    expect(p.transcript[0].words?.[0].end).toBeCloseTo(1.6);
    const neutral = { ...p, captionAppearance: undefined, captionStyle: undefined };
    expect(freshShortCaptionLayout(neutral, asset)).toBeDefined();
    for (const blocker of [
      { captionAppearance: { size: 4.5 } }, { captionStyle: "classic" },
      { clips: [{ ...p.clips[0], fit: "cover" as const }] },
      { clips: [{ ...p.clips[0], locked: true }] },
      { aspectRatio: "16:9" as const }, { clips: [...p.clips, ...p.clips] },
    ]) expect(freshShortCaptionLayout({ ...neutral, ...blocker }, asset)).toBeUndefined();
    for (const width of [undefined, 192, 360, 480, NaN, Infinity])
      expect(fresh(clock, { ...asset, width }).captionAppearance).toBeUndefined();
    for (const segments of [
      [], [clock[0], clock[0]], [{ ...clock[0], text: "First\nSecond." }],
      [{ ...clock[0], text: "漢字" }], [{ ...clock[0], text: "Unbroken".repeat(12) }],
      [{ ...clock[0], text: "This caption cannot fit into the band. ".repeat(4) }],
    ]) expect(fresh(segments).captionAppearance).toBeUndefined();
  });
});

describe("explicit timed subtitle imports at short creation", () => {
  const cue = "From here,\nwhere should we turn the camera?";
  const build = (text: string, media = asset) => createClippingProject({
    asset: media, start: 20, end: 30, title: "Test", importedSubtitles: true,
    sourceSpeech: { assetId: media.id, segments: [{ ...clock[0], text }, clock[1]] },
  });

  it("measures each authored line and keeps the source, preview and export in sync", () => {
    const p = build(cue);
    const saved = JSON.parse(JSON.stringify(p)) as typeof p;
    expect(saved.captionAppearance).toMatchObject({ size: 4.8, margin: 25 });
    expect(saved.sourceSpeech?.[0].segments[0]).toEqual({ ...clock[0], text: cue });
    expect(saved.transcript[0]).toMatchObject({ start: 0, text: cue });
    expect(saved.transcript[0].end).toBeCloseTo(2.64);
    const preset = getCaptionPreset(saved.captionStyle, saved.captionAppearance);
    expect(captionRuns(saved.transcript[0], preset, 1)[0].text).toBe(cue);
    expect(captionAssEvents(saved.transcript, saved.captionStyle, saved.duration, saved.captionAppearance))
      .toContain(cue.replace("\n", "\\N"));
    expect(freshShortCaptionLayout(saved, asset, true)).toBeUndefined();
    expect(build("Start\nhere.").captionAppearance?.size).toBe(6.2);
  });

  it("fits two measured rows above the picture even at the aspect threshold", () => {
    for (const width of [576, 640, 860, 3600]) {
      for (const text of [cue, "Prêts ?\nÀ demain.", "Καλημέρα\nΕλλάδα", "Спасибо\nза помощь"]) {
        const p = build(text, { ...asset, width });
        const preset = getCaptionPreset(p.captionStyle, p.captionAppearance);
        expect(preset).toMatchObject({ position: "top", fontId: "roboto-bold" });
        const band = 50 * (1 - 9 / 16 * asset.height! / width);
        const block = 2 * preset.size * 9 / 16 * captionTextCss(preset).lineHeight;
        expect(preset.margin + block + 2.5).toBeLessThanOrEqual(band);
        expect(preset.margin).toBeGreaterThanOrEqual(17);
        expect(preset.margin).toBeLessThanOrEqual(40);
      }
    }
  });

  it("declines an unsafe cue instead of dropping a break or changing font coverage", () => {
    for (const text of ["One\nTwo\nThree", "One\n\nTwo", "أهلاً\nوسهلاً", "Hi\n漢字", "Hi\n🎤",
      "Uno\n" + "W".repeat(36), "One\n" + "short ".repeat(9), "A  B\nC", "A\nB\tC"])
      expect(build(text).captionAppearance).toBeUndefined();
    expect(build(cue, { ...asset, width: 575 }).captionAppearance).toBeUndefined();
    const raw = fresh([{ ...clock[0], text: cue }]);
    expect(raw.captionAppearance).toBeUndefined();
    for (const p of [
      { ...raw, captionStyle: "classic" },
      { ...raw, captionAppearance: { size: 5.2 } },
      { ...raw, transcript: [{ ...raw.transcript[0], words: [{ text: "From", start: 0, end: 1 }] }] },
      { ...raw, transcript: [raw.transcript[0], raw.transcript[0]] },
    ]) expect(freshShortCaptionLayout(p, asset, true)).toBeUndefined();
  });
});

describe("new Devanagari shorts", () => {
  const spoken = [
    "क्या आपने विद्यालय के पुस्तकालय में विज्ञान की नई किताब पढ़ी है?",
    "चित्र देखकर प्रश्न लिखिए और फिर अपने मित्रों के साथ उत्तर पर विचार कीजिए।",
    "Thank you.",
  ].map((text, i) => ({ ...clock[i], text }));
  const face = "notosansdevanagari-semibold";

  it("uses the same bundled face for Hindi and Latin through reopen, preview and export", () => {
    const input = JSON.stringify(spoken);
    const original = fresh(spoken);
    const saved: typeof original = JSON.parse(JSON.stringify(original));
    const style = getCaptionPreset(saved.captionStyle, saved.captionAppearance);
    expect(style).toMatchObject({ fontId: face, position: "top", animation: "none" });
    expect(renderFontIds(saved)).toEqual([face]);
    expect(captionTextCss(style).fontFamily).toContain(face);
    expect(captionAssStyle(saved.captionStyle, 720, 1280, saved.captionAppearance))
      .toContain("Noto Sans Devanagari SemiBold");
    const ass = captionAssEvents(saved.transcript, saved.captionStyle, saved.duration, saved.captionAppearance);
    for (const [i, cue] of saved.transcript.entries()) {
      expect(cue.text).toBe(spoken[i].text);
      expect(cue.start).toBeCloseTo(spoken[i].start - 20);
      expect(cue.end).toBeCloseTo(spoken[i].end - 20);
      const text = captionLines(cue.text, style);
      expect(text.replace(/\n/g, " ")).toBe(cue.text);
      expect(captionRuns(cue, style, cue.start).map(run => run.text).join("")).toBe(text);
      expect(ass).toContain(text.replace(/\n/g, "\\N"));
      const n = text.split("\n").length;
      expect(n).toBeLessThanOrEqual(3);
      const block = n * style.size * 9 / 16 * captionTextCss(style).lineHeight;
      expect(style.margin).toBeGreaterThanOrEqual(8);
      expect(style.margin + block + 2.5).toBeLessThanOrEqual(50 * (1 - 9 / 16 * 360 / 640));
    }
    expect(JSON.stringify(spoken)).toBe(input);
    expect(freshShortCaptionLayout(saved, asset, true)).toBeUndefined();
  });

  it("leaves explicit choices and unsupported, oversize or mixed-script cues alone", () => {
    const saved = fresh(spoken);
    const bare = { ...saved, captionStyle: undefined, captionAppearance: undefined };
    for (const blocker of [
      { captionStyle: "classic" }, { captionAppearance: { fontId: "default" } },
      { captionAppearance: { fontId: "modak-regular" } }, { captionAppearance: { margin: 18 } },
    ]) expect(freshShortCaptionLayout({ ...bare, ...blocker }, asset, true)).toBeUndefined();
    for (const text of ["प्रश्न 漢字", "किताब 🎤", "शिक्षा ".repeat(18), "प्रश्न".repeat(12)])
      expect(fresh([{ ...clock[0], text }]).captionAppearance).toBeUndefined();
    expect(fresh(clock).captionAppearance?.fontId).toBe("roboto-bold");
  });

  it("keeps explicit imported lines together and declines a third authored line", () => {
    const build = (text: string) => createClippingProject({
      asset, start: 20, end: 30, title: "Test", importedSubtitles: true,
      sourceSpeech: { assetId: asset.id, segments: [{ ...clock[0], text }] },
    });
    const text = "भाषा और विज्ञान\nशिक्षा का अधिकार";
    const p = build(text);
    expect(p.captionAppearance?.fontId).toBe(face);
    expect(captionLines(text, getCaptionPreset(p.captionStyle, p.captionAppearance))).toBe(text);
    expect(build(text + "\nअंत").captionAppearance).toBeUndefined();
  });
});
