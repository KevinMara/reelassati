import type { TimelineClip } from "@contracts/workspace";
import {
  graphicFrame,
  type GraphicKeyframe,
  type MotionGraphic,
} from "@contracts/motion-graphics";

export type GraphicSource = Pick<
  TimelineClip,
  "inPoint" | "outPoint" | "speed" | "graphicDuration"
>;

/** The scrubber runs over the visible clip. The saved path always runs over the original graphic. */
export function graphicPreviewClock(seconds: number, source?: GraphicSource) {
  const inPoint = source?.inPoint ?? 0;
  const speed = source?.speed ?? 1;
  const graphicDuration =
    source?.graphicDuration ?? source?.outPoint ?? seconds;
  const sourceSpan = Math.max(1 / 30, graphicDuration - 1 / 30);
  const span = Math.max(0, seconds - 1 / 30);
  const localTime = (at: number) => (at * sourceSpan - inPoint) / speed;
  const sourceTime = (position: number) => inPoint + position * span * speed;
  return {
    clip: {
      duration: seconds,
      inPoint,
      outPoint: source?.outPoint ?? seconds,
      speed,
      graphicDuration,
    },
    span,
    clipped:
      inPoint > 0 || Math.abs(graphicDuration - seconds) > 1e-6 || speed !== 1,
    localTime,
    sourceTime,
    sourcePosition: (position: number) =>
      Math.min(1, sourceTime(position) / sourceSpan),
    localPosition: (at: number) =>
      span ? Math.max(0, Math.min(1, localTime(at) / span)) : 0,
    includes: (at: number) =>
      localTime(at) >= -1e-6 && localTime(at) <= span + 1e-6,
  };
}

export type GraphicPreviewClock = ReturnType<typeof graphicPreviewClock>;

export function insertedGraphicKey(
  graphic: MotionGraphic,
  clock: GraphicPreviewClock,
  position: number
): GraphicKeyframe {
  const at = clock.sourcePosition(position);
  // Sample the continuous path at the new key. Using the previous video frame
  // would shift a linear path each time a key is inserted between frames.
  const { x, y, scale, rotation, opacity } = graphicFrame(
    { ...graphic, animation: "none" },
    clock.sourceTime(position),
    clock.clip.graphicDuration,
    false
  );
  const points = graphic.motion ?? [];
  const next = points.findIndex(key => key.at > at);
  return {
    at,
    x,
    y,
    scale,
    rotation,
    opacity,
    // Preserve the second half of a hold instead of creating a slow drift.
    ...(next > 0 && points[next - 1].easing === "hold"
      ? { easing: "hold" }
      : {}),
  };
}
