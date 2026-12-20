import { describe, expect, it } from "vitest";
import { automaticGraphicProblems } from "@contracts/automatic-graphic-protection";
import { buildEditorialSpeechEvidence } from "@contracts/editorial-evidence";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { reliableWordRuns } from "@contracts/planning-speech";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";

function example(text = "She moved from Granada last winter.", measured = "She moved from Granata last winter.") {
  const words = measured.split(" ").map((text, i) => ({ text, start: 5 + i / 2, end: 5.5 + i / 2 }));
  return {
    duration: 3, aspectRatio: "9:16",
    clips: [{ id: "take", assetId: "video", track: "video", start: 0, duration: 3, inPoint: 5, outPoint: 8 }],
    transcript: [{ id: "corrected", start: 0, end: 3, text }],
    sourceSpeech: [{
      assetId: "video", range: { start: 5, end: 8 }, parentSpeechRecordId: "original", multilingualReview: true,
      segments: [{ id: "line", start: 5, end: 8, text: measured, words }],
    }],
  } as EditProject;
}

const slots = (p: EditProject) => buildEditorialSpeechEvidence(p)
  .flatMap(row => row.provisionalWords?.map(flag => flag.wordIndex) ?? []);

function unsupported(p: EditProject, text: string, intent: "requested" | "automatic" = "automatic") {
  const card = {
    id: "title", track: "overlay", start: 0, duration: 3, inPoint: 0, outPoint: 3,
    graphic: normalizeGraphic({ kind: "callout", x: 50, y: 74, size: 5, text }),
  } as TimelineClip;
  const asset = { id: "video", duration: 8, kind: "video", width: 640, height: 360 } as Asset;
  return automaticGraphicProblems(p, card, [asset], intent)
    .some(problem => problem.reason === "unsupported-source-copy");
}

describe("different wording on an unreviewed multilingual take", () => {
  it("retains provenance, both texts and every word clock across a trim and a speed change", () => {
    const p = example();
    p.clips[0].speed = 2;
    p.clips[0].duration = p.transcript[0].end = 1.5;
    const before = structuredClone(p);
    expect(slots(p)).toEqual([3]);
    const [row] = buildEditorialSpeechEvidence(p);
    expect(row.text).toBe(before.sourceSpeech![0].segments[0].text);
    expect(row.words).toEqual(before.sourceSpeech![0].segments[0].words!.map(w =>
      ({ ...w, start: (w.start - 5) / 2, end: (w.end - 5) / 2 })));
    expect(p).toEqual(before);
  });

  it("withholds the isolated difference from automatic graphics only, without joining the two halves", () => {
    const p = example();
    expect(unsupported(p, "Granata")).toBe(true);
    expect(unsupported(p, "Granada")).toBe(false);
    expect(unsupported(p, "winter")).toBe(false);
    expect(unsupported(p, "Granata", "requested")).toBe(false);
    expect(unsupported(example("Ella se mudó de Granada el invierno pasado."), "Granata")).toBe(false);
    const runs = reliableWordRuns(p.sourceSpeech![0].segments[0].words!, false, new Map([[6.5, "wording"]]));
    expect(runs.map(words => words.map(w => w.text).join(" "))).toEqual(["She moved from", "last winter."]);
  });

  it("keeps an explicit tag question distinct from a statement", () => {
    const p = example("Ella vino de Granada, ¿no ves?", "Ella vino de Granada no ves.");
    expect(slots(p)).toEqual([4, 5]);
    expect(unsupported(p, "Granada no ves")).toBe(true);
    expect(unsupported(p, "Granada, ¿no ves?")).toBe(false);
    expect(unsupported(p, "Granada no ves", "requested")).toBe(false);
    const line = p.sourceSpeech![0].segments[0];
    line.text = p.transcript[0].text;
    expect(slots(p)).toEqual([]);
  });

  it("does not lose negation when a run splits at a disputed auxiliary", () => {
    const p = example("They had not even charged previously.", "They had not been charged previously.");
    expect(slots(p)).toEqual([3]);
    expect(unsupported(p, "charged")).toBe(true);
  });

  it("distinguishes known sound effects from competing dialogue and unknown audio", () => {
    const p = example();
    p.clips.push({ ...p.clips[0], id: "sound", assetId: "sfx", track: "audio" });
    const asset = { id: "sfx", kind: "audio" } as Asset;
    expect(slots(p)).toEqual([]);
    expect(buildEditorialSpeechEvidence(p, [asset])[0].provisionalWords).toBeUndefined();
    asset.variantGroupId = "builtin-audio:chime";
    expect(buildEditorialSpeechEvidence(p, [asset])[0].provisionalWords?.[0].wordIndex).toBe(3);
    p.sourceSpeech!.push({ ...p.sourceSpeech![0], assetId: "sfx" });
    expect(buildEditorialSpeechEvidence(p, [asset])[0].provisionalWords).toBeUndefined();
  });

  it.each([
    "SHE MOVED FROM GRANÁTA LAST WINTER!",
    "Ella se mudó de Granada el invierno pasado.",
    "From Granada last winter.",
    "She came via Granada last winter.",
    "She moved from Vienna last winter.",
    "She moved from Granata last winter?",
    "[She moved from Granada last winter.]",
    "♪ She moved from Granada last winter ♪",
  ])("abstains without close wording and both anchors in %s", text => {
    expect(slots(example(text))).toEqual([]);
  });

  it("abstains for clipped or ambiguous matches and missing or reviewed timing", () => {
    const cases: ((project: EditProject) => void)[] = [
      p => { p.transcript[0].start = 1.6; },
      p => { p.transcript[0].sourceClipId = "elsewhere"; },
      p => { p.clips.push({ ...p.clips[0], id: "other", assetId: "second" }); },
      p => { p.transcript.push({ ...p.transcript[0], id: "another" }); },
      p => { delete p.sourceSpeech![0].segments[0].words; },
      p => { delete p.sourceSpeech![0].multilingualReview; },
      p => { delete p.sourceSpeech![0].parentSpeechRecordId; },
      p => { p.sourceSpeech![0].provenance = {
        humanReview: { status: "approved" }, marking: { status: "verified" },
      } as NonNullable<EditProject["sourceSpeech"]>[number]["provenance"]; },
    ];
    for (const change of cases) {
      const p = example();
      change(p);
      expect(slots(p)).toEqual([]);
    }
  });
});
