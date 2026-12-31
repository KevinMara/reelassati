import { describe, expect, it } from "vitest";
import { balanceSoloScore } from "./solo-score";
import { LOCAL_SILENCE_CHECK } from "./local-speech-model";
import type { Asset, EditProject, EditOperation } from "./workspace";
import type { CatalogSoundPlanningObservation } from "./catalog-evidence";

const original = {
  id: "video",
  kind: "video",
  status: "ready",
  duration: 15.935,
} as Asset;
const project = {
  duration: 15.935,
  clips: [
    {
      track: "video",
      assetId: "video",
      start: 0,
      duration: 15.935,
      inPoint: 0,
      outPoint: 15.935,
    },
  ],
  sourceSpeech: [
    {
      assetId: "video",
      segments: [],
      provenance: {
        model: LOCAL_SILENCE_CHECK,
        origin: "standard-edit",
        recordId: "silence",
        operation: "transcription",
        provider: "Local browser",
      },
    },
  ],
} as unknown as EditProject;
const proposed = {
  id: "music",
  type: "sound",
  start: 0,
  end: 15.935,
  parameters: {
    assetId: "catalog:chill-lofi",
    volume: 0.15,
    fadeIn: 0.25,
    fadeOut: 0.75,
  },
} as EditOperation;
const score = (p = project, op = proposed, request = "") =>
  balanceSoloScore(p, [original], [op], request)?.[0];

describe("measured ambience as the only sound", () => {
  const digest = "f03f08e31d9b0d2e16d6d0dd3753df85bd4c0dd46b9a57462c92dc021cf90ad7";
  const id = "stock-" + digest.slice(0, 24);
  const prepare = (duration = 9) => {
    const source = { ...original, duration };
    const p = structuredClone(project);
    p.duration = duration;
    Object.assign(p.clips[0], { id: "shot", duration, outPoint: duration });
    Object.assign(p.sourceSpeech![0].provenance!, { marking: { status: "verified" } });
    const bed = {
      id: "shared:" + id, kind: "audio", status: "ready", duration: 29.843938,
      catalog: { id, kind: "audio", duration: 29.843938, media: { sha256: digest } },
    } as Asset;
    const op: EditOperation = {
      ...proposed, status: "proposed", end: duration, targetClipIds: ["shot"],
      parameters: { ...proposed.parameters, assetId: bed.id, sourceIn: 0 },
    };
    const heard = {
      role: "ambience", containsSpeech: false, intensity: "subtle", confidence: .9,
      mediaSha256: digest, coverage: "complete-audio", sourceRanges: [{ start: 0, end: 29.844 }],
      sampleSha256: "9930062680ad24ab523b20c6728dab9e0a0d5132529f41d3330851f2befeb25e",
    } as CatalogSoundPlanningObservation;
    const assets = [source, bed];
    return { p, op, heard, assets, run: (request = "", ops = [op]) =>
      balanceSoloScore(p, assets, ops, request, { [id]: heard }) };
  };
  it.each([[5, .9], [10.5, .9], [11.01, .66], [14, .537], [16, .457], [17, .288], [19, .275]])(
    "uses the measured opening ceiling through %s seconds", (duration, volume) => {
      const { run, op } = prepare(duration);
      const result = run("Fai tu!")![0];
      expect(result).toEqual({ ...op, reason: expect.any(String), parameters: { ...op.parameters, volume } });
      expect(op.parameters?.volume).toBe(.15);
    }
  );
  it("requires the verified server path and a full reviewed master, not the name or model reason", () => {
    const { p, op, assets } = prepare();
    expect(balanceSoloScore(p, assets, [op], "")).toBeUndefined();
    expect(balanceSoloScore(p, assets, [op], "", {})).toBeUndefined();
    expect(prepare(29.1).run()).toBeUndefined();
    for (const change of [
      { role: "effect" }, { role: "music" }, { role: "speech" }, { containsSpeech: true },
      { intensity: "strong" }, { confidence: .59 }, { coverage: "sampled-audio" },
      { sourceRanges: [{ start: 0, end: 8 }] }, { sampleSha256: "different" },
      { mediaSha256: "different" },
    ]) {
      const input = prepare();
      Object.assign(input.heard, change);
      expect(input.run()).toBeUndefined();
    }
    const changed = prepare();
    changed.assets[1].catalog!.media.sha256 = changed.heard.mediaSha256 = "a".repeat(64);
    expect(changed.run()).toBeUndefined();
  });
  it("retains explicit levels, approvals, offsets, existing music and dialogue", () => {
    const { run, op } = prepare();
    expect(run("quiet birds")).toBeUndefined();
    expect(run("", [op, { ...op, id: "other" }])).toBeUndefined();
    expect(run("", [{ ...op, status: "accepted" }])).toBeUndefined();
    expect(run("", [{ ...op, reviewedAt: "saved" }])).toBeUndefined();
    for (const controls of [
      { volume: 0 }, { volume: .01 }, { volume: .42 }, { fadeOut: 0 },
      { sourceIn: 2 }, { speed: 1.2 }, { syncGraphicLabel: "paired" },
    ]) expect(run("", [{ ...op, parameters: { ...op.parameters, ...controls } }])).toBeUndefined();
    for (const state of [
      { transcript: [{ text: "voice" }] }, { sourceSpeech: [] }, { editStyleTemplate: {} },
      { sourceReviews: [{ assetId: "video", audio: "unknown" }] },
      { proposedChanges: [op] }, { referenceStyleBrief: "reference" },
    ]) {
      const input = prepare();
      Object.assign(input.p, state);
      expect(input.run()).toBeUndefined();
    }
  });
});

describe("music as the sole audio", () => {
  const review = (audio: "absent" | "present" | "unknown", assetId = "video") => ({
    assetId, audio, audioNote: "", captions: "unknown" as const, captionNote: "",
    reviewedAt: "", summary: "", moments: [],
  });
  it.each(["present", "unknown"] as const)(
    "leaves music alone when a same-source review reports audio %s",
    audio => {
      const mixed = { ...project, sourceReviews: [review("absent"), review(audio)] };
      expect(score(mixed, proposed, "")).toBeUndefined();
      expect(score(mixed, proposed, "Fai tu!")).toBeUndefined();
      expect(proposed.parameters?.volume).toBe(0.15);
    }
  );
  it("uses only a whole-source silence check without a recognition conflict", () => {
    const silent = project.sourceSpeech![0];
    const excerpt = { ...silent, range: { start: 5, end: 9 } };
    expect(score({ ...project, sourceSpeech: [excerpt] })).toBeUndefined();
    expect(score({ ...project, sourceSpeech: [silent, excerpt] })).toBeUndefined();
    expect(score({ ...project, sourceSpeech: [
      { ...silent, localRecognition: { language: "it", revision: "saved" } },
    ] })).toBeUndefined();
  });
  it("keeps a clean silent shot eligible and ignores evidence for a different source", () => {
    const silent = project.sourceSpeech![0];
    const clean = {
      ...project, sourceReviews: [review("present", "other"), review("absent")],
      sourceSpeech: [silent, { ...silent, assetId: "other", range: { start: 5, end: 9 } }],
    };
    expect(score(clean, proposed, "")?.parameters?.volume).toBe(0.646);
    expect(score(clean, proposed, "Fai tu!")?.parameters?.volume).toBe(0.646);
    expect(score(clean, proposed, "Keep the original audio")).toBeUndefined();
    expect(balanceSoloScore(clean, [original], [], "")).toBeUndefined();
    expect(score({ ...clean, sourceSpeech: [] })).toBeUndefined();
  });
  it("balances one score over a silent shot with approved muted stock and leaves uncertain inserts alone",()=>{
    const grain={id:"shared:grain",kind:"video",catalog:{id:"grain",kind:"video"},status:"ready"} as Asset;
    const broll={type:"broll",parameters:{assetId:grain.id}} as EditOperation;
    const edit=[broll,proposed];
    const out=balanceSoloScore(project,[original,grain],edit,"");
    expect(out?.[0]).toBe(broll);
    expect(out?.[1].parameters?.volume).toBeGreaterThan(.25);
    expect(balanceSoloScore(project,[original],edit,"")).toBeUndefined();
    expect(balanceSoloScore(project,[original,{...grain,catalog:undefined}],edit,"")).toBeUndefined();
    expect(balanceSoloScore(project,[original,grain],edit,"Keep music quiet")).toBeUndefined();
  });
  it.each([
    "chill-lofi",
    "lofi-hip-hop",
    "subtle-bass",
    "enchanted-tiki-86",
    "midnight-cruiser",
  ])("uses a measured %s opening only after silence registration", name => {
    const track = {
      ...proposed,
      parameters: { ...proposed.parameters, assetId: "catalog:" + name },
    };
    const newOp = score(project, track, "Fai tu!");
    expect(newOp?.parameters?.volume).toBeGreaterThan(0.25);
    expect(newOp?.parameters?.volume).toBeLessThanOrEqual(0.9);
    expect(newOp).toMatchObject({
      id: "music",
      start: 0,
      end: 15.935,
      parameters: { assetId: "catalog:" + name, fadeIn: 0.25, fadeOut: 0.75 },
    });
    expect(track.parameters.volume).toBe(0.15);
  });
  it("keeps existing mixes, restricted requests, saved styles and ambiguous source evidence", () => {
    expect(score(project, proposed, "Keep it quiet")).toBeUndefined();
    expect(
      score({ ...project, referenceStyleBrief: "Warm and quiet" })
    ).toBeUndefined();
    expect(score({ ...project, sourceSpeech: [] })).toBeUndefined();
    expect(
      score({ ...project, sourceSpeech: [{ assetId: "video", segments: [] }] })
    ).toBeUndefined();
    expect(
      score({ ...project, clips: [...project.clips, ...project.clips] })
    ).toBeUndefined();
    expect(
      balanceSoloScore(project, [original], [proposed, proposed], "")
    ).toBeUndefined();
    expect(
      balanceSoloScore(
        project,
        [original],
        [proposed, { ...proposed, type: "audio" }],
        ""
      )
    ).toBeUndefined();
    expect(
      score({
        ...project,
        clips: project.clips.map(c => ({ ...c, muted: true })),
      })
    ).toBeUndefined();
  });
  it("never raises a mute, a cue, an offset, an unmeasured score or a manually adjusted music level", () => {
    for (const patch of [
      { volume: 0 },
      { volume: 0.01 },
      { volume: 0.42 },
      { sourceIn: 18 },
      { syncGraphicLabel: "Flash" },
      { assetId: "catalog:click" },
      { assetId: "shared:music" },
    ]) {
      expect(
        score(project, {
          ...proposed,
          parameters: { ...proposed.parameters, ...patch },
        })
      ).toBeUndefined();
    }
    expect(score(project, { ...proposed, end: 9 })).toBeUndefined();
  });
});
