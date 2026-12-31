import {
  normalizeVisual,
  visualClock,
  visualTransitionDuration,
  type VisualPose,
  type VisualEasing,
} from "@contracts/clip-visual";
import type { TimelineClip } from "@contracts/workspace";

const n = (v: number) => Number(v.toFixed(6)).toString();
const clamp = (s: string) => `clip(${s},0,1)`;
function ease(p: string, easing: VisualEasing) {
  return easing === "hold"
    ? "0"
    : easing === "ease-in"
      ? `pow(${p},2)`
      : easing === "ease-out"
        ? `(1-pow(1-${p},2))`
        : easing === "ease-in-out"
          ? `(pow(${p},2)*(3-2*${p}))`
          : p;
}

/** Fixed-size inverse affine sampling avoids dynamic scale/rotate frame clipping. */
export function visualRenderFilter(
  clip: TimelineClip,
  canvas?: { width: number; height: number },
  sampling?: { frameRate: number; firstSample: number }
): string {
  if (!clip.visual) return "";
  const v = normalizeVisual(clip.visual),
    clock = visualClock(clip),
    speed = clip.speed ?? 1;
  const progress = clamp(
    `(${n(clip.inPoint - clock.start)}+T*${n(speed)})/${n(clock.duration)}`
  );
  function curve(key: keyof VisualPose) {
    const keys = v.keyframes;
    if (!keys.length) return n(v[key]);
    let expr = n(keys[keys.length - 1][key]);
    for (let i = keys.length - 1; i > 0; i--) {
      const a = keys[i - 1],
        b = keys[i];
      const p = ease(
        clamp(`(${progress}-${n(a.at)})/${n(b.at - a.at)}`),
        a.easing
      );
      const value =
        a[key] === b[key]
          ? n(a[key])
          : `(${n(a[key])}+${n(b[key] - a[key])}*${p})`;
      if (a.easing === "hold" && sampling) {
        // A rounded fraction can shift a hard change by a whole frame.
        // Match the source sampler's first frame on or after the boundary.
        // T retains the original phase through trims and native batches.
        const { frameRate, firstSample } = sampling;
        const seconds = (clock.start - firstSample + b.at * clock.duration) / speed;
        const frame = Math.ceil(seconds * frameRate - 1e-7);
        expr = `if(lt(round(T*${frameRate}),${frame}),${n(a[key])},${expr})`;
      } else {
        expr = `if(lt(${progress},${n(b.at)}),${value},${expr})`;
      }
    }
    return expr;
  }
  const y = curve("y");
  let x = curve("x"),
    scale = curve("scale"),
    opacity = curve("opacity");
  const angle = `(${curve("rotation")}*PI/180)`;
  const reveals: string[] = [];
  const activeReveals: string[] = [];
  const span = clock.duration / speed;
  for (const [effect, distance] of [
    [
      v.entrance,
      `((${n(clip.inPoint - (v.entrance.at ?? clock.start))}+T*${n(speed)})/${n(clock.duration)})`,
    ],
    [
      v.exit,
      `((${n((v.exit.at ?? clock.start + clock.duration) - clip.inPoint)}-T*${n(speed)})/${n(clock.duration)})`,
    ],
  ] as const) {
    const q = clamp(
      `${distance}*${n(span / visualTransitionDuration(effect, clock.duration, speed))}`
    );
    if (effect.kind !== "none") activeReveals.push(`lt(${q},1)`);
    if (effect.kind === "dissolve" || effect.kind === "zoom")
      opacity = `(${opacity}*${q})`;
    if (effect.kind === "zoom") scale = `(${scale}*(0.8+0.2*${q}))`;
    if (effect.kind === "slide-left") x = `(${x}-100*(1-${q}))`;
    if (effect.kind === "slide-right") x = `(${x}+100*(1-${q}))`;
    if (effect.kind === "wipe-left") reveals.push(`lt(X,W*${q})`);
    if (effect.kind === "wipe-right") reveals.push(`gte(X,W*(1-${q}))`);
    if (effect.kind === "wipe-up") reveals.push(`lt(Y,H*${q})`);
    if (effect.kind === "wipe-down") reveals.push(`gte(Y,H*(1-${q}))`);
  }
  // Evaluate each curve once per channel; use pixel centers so flips keep edge pixels.
  const setup = `st(2,${x});st(3,${y});st(4,${scale});st(5,sin(${angle}));st(6,cos(${angle}));st(8,X+0.5-W/2-W*ld(2)/100);st(9,Y+0.5-H/2-H*ld(3)/100);`;
  const sx = `((ld(8)*ld(6)+ld(9)*ld(5))/ld(4)*${v.flipX ? -1 : 1}+W/2)`;
  const sy = `((-ld(8)*ld(5)+ld(9)*ld(6))/ld(4)*${v.flipY ? -1 : 1}+H/2)`;
  const coords = `${setup}st(0,${sx});st(1,${sy});`;
  const { left, right, top, bottom } = v.crop;
  const crop = `gte(ld(0),W*${n(left / 100)})*lt(ld(0),W*${n(1 - right / 100)})*gte(ld(1),H*${n(top / 100)})*lt(ld(1),H*${n(1 - bottom / 100)})`;
  let mask = "1";
  if (v.mask === "ellipse")
    mask = "lte(pow((ld(0)-W/2)/(W/2),2)+pow((ld(1)-H/2)/(H/2),2),1)";
  if (v.mask === "rounded" && v.radius > 0) {
    const rx = `W*${n(v.radius / 100)}`,
      ry = `H*${n(v.radius / 100)}`;
    mask = `lte(pow(max(abs(ld(0)-W/2)-(W/2-${rx}),0)/${rx},2)+pow(max(abs(ld(1)-H/2)-(H/2-${ry}),0)/${ry},2),1)`;
  }
  if (v.mask === "polygon") {
    const edges = v.polygon.flatMap((a, i) => {
      const b = v.polygon[(i + 1) % v.polygon.length];
      if (a.y === b.y) return [];
      const ax = n(a.x / 100),
        ay = n(a.y / 100),
        by = n(b.y / 100);
      return [
        `(not(eq(gt(H*${ay},ld(1)),gt(H*${by},ld(1))))*lt(ld(0),W*${ax}+(ld(1)-H*${ay})*W*${n((b.x - a.x) / 100)}/(H*${n((b.y - a.y) / 100)})))`,
      ];
    });
    mask = edges.length ? `mod(${edges.join("+")},2)` : "0";
  }
  const identity =
    !v.keyframes.length &&
    v.x === 0 &&
    v.y === 0 &&
    v.scale === 1 &&
    v.rotation === 0 &&
    v.opacity === 1 &&
    !v.flipX &&
    !v.flipY &&
    !Object.values(v.crop).some(Boolean) &&
    v.mask === "none" &&
    v.entrance.kind === "none" &&
    v.exit.kind === "none";
  if (identity) return "";
  // A rectangular inset wholly inside the canvas needs only its source
  // rectangle. Avoid sampling four channels of every transparent pixel,
  // especially on the phone-sized exports of magnified demonstrations.
  if (
    canvas &&
    v.mask === "polygon" &&
    v.polygon.length === 4 &&
    !v.keyframes.length &&
    v.rotation === 0 &&
    v.opacity === 1 &&
    !v.flipX &&
    !v.flipY &&
    !Object.values(v.crop).some(Boolean) &&
    v.entrance.kind === "none" &&
    v.exit.kind === "none"
  ) {
    const [a, b, c, d] = v.polygon;
    if (
      a.x === d.x &&
      b.x === c.x &&
      a.y === b.y &&
      c.y === d.y &&
      b.x > a.x &&
      c.y > a.y
    ) {
      const { width: w, height: h } = canvas;
      const left = Math.round((a.x * w) / 100),
        top = Math.round((a.y * h) / 100);
      const width = Math.round((b.x * w) / 100) - left,
        height = Math.round((c.y * h) / 100) - top;
      const outW = Math.round(width * v.scale),
        outH = Math.round(height * v.scale);
      const x = Math.round(w * (0.5 + v.x / 100) + (left - w / 2) * v.scale);
      const y = Math.round(h * (0.5 + v.y / 100) + (top - h / 2) * v.scale);
      if (
        Math.min(width, height, outW, outH) >= 2 &&
        x >= 0 &&
        y >= 0 &&
        x + outW <= w &&
        y + outH <= h
      ) {
        return `format=rgba,crop=${width}:${height}:${left}:${top},scale=${outW}:${outH}:flags=bicubic,setsar=1,pad=${w}:${h}:${x}:${y}:color=black@0`;
      }
    }
  }
  const dissolveOnly = [v.entrance.kind, v.exit.kind].every(
    kind => kind === "none" || kind === "dissolve"
  );
  const appendDissolves = (filters: string[]) => {
    if (v.entrance.kind === "none" && v.exit.kind === "none") return;
    filters.push("settb=AVTB");
    for (const [type, effect] of [
      ["in", v.entrance],
      ["out", v.exit],
    ] as const) {
      if (effect.kind === "none") continue;
      const duration = visualTransitionDuration(effect, clock.duration, speed);
      const anchor =
        type === "in"
          ? (effect.at ?? clock.start)
          : (effect.at ?? clock.start + clock.duration);
      const start =
        (anchor - clip.inPoint) / speed - (type === "out" ? duration : 0);
      const phase = Math.max(0, -start);
      if (phase) filters.push(`setpts=PTS+${n(phase)}/TB`);
      filters.push(
        `fade=t=${type}:st=${n(Math.max(0, start))}:d=${n(duration)}:alpha=1`
      );
      if (phase) filters.push(`setpts=PTS-${n(phase)}/TB`);
    }
  };
  const coveringAnimation =
    canvas &&
    canvas.width > 0 &&
    canvas.height > 0 &&
    canvas.width % 2 === 0 &&
    canvas.height % 2 === 0 &&
    v.keyframes.length > 0 &&
    [v, ...v.keyframes].every(
      pose =>
        pose.scale >= 1 + (2 * Math.abs(pose.x)) / 100 &&
        pose.scale >= 1 + (2 * Math.abs(pose.y)) / 100 &&
        pose.rotation === 0 &&
        pose.opacity === 1
    ) &&
    !v.flipX &&
    !v.flipY &&
    !Object.values(v.crop).some(Boolean) &&
    v.mask === "none" &&
    dissolveOnly;
  if (coveringAnimation) {
    // scale evaluates the same source-clock/easing curve once per frame. Even
    // dimensions keep the crop on whole pixels; the rounding error is
    // at most one output pixel per dimension. RGBA preserves source alpha.
    const zoom = scale.replace(/\bT\b/g, "t");
    const width = `2*round(${canvas!.width}*(${zoom})/2)`;
    const height = `2*round(${canvas!.height}*(${zoom})/2)`;
    const shiftX = x.replace(/\bT\b/g, "t");
    const shiftY = y.replace(/\bT\b/g, "t");
    // crop caches iw/ih from configuration even when scale resizes a later
    // frame. Derive its per-frame offsets from the same curve, not cached sizes.
    // Each segment interpolates all pose components with the same easing.
    // Coverage is a convex constraint, so covered endpoints cover every frame.
    const filters = [
      `format=rgba,scale=w='${width}':h='${height}':eval=frame:flags=bilinear,crop=${canvas!.width}:${canvas!.height}:x='(${width}-${canvas!.width})/2-${canvas!.width}*(${shiftX})/100':y='(${height}-${canvas!.height})/2-${canvas!.height}*(${shiftY})/100',setsar=1`,
    ];
    // Dissolves affect only alpha and can run on the fixed-size output.
    appendDissolves(filters);
    return filters.join(",");
  }
  // Plain animated pans can expose canvas edges. A fixed transparent work
  // surface keeps those edges without evaluating the affine curve for every
  // channel of every pixel. Bound its area; large poses keep inverse sampling.
  const poses = [v, ...v.keyframes];
  const paddedWidth = canvas
    ? 2 *
      Math.ceil(
        (canvas.width * Math.max(1, ...poses.map(p => p.scale)) +
          (2 * canvas.width * Math.max(...poses.map(p => Math.abs(p.x)))) /
            100 +
          4) /
          2
      )
    : 0;
  const paddedHeight = canvas
    ? 2 *
      Math.ceil(
        (canvas.height * Math.max(1, ...poses.map(p => p.scale)) +
          (2 * canvas.height * Math.max(...poses.map(p => Math.abs(p.y)))) /
            100 +
          4) /
          2
      )
    : 0;
  if (
    canvas &&
    canvas.width > 0 &&
    canvas.height > 0 &&
    canvas.width % 2 === 0 &&
    canvas.height % 2 === 0 &&
    v.keyframes.length > 0 &&
    poses.every(p => p.rotation === 0 && p.opacity === 1) &&
    !v.flipX &&
    !v.flipY &&
    !Object.values(v.crop).some(Boolean) &&
    v.mask === "none" &&
    dissolveOnly &&
    paddedWidth * paddedHeight <= canvas.width * canvas.height * 4
  ) {
    const zoom = scale.replace(/\bT\b/g, "t"),
      shiftX = x.replace(/\bT\b/g, "t"),
      shiftY = y.replace(/\bT\b/g, "t");
    const filters = [
      `format=rgba,scale=w='max(2,2*round(${canvas.width}*(${zoom})/2))':h='max(2,2*round(${canvas.height}*(${zoom})/2))':eval=frame:flags=bilinear,pad=${paddedWidth}:${paddedHeight}:(ow-iw)/2:(oh-ih)/2:color=black@0:eval=frame,crop=${canvas.width}:${canvas.height}:x='(${paddedWidth}-${canvas.width})/2-${canvas.width}*(${shiftX})/100':y='(${paddedHeight}-${canvas.height})/2-${canvas.height}*(${shiftY})/100',setsar=1`,
    ];
    appendDissolves(filters);
    return filters.join(",");
  }
  const plainGeometry =
    !v.keyframes.length &&
    v.x === 0 &&
    v.y === 0 &&
    v.scale === 1 &&
    v.rotation === 0 &&
    !Object.values(v.crop).some(Boolean) &&
    v.mask === "none";
  // Static contained logos need only scale + transparent padding, rather than
  // an inverse transform evaluated for every pixel of every exported frame.
  const scaledWidth = canvas
    ? Math.max(1, Math.round(canvas.width * v.scale))
    : 0;
  const scaledHeight = canvas
    ? Math.max(1, Math.round(canvas.height * v.scale))
    : 0;
  const leftPad = canvas
    ? Math.round(canvas.width * (0.5 + v.x / 100) - scaledWidth / 2)
    : 0;
  const topPad = canvas
    ? Math.round(canvas.height * (0.5 + v.y / 100) - scaledHeight / 2)
    : 0;
  const containedPose =
    canvas &&
    !v.keyframes.length &&
    v.scale < 1 &&
    v.rotation === 0 &&
    !v.flipX &&
    !v.flipY &&
    !Object.values(v.crop).some(Boolean) &&
    v.mask === "none" &&
    leftPad >= 0 &&
    topPad >= 0 &&
    leftPad + scaledWidth <= canvas.width &&
    topPad + scaledHeight <= canvas.height;
  // A static enlarged crop is also affine without per-pixel expressions.
  // Restrict this path to a source that covers the whole canvas; off-canvas
  // transparency, rotations, masks and animated poses retain inverse sampling.
  const coveringPose =
    canvas &&
    !v.keyframes.length &&
    v.scale > 1 &&
    v.rotation === 0 &&
    !v.flipX &&
    !v.flipY &&
    !Object.values(v.crop).some(Boolean) &&
    v.mask === "none" &&
    leftPad <= 0 &&
    topPad <= 0 &&
    leftPad + scaledWidth >= canvas.width &&
    topPad + scaledHeight >= canvas.height;
  if ((plainGeometry || containedPose || coveringPose) && dissolveOnly) {
    const filters = ["format=rgba"];
    if (v.flipX) filters.push("hflip");
    if (v.flipY) filters.push("vflip");
    if (containedPose)
      filters.push(
        `scale=${scaledWidth}:${scaledHeight}:flags=bilinear`,
        `pad=${canvas!.width}:${canvas!.height}:${leftPad}:${topPad}:color=black@0`
      );
    if (coveringPose)
      filters.push(
        `scale=${scaledWidth}:${scaledHeight}:flags=bilinear`,
        `crop=${canvas!.width}:${canvas!.height}:${-leftPad}:${-topPad}`
      );
    if (v.opacity !== 1) filters.push(`colorchannelmixer=aa=${n(v.opacity)}`);
    appendDissolves(filters);
    return filters.join(",");
  }
  const alphaOnlyGeometry = plainGeometry && !v.flipX && !v.flipY;
  const transitionEnable =
    alphaOnlyGeometry && v.opacity === 1
      ? `:enable='${activeReveals.join("+").replace(/\bT\b/g, "t") || "0"}'`
      : "";
  if (
    alphaOnlyGeometry &&
    [v.entrance.kind, v.exit.kind].every(
      kind => kind === "none" || kind === "dissolve" || kind.startsWith("wipe-")
    )
  ) {
    // A wipe changes alpha, not source coordinates. Avoid evaluating inverse
    // affine transforms for four channels of every pixel, including all frames
    // after a short entrance has finished. Keep the general sampler for poses,
    // masks, flips and moving transitions. The same source-clock expressions
    // govern the alpha and the per-frame bypass, including split handles.
    return `format=gbrap,geq=interpolation=nearest:r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opacity})${reveals.length ? `*${reveals.join("*")}` : ""}'${transitionEnable},format=rgba`;
  }
  return `format=gbrap,geq=r='${coords}r(ld(0)-0.5,ld(1)-0.5)':g='${coords}g(ld(0)-0.5,ld(1)-0.5)':b='${coords}b(ld(0)-0.5,ld(1)-0.5)':a='${coords}alpha(ld(0)-0.5,ld(1)-0.5)*(${opacity})*(${crop})*(${mask})${reveals.length ? `*${reveals.join("*")}` : ""}'${transitionEnable},format=rgba`;
}

/** Blend RGB in sRGB, then restore the transformed upper alpha before compositing.
 * Masks, fades, contain padding and timeline gaps retain the lower layer. */
export function visualCompositeFilters(
  clip: TimelineClip,
  lower: string,
  upper: string,
  output: string,
  frameRate?: number,
  rgb = false
): string[] {
  // The constant-rate export canvas has an exact integer frame clock. Testing
  // float seconds instead can disable both clips at a cut (399/30 is evaluated
  // just below 13.3 by FFmpeg). Ceil preserves the half-open [start, end) interval;
  // the tiny tolerance only removes arithmetic noise at integer frame edges.
  // Derive the index from the canvas timestamp, not filter input count: a
  // framesync filter can receive additional events from a fractional clip start.
  const frame = (seconds: number) => Math.ceil(seconds * frameRate! - 1e-7);
  const enable =
    frameRate && Number.isFinite(frameRate) && frameRate > 0
      ? `gte(round(t*${frameRate}),${frame(clip.start)})*lt(round(t*${frameRate}),${frame(clip.start + clip.duration)})`
      : `gte(t,${n(clip.start)})*lt(t,${n(clip.start + clip.duration)})`;
  const mode = normalizeVisual(clip.visual).blendMode;
  const overlay = (a: string, b: string) =>
    `[${a}][${b}]overlay=${rgb ? "format=rgb:" : ""}eof_action=pass:repeatlast=0:enable='${enable}'[${output}]`;
  if (mode === "normal") return [overlay(lower, upper)];
  const p = output;
  return [
    `[${lower}]split[${p}under][${p}bg]`,
    // A scaler before this split can negotiate an opaque RGB pixel format
    // with the blend branch. Pin alpha here so the matte survives both paths.
    `[${upper}]format=rgba,split[${p}color][${p}a]`,
    `[${p}a]alphaextract[${p}alpha]`,
    `[${p}bg]format=gbrp[${p}bgrgb]`,
    `[${p}color]format=gbrp[${p}rgb]`,
    `[${p}bgrgb][${p}rgb]blend=all_mode=${mode}:eof_action=pass:repeatlast=0[${p}blend]`,
    `[${p}blend][${p}alpha]alphamerge[${p}merged]`,
    overlay(`${p}under`, `${p}merged`),
  ];
}
