import {
  MAX_CHAT_SPEECH_BOUNDARIES,
  measureSpeechCutBoundaries,
  type SpeechCutBoundary,
} from "@contracts/speech-cut-boundaries";
import type { Asset, EditProject } from "@contracts/workspace";
import { timelineWaveform } from "./timeline-media";

export async function editorSpeechCutBoundaries(
  project: EditProject,
  assets: Asset[],
  selectedClipIds: string[],
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const selected = new Set(selectedClipIds);
  const relevant = new Set(
    project.clips
      .filter(
        clip =>
          (!selected.size || selected.has(clip.id)) &&
          clip.assetId &&
          !clip.muted &&
          clip.volume !== 0
      )
      .map(clip => clip.assetId)
  );
  const hints: SpeechCutBoundary[] = [];
  for (const speech of project.sourceSpeech ?? []) {
    const asset = assets.find(item => item.id === speech.assetId);
    if (!asset || !relevant.has(asset.id)) continue;
    const words = speech.segments.flatMap(segment => segment.words ?? []);
    if (!words.length) continue;
    try {
      const waveform = await timelineWaveform(asset, signal);
      signal.throwIfAborted();
      hints.push(
        ...measureSpeechCutBoundaries(asset.id, words, waveform).slice(
          0,
          MAX_CHAT_SPEECH_BOUNDARIES - hints.length
        )
      );
    } catch {
      signal.throwIfAborted(); // An unavailable waveform leaves the ASR estimates available.
    }
    if (hints.length === MAX_CHAT_SPEECH_BOUNDARIES) break;
  }
  return hints;
}
