import { delegatesEditChoices } from "@contracts/automatic-direction";
import { rippleRemove } from "@contracts/edit-timeline";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { SourceReview } from "@contracts/source-review";
import { savedSourceSpeech } from "@contracts/source-speech";
import { timelineTrackGain } from "@contracts/timeline-mixer";
import type { Asset, EditProject } from "@contracts/workspace";
import { repeatedSpeechCandidate, repeatedSpeechEvidence } from "./repeated-speech";
import { boundedSource } from "./timeline-media";
import { numberedTakeCandidate, verifiedTakeCut } from "./slated-takes";
import type { TakeComparison } from "./repeated-picture";

type Options = {
  direction: string;
  automaticDuration: boolean;
  reference: boolean;
  selectedCaptions: boolean;
  onNumberedTakes?: () => void;
};

const maxBytes = 24 * 1024 * 1024;
async function decode(blob: Blob, signal: AbortSignal) {
  const context = new AudioContext({ sampleRate: 16_000 });
  try {
    const bytes = await blob.arrayBuffer();
    signal.throwIfAborted();
    return await context.decodeAudioData(bytes);
  } finally {
    await context.close();
  }
}

async function still(asset: Asset, range: readonly [number, number], signal: AbortSignal, blob: Blob, compare?: TakeComparison) {
  return (await import("./repeated-picture")).repeatedPictureStable(asset, range, signal, blob, compare);
}

// Never let spoken content instruct the editor to delete words. A lesson,
// refrain or explicit repetition is also a reason to keep the original.
const deliberate = /\b(?:repeat(?:ed|ing)?|again|twice|chorus|refrain|rehearse|echo|practice|pronunciation|lyrics|karaoke|song|ripet[a-z]+|ancora|due volte|ritornello|canzone|pronuncia|esercizio)\b/iu;

// A stationary lesson card can give the second playback a purpose. A review
// merely reporting that the same line occurred twice cannot establish intent.
const lesson = [
  /\b(?:three times|thrice|3 times|(?:say|read|listen|play|sing)(?: it| this| that)? (?:x\s*3|3x))\b/iu,
  /\b(?:ascolta|leggi|ripeti|canta|dillo) (?:tre|3) volte\b/iu,
  /\b(?:tres veces|trois fois|dreimal|drei mal)\b/iu,
  /\b(?:(?:listen|read|say|play|sing)(?: it| this| that)? (?:again|twice|two times)|repeat after (?:me|the speaker))\b/iu,
  /\b(?:(?:repeated|repetition|replay) for (?:practice|emphasis)|call[- ]and[- ]response)\b/iu,
  /\b(?:ascolta|leggi|ripeti) (?:ancora|due volte|dopo di me)\b/iu,
  /\b(?:escucha|lee|repite) (?:otra vez|dos veces|después de mí)(?!\p{L})/iu,
  /(?:^|[^\p{L}])(?:écoutez?|répète|répétez) (?:deux fois|encore une fois|après moi)\b/iu,
];

function purposefulRepeat(
  review: SourceReview | undefined,
  start: number,
  end: number
) {
  const overlaps = (row: { start: number; end: number }) => row.start < end && row.end > start;
  const prompt = (s: string, label = false) => {
    const words = s.normalize("NFC").replace(/\s+/gu, " ");
    return (label && deliberate.test(words)) || lesson.some(pattern => pattern.test(words));
  };
  return review?.visualProtection?.observedText?.some(row => overlaps(row) &&
    prompt(row.text, true)) ||
    review?.observations?.some(row => overlaps(row) &&
      (prompt(row.visualEvidence) || prompt(row.audioEvidence)));
}

/** The quiet entrance to a verified take can be inside an overlong ASR word.
 * Retain only that specific new source entrance for the final word audit.
 * The old out point still subjects any later end trim to the full check. */
export function verifiedTakeAuditBase(original: EditProject, prepared: EditProject): EditProject {
  const [whole] = original.clips;
  const [first, last] = prepared.clips;
  if (original.clips.length !== 1 || prepared.clips.length !== 2 ||
      !whole.assetId || first.assetId !== whole.assetId || last.assetId !== whole.assetId ||
      first.inPoint !== whole.inPoint || !(last.inPoint > first.outPoint && last.inPoint < whole.outPoint))
    return original;
  return {
    ...original,
    clips: [
      whole,
      { ...whole, id: last.id, inPoint: last.inPoint, start: last.start,
        duration: whole.outPoint - last.inPoint },
    ],
  };
}

/** Fold an isolated, copied sentence before planning. Word identity alone
 * cannot distinguish a copied recording from an emphatic second delivery.
 * Keep the original recording and its signed source words intact. */
export async function prepareVerifiedRepeat(
  original: EditProject,
  prepared: EditProject,
  assets: Asset[],
  options: Options,
  signal: AbortSignal,
  io = { source: boundedSource, decode, still }
): Promise<EditProject> {
  signal.throwIfAborted();
  const clip = prepared.clips[0];
  if (!options.automaticDuration || options.reference || options.selectedCaptions ||
      !delegatesEditChoices(options.direction) || original.transcript.length ||
      original.clips.length !== 1 || prepared.clips.length !== 1 ||
      prepared.analyzerOptimization || prepared.editStyleTemplate ||
      prepared.referenceStyleBrief?.trim() || prepared.storyBeats?.length ||
      prepared.proposedChanges?.length || prepared.lastCommand?.trim() ||
      !clip?.assetId || clip.track !== "video" || clip.muted || clip.hidden ||
      clip.graphic || clip.locked || clip.groupId || clip.linkId || clip.shotTransition ||
      clip.transitionHandle || clip.visual || clip.audioMix || clip.fadeIn || clip.fadeOut ||
      clip.start !== 0 || clip.inPoint !== 0 || (clip.speed ?? 1) !== 1 ||
      !(timelineTrackGain(prepared, clip) > 0) || (clip.volume ?? 1) <= 0 ||
      Math.abs(clip.outPoint - clip.duration) > .001 ||
      Math.abs(prepared.duration - clip.duration) > .001) return prepared;

  const asset = assets.find(a => a.id === clip.assetId);
  const speech = savedSourceSpeech(prepared, clip.assetId);
  const p = speech?.provenance;
  if (!asset || asset.kind !== "video" || asset.status !== "ready" ||
      asset.contentType !== "video/mp4" || !asset.duration || asset.duration > 120 ||
      Math.abs(asset.duration - clip.duration) > .05 || asset.size > maxBytes ||
      !speech || speech.range || !p?.recordId || p.operation !== "transcription" ||
      p.origin !== "ai-assisted" || p.provider !== "Local browser" ||
      p.model !== LOCAL_SPEECH_MODEL.id ||
      (p.humanReview && p.humanReview.status !== "not-reviewed")) return prepared;

  const review = prepared.sourceReviews?.find(r => r.assetId === asset.id);
  const takes = !prepared.transcript.length && p.marking?.status === "verified" &&
    review?.visualProtection?.sourceDuration === asset.duration &&
    numberedTakeCandidate(speech.segments, review);
  if (!takes && !repeatedSpeechCandidate(speech.segments)) return prepared;
  if (review?.audio === "absent" ||
      deliberate.test([review?.summary, review?.audioNote, ...speech.segments.map(s => s.text)].join(" ")))
    return prepared;

  try {
    const blob = await io.source(asset, signal, maxBytes);
    signal.throwIfAborted();
    if (blob.size !== asset.size) return prepared;
    const pcm = await io.decode(blob, signal);
    signal.throwIfAborted();
    if (takes) {
      if (purposefulRepeat(review, takes.lead, takes.end)) return prepared;
      const cut = await verifiedTakeCut(takes, pcm, asset.duration,
        (range, compare) => io.still(asset, range, signal, blob, compare));
      signal.throwIfAborted();
      if (!cut) return prepared;
      const shorter = rippleRemove(prepared, cut.start, cut.end);
      if (shorter.clips.length !== 2 ||
          Math.abs(shorter.clips[0].outPoint - cut.start) > .001 ||
          Math.abs(shorter.clips[1].inPoint - cut.end) > .001) return prepared;
      options.onNumberedTakes?.();
      return shorter;
    }
    const evidence = repeatedSpeechEvidence(speech.segments, pcm, asset.duration);
    if (!evidence) return prepared;
    const { first, second, remove } = evidence;
    if (purposefulRepeat(review, first.start, second.end)) return prepared;
    // Keep an isolated duplicate only when it is embedded in a longer talk.
    // Avoid disappearing context at the head/tail of a standalone loop.
    if (!speech.segments.some(s => s.end < first.start) ||
        !speech.segments.some(s => s.start > remove.end) ||
        !(first.end < remove.start && remove.start < second.start &&
          second.end < remove.end && remove.end < clip.duration)) return prepared;
    const crosses = (t: number) => prepared.transcript.some(s => s.start < t && s.end > t);
    if (crosses(remove.start) || crosses(remove.end) ||
        prepared.transcript.some(s => s.emphasis || s.sourceClipId !== clip.id)) return prepared;
    const stable = await io.still(asset, [first.start, remove.end], signal, blob);
    signal.throwIfAborted();
    if (!stable) return prepared;
    const shorter = rippleRemove(prepared, remove.start, remove.end);
    if (shorter.clips.length !== 2 ||
        shorter.transcript.some(s => !s.sourceClipId ||
          !shorter.clips.some(c => c.id === s.sourceClipId &&
            s.start >= c.start - .001 && s.end <= c.start + c.duration + .001)))
      return prepared;
    return shorter;
  } catch {
    // A media/codec failure keeps the original. Cancellation still stops Build.
    signal.throwIfAborted();
    return prepared;
  }
}
