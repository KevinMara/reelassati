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

describe("position-only caption treatments", () => {
  const prior: EditProject = {
    ...project,
    captionStyle: "classic",
    captionAppearance: {
      position: "top", margin: 17, fontId: "roboto-bold", size: 6.2,
      outline: 0.14, maxCharacters: 38, color: "#EDFAFA",
    },
  };
  it.each([
    [{ position: "bottom" }, "bottom", 17],
    [{ margin: 22 }, "top", 22],
    [{ position: "bottom", margin: 22 }, "bottom", 22],
  ] as const)("moves an existing treatment with %o", (appearance, position, margin) => {
    const frozen = structuredClone(prior);
    const normalized = normalizeAutonomousCaptionTreatment(prior, {
      preset: "classic", appearance,
    });
    expect(normalized?.appearance).toMatchObject({
      ...prior.captionAppearance, position, margin,
    });
    const applied = applyAutonomousCaptionTreatment(
      prior, JSON.parse(JSON.stringify(normalized))
    );
    expect(applied.captionAppearance).toEqual(normalized?.appearance);
    expect(applied.transcript).toBe(prior.transcript);
    expect(applied.clips).toBe(prior.clips);
    expect(prior).toEqual(frozen);
    expect(autonomousCaptionDirection(prior, true)).toContain("without restyling");
    expect(autonomousCaptionDirection(prior, false)).not.toContain("without restyling");
  });

  it("keeps explicit restyles, new presets, empty aliases and fresh tracks distinct", () => {
    for (const treatment of [
      { preset: "classic", appearance: { position: "bottom", size: 5.7 } },
      { preset: "classic", appearance: {} },
      { preset: "editorial", appearance: { margin: 22 } },
    ]) {
      const current = normalizeAutonomousCaptionTreatment(prior, treatment);
      expect(current).toEqual(normalizeAutonomousCaptionTreatment(
        { ...prior, captionAppearance: undefined }, treatment
      ));
    }
    const empty = { ...prior, transcript: [] };
    const changes = [{ type: "caption", start: 0, end: 1, parameters: { text: "New" } }];
    const move = { preset: "classic", appearance: { position: "bottom" } };
    expect(normalizeAutonomousCaptionTreatment(empty, move, changes)).toEqual(
      normalizeAutonomousCaptionTreatment({ ...empty, captionAppearance: undefined }, move, changes)
    );
  });

  it("does not turn a malformed move into a style reset", () => {
    for (const appearance of [
      { position: "middle" }, { margin: 41 }, { margin: 0 },
      { margin: NaN }, { position: "bottom", margin: "22" },
    ]) {
      expect(applyAutonomousCaptionTreatment(prior, { preset: "classic", appearance })).toBe(prior);
    }
  });

  it("preserves valid animation and refuses to strip it from an untimed track", () => {
    const animated: EditProject = {
      ...prior,
      captionAppearance: { ...prior.captionAppearance, animation: "active-word" },
    };
    const move = { preset: "classic", appearance: { margin: 22 } };
    expect(applyAutonomousCaptionTreatment(animated, move).captionAppearance)
      .toMatchObject({ ...animated.captionAppearance, margin: 22 });
    const untimed = {
      ...animated,
      transcript: animated.transcript.map(row => ({ ...row, words: undefined })),
    };
    expect(applyAutonomousCaptionTreatment(untimed, move)).toBe(untimed);
  });
});
