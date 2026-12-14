import { describe, expect, it } from "vitest";
import type { EditProject } from "./workspace";
import {
  applyAutonomousCaptionTreatment,
  autonomousCaptionDirection,
  canStyleAutonomousCaptions,
  normalizeAutonomousCaptionTreatment,
  resolveCaptionPresetAliases,
} from "./editorial-captions";
import { addEditorSavedStyle } from "./editor-style-library";

const project = {
  clips: [],
  transcript: [
    {
      id: "speech",
      start: 0,
      end: 2,
      text: "Un esempio",
      words: [
        { text: "Un", start: 0, end: 0.5 },
        { text: "esempio", start: 0.5, end: 2 },
      ],
    },
  ],
  captionStyle: "classic",
  captionAppearance: { color: "#FFFFFF" },
} as unknown as EditProject;
const treatment = {
  preset: "word-mint",
  appearance: { size: 5, position: "top", margin: 15 },
};

describe("caption preset aliases on complete edits", () => {
  const caption = (presetId: unknown) => ({
    type: "caption", start: 0, end: 2,
    parameters: { presetId, text: "Un esempio" },
  });
  const saved = addEditorSavedStyle([], {
    id: "my-style", name: "Tutorial subtitles", type: "captions",
    captionStyle: "word-mint", captionAppearance: { size: 4.7, color: "#34A38B" },
  });
  it("uses the owner's caption design without copying its words or mutating input", () => {
    const raw = [caption("my-style"), { type: "style", parameters: { presetId: "look" } }];
    const resolved = resolveCaptionPresetAliases(raw, saved);
    expect(resolved.changes).toEqual([
      { type: "caption", start: 0, end: 2, parameters: { text: "Un esempio" } },
      raw[1],
    ]);
    expect(raw[0].parameters.presetId).toBe("my-style");
    const styled = applyAutonomousCaptionTreatment(project, resolved.treatment, resolved.changes);
    expect(styled.captionStyle).toBe("word-mint");
    expect(styled.captionAppearance).toMatchObject({ size: 4.7, color: "#34A38B", animation: "active-word" });
    expect(styled.transcript).toBe(project.transcript);
  });
  it("keeps a saved blueprint and a burned-in source out of automatic restyling", () => {
    const blueprintOnly = {
      ...project, editStyleTemplate: { profile: {}, blueprint: { captionStyle: "editorial" } },
    } as EditProject;
    const burned = { ...project, sourceReviews: [{ captions: "present" }] } as EditProject;
    for (const p of [blueprintOnly, burned])
      expect(applyAutonomousCaptionTreatment(p, treatment, [caption("word-mint")])).toBe(p);
  });
  it("ignores empty slots without allowing non-caption designs or conflicting styles", () => {
    for (const id of ["", "  ", null, undefined])
      expect(resolveCaptionPresetAliases([caption(id)]).treatment).toBeUndefined();
    for (const id of ["unknown", "nameplate", 123, ["word-mint"], { id: "word-mint" }])
      expect(() => resolveCaptionPresetAliases([caption(id)])).toThrow(
        expect.objectContaining({ reason: "preset_unavailable", operationIndex: 0 })
      );
    expect(() => resolveCaptionPresetAliases([caption("classic"), caption("word-mint")])).toThrow(
      expect.objectContaining({ reason: "reference_conflict", operationIndex: 1 })
    );
    expect(resolveCaptionPresetAliases([caption("classic"), caption("classic")]).treatment?.preset)
      .toBe("classic");
  });
});

describe("content-specific automatic caption treatment", () => {
  const clean = {
    id: "video", assetId: "clean", track: "video", start: 0,
    duration: 6, inPoint: 0, outPoint: 6, lane: 1,
  } as EditProject["clips"][number];
  const subtitle = {
    ...clean, id: "subtitle", assetId: "subtitled", lane: 2, muted: true,
  };
  const reviewed: EditProject = {
    ...project, duration: 6, clips: [clean, subtitle],
    sourceReviews: [{ assetId: "subtitled", captions: "present" }] as EditProject["sourceReviews"],
  };
  it("uses picture visibility, even when sound solo and source reviews disagree", () => {
    for (const active of [
      { ...reviewed, clips: [clean] },
      { ...reviewed, clips: [clean, { ...subtitle, hidden: true }] },
      { ...reviewed, clips: [clean, { ...subtitle, track: "audio" as const }] },
      { ...reviewed, trackSettings: [{ kind: "video" as const, number: 1, soloPicture: true }] },
    ]) {
      expect(canStyleAutonomousCaptions(active, true)).toBe(true);
      expect(autonomousCaptionDirection(active, true)).toContain("optional top-level captionTreatment");
      expect(applyAutonomousCaptionTreatment(active, treatment).captionStyle).toBe("word-mint");
    }
    expect(canStyleAutonomousCaptions(reviewed, true)).toBe(false);
    expect(canStyleAutonomousCaptions({
      ...reviewed, trackSettings: [{ kind: "video", number: 1, soloSound: true }],
    }, true)).toBe(false);
  });
  it("keeps an adjacent clean cue editable and holds only conflicting suggestions", () => {
    const later = { ...subtitle, start: 2, duration: 2, inPoint: 10, outPoint: 14, speed: 2 };
    const timed = { ...reviewed, clips: [clean, later] };
    expect(canStyleAutonomousCaptions(timed, true)).toBe(true);
    const caption = (start: number) => ({
      type: "caption", start, end: start + 1, parameters: { text: "Clean" },
    });
    const blank = { ...timed, transcript: [] };
    expect(normalizeAutonomousCaptionTreatment(blank, treatment, [caption(2)])).toBeUndefined();
    expect(normalizeAutonomousCaptionTreatment(blank, treatment, [caption(2), caption(4)])?.preset)
      .toBe("word-mint");
    const mixed = { ...timed, transcript: [...timed.transcript, { id: "manual", start: 1, end: 3, text: "Manual" }] };
    expect(applyAutonomousCaptionTreatment(mixed, treatment)).toBe(mixed);
  });
  it("offers only fonts that can render the transcript and preserves captions on incompatible output", () => {
    const accented = {
      ...project,
      transcript: [{ ...project.transcript[0], text: "È già così — voilà!" }],
    };
    const direction = autonomousCaptionDirection(accented, true);
    expect(direction).toContain("project.presetCatalog.captions");
    expect(direction).not.toContain("Available presets:");
    expect(direction).not.toContain("scream (Scream)");
    expect(direction).toContain("roboto-bold (Roboto Bold)");
    expect(
      applyAutonomousCaptionTreatment(accented, {
        preset: "classic",
        appearance: { fontId: "scream" },
      })
    ).toBe(accented);
  });
  it("requires explicit opt-in and actual editable captions", () => {
    expect(canStyleAutonomousCaptions(project, false)).toBe(false);
    expect(canStyleAutonomousCaptions(project, true)).toBe(true);
    expect(
      canStyleAutonomousCaptions({ ...project, transcript: [] }, true)
    ).toBe(false);
    expect(autonomousCaptionDirection(project, true)).toContain(
      "optional top-level captionTreatment"
    );
    expect(
      autonomousCaptionDirection({ ...project, transcript: [] }, true)
    ).toContain("Do not return captionTreatment");
  });
  it("applies normalized presentation only, preserving the complete words and their measured times", () => {
    const before = structuredClone(project);
    const styled = applyAutonomousCaptionTreatment(project, treatment);
    expect(styled).toMatchObject({
      captionStyle: "word-mint",
      captionAppearance: {
        size: 5,
        position: "top",
        margin: 15,
        animation: "active-word",
      },
    });
    expect(styled.transcript).toBe(project.transcript);
    expect(styled.clips).toBe(project.clips);
    expect(project).toEqual(before);
  });
  it("disables word animation when timing is missing, incomplete or outside the phrase", () => {
    for (const words of [
      undefined,
      [{ text: "Un", start: 0, end: 0.5 }],
      [
        { text: "Un", start: -1, end: 0.5 },
        { text: "esempio", start: 0.5, end: 2 },
      ],
    ]) {
      const untimed = {
        ...project,
        transcript: [{ ...project.transcript[0], words }],
      };
      expect(
        normalizeAutonomousCaptionTreatment(untimed, treatment)?.appearance
          .animation
      ).toBe("none");
      expect(untimed.transcript[0].words).toEqual(words);
    }
  });
  it("preserves explicit template treatment and avoids burned caption collisions", () => {
    const template = {
      profile: {
        captionTreatment: { preset: "editorial", appearance: { size: 4 } },
      },
    } as EditProject["editStyleTemplate"];
    const explicit = { ...project, editStyleTemplate: template };
    expect(applyAutonomousCaptionTreatment(explicit, treatment)).toBe(explicit);
    const burned = {
      ...project,
      sourceReviews: [{ captions: "present" }],
    } as EditProject;
    expect(
      normalizeAutonomousCaptionTreatment(burned, treatment)
    ).toBeUndefined();
    expect(autonomousCaptionDirection(burned, true)).toContain(
      "Do not return captionTreatment"
    );
  });
  it("rejects nonexistent presets and strips unsupported fields without inventing caption text", () => {
    expect(
      normalizeAutonomousCaptionTreatment(project, { preset: "make-it-viral" })
    ).toBeUndefined();
    const normalized = normalizeAutonomousCaptionTreatment(project, {
      preset: "classic",
      text: "Invented dialogue",
      appearance: {
        size: 100,
        color: "script()",
        animation: "tracking",
        custom: true,
      },
    });
    expect(normalized?.appearance).toMatchObject({
      size: 12,
      color: "#FFFFFF",
      animation: "none",
    });
    expect(normalized).not.toHaveProperty("text");
    expect(normalized?.appearance).not.toHaveProperty("custom");
  });
});
