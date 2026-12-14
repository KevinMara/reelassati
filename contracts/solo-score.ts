import type { Asset, EditOperation, EditProject } from "./workspace";
import { delegatesEditChoices } from "./automatic-direction";
import { isMeasuredSourceSilence } from "./analyzer-speech";
import { editorAudioCatalog } from "./editor-audio-catalog";

// The loudest opening (integrated LUFS at 5, 10, 15, 20 and 30 s, EBU R128).
// Bind to the exact shipped audio. Replacing a file disables that adjustment.
const openingLevels = new Map<string, number>([
  ["335ecc8bbbc5bc0a95ba505500ff7bd66d025be190ff4e2fb0cf974b7ffe1d7f", -19.2], // chill-lofi
  ["5ce9df7becca8d7707a407090ea3124f2c7a6de4cb85b4ecd57124bcb19e9000", -12.8], // enchanted-tiki-86
  ["c5217fa77b612d3d627a5400e28133df7a90aed4a479faf3d4240e02e4908219", -25.9], // lofi-hip-hop
  ["9662c96676cf1c392644264f2ec12929b94c320b92eaec7a25e2be61d76367da", -14.3], // midnight-cruiser
  ["efbd5f34c988e69e516d2af0769c795134f710cae8f035a80ddb565e505e6690", -13.4], // subtle-bass
]);

/** The quiet speech-bed default is inappropriate for a lone soundtrack.
 * Only adjust a full-length catalog music proposal over measured silence.
 * Do not change deliberate quiet directions, audio already mixed by the
 * editor, offset samples, effects, templates or unmeasured sources. */
export function balanceSoloScore(
  project: EditProject,
  assets: Asset[],
  changes: EditOperation[],
  brief: string
): EditOperation[] | undefined {
  if (
    !delegatesEditChoices(brief) ||
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    project.trackSettings?.length ||
    project.duration < 5 ||
    project.duration > 30 ||
    project.clips.length !== 1 ||
    changes.some(c => {
      if (c.type !== "broll") return !["style", "graphic", "sound", "caption"].includes(c.type);
      // edit-timeline inserts catalog B-roll muted. A missing, generated or
      // unrelated source cannot establish that the music is still alone.
      const p=c.parameters;
      if(!p?.assetId || p.prompt || p.styleSource || !p.assetId.startsWith("shared:")) return true;
      const layer=assets.find(a=>a.id===p.assetId);
      return !layer || layer.status!=="ready" ||
        !["video","image"].includes(layer.kind) || layer.kind!==layer.catalog?.kind ||
        "shared:"+layer.catalog.id!==layer.id;
    })
  )
    return;
  const clip = project.clips[0];
  const asset = assets.find(a => a.id === clip.assetId);
  if (
    !asset ||
    asset.kind !== "video" ||
    asset.status !== "ready" ||
    !asset.duration ||
    clip.track !== "video" ||
    clip.muted ||
    clip.hidden ||
    clip.locked ||
    clip.start !== 0 ||
    clip.duration !== project.duration ||
    clip.outPoint > asset.duration ||
    (clip.volume ?? 1) !== 1 ||
    clip.audioMix
  )
    return;
  const evidence = project.sourceSpeech?.filter(s => s.assetId === asset.id);
  if (
    evidence?.length !== 1 ||
    !isMeasuredSourceSilence(evidence[0], asset.id, asset.duration)
  )
    return;

  const sounds = changes.filter(c => c.type === "sound");
  const op = sounds[0];
  const p = op?.parameters;
  if (
    sounds.length !== 1 ||
    !p ||
    op.start !== 0 ||
    Math.abs(op.end - project.duration) > 0.001 ||
    p.sourceIn ||
    p.styleSource ||
    p.syncGraphicLabel ||
    p.speed ||
    typeof p.volume !== "number" ||
    !(p.volume >= 0.08 && p.volume <= 0.25)
  )
    return;
  const entry = editorAudioCatalog.find(
    e => "catalog:" + e.id === p.assetId && e.type === "music"
  );
  if (!entry || entry.duration < op.end) return;
  const lufs = openingLevels.get(entry.sha256);
  if (lufs === undefined) return;
  // Target a conservative -23 LUFS on the loudest measured opening, leaving
  // headroom and never amplifying a source past its own mastered level.
  const volume = Number(Math.min(0.9, 10 ** ((-23 - lufs) / 20)).toFixed(3));
  if (volume <= p.volume) return;
  return changes.map(item =>
    item !== op
      ? item
      : {
          ...op,
          parameters: { ...p, volume },
          reason:
            "The source is digitally silent. The only music track carries the scene, with headroom for its peaks.",
        }
  );
}
