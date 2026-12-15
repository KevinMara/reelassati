import type { Asset, EditProject } from "@contracts/workspace";
import { answerWindow, type AnswerHold } from "@contracts/answer-hold";
import { type TimelineWaveform, timelineWaveform } from "./timeline-media";

async function checkFrames(
  asset: Asset,
  window: readonly [number, number],
  signal: AbortSignal
) {
  return (await import("./repeated-picture")).repeatedPictureStable(
    asset,
    window,
    signal
  );
}

// An ASR gap may contain a reaction, a breath or an important visual action.
// Inspect the frames across both handles and the preceding reading time.
export async function measureAnswerHold(
  project: EditProject,
  assets: Asset[],
  signal: AbortSignal,
  cached: (a: Asset) => TimelineWaveform | undefined,
  inspect = checkFrames
): Promise<AnswerHold[]> {
  signal.throwIfAborted();
  try {
    const h = answerWindow(project);
    if (!h) return [];
    const a = assets.find(item => item.id === h.assetId);
    if (
      !a ||
      a.kind !== "video" ||
      a.contentType !== "video/mp4" ||
      a.status !== "ready" ||
      !a.duration ||
      a.duration > 120 ||
      !a.size ||
      a.size > 16 * 1024 * 1024 ||
      project.clips.some(c => c.outPoint > a.duration! + 0.001)
    )
      return [];
    const wave = cached(a) ?? (await timelineWaveform(a, signal));
    signal.throwIfAborted();
    const step = wave.duration / wave.peaks.length;
    if (!(
      step > 0 &&
      step <= 0.035 &&
      Math.abs(wave.duration - a.duration) <= 0.05
    ))
      return [];
    const level = (s: number, e: number) => {
      const first = Math.floor(s / step),
        last = Math.ceil(e / step);
      if (first < 0 || last > wave.peaks.length || last <= first) return NaN;
      let max = 0;
      for (let i = first; i < last; i++) {
        const p = wave.peaks[i];
        if (!(p >= 0 && p <= 1)) return NaN;
        max = Math.max(max, p);
      }
      return max;
    };
    if (!(
      level(h.start - 0.25, h.end + 0.25) <= 0.0015 &&
      level(h.questionEnd - 0.4, h.questionEnd + 0.18) >= 0.024 &&
      level(h.replyStart - 0.12, h.replyStart + 0.42) >= 0.024
    ))
      return [];
    const ok = await inspect(a, [h.questionEnd - 1.25, h.end + 0.25], signal);
    signal.throwIfAborted();
    return ok ? [h] : [];
  } catch {
    signal.throwIfAborted();
    return [];
  }
}
