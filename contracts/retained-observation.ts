import type { TimelineClip } from "./workspace";
import {
  audioBaseVolume,
  audioEnvelopeAt,
  normalizeAudioMix,
} from "./audio-mix";
import { normalizeVisual, visualClock, visualPose } from "./clip-visual";

const epsilon = 1e-6;
type Coverage = "none" | "partial" | "full";

// Between two normalized envelope or pose keys, non-negative gain/opacity
// is either identically zero or positive in the interior, including holds.
function coverage(
  from: number,
  to: number,
  knots: number[],
  at: (source: number) => number
): Coverage {
  let present = false,
    missing = false,
    start = from;
  for (const end of [...knots.filter(t => t > from && t < to), to]) {
    if (at((start + end) / 2) > 0) present = true;
    else missing = true;
    start = end;
  }
  return !present ? "none" : missing ? "partial" : "full";
}

/** Pass an effective (solo-aware) clip, never a raw review of the whole asset.
 * A partially retained interval locates context but cannot certify its event. */
export function retainedObservation(
  clip: TimelineClip,
  duration: number,
  trackGain: number
) {
  const speed = clip.speed ?? 1;
  const from = clip.inPoint + Math.max(0, -clip.start) * speed;
  const to = Math.min(
    clip.outPoint ?? Infinity,
    clip.inPoint + Math.min(clip.duration, duration - clip.start) * speed
  );
  const picture =
    clip.track !== "audio" && !clip.hidden && clip.visual
      ? normalizeVisual(clip.visual)
      : undefined;
  const clock = visualClock(clip);
  const poses =
    picture?.keyframes.map(k => clock.start + k.at * clock.duration) ?? [];
  const mix =
    !clip.muted && trackGain > 0 && audioBaseVolume(clip) > 0
      ? normalizeAudioMix(clip.audioMix)
      : undefined;
  const gains = mix?.gainKeys.map(k => k.at) ?? [];

  return (window: { start: number; end: number }) => {
    const left = Math.max(window.start, from);
    const right = Math.min(window.end, to);
    if (!(speed > 0 && right > left) || !Number.isFinite(left + right + speed))
      return;
    const partial =
      left > window.start + epsilon || right < window.end - epsilon;
    const qualify = (value: Coverage) =>
      partial && value === "full" ? "partial" : value;
    return {
      start: Math.max(0, clip.start + (left - clip.inPoint) / speed),
      end: Math.min(duration, clip.start + (right - clip.inPoint) / speed),
      picture: qualify(
        clip.hidden || clip.track === "audio"
          ? "none"
          : !picture
            ? "full"
            : !poses.length
              ? picture.opacity > 0
                ? "full"
                : "none"
              : coverage(
                  left,
                  right,
                  poses,
                  t =>
                    visualPose(
                      picture,
                      Math.max(
                        0,
                        Math.min(1, (t - clock.start) / clock.duration)
                      )
                    ).opacity
                )
      ),
      audio: qualify(
        !mix
          ? "none"
          : !gains.length
            ? "full"
            : coverage(left, right, gains, t => audioEnvelopeAt(mix, t))
      ),
    };
  };
}
