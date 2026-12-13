import type { Asset, EditProject } from "@contracts/workspace";
import { continuesSpeechClip, type TranscriptCutPlan } from "./transcript-cuts";
import { boundedSource, TIMELINE_MEDIA_LIMITS } from "./timeline-media";

/** Audition only the selected source. Never play material outside this clip,
 * fill a gap with discarded words, or pretend to preview a multi-track mix. */
export function speechCutPreview(
  project: EditProject,
  assets: Asset[],
  plan: TranscriptCutPlan
) {
  const id = plan.words[0]?.sourceClipId;
  if (
    plan.intervals.length !== 1 ||
    plan.words.some(w => w.sourceClipId !== id)
  )
    return;
  const clip = project.clips.find(c => c.id === id);
  const asset = assets.find(a => a.id === clip?.assetId);
  if (
    !clip ||
    !asset ||
    !(asset.size > 0 && asset.size <= TIMELINE_MEDIA_LIMITS.audioBytes) ||
    !(asset.duration && asset.duration <= TIMELINE_MEDIA_LIMITS.audioSeconds)
  )
    return;
  const speed = clip.speed ?? 1;
  const interval = plan.intervals[0];
  // Only extend the audition through the exact contiguous source pieces the
  // cut plan measured. Never seek into a discarded interval or later take.
  let last = clip;
  const ending = plan.words.find(w => w.end === interval.end);
  for (const id of ending?.continuationClipIds ?? []) {
    const piece = project.clips.find(c => c.id === id);
    if (!piece || !continuesSpeechClip(last, piece)) return;
    last = piece;
  }
  const left = clip.inPoint + (interval.start - clip.start) * speed;
  const right = clip.inPoint + (interval.end - clip.start) * speed;
  const from = Math.max(clip.inPoint, left - speed);
  const to = Math.min(last.outPoint, right + speed);
  if (!(left > from && right > left && to > right)) return;
  return { asset, speed, from, left, right, to };
}

type Join = NonNullable<ReturnType<typeof speechCutPreview>>;

/** One joined buffer avoids a timer-based seek playing part of the cut word. */
export function joinSamples(samples: Float32Array, rate: number, join: Join) {
  const [from, left, right, to] = [
    join.from,
    join.left,
    join.right,
    join.to,
  ].map(time => Math.round(time * rate));
  const end = Math.min(to, samples.length);
  if (!(from >= 0 && from < left && left < right && right < end))
    throw new Error("Missing samples at the join.");
  const output = new Float32Array(left - from + end - right);
  output.set(samples.subarray(from, left));
  output.set(samples.subarray(right, end), left - from);
  return output;
}

export async function playSpeechCutPreview(join: Join, stop: AbortSignal) {
  stop.throwIfAborted();
  const context = new AudioContext({ sampleRate: 16000 });
  const control = new AbortController();
  const cancel = () => control.abort();
  stop.addEventListener("abort", cancel, { once: true });
  const timeout = setTimeout(cancel, 25000);
  const signal = control.signal;
  try {
    if (context.sampleRate > 16000)
      throw new Error("Bounded audio decoding is unavailable.");
    // A suspended context can wait indefinitely for activation. Stop must
    // remain responsive even before the first decoded sample is available.
    const interrupted = new Promise<never>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      })
    );
    await Promise.race([context.resume(), interrupted]);
    signal.throwIfAborted();
    const blob = await boundedSource(join.asset, signal);
    signal.throwIfAborted();
    const bytes = await blob.arrayBuffer();
    signal.throwIfAborted();
    const decoded = await Promise.race([
      context.decodeAudioData(bytes),
      interrupted,
    ]);
    signal.throwIfAborted();
    if (
      decoded.duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
      decoded.numberOfChannels > 2
    )
      throw new Error("Audio exceeds preview limits.");
    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
      joinSamples(decoded.getChannelData(i), decoded.sampleRate, join)
    );
    const joined = context.createBuffer(
      channels.length,
      channels[0].length,
      decoded.sampleRate
    );
    channels.forEach((samples, i) => joined.copyToChannel(samples, i));
    const node = context.createBufferSource();
    node.buffer = joined;
    node.playbackRate.value = join.speed;
    node.connect(context.destination);
    await new Promise<void>((resolve, reject) => {
      node.onended = () => resolve();
      signal.addEventListener(
        "abort",
        () => {
          node.stop();
          reject(signal.reason);
        },
        { once: true }
      );
      node.start();
    });
  } finally {
    clearTimeout(timeout);
    stop.removeEventListener("abort", cancel);
    await context.close().catch(() => undefined);
  }
}
