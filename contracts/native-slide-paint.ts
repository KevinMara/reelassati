import type { MotionGraphic } from "./motion-graphics";
import { graphicFrame } from "./motion-graphics";
import {
  nativeGraphicSourceTime,
  nativeGraphicTemplate,
} from "./native-graphics";

// The catalog selection box measures the hold. These two opaque plates travel
// beyond it on independent linear source tracks. Values are composition pixels,
// keyed at 24 fps and rounded out with padding below. Tie them to the authored
// scene digest, never a title, translated label or user-provided coordinates.
const crossing =
  "e763883767a3aa2b7e2b950f4b60582dbc3d94b803ae19030631325ffe7e27e5";
const plates = [
  {
    y: 783,
    width: 642,
    enter: [
      -654, -644, -618, -578, -526, -464, -396, -322, -246, -170, -96, -28, 34,
      86, 126, 152, 161,
    ],
    exit: [161, 204, 321, 496, 711, 952, 1201, 1441, 1657, 1832, 1949, 1991],
  },
  {
    y: 900,
    width: 655,
    enter: [
      1932, 1916, 1870, 1799, 1706, 1597, 1474, 1344, 1208, 1073, 943, 820, 711,
      618, 547, 501, 484,
    ],
    exit: [484, 456, 377, 260, 115, -47, -214, -375, -520, -638, -716, -745],
  },
];

/** Both plates remain painted for this artwork even when a label is blank. */
export function hasCrossingPlates(nativeId?: string) {
  return nativeGraphicTemplate(nativeId)?.sha256 === crossing;
}

export function nativeSlidePaint(
  g: MotionGraphic,
  elapsed: number,
  duration: number,
  canvas: { width: number; height: number }
) {
  const t = nativeGraphicTemplate(g.native?.id);
  if (!g.native || t?.sha256 !== crossing) return [];
  const at = nativeGraphicSourceTime(t, g.native, elapsed, duration);
  const entering = at < t.entranceEnd;
  if (!entering && at <= t.exitStart) return [];
  const frame = (entering ? at : at - t.exitStart) * 24;
  const pose = graphicFrame(g, elapsed, duration);
  const radians = (pose.rotation * Math.PI) / 180;
  const k =
    (((canvas.width * g.size) / 10) * pose.scale) /
    (t.bounds.width * t.compWidth);
  const cos = Math.cos(radians) * k,
    sin = Math.sin(radians) * k;
  const cx = (t.bounds.x + t.bounds.width / 2) * t.compWidth;
  const cy = (t.bounds.y + t.bounds.height / 2) * t.compHeight;
  // Include source quantization, compositor scale rounding and filtered edges.
  const pad = 2 * Math.abs(k) + 2;
  return plates.flatMap(p => {
    const keys = entering ? p.enter : p.exit;
    const i = Math.min(Math.floor(frame), keys.length - 1);
    const x = keys[i] + ((keys[i + 1] ?? keys[i]) - keys[i]) * (frame - i);
    const left = Math.max(0, x),
      right = Math.min(t.compWidth, x + p.width);
    if (left > right + 1) return [];
    const dx = (left + right) / 2 - cx,
      dy = p.y + 99 / 2 - cy;
    const w = Math.max(0, right - left);
    const width = w * Math.abs(cos) + 99 * Math.abs(sin) + 2 * pad;
    const height = w * Math.abs(sin) + 99 * Math.abs(cos) + 2 * pad;
    return [
      {
        x: (canvas.width * pose.x) / 100 + dx * cos - dy * sin - width / 2,
        y: (canvas.height * pose.y) / 100 + dx * sin + dy * cos - height / 2,
        width,
        height,
      },
    ];
  });
}
