import {
  graphicCardLayout,
  graphicShapePixels,
  graphicShapes,
} from "./graphic-layout";
import { graphicFrame, normalizeGraphic } from "./motion-graphics";
import {
  nativeGraphicTextProblems,
  nativeGraphicExtraCopy,
  nativeGraphicTemplate,
  nativeLetteringColor,
} from "./native-graphics";
import type { MotionGraphic } from "./motion-graphics";
import { graphicSelectionBounds } from "./graphic-selection";
import type { EditProject, TimelineClip } from "./workspace";

/** Contrast of two actual opaque colors. It says nothing about unseen footage. */
export function solidColorContrast(a: string, b: string) {
  const luminance = (color: string) => {
    const channels = [1, 3, 5].map(offset => {
      const s = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
      return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  const left = luminance(a),
    right = luminance(b);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}

export const roleBadgeContrastWarning =
  "The role text has low contrast against its badge. Choose a contrasting badge text color.";

/** A dry-run insert and the actual insert receive different clip IDs. Bind a
 * palette exception to the exact rendered graphic and its source/timeline span. */
export function roleBadgeAuditKey(clip: TimelineClip) {
  return JSON.stringify([clip.start, clip.duration, clip.inPoint, clip.outPoint,
    clip.speed ?? 1, normalizeGraphic(clip.graphic)]);
}

/** Only evaluate templates with a verified ink and opaque badge plate binding.
 * The ordinary native catalog and previously saved colors remain source-authored. */
export function nativeRoleBadgeContrast(graphic: MotionGraphic) {
  const template = nativeGraphicTemplate(graphic.native?.id);
  if (!template?.roleBadge || !graphic.secondaryText?.trim()) return;
  const { inkKey, plateKey } = template.roleBadge;
  const plate = template.controls.find(control => control.key === plateKey);
  if (!plate || plate.colorSlot !== 1) return;
  const background = graphic.accent ?? String(plate.default);
  const ink = nativeLetteringColor(template, inkKey, graphic);
  const originalInk = template.controls.find(control => control.key === inkKey)?.default;
  const ratio = solidColorContrast(ink, background);
  return {
    inkKey,
    ink,
    ratio,
    sourceColors: typeof originalInk === "string" &&
      ink.toUpperCase() === originalInk.toUpperCase() &&
      background.toUpperCase() === String(plate.default).toUpperCase(),
    recommendedInk: solidColorContrast("#000000", background) >
      solidColorContrast("#FFFFFF", background) ? "#000000" : "#FFFFFF",
  };
}

/** Match explicit palette direction, excluding quoted on-screen wording. */
export function nativeBadgeColorDirection(request: string): "preserve" | "adjust" | undefined {
  const direction = request.replace(/"[^"]*"|“[^”]*”|«[^»]*»|‘[^’]*’/gu, " ");
  const fixedInk = /#[a-f\d]{6}\b|\b(?:keep|preserve|leave|lock|mantieni|conserva)\b[^.!?;]{0,40}\b(?:lettering|ink|text colou?r|scritte|colore del testo)\b|\b(?:do not|don['’]t|never|non)\b[^.!?;]{0,35}\b(?:lettering|ink|scritte)\b|\b(?:background|plate|sfondo)\s+(?:only|soltanto)\b/iu;
  // A named or numeric ink constrains the plan but does not authorize an
  // exception for a different source color if the planner missed the request.
  if (fixedInk.test(direction)) return;
  const preserved = /\b(?:exact(?:ly)?|original|unchanged|identic[oa]|esatt[oa]|original[ei])\b.{0,30}\b(?:design|palette|colou?rs?|color[ei]|grafica|template)\b|\b(?:design|palette|colou?rs?|color[ei]|grafica)\b.{0,18}\b(?:unchanged|exactly|original[ei]?|invariat[ai])\b|\b(?:do not|don['’]t|never|non)\b[^.!?;]{0,40}\b(?:contrast|contrasto|colou?rs?|color[ei]|recolou?r)\b/iu;
  if (preserved.test(direction)) return "preserve";
  return direction.split(/[.!?;\n]+/u).some(part =>
    /\b(?:badges?|roles?|ruol[oi]|targhett[ae])\b/iu.test(part) &&
    /\b(?:fix|improve|increase|correct|adjust|change|make|migliora|aumenta|correggi|modifica|rendi)\b/iu.test(part) &&
    /\b(?:contrast|readable|legible|contrasto|leggibil[ei])\b/iu.test(part)
  ) ? "adjust" : undefined;
}

export function addressesNativeBadge(request: string, graphic: MotionGraphic, badgeCount: number) {
  if (badgeCount <= 1) return true;
  return request.split(/[.!?;\n]+/u).some(part => {
    if (nativeBadgeColorDirection(part) !== "adjust") return false;
    if (/\b(?:both|all|each|every|entramb[ei]|tutt[ei]|ogni)\b[^.!?;]{0,32}\b(?:badges?|roles?|targhette?|ruoli)\b/iu.test(part)) return true;
    const words = (value: string) => value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";
    const sentence = ` ${words(part)} `;
    return [graphic.text, graphic.secondaryText ?? ""].some(copy =>
      words(copy).length > 1 && sentence.includes(` ${words(copy)} `)
    );
  });
}

export function improveNativeRoleBadgeContrast(graphic: MotionGraphic): MotionGraphic {
  const badge = nativeRoleBadgeContrast(graphic);
  if (!graphic.native || !badge || badge.ratio >= 4.5) return graphic;
  return { ...graphic, native: { ...graphic.native,
    values: { ...graphic.native.values, [badge.inkKey]: badge.recommendedInk },
  } };
}

/** Conservative delivery failures for generated text. Uses the same font/card
 * geometry and frame clock as preview/export. This is not a perceptual review:
 * transparent-text contrast, faces, burned captions and platform UI need pixels. */
export function graphicReadabilityProblems(
  clip: TimelineClip,
  aspectRatio: EditProject["aspectRatio"] = "9:16"
): string[] {
  const g = normalizeGraphic(clip.graphic);
  if (
    !g ||
    !["text", "callout"].includes(g.kind) ||
    clip.hidden ||
    !Number.isFinite(clip.duration) ||
    clip.duration <= 0
  )
    return [];
  const copy = [g.text, g.secondaryText ?? "", ...nativeGraphicExtraCopy(g)]
    .join(" ")
    .trim();
  if (!copy) return [];
  if (g.native) {
    const height =
      aspectRatio === "16:9" ? 56.25 : aspectRatio === "1:1" ? 100 : 1600 / 9;
    const issues = nativeGraphicTextProblems(g, aspectRatio);
    const badge = nativeRoleBadgeContrast(g);
    if (badge && badge.ratio < 4.5) issues.push(roleBadgeContrastWarning);
    const duration = clip.graphicDuration ?? clip.outPoint ?? clip.duration;
    const enter = Math.min(g.native.enter, duration * 0.3),
      exit = Math.min(g.native.exit, duration * 0.3);
    const samples = Math.min(900, Math.max(1, Math.ceil(clip.duration * 30))),
      step = clip.duration / samples;
    let hold = 0,
      longestHold = 0,
      inFrame = false;
    for (let i = 0; i < samples; i++) {
      const elapsed = clip.inPoint + i * step * (clip.speed ?? 1),
        pose = graphicFrame(g, elapsed, duration);
      const box = graphicSelectionBounds(
        clip,
        clip.start + i * step,
        100,
        height
      )!;
      const fits =
        box.x >= -0.01 &&
        box.y >= -0.01 &&
        box.x + box.width <= 100.01 &&
        box.y + box.height <= height + 0.01;
      const settled =
        elapsed >= enter && elapsed <= duration - exit && pose.opacity >= 0.75;
      inFrame ||= settled && fits;
      if (
        settled &&
        fits &&
        !nativeGraphicTextProblems(
          { ...g, size: g.size * Math.abs(pose.scale) },
          aspectRatio
        ).length
      ) {
        hold += step;
        longestHold = Math.max(longestHold, hold);
      } else hold = 0;
    }
    if (!inFrame)
      issues.push(
        `Graphic text does not fit fully inside the frame: ${clip.label}`
      );
    const readTime = Math.max(0.5, copy.trim().split(/\s+/).length / 4);
    if (longestHold + 1 / 30 < readTime)
      issues.push(
        `Graphic text has too little visible reading time: ${clip.label}`
      );
    return issues;
  }
  const problems: string[] = [];
  // 3:1 catches severe failures. Planner direction asks for 4.5:1; do not treat
  // this permissive floor as a promise that smaller secondary text is readable.
  if (g.kind === "callout") {
    if (g.text && solidColorContrast(g.color, g.background) < 3)
      problems.push(
        `Graphic text lacks contrast against its card: ${clip.label}`
      );
    if (
      g.secondaryText &&
      solidColorContrast(g.accent ?? g.color, g.background) < 3
    )
      problems.push(
        `Graphic secondary text lacks contrast against its card: ${clip.label}`
      );
  }
  const height =
    aspectRatio === "16:9" ? 56.25 : aspectRatio === "1:1" ? 100 : 1600 / 9;
  const graphicDuration =
    clip.graphicDuration ?? clip.outPoint ?? clip.duration;
  const samples = Math.min(900, Math.max(1, Math.ceil(clip.duration * 30)));
  const step = clip.duration / samples;
  let hold = 0,
    longestHold = 0,
    inFrame = false,
    primaryReadable = !g.text,
    secondaryReadable = !g.secondaryText;
  // At a 360px short edge this is a 12px floor. Check secondary copy too:
  // its default 60% scale must not make a crucial score illegible on a phone.
  const minimumSize = Math.min(100, height) / 30;
  for (let i = 0; i < samples; i++) {
    const elapsed = clip.inPoint + i * step * (clip.speed ?? 1);
    const frame = graphicFrame(g, elapsed, graphicDuration);
    const layout = graphicCardLayout(
      frame.text,
      g.size,
      g.kind === "callout" ? g.padding : 0,
      g.secondaryText,
      g.fontId
    );
    const corners = graphicShapePixels(
      [
        [-layout.width / 2, layout.centerY - layout.height / 2],
        [layout.width / 2, layout.centerY - layout.height / 2],
        [layout.width / 2, layout.centerY + layout.height / 2],
        [-layout.width / 2, layout.centerY + layout.height / 2],
        ...(g.fontId &&
        (g.composition === "quote" || g.composition === "progress")
          ? graphicShapes(g, elapsed, graphicDuration, height / 100).flatMap(
              s => s.points
            )
          : []),
      ],
      frame,
      100,
      height
    );
    const fits = corners.every(
      ([x, y]) => x >= -0.01 && x <= 100.01 && y >= -0.01 && y <= height + 0.01
    );
    if (frame.opacity >= 0.75 && fits) {
      inFrame = true;
      const readablePrimary =
        !g.text || g.size * Math.abs(frame.scale) >= minimumSize;
      const readableSecondary =
        !g.secondaryText || g.size * 0.6 * Math.abs(frame.scale) >= minimumSize;
      primaryReadable ||= readablePrimary;
      secondaryReadable ||= readableSecondary;
      if (readablePrimary && readableSecondary) {
        hold += step;
        longestHold = Math.max(longestHold, hold);
      } else hold = 0;
    } else hold = 0;
  }
  // A deliberately permissive floor, not a recommended reading rate. It catches
  // unreadable flashes after animation/cuts without imposing an edit template.
  const minimumHold = Math.max(
    0.25,
    Array.from(copy.replace(/\s/gu, "")).length / 50
  );
  if (!inFrame)
    problems.push(
      `Graphic text never fits fully inside the frame: ${clip.label}`
    );
  else if (!primaryReadable || !secondaryReadable) {
    if (!primaryReadable)
      problems.push(
        `Graphic text is too small for mobile delivery: ${clip.label}`
      );
    if (!secondaryReadable)
      problems.push(
        `Graphic secondary text is too small for mobile delivery: ${clip.label}`
      );
  } else if (longestHold + 1 / 30 < minimumHold)
    problems.push(
      `Graphic text has too little visible reading time: ${clip.label}`
    );
  return problems;
}
