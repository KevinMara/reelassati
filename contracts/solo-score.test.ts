import { describe, expect, it } from "vitest";
import { balanceSoloScore } from "./solo-score";
import { LOCAL_SILENCE_CHECK } from "./local-speech-model";
import type { Asset, EditProject, EditOperation } from "./workspace";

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
} as EditProject;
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
describe("music as the sole audio", () => {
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
