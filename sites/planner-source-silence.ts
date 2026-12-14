import { isMeasuredSourceSilence } from "../contracts/analyzer-speech";
import type { SourceEvidence } from "../contracts/edit-decision-evidence";
import { LOCAL_SILENCE_CHECK, LOCAL_SPEECH_MODEL } from "../contracts/local-speech-model";
import { effectiveTimelineClips, timelineTrackGain } from "../contracts/timeline-mixer";
import type { Asset, EditProject } from "../contracts/workspace";

type Receipt = { id: string; metadata_json: string };
type Placement = {
  clipIndex: number;
  start: number;
  end: number;
  sourceStart: number;
  sourceEnd: number;
};

/** The owner-scoped registration confirms what the client reported. It does
 * not certify the waveform or grant access to media. Never forward the row. */
function registeredSource(receipt: Receipt) {
  try {
    const data = JSON.parse(receipt.metadata_json);
    if (
      data?.method === LOCAL_SILENCE_CHECK &&
      data.execution === "client-reported-local" &&
      typeof data.sourceAssetId === "string" &&
      (!("segments" in data) || (Array.isArray(data.segments) && !data.segments.length))
    ) return data.sourceAssetId as string;
  } catch {
    // Older or malformed evidence is unknown.
  }
}

/** Called only for a delegated, whole-timeline Build after the normal media
 * packet has been checked. Use the actual packet and owner/brand workspace,
 * never an asset list, clip name or silence flag supplied by the request. */
export async function plannerSourceSilence(
  project: EditProject,
  assets: readonly Asset[],
  packet: readonly SourceEvidence[],
  readReceipts: (ids: string[]) => Promise<Receipt[]>
) {
  if (
    !Array.isArray(project.sourceSpeech) || !project.sourceSpeech.length ||
    project.transcript.length || project.editStyleTemplate || project.referenceStyleBrief ||
    project.analyzerOptimization || !Number.isFinite(project.duration) || project.duration <= 0
  ) return;
  const candidates = new Map<string, { assetId: string; placements: Placement[] }>();
  const clips = effectiveTimelineClips(project);
  for (const media of packet) {
    if (media.input !== "original" &&
        !(media.input === "stills" && media.times?.length)) continue;
    const asset = assets.find(a => a.id === media.assetId);
    if (!asset || asset.kind !== "video" || asset.status !== "ready" ||
        !asset.contentType?.startsWith("video/") || !Number.isSafeInteger(asset.size) || asset.size <= 0 ||
        !asset.duration || asset.duration > LOCAL_SPEECH_MODEL.maxSeconds) continue;
    const proofs = project.sourceSpeech.filter(s => s?.assetId === asset.id);
    const speech = proofs[0];
    if (
      proofs.length !== 1 || speech.localRecognition ||
      !isMeasuredSourceSilence(speech, asset.id, asset.duration) ||
      project.sourceReviews?.some(r => r.assetId === asset.id && r.audio !== "absent")
    ) continue;
    const id = speech.provenance!.recordId;
    if (id.length > 128) continue;
    const placements: Placement[] = [];
    for (const [clipIndex, clip] of clips.entries()) {
      if (
        clip.assetId !== asset.id || clip.locked || clip.hidden || clip.muted ||
        clip.transitionHandle || clip.graphic || !["video","overlay"].includes(clip.track) ||
        timelineTrackGain(project, clip) <= 0 || !((clip.volume ?? 1) > 0)
      ) continue;
      const speed = clip.speed ?? 1;
      const end = clip.start + clip.duration;
      const sourceEnd = clip.inPoint + clip.duration * speed;
      if (
        ![clip.start, clip.duration, clip.inPoint, clip.outPoint, speed, end, sourceEnd].every(Number.isFinite) ||
        speed <= 0 || clip.start < 0 || clip.duration <= 0 || end > project.duration + 1e-6 ||
        clip.inPoint < 0 || sourceEnd > clip.outPoint + 1e-6 || clip.outPoint > asset.duration + 1e-6 ||
        (media.input === "stills" && !media.times?.some(t =>
          Number.isFinite(t) && t >= clip.inPoint && t < sourceEnd))
      ) continue;
      placements.push({clipIndex, start: clip.start, end, sourceStart: clip.inPoint, sourceEnd});
    }
    if (placements.length) candidates.set(id,{assetId:asset.id,placements});
  }
  if (!candidates.size) return;
  const placements: Placement[] = [];
  for (const row of await readReceipts([...candidates.keys()])) {
    const candidate = candidates.get(row.id);
    if (candidate && registeredSource(row) === candidate.assetId)
      placements.push(...candidate.placements);
  }
  if (!placements.length) return;
  const sole = clips.length === 1 && clips[0].track === "video" &&
    clips[0].start === 0 && clips[0].duration === project.duration &&
    !project.trackSettings?.length && !clips[0].audioMix && (clips[0].volume ?? 1) === 1;
  return {
    basis: "client-reported-all-decoded-channels-zero" as const,
    scope: sole ? "solo-score-option" as const : "listed-placements-only" as const,
    placements,
  };
}

export const SOURCE_SILENCE_DIRECTION = [
  "project.sourceSilence reports a separate browser measurement of digital silence on all decoded channels of each listed source. clipIndex is zero-based in project.clips. This is client evidence, not provider listening or an inference from frames or missing speech.",
  "Limit it to those placements. Never infer silence of another clip or the final mix, remove time, override the brief, change a lock or infer permission from this measurement.",
  "Only for solo-score-option, compare keeping intentional silence with a single fitting music track from freeSounds that covers the complete edit. Favor the stronger choice for this footage. No sound is required.",
].join(" ");
