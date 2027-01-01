import { projectFromEditBlueprint } from "./edit-template-blueprint";
import { normalizeGraphic } from "./motion-graphics";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  catalogSoundPeaks,
  catalogSoundPeakSeconds,
  editorAudioCatalog,
} from "./editor-audio-catalog";
import {
  buildEditPlanningContext,
  resolveEditPlanningReferences,
} from "./edit-planning-context";
import { chatCatalogGraphicCue } from "../sites/editor-chat-audio-cue";
import type { EditorChatRequest } from "./editor-chat";
import type { Asset, EditOperation, EditProject } from "./workspace";

function sound(id: string) {
  return editorAudioCatalog.find(entry => entry.id === id)!;
}

function projectAt(start: number): EditProject {
  return projectFromEditBlueprint({
    version: 1,
    aspectRatio: "9:16",
    duration: 60,
    transcript: [],
    clips: [
      {
        id: "source", color: "#334455",
        assetId: "video",
        label: "Video",
        track: "video",
        start,
        duration: 60 - start,
        inPoint: 0,
        outPoint: 60 - start,
        locked: false,
      },
      {
        id: "confirmation",
        track: "overlay",
        color: "#334455", inPoint: 0, outPoint: 1, locked: false,
        label: "Confirmation",
        start,
        duration: 1,
        graphic: normalizeGraphic({kind:"text", text: "Saved"}),
      },
    ],
  }, "edit", "Catalog timing");
}

function sceneCue(id: string, start: number, align = "peak") {
  const context = buildEditPlanningContext(projectAt(start), [
    {
      id: "video",
      name: "Source",
      duration: 60,
      kind: "video",
      status: "ready",
    } as Asset,
  ]);
  const scene = context.scenes.find(row => row.start === start)!;
  return resolveEditPlanningReferences(
    [
      {
        type: "sound",
        cue: { sceneId: scene.id, align },
        parameters: {
          assetId: `catalog:${id}`,
          syncGraphicLabel: "Confirmation",
        },
      },
    ],
    context,
    60
  )[0] as EditOperation;
}

function graphicCue(
  id: string,
  start: number,
  rangeStart = 0,
  italian = false
) {
  const prompt = italian
    ? `Allinea il picco di ${id} all'inizio della grafica Confirmation`
    : `Align the peak of ${id} with the start of the Confirmation graphic`;
  return chatCatalogGraphicCue(
    { prompt, range: { start: rangeStart, end: 60 } } as EditorChatRequest,
    projectAt(start),
    sound(id),
    {},
    true
  )!;
}

describe("catalog sound alignment", () => {
  it("uses the actual shipped PCM peak for both graphic and scene cues", () => {
    const entry = sound("wilhelm-original-takes");
    const wav = readFileSync(`public/shared-assets/audio/${entry.file}`);
    expect(createHash("sha256").update(wav).digest("hex")).toBe(entry.sha256);
    // Independent check of this mono, signed 16-bit PCM file. No FFmpeg dependency in CI.
    const fmt = wav.indexOf("fmt ") + 8;
    expect(wav.readUInt16LE(fmt)).toBe(1);
    expect(wav.readUInt16LE(fmt + 2)).toBe(1);
    expect(wav.readUInt32LE(fmt + 4)).toBe(48000);
    expect(wav.readUInt16LE(fmt + 14)).toBe(16);
    const data = wav.indexOf("data") + 8;
    const count = wav.readUInt32LE(data - 4) / 2;
    let frame = 0;
    let max = 0;
    for (let i = 0; i < count; i++) {
      const value = Math.abs(wav.readInt16LE(data + 2 * i));
      if (value > max) {
        frame = i;
        max = value;
      }
    }
    expect(frame).toBe(673303);
    const scene = sceneCue(entry.id, 16);
    const graphic = graphicCue(entry.id, 16);
    expect(scene.start + frame / 48000).toBeCloseTo(16, 6);
    expect(graphic.placement.start + frame / 48000).toBeCloseTo(16, 6);
    expect(graphic.reason).toContain("Peak: 1.972854 s + 14.027146 s = 16 s");
    expect(scene.parameters?.syncGraphicSourceTime).toBe(14.027146);
  });

  // Independent 48 kHz decodes, also reproducible via scripts/check-sfx-peaks.mjs.
  it.each([
    ["zen-complete", 0.350167, 0.169104, 0.2],
    ["air-whoosh-loop", 2.381875, 1.24075, 1.5],
    ["qubodupimpactmeat01", 0.090813, 0.017208, 0.05],
  ] as const)(
    "preserves the audible attack of %s at the opening and selection edge",
    (id, peak, earlier, early) => {
      expect(catalogSoundPeaks(sound(id))).toEqual({
        peakSeconds: peak,
        nearPeakSeconds: earlier,
      });
      expect(graphicCue(id, peak).placement.start).toBe(0);
      expect(sceneCue(id, 4).start).toBeCloseTo(4 - peak, 6);
      const scene = sceneCue(id, early);
      expect(scene.start).toBeCloseTo(early - earlier, 6);
      expect(scene.parameters).toMatchObject({
        syncGraphicSourceTime: earlier,
        sourceIn: 0,
      });
      expect(scene.reason).toContain(`≥99% max @ ${earlier} s`);
      const graphic = graphicCue(id, 5 + early, 5);
      expect(graphic.placement.start).toBeCloseTo(5 + scene.start, 6);
      expect(graphic.reason).toContain(
        `Near-peak (≥99%): ${graphic.placement.start} s + ${earlier} s`
      );
      expect(graphicCue(id, early, 0, true).reason).toContain(
        "Picco anticipato (≥99%)"
      );
      expect(sceneCue(id, 0).parameters?.sourceIn).toBe(earlier);
      expect(() => graphicCue(id, 5.001, 5)).toThrow(
        /outside your selected range/
      );
    }
  );

  it("keeps an authored short clip duration when its first near-peak fits", () => {
    const request = {
      prompt:
        "Align zen-complete peak with the start of the Confirmation graphic",
    } as EditorChatRequest;
    const cue = (duration: number) =>
      chatCatalogGraphicCue(
        request,
        projectAt(1),
        sound("zen-complete"),
        { duration },
        true
      )!;
    expect(cue(0.2).placement).toMatchObject({
      start: 0.830896,
      duration: 0.2,
    });
    expect(cue(0.2).reason).toContain("Near-peak");
    expect(() => cue(0.1)).toThrow(/include the requested waveform peak/);
  });

  it("does not retime a file onset, explicit range or sound without an alignment cue", () => {
    const id = "zen-complete";
    const onset = sceneCue(id, 0.2, "start");
    expect(onset.start).toBe(0.2);
    expect(onset.parameters?.syncGraphicSourceTime).toBeUndefined();
    const prompt =
      "Align the onset of zen-complete with the start of the Confirmation graphic";
    const chat = chatCatalogGraphicCue(
      { prompt } as EditorChatRequest,
      projectAt(0.2),
      sound(id),
      {
        cue: {
          requestExcerpt: prompt,
          graphicClipId: "confirmation",
          edge: "start",
          align: "start",
        },
      },
      true
    )!;
    expect(chat.placement.start).toBe(0.2);
    expect(chat.reason).toContain("Sound onset");
    const context = buildEditPlanningContext(projectAt(0), []);
    const raw = {
      type: "sound",
      start: 8.5,
      end: 9,
      parameters: { assetId: `catalog:${id}`, sourceIn: 0.1 },
    };
    expect(resolveEditPlanningReferences([raw], context, 60)).toEqual([raw]);
    expect(
      chatCatalogGraphicCue(
        { prompt: "Add zen-complete at 8.5s" } as EditorChatRequest,
        projectAt(8.5),
        sound(id),
        { start: 8.5 },
        true
      )
    ).toBeUndefined();
  });

  it("cannot reuse a measurement after replacement or for an incompatible duration", () => {
    const entry = sound("zen-complete");
    expect(catalogSoundPeaks({ ...entry, sha256: "0".repeat(64) })).toEqual({
      peakSeconds: 0.161774,
    });
    expect(
      catalogSoundPeakSeconds({ ...entry, duration: 0.1, waveform: [1, 0] })
    ).toBe(0);
    expect(
      catalogSoundPeakSeconds({ ...entry, sha256: "", waveform: [] })
    ).toBe(0);
  });
});
