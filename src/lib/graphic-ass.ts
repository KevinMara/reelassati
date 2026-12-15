import {
  graphicTextLines,
  graphicShapes,
  graphicShapePixels,
  graphicCardLayout,
} from "@contracts/graphic-layout";
import type { ExportFrameRate } from "@contracts/export-settings";
import type { TimelineClip } from "@contracts/workspace";
import { editorFont, editorFontMetrics } from "@contracts/editor-fonts";
import { graphicFrame, normalizeGraphic } from "@contracts/motion-graphics";
import {
  isSpatialGraphic,
  spatialGraphicFrame,
} from "@contracts/spatial-graphics";
import { clipLaneKind, clipLaneNumber } from "./timeline-lanes";
export function assTime(seconds: number) {
  const cs = Math.round(Math.max(0, seconds) * 100);
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, "0")}:${String(Math.floor(cs / 100) % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
}
export const escapeAss = (s: string) =>
  s.replace(/[{}\\]/g, "").replace(/\r?\n/g, "\\N");
const assColor = (hex: string) =>
  `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`;
/** Compile the same deterministic graphic frames shown in the editor into libass. */
export function graphicAssEvents(
  clips: TimelineClip[],
  width: number,
  height: number,
  duration: number,
  frameRate?: ExportFrameRate
) {
  const events: string[] = [];
  for (const clip of clips) {
    const g = normalizeGraphic(clip.graphic);
    if (
      !g ||
      g.native ||
      clip.hidden ||
      clip.start >= duration ||
      clip.duration <= 0
    )
      continue;
    // libass uses the OS/2 Win height. The preview expresses sizes in em.
    // Only canonical bundled families can enter the ASS override block.
    const face = editorFont(g.fontId);
    const heightFactor = editorFontMetrics(g.fontId)?.height ?? 1;
    const fontTags = face
      ? `\\q2\\fn${face.family}\\b${face.bold ? 1 : 0}\\i${face.italic ? 1 : 0}`
      : "";
    const stop = Math.min(duration, clip.start + clip.duration);
    const fps = frameRate ?? 30;
    // Clip edges and adjacent layers share the same half-open interval of
    // output frames. Allow only floating-point noise around exact ticks.
    const frameAt = (t: number) => {
      const n = t * fps;
      return Math.ceil(n - Number.EPSILON * 4 * Math.max(1, Math.abs(n)));
    };
    const first = frameRate ? frameAt(clip.start) : 0;
    const last = frameRate ? frameAt(stop) : Math.ceil((stop - clip.start) * 30);
    if (last <= first) continue;
    // Like caption rendering, put each ASS boundary strictly between
    // presentations. Nearest-centisecond rounding can hold the prior pose
    // for an extra frame. Keep the old text timestamps for free-time callers.
    const stamp = (frame: number) =>
      frameRate
        ? Math.max(0, Math.ceil((frame * 100) / fps) - 1) / 100
        : clip.start + frame / 30;
    const end = frameRate ? stamp(last) : stop;
    const layer =
      (clipLaneKind(clip) === "text" ? 2000 : 1000) + clipLaneNumber(clip);
    const graphicDuration =
      clip.graphicDuration ?? clip.outPoint ?? clip.duration;
    const graphicElapsed = (frame: number) => {
      const speed = clip.speed ?? 1;
      if (!frameRate) return clip.inPoint + (frame / 30) * speed;
      const source = clip.inPoint + ((frame - clip.start * fps) / fps) * speed;
      // Subtraction at an exact source tick can otherwise round the shared
      // 30 Hz graphic clock down one pose. Keep genuine subframe offsets.
      return source + Number.EPSILON * 4 * Math.max(1, Math.abs(source), Math.abs(clip.start * speed));
    };
    if (isSpatialGraphic(g)) {
      let previousPaths: string[] = [],
        previousKey = "",
        since = stamp(first);
      const emitSpatial = (until: number) => {
        if (until <= since) return;
        for (const path of previousPaths)
          events.push(
            `Dialogue: ${layer},${assTime(since)},${assTime(until)},Default,,0,0,0,,${path}`
          );
      };
      for (let frame = first; frame < last; frame++) {
        const start = stamp(frame);
        const spatial = spatialGraphicFrame(
          g,
          graphicElapsed(frame),
          graphicDuration
        );
        const alpha = Math.round((1 - spatial.opacity) * 255)
          .toString(16)
          .padStart(2, "0");
        const paths: string[] = [];
        for (const face of spatial.opacity <= 0 ? [] : spatial.faces) {
          const path = face.contours
            .map(
              points =>
                points
                  .map(
                    ([x, y], index) =>
                      `${index ? "l" : "m"} ${Math.round((spatial.x * width) / 100 + (x * width) / 6)} ${Math.round((spatial.y * height) / 100 + (y * width) / 6)}`
                  )
                  .join(" ") + " c"
            )
            .join(" ");
          if (!path) continue;
          const tags = `\\an7\\pos(0,0)\\bord0\\shad0\\1c${assColor(face.color)}\\alpha&H${alpha}&\\p1`;
          paths.push(`{${tags}}${path}`);
        }
        const key = paths.join("\n");
        if (key !== previousKey) {
          emitSpatial(start);
          previousPaths = paths;
          previousKey = key;
          since = start;
        }
      }
      emitSpatial(end);
      continue;
    }
    let previous = "",
      previousShapes: string[] = [],
      previousSecondary = "",
      since = stamp(first);
    const emit = (until: number) => {
      if (until > since) {
        for (const shape of previousShapes)
          events.push(
            `Dialogue: ${layer},${assTime(since)},${assTime(until)},Default,,0,0,0,,${shape}`
          );
        if (previousSecondary)
          events.push(
            `Dialogue: ${layer},${assTime(since)},${assTime(until)},Default,,0,0,0,,${previousSecondary}`
          );
        if (previous)
          events.push(
            `Dialogue: ${layer},${assTime(since)},${assTime(until)},Default,,0,0,0,,${previous}`
          );
      }
    };
    for (let frame = first; frame < last; frame++) {
      const t = stamp(frame);
      const f = graphicFrame(g, graphicElapsed(frame), graphicDuration);
      const alpha = Math.round((1 - f.opacity) * 255)
        .toString(16)
        .padStart(2, "0");
      let tags = `\\an5\\pos(${Math.round((f.x * width) / 100)},${Math.round((f.y * height) / 100)})\\frz${-Math.round(f.rotation * 1000) / 1000}${fontTags}\\fs${face ? ((width * g.size * heightFactor) / 100).toFixed(3) : Math.round((width * g.size) / 100)}\\fscx${Math.round(f.scale * 100)}\\fscy${Math.round(f.scale * 100)}\\1c${assColor(g.color)}\\alpha&H${alpha}&\\shad0`;
      let text = escapeAss(graphicTextLines(f.text, g.size, g.fontId));
      if (g.kind === "arrow") {
        const w = Math.round(width * 0.25),
          h = Math.round(width * 0.12);
        tags += "\\bord0\\p1";
        text = `m 0 ${Math.round(h * 0.4)} l ${Math.round(w * 0.65)} ${Math.round(h * 0.4)} ${Math.round(w * 0.65)} 0 ${w} ${Math.round(h * 0.5)} ${Math.round(w * 0.65)} ${h} ${Math.round(w * 0.65)} ${Math.round(h * 0.6)} 0 ${Math.round(h * 0.6)}`;
      } else tags += "\\bord0";
      const shapes = graphicShapes(
        g,
        graphicElapsed(frame),
        graphicDuration,
        height / width
      ).map(shape => {
        const points = graphicShapePixels(shape.points, f, width, height);
        const path =
          points
            .map(
              ([x, y], index) =>
                `${index ? "l" : "m"} ${x.toFixed(2)} ${y.toFixed(2)}`
            )
            .join(" ") + " c";
        return `{\\an7\\pos(0,0)\\bord0\\shad0\\1c${assColor(shape.color)}\\alpha&H${alpha}&\\p1}${path}`;
      });
      const shapeOnly = [
        "rectangle",
        "ellipse",
        "star",
        "line",
        "highlight",
      ].includes(g.kind);
      const payload = shapeOnly ? "" : `{${tags}}${text}`;
      let secondary = "";
      if (g.secondaryText) {
        const layout = graphicCardLayout(
          f.text,
          g.size,
          g.padding,
          g.secondaryText,
          g.fontId
        );
        const offset =
          layout.secondaryY +
          ((layout.secondaryLines.length - 1) * layout.secondaryLineHeight) / 2;
        const [[x, y]] = graphicShapePixels([[0, offset]], f, width, height);
        secondary = `{\\an5\\pos(${x.toFixed(2)},${y.toFixed(2)})\\frz${-f.rotation}${fontTags}\\fs${width * g.size * 0.006 * heightFactor}\\fscx${f.scale * 100}\\fscy${f.scale * 100}${face ? "" : "\\b0"}\\bord0\\shad0\\1c${assColor(g.accent ?? g.color)}\\alpha&H${alpha}&}${escapeAss(layout.secondaryLines.join("\n"))}`;
      }
      if (
        payload !== previous ||
        shapes.join("\n") !== previousShapes.join("\n") ||
        secondary !== previousSecondary
      ) {
        emit(t);
        previous = payload;
        previousShapes = shapes;
        previousSecondary = secondary;
        since = t;
      }
    }
    emit(end);
  }
  return events.join("\n");
}
