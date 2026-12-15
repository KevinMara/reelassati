import type { EditOperation, EditProject } from "./workspace";
import { effectiveTimelineClips } from "./timeline-mixer";
import { graphicCardLayout } from "./graphic-layout";
import { normalizeGraphic } from "./motion-graphics";
import { solidColorContrast } from "./graphic-readability";

const columns = 5,
  rows = 10;
const linear = Array.from({ length: 256 }, (_, i) => {
  const x = i / 255;
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
});

export type TitleSurfaces = {
  clipId: string;
  assetId: string;
  aspectRatio: EditProject["aspectRatio"];
  frames: { time: number; levels: number[] }[];
  /** Optional, normalized screen coordinates from these same twelve images. */
  highlight?: { time: number; x: number; y: number }[];
};

/** 50 coarse averages of linear luminance per existing decode. Keep the
 * pixels local. Don't infer transparency, precise edges, or OCR from them. */
export function surfaceLevels({
  data,
  width,
  height,
}: Pick<ImageData, "data" | "width" | "height">) {
  if (width < columns || height < rows || data.length !== width * height * 4)
    return;
  const sums = Array<number>(rows * columns).fill(0);
  const counts = sums.slice();
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y * rows) / height) * columns;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] !== 255) return;
      const cell = row + Math.floor((x * columns) / width);
      sums[cell] +=
        linear[data[i]] * 0.2126 +
        linear[data[i + 1]] * 0.7152 +
        linear[data[i + 2]] * 0.0722;
      counts[cell]++;
    }
  }
  return sums.map((sum, i) => Math.round((255 * sum) / counts[i]));
}

export function samePictureRatio(
  ratio: number,
  aspect: EditProject["aspectRatio"]
) {
  const expected = aspect === "9:16" ? 9 / 16 : aspect === "16:9" ? 16 / 9 : 1;
  return Math.abs(ratio / expected - 1) < 0.02;
}

export function plainPicture(project: EditProject) {
  if (project.editStyleTemplate || project.referenceStyleBrief) return;
  const picture = effectiveTimelineClips(project).filter(
    c => c.track !== "audio" && c.track !== "captions"
  );
  const c = picture[0];
  if (
    picture.length !== 1 ||
    c.track !== "video" ||
    !c.assetId ||
    c.locked ||
    c.hidden ||
    c.graphic ||
    c.transitionHandle ||
    c.visual ||
    c.colorLut ||
    c.exposure ||
    c.tint ||
    c.temperature ||
    c.brightness ||
    c.shadows ||
    c.highlights ||
    c.blacks ||
    c.whites ||
    (c.contrast ?? 1) !== 1 ||
    (c.saturation ?? 1) !== 1 ||
    c.start !== 0 ||
    (c.speed ?? 1) !== 1 ||
    c.duration !== project.duration ||
    c.duration < 1.5 ||
    Math.abs(c.outPoint - c.inPoint - c.duration) > 0.001
  )
    return;
  return c;
}

function contrast(ink: string, level: number) {
  // For a black background the contrast ratio is (inkLuminance + .05) / .05.
  const a = solidColorContrast(ink, "#000000") * 0.05;
  const b = level / 255 + 0.05;
  return Math.max(a, b) / Math.min(a, b);
}

/** Propose plates only for a delegated, untransformed shot. A mismatch or
 * missing sample leaves the original proposal intact. Caller must revalidate
 * the complete composition, including the newly opaque area, before signing. */
export function protectTitleContrast(
  project: EditProject,
  changes: EditOperation[],
  evidence: unknown
) {
  if (!evidence || typeof evidence !== "object") return;
  const c = plainPicture(project);
  const e = evidence as Partial<TitleSurfaces>;
  if (
    !c ||
    c.fadeIn ||
    c.fadeOut ||
    e.clipId !== c.id ||
    e.assetId !== c.assetId ||
    e.aspectRatio !== project.aspectRatio ||
    !Array.isArray(e.frames) ||
    e.frames.length !== 12 ||
    e.frames.some(
      (f, i) =>
        !f ||
        !Number.isFinite(f.time) ||
        !(f.time >= c.inPoint && f.time < c.outPoint) ||
        !(
          Math.abs(f.time - c.inPoint - ((i + 0.5) * c.duration) / 12) <=
          Math.min(0.12, c.duration / 25)
        ) ||
        !Array.isArray(f.levels) ||
        f.levels.length !== columns * rows ||
        f.levels.some(v => !Number.isInteger(v) || v < 0 || v > 255)
    )
  )
    return;
  // Do not guess where a source measurement ends up after a retime,
  // reframe, overlay, transition or color change.
  if (
    changes.some(
      op => !["graphic", "audio", "sound", "caption"].includes(op.type)
    )
  )
    return;
  const frames = e.frames;
  const revised = changes.map(op => {
    const p = op.parameters;
    if (
      op.type !== "graphic" ||
      p?.graphicMode !== "create" ||
      p.styleSource ||
      p.visual
    )
      return op;
    const g = normalizeGraphic(p.graphic);
    if (
      !g ||
      g.kind !== "text" ||
      !g.text ||
      g.motion?.length ||
      g.native ||
      g.rotation ||
      g.spatial ||
      (g.composition && !["plain", "statistic"].includes(g.composition))
    )
      return op;
    const aspect =
      project.aspectRatio === "9:16"
        ? 9 / 16
        : project.aspectRatio === "16:9"
          ? 16 / 9
          : 1;
    const layout = graphicCardLayout(g.text, g.size, 0, g.secondaryText, g.fontId);
    const line = (ink: string, text: string, y: number, size: number) => {
      const width = graphicCardLayout(text, size, 0, "", g.fontId).width;
      const left = Math.max(0, Math.floor(((g.x - width / 2) * columns) / 100));
      const right = Math.min(
        columns,
        Math.ceil(((g.x + width / 2) * columns) / 100)
      );
      const row =
        Math.max(0, Math.min(rows - 1, Math.floor((y * rows) / 100))) * columns;
      return { ink, start: row + left, end: row + right };
    };
    // Sample every rendered row. A wider face may wrap a title onto a
    // different background even if the original center row had contrast.
    const lines = layout.lines.map((text, i) =>
      line(
        g.color,
        text,
        g.y + (i - (layout.lines.length - 1) / 2) * layout.lineHeight * aspect,
        g.size
      )
    );
    for (const [i, text] of layout.secondaryLines.entries())
      lines.push(
        line(
          g.accent ?? g.color,
          text,
          g.y + (layout.secondaryY + i * layout.secondaryLineHeight) * aspect,
          g.size * 0.6
        )
      );
    const inks = [g.color, ...(g.secondaryText ? [g.accent ?? g.color] : [])];
    const samples = frames.filter(f => {
      const t = f.time - c.inPoint;
      return t >= op.start + 0.2 && t <= op.end - 0.15;
    });
    if (!samples.length) return op;
    const low = samples.filter(f =>
      lines.some(({ ink, start, end }) => {
        const region = f.levels.slice(start, end);
        return (
          region.length > 0 &&
          region.filter(l => contrast(ink, l) < 3).length >=
            (region.length * 2) / 3
        );
      })
    );
    if (low.length <= samples.length / 2) return op;
    const choices = [g.background, "#12141A", "#000000", "#FFFFFF"];
    const background =
      choices.find(bg =>
        inks.every(ink => solidColorContrast(ink, bg) >= 4.5)
      ) ?? choices.find(bg => solidColorContrast(g.color, bg) >= 4.5);
    if (!background) return op;
    const unify =
      g.secondaryText && solidColorContrast(inks[1], background) < 4.5;
    const graphic = {
      ...g,
      kind: "callout" as const,
      background,
      ...(unify ? { accent: g.color } : {}),
      padding: Math.max(g.padding ?? 1.5, 1),
    };
    return {
      ...op,
      parameters: { ...p, graphic },
      reason:
        "An editable background separates the lettering from similar tones in the sampled picture.",
    };
  });
  return revised.some((op, i) => op !== changes[i]) ? revised : undefined;
}
