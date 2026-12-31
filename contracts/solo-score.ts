import type { Asset, EditOperation, EditProject } from "./workspace";
import { delegatesEditChoices } from "./automatic-direction";
import { isMeasuredSourceSilence } from "./analyzer-speech";
import { editorAudioCatalog } from "./editor-audio-catalog";
import type { CatalogSoundPlanningObservation } from "./catalog-evidence";
import { isPrimaryFootage } from "./timeline-layers";

// The loudest opening (integrated LUFS at 5, 10, 15, 20 and 30 s, EBU R128).
// Bind to the exact shipped audio. Replacing a file disables that adjustment.
const openingLevels = new Map<string, number>([
  ["335ecc8bbbc5bc0a95ba505500ff7bd66d025be190ff4e2fb0cf974b7ffe1d7f", -19.2], // chill-lofi
  ["5ce9df7becca8d7707a407090ea3124f2c7a6de4cb85b4ecd57124bcb19e9000", -12.8], // enchanted-tiki-86
  ["c5217fa77b612d3d627a5400e28133df7a90aed4a479faf3d4240e02e4908219", -25.9], // lofi-hip-hop
  ["9662c96676cf1c392644264f2ec12929b94c320b92eaec7a25e2be61d76367da", -14.3], // midnight-cruiser
  ["efbd5f34c988e69e516d2af0769c795134f710cae8f035a80ddb565e505e6690", -13.4], // subtle-bass
]);

// Directly auditioned stereo masters. FFmpeg ebur128=peak=true:metadata=1,
// max 3 s LUFS and true peak (dBTP) over each complete integer-second prefix.
// Equal gain ceilings are grouped, retaining the loudest measurements.
// Never extrapolate beyond the last measured opening or from the mono preview.
const ambience = new Map<string, {
  sample: string;
  limits: [throughSecond: number, loudest: number, peak: number][];
}>([
  ["9b975fb2b39d432b4ce0af95cc57a8ac97347bb24b4d2f4896c74c77d5c48746", {
    sample: "53ea77521446d38358f0745a6eccfcb2e2bcb3f236d685684dfc3c914a35d0fb",
    limits: [[23, -24.6, -8.5]],
  }],
  ["f03f08e31d9b0d2e16d6d0dd3753df85bd4c0dd46b9a57462c92dc021cf90ad7", {
    sample: "9930062680ad24ab523b20c6728dab9e0a0d5132529f41d3330851f2befeb25e",
    limits: [[11, -27.9, -14.5], [13, -24.4, -12], [14, -22.6, -7.7],
      [16, -21.2, -7.7], [17, -17.2, -3], [29, -16.8, -3]],
  }],
  ["7955f1a1e654d8a9a50e687096eaca71343950b67f1bc33e7e6d7566d0f99ab2", {
    sample: "1841ca7bc914c13a55dad3b1c70fc23df7dcbb117ec1416bb0b94a70447a60db",
    limits: [[18, -32.5, -24.3]],
  }],
  ["d562ed9871c856faf6d4baf2f3c768621fe813a79c2996cab64d1fdb90e3bafa", {
    sample: "5b5494c830573c71a7a7c98b41aaac9328dc7d65900f89187bbe9b06b841596c",
    limits: [[14, -29.1, -18]],
  }],
]);

type Heard = Readonly<Record<string, CatalogSoundPlanningObservation>>;

function ambienceLevel(sound: Asset | undefined, heard: Heard, end: number) {
  const item = sound?.catalog;
  if (!item || item.kind !== "audio" || sound?.status !== "ready" ||
      sound.kind !== "audio" || sound.id !== "shared:" + item.id ||
      sound.duration !== item.duration || !(item.duration >= end)) return;
  const review = heard[item.id], opening = ambience.get(item.media.sha256);
  if (!opening || review?.role !== "ambience" || review.containsSpeech !== false ||
      review.intensity !== "subtle" || !(review.confidence >= 0.6) ||
      review.mediaSha256 !== item.media.sha256 || review.sampleSha256 !== opening.sample ||
      review.coverage !== "complete-audio" || review.sourceRanges.length !== 1 ||
      review.sourceRanges[0].start !== 0 || !(review.sourceRanges[0].end >= end)) return;
  const limit = opening.limits.find(([through]) => end <= through);
  if (!limit) return;
  // An ambience bed stays quieter than foreground music. Preserve both the
  // mastered level ceiling and headroom for a short isolated call.
  const [, loudest, peak] = limit;
  return Math.floor(1000 * Math.min(0.9, 10 ** ((-28 - loudest) / 20), 10 ** ((-12 - peak) / 20))) / 1000;
}

/** The quiet speech-bed default is inappropriate for a lone soundtrack.
 * Only adjust a full-length catalog score over measured silence.
 * Do not change deliberate quiet directions, audio already mixed by the
 * editor, offset samples, effects, templates or unmeasured sources. */
export function balanceSoloScore(
  project: EditProject,
  assets: Asset[],
  changes: EditOperation[],
  brief: string,
  // The server supplies this only after checking the owner's registration,
  // live placements and actual planning packet through plannerSourceSilence.
  registeredAmbience?: Heard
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
    !isMeasuredSourceSilence(evidence[0], asset.id, asset.duration) ||
    // A conflicting review or recognition record makes a solo mix uncertain.
    evidence[0].localRecognition ||
    project.sourceReviews?.some(r => r.assetId === asset.id && r.audio !== "absent")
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
  if (registeredAmbience && p.assetId?.startsWith("shared:")) {
    if (project.transcript?.length || project.analyzerOptimization || project.proposedChanges?.length ||
        evidence[0].provenance?.marking?.status !== "verified" ||
        !isPrimaryFootage(clip) || clip.linkId || (clip.speed ?? 1) !== 1 ||
        op.end !== project.duration || op.targetClipIds.length !== 1 || op.targetClipIds[0] !== clip.id ||
        changes.some(c => c.status !== "proposed" || c.provenance || c.reviewedAt ||
          c.parameters?.styleSource || (c !== op && c.type !== "style")) ||
        Object.keys(p).some(key => !["assetId", "sourceIn", "volume", "fadeIn", "fadeOut"].includes(key)) ||
        !((p.fadeIn ?? 0) > 0 && (p.fadeOut ?? 0) > 0)) return;
    const volume = ambienceLevel(assets.find(a => a.id === p.assetId), registeredAmbience, op.end);
    if (volume === undefined || volume <= p.volume) return;
    return changes.map(item => item !== op ? item : {
      ...op,
      parameters: { ...p, volume },
      reason: "The original is digitally silent. The ambient track carries the scene at a level chosen for this excerpt, keeping the planned fades.",
    });
  }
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
