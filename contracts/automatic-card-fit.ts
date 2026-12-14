import type { Asset, EditOperation, EditProject } from "./workspace";
import { normalizeGraphic } from "./motion-graphics";
import { graphicCardLayout } from "./graphic-layout";
import { graphicLayoutSpace } from "./graphic-layout-space";
import { projectedSourceRegions } from "./graphic-planning-space";
import { graphicSelectionBounds } from "./graphic-selection";
import { effectiveTimelineClips } from "./timeline-mixer";

/** Last resort for an automatically authored, movable label. The available
 * slots are hypotheses. The caller must still check the entire motion and
 * composition (including timing, source copy and linked sound) before signing.
 * Never shrink native or referenced artwork, or move an authored event. */
export function automaticCardFits(
  project: EditProject,
  draft: EditProject,
  assets: Asset[],
  changes: EditOperation[],
  operation: EditOperation,
  checkpoint: () => void
): EditOperation[] {
  const g = normalizeGraphic(operation.parameters?.graphic);
  if (
    !g ||
    !["text", "callout"].includes(g.kind) ||
    g.native ||
    g.rotation ||
    g.composition ||
    g.motion?.length ||
    project.editStyleTemplate ||
    project.referenceStyleBrief?.trim() ||
    operation.type !== "graphic" ||
    operation.parameters?.styleSource ||
    operation.parameters?.graphicMode === "update" ||
    project.clips.some(c => c.locked && operation.targetClipIds.includes(c.id))
  )
    return [];
  const { start, end } = operation;
  const { width, height } =
    project.aspectRatio === "16:9"
      ? { width: 16, height: 9 }
      : project.aspectRatio === "1:1"
        ? { width: 1, height: 1 }
        : { width: 9, height: 16 };
  const unit = width / height;
  const minimum = Math.max(
    2,
    0.75 * g.size,
    (Math.min(1, 1 / unit) * 100) / 30 / (g.secondaryText ? 0.6 : 1)
  );
  const readable = Math.max(
    0.9,
    [g.text, g.secondaryText].join(" ").trim().split(/\s+/u).length / 3.5
  );
  const clip = draft.clips.find(c => c.id === operation.id && c.graphic);
  if (
    !clip ||
    Math.abs(clip.start - start) > 1e-6 ||
    Math.abs(clip.duration + start - end) > 1e-6
  )
    return [];
  const regions = projectedSourceRegions(draft, assets, checkpoint).filter(
    r => r.start < end && r.end > start
  );
  const peers = effectiveTimelineClips(draft).filter(
    c =>
      c.id !== clip.id &&
      c.graphic &&
      !c.hidden &&
      c.start < end &&
      c.start + c.duration > start
  );
  const intervals = [{ start, end }];
  // Tighten the display window only inside the original intent. Retain the
  // original beat for timed sounds and projects whose source clock changes.
  if (
    !changes.some(
      op =>
        [
          "trim",
          "delete",
          "split",
          "silence",
          "move",
          "pacing",
          "transition",
        ].includes(op.type) ||
        (op.type === "sound" &&
          (op.parameters?.syncGraphicLabel ||
            (op.start < end && op.end > start)))
    )
  ) {
    const boundaries = [
      start,
      end,
      ...regions.flatMap(r => [r.start, r.end]),
      ...peers.flatMap(c => [c.start, c.start + c.duration]),
    ];
    const events = [
      ...new Set(boundaries.filter(t => t >= start && t <= end)),
    ].sort((a, b) => a - b);
    // An event may block the start, the end or both. Preserve at least half
    // of the planned hold. Prefer the longest legible interval.
    const windows = events
      .flatMap((t, i) => [
        { start: t, end },
        { start, end: t },
        { start: t, end: events[i + 1] ?? end },
      ])
      .filter(
        w =>
          (w.start !== start || w.end !== end) &&
          w.end - w.start >= Math.max(readable, (end - start) / 2)
      );
    windows.sort(
      (a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start
    );
    for (const window of windows) {
      if (intervals.length >= 7) break;
      if (
        !intervals.some(w => w.start === window.start && w.end === window.end)
      )
        intervals.push(window);
    }
  }
  const fits: Array<{ op: EditOperation; score: number }> = [];
  for (const window of intervals) {
    checkpoint();
    const active = regions.filter(
      r => r.start < window.end && r.end > window.start
    );
    if (active.some(r => r.samples.some(s => !s.canvasPercent))) continue;
    const obstacles = active.flatMap(r => r.samples.map(s => s.canvasPercent!));
    for (const peer of peers) {
      const first = Math.max(peer.start, window.start);
      const last = Math.min(peer.start + peer.duration, window.end);
      if (last <= first) continue;
      for (const t of [
        first,
        (first + last) / 2,
        Math.max(first, last - 1e-6),
      ]) {
        const rect = graphicSelectionBounds(peer, t, 100, 100 / unit);
        if (rect)
          obstacles.push({
            ...rect,
            y: rect.y * unit,
            height: rect.height * unit,
          });
      }
    }
    const spaces = graphicLayoutSpace(obstacles);
    if (!spaces.length) continue;
    const slots = new Set<number>();
    for (let step = 0; step <= 10; step++) {
      const size = g.size - (step * (g.size - minimum)) / 10;
      if (size > g.size || size < minimum - 1e-6) continue;
      const box = graphicCardLayout(
        g.text,
        size,
        g.kind === "callout" ? g.padding : 0,
        g.secondaryText,
        g.fontId
      );
      const h = box.height * unit;
      for (const [index, space] of spaces.entries()) {
        if (slots.has(index) || box.width > space.width || h > space.height)
          continue;
        slots.add(index);
        const x = Math.min(
          space.x + space.width - box.width / 2,
          Math.max(g.x, space.x + box.width / 2)
        );
        const y =
          Math.min(
            space.y + space.height - h / 2,
            Math.max(g.y + box.centerY * unit, space.y + h / 2)
          ) -
          box.centerY * unit;
        const change = {
          ...operation,
          ...window,
          parameters: {
            ...operation.parameters,
            graphic: { ...g, size, x, y },
          },
        };
        const distance = Math.hypot(x - g.x, (y - g.y) / unit);
        const loss = 1 - (window.end - window.start) / (end - start);
        fits.push({
          op: change,
          score: 100 * loss + 50 * (1 - size / g.size) + distance / 4,
        });
      }
    }
  }
  return fits
    .sort((a, b) => a.score - b.score)
    .slice(0, 8)
    .map(f => f.op);
}
