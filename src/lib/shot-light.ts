import type { Asset, EditProject } from "@contracts/workspace";
import { measureSubjectTravel } from "@contracts/subject-travel";
import {
  plainPicture,
  samePictureRatio,
  surfaceLevels,
  type TitleSurfaces,
} from "@contracts/title-surface";
import { timelineThumbnails, TIMELINE_MEDIA_LIMITS } from "./timeline-media";
import { readingPanel } from "./reading-panel";
import { possiblePillarbox } from "./pillarbox-fit";

type Sample = {
  time: number;
  low: number;
  mid: number;
  high: number;
  nearBlack: number;
  nearWhite: number;
  warm?: number;
  magenta?: number;
  surface?: { ratio: number; levels: number[] };
  image?: ImageData;
};

/** Approximate luma at the center of the decoded thumbnail. Keep both tails:
 * title cards, deliberate black frames and dark UI are not exposure evidence. */
export function lightSample(time: number, pixels: Uint8ClampedArray): Sample {
  const count = pixels.length / 4;
  const bins = new Uint32Array(256);
  let dark = 0,
    bright = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    const y = Math.round(
      pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722
    );
    bins[y]++;
    if (y <= 6) dark++;
    if (y >= 249) bright++;
  }
  const percentile = (q: number) => {
    let n = 0;
    for (let i = 0; i < bins.length; i++) {
      n += bins[i];
      if (n >= count * q) return i;
    }
    return 255;
  };
  const high = percentile(0.95);
  // Estimate a possible neutral point only when lifting very dim footage.
  // Bright colored objects can bias a single sample. Require consistency
  // across the shot and leave the final creative decision to the planner.
  let red = 0,
    green = 0,
    blue = 0;
  if (high <= 82) {
    for (let i = 0; i < pixels.length; i += 4) {
      if (
        pixels[i] * 0.2126 + pixels[i + 1] * 0.7152 + pixels[i + 2] * 0.0722 <
        high
      )
        continue;
      red += pixels[i];
      green += pixels[i + 1];
      blue += pixels[i + 2];
    }
  }
  const neutral =
    Math.min(red, green, blue) > Math.max(red, green, blue) * 0.55;
  return {
    ...(neutral
      ? {
          warm: (blue - red) / (red + blue),
          magenta: green / Math.sqrt(red * blue) - 1,
        }
      : {}),
    time,
    low: percentile(0.05),
    mid: percentile(0.5),
    high,
    nearBlack: Math.round((100 * dark) / count),
    nearWhite: Math.round((100 * bright) / count),
  };
}

function band(p: Sample) {
  if (p.high - p.low < 30) return;
  if (p.mid <= 45 && p.high <= 82 && p.nearBlack < 12) return "low";
  if (p.mid >= 210 && p.low >= 170 && p.nearWhite < 12) return "high";
  if (p.high >= 125 && p.low <= 115) return "wide";
}

/** Offer evidence only for a sustained extreme or one stable step. Never
 * interpret a flash or an interpolation between two shots as a grade boundary. */
export function lightStep(samples: Sample[]) {
  if (
    samples.length < 6 ||
    samples.some(
      (p, i) =>
        !Number.isFinite(p.time) ||
        (i > 0 && p.time <= samples[i - 1].time) ||
        !band(p)
    )
  )
    return;
  const first = band(samples[0]);
  const index = samples.findIndex(p => band(p) !== first);
  if (index < 0) return first === "wide" ? undefined : { index };
  if (
    index < 3 ||
    index > samples.length - 3 ||
    samples.slice(index).some(p => band(p) !== band(samples[index]))
  )
    return;
  return { index };
}

export function lightBoundary(before: Sample, after: Sample, dense: Sample[]) {
  let previous = before.time;
  let time: number | undefined;
  for (const p of [
    ...dense.filter(p => p.time > before.time && p.time < after.time),
    after,
  ]) {
    if (p.time < previous) return;
    if (band(p) === band(after)) {
      // The decoder may skip a duplicate seek away from the boundary. Only
      // the last old and first new frame bound the clock we send.
      if (time == null && p.time - previous > 0.052) return;
      time ??= p.time;
    } else if (time != null || band(p) !== band(before)) return;
    previous = p.time;
  }
  return time;
}

async function sample(
  asset: Asset,
  times: number[],
  signal: AbortSignal,
  thumbnails = timelineThumbnails
) {
  const frames = await thumbnails(asset, times, signal);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return [];
  const samples: Sample[] = [];
  for (const { sourceTime, url } of frames) {
    signal.throwIfAborted();
    const image = new Image();
    image.src = url;
    await image.decode();
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
    const x = Math.floor(canvas.width / 10),
      y = Math.floor(canvas.height / 10);
    const rgba = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const levels = surfaceLevels(rgba);
    samples.push({
      image: rgba,
      ...(levels
        ? { surface: { ratio: canvas.width / canvas.height, levels } }
        : {}),
      ...lightSample(
        sourceTime,
        ctx.getImageData(x, y, canvas.width - 2 * x, canvas.height - 2 * y).data
      ),
    });
  }
  return samples;
}

function describe(samples: Sample[], from: number, to: number) {
  const typical = (
    key: keyof Required<Omit<Sample, "warm" | "magenta" | "surface" | "image">>
  ) =>
    samples.map(s => s[key]).sort((a, b) => a - b)[
      Math.floor(samples.length / 2)
    ];
  const range = {
    start: Number(from.toFixed(5)),
    end: Number(to.toFixed(5)),
    p05: typical("low"),
    p50: typical("mid"),
    p95: typical("high"),
    nearBlackPercent: typical("nearBlack"),
    nearWhitePercent: typical("nearWhite"),
  };
  const b = band(samples[0]);
  const gain =
    b === "low"
      ? Math.min(1.65, Math.log2(175 / range.p95))
      : b === "high"
        ? Math.max(-1, Math.log2(136 / range.p50))
        : undefined;
  if (gain != null) {
    const balance = (key: "warm" | "magenta", scale: number) => {
      const shifts = samples.map(p => p[key] ?? 0);
      if (
        Math.max(...shifts) - Math.min(...shifts) > 0.09 ||
        (!shifts.every(x => x > 0.055) && !shifts.every(x => x < -0.055))
      )
        return;
      const avg = shifts.reduce((a, b) => a + b, 0) / shifts.length;
      return Number(Math.max(-0.7, Math.min(0.7, avg * scale)).toFixed(2));
    };
    return {
      ...range,
      optionalExposureEV: Number(gain.toFixed(2)),
      optionalTemperature: balance("warm", 3),
      optionalTint: balance("magenta", 2),
    };
  }
  // Both ends are populated. Global exposure would blow out the bright end.
  if (range.nearBlackPercent >= 8 && range.p95 > 205 && range.p50 < 100)
    return { ...range, optionalContrast: 0.75, optionalBrightness: -0.03 };
  return range;
}

export async function measureShotLight(
  project: EditProject,
  assets: Asset[],
  signal: AbortSignal,
  read = sample,
  onSurfaces?: (evidence: TitleSurfaces) => void,
  onPillarbox?: () => void,
  thumbnails?: typeof timelineThumbnails
) {
  signal.throwIfAborted();
  if (
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    typeof AbortSignal.any !== "function" ||
    typeof AbortSignal.timeout !== "function"
  )
    return "";
  const c = plainPicture(project);
  if (!c) return "";
  const asset = assets.find(a => a.id === c.assetId);
  if (
    !asset ||
    asset.kind !== "video" ||
    asset.status !== "ready" ||
    !asset.duration ||
    asset.duration < c.outPoint ||
    asset.size > TIMELINE_MEDIA_LIMITS.videoBytes
  )
    return "";
  const local = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
  try {
    const coarse = await read(
      asset,
      Array.from(
        { length: 12 },
        (_, i) => c.inPoint + ((i + 0.5) * c.duration) / 12
      ),
      local,
      thumbnails
    );
    local.throwIfAborted();
    if (
      coarse.length !== 12 ||
      coarse.some(p => p.time < c.inPoint || p.time >= c.outPoint)
    )
      return "";
    if (
      onSurfaces &&
      coarse.every(
        p => p.surface && samePictureRatio(p.surface.ratio, project.aspectRatio)
      )
    ) {
      // Reuse the filmstrip decode. No additional read and no pixel buffers
      // in the request, even when the light change detector abstains.
      const frames = coarse.flatMap(({ image, time }) => image ? [{
        time, pixels: image.data, width: image.width, height: image.height,
      }] : []);
      const travel = frames.length === coarse.length && !project.transcript?.length
        ? measureSubjectTravel(frames) : undefined;
      signal.throwIfAborted();
      onSurfaces({
        assetId: asset.id,
        clipId: c.id,
        aspectRatio: project.aspectRatio,
        frames: coarse.map(p => ({ time: p.time, levels: p.surface!.levels })),
        ...(travel ? { highlight: travel.points } : {}),
      });
    }
    // Don't infer exposure from an expanding page changing the distribution
    // of bright pixels. No extra decode or audience assumption is needed.
    if (project.aspectRatio === "9:16" && !project.transcript?.length) {
      if (onPillarbox && c.inPoint === 0 && possiblePillarbox(coarse, c.duration)) onPillarbox();
      const panel = readingPanel(coarse, c.inPoint, c.duration);
      if (panel) return panel;
    }
    const step = lightStep(coarse);
    if (!step) return "";
    let ranges;
    if (step.index < 0) ranges = [describe(coarse, 0, c.duration)];
    else {
      const first = coarse[step.index - 1],
        last = coarse[step.index];
      if (last.time - first.time > 0.6) return "";
      // Spend the second decode only after detecting a distinct change.
      const detail = AbortSignal.any([signal, AbortSignal.timeout(4500)]);
      const dense = await read(
        asset,
        Array.from(
          { length: 12 },
          (_, i) => first.time + ((last.time - first.time) * (i + 1)) / 13
        ),
        detail,
        thumbnails
      );
      detail.throwIfAborted();
      const cut = lightBoundary(first, last, dense);
      if (cut == null) return "";
      const t = cut - c.inPoint;
      ranges = [
        describe(coarse.slice(0, step.index), 0, t),
        describe(coarse.slice(step.index), t, c.duration),
      ];
    }
    return (
      " Approximate sampled picture luma (center 80%, 0–255, timeline seconds): " +
      JSON.stringify(ranges) +
      ". Check source observations for intent. If accidental, correct exposure with separate editable style ranges at these times; keep deliberate mood and avoid grading an adjacent shot by mistake. All optional parameters are starting points only. Use temperature and tint only if bright surfaces should be neutral. Clipped detail cannot be recovered."
    );
  } catch {
    signal.throwIfAborted();
    return "";
  }
}
