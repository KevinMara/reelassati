import { isNativeMatteId, type NativeMatteId } from "./native-motion-mattes";
/** Validated data graph. This contract never executes native template source. */
export interface NativeTransformPose {
  center: [number, number];
  pivot: [number, number];
  scaleX: number;
  scaleY: number;
  angle: number;
  edges: number;
}
export interface NativeTransformSample extends NativeTransformPose {
  motionBlur: number;
  quality: number;
  shutterAngle: number;
  shutter?: NativeTransformPose[];
}
export interface NativeCropSample {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export interface NativeShapeFillSample {
  rgba: [number, number, number, number];
  center: [number, number];
  extent: [number, number];
  angle: number;
  border: number | null;
  write: [number, number];
}
interface NativeLumaMixSample {
  mix: number;
  softness: number;
}
interface NativeGradientSample {
  start: [number, number];
  end: [number, number];
  offset: number;
}
interface NativeDisplaceSample {
  amount: number;
}
export type NativeFrameNode =
  | { id: string; kind: "pixelCut"; a: string; b: string; samples: { incoming: boolean; block: number }[] }
  | { id: string; kind: "directionalBlur"; input: string; samples: { length: number; angle: number }[] }
  | { id: string; kind: "radialBlur"; input: string; samples: { strength: number }[] }
  | { id: string; kind: "gain"; input: string; samples: { gain: number }[] }
  | { id: string; kind: "linearGradient"; samples: NativeGradientSample[] }
  | { id: string; kind: "radialDisplace"; input: string; map: string; samples: NativeDisplaceSample[] }
  | { id: string; kind: "matte"; a: string; b: string; matteId: NativeMatteId; samples: { mix: number }[] }
  | { id: string; kind: "lumaMix"; a: string; b: string; map: string; samples: NativeLumaMixSample[] }
  | { id: string; kind: "crop"; input: string; samples: NativeCropSample[] }
  | {
      id: string;
      kind: "shapeFill";
      shape: "frame" | "rectangle" | "ellipse";
      samples: NativeShapeFillSample[];
    }
  | {
      id: string;
      kind: "mix" | "over" | "in";
      a: string;
      b: string;
      samples: { mix: number }[];
    }
  | {
      id: string;
      kind: "transform";
      input: string;
      nearest?: boolean;
      samples: NativeTransformSample[];
    };
export interface NativeFrameProgram {
  schema: "reel-native-frame-program-v1";
  frames: number;
  fps: number;
  inputs: ["input-0", "input-1"];
  output: string;
  nodes: NativeFrameNode[];
  admission: "requires-renderer-and-native-parity";
}

const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v))
    throw new Error("Invalid native graph record");
  return v as Record<string, unknown>;
};
const numeric = (v: unknown, min: number, max: number): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max)
    throw new Error("Invalid native graph number");
  return v;
};
const point = (v: unknown): [number, number] => {
  if (!Array.isArray(v) || v.length !== 2)
    throw new Error("Invalid native graph point");
  return [numeric(v[0], -1000, 1000), numeric(v[1], -1000, 1000)];
};
function readPose(s: Record<string, unknown>): NativeTransformPose {
  const edges = numeric(s.edges, 0, 3);
  if (!Number.isInteger(edges)) throw new Error("Invalid native edge mode");
  return {
    center: point(s.center), pivot: point(s.pivot),
    scaleX: numeric(s.scaleX, -1000, 1000),
    scaleY: numeric(s.scaleY, -1000, 1000),
    angle: numeric(s.angle, -100000, 100000), edges,
  };
}
/** Validate before allocating GPU resources. Forward references, cycles and
 * unknown image operations fail instead of becoming a generic effect. */
export function readNativeFrameProgram(value: unknown): NativeFrameProgram {
  const v = record(value);
  if (
    v.schema !== "reel-native-frame-program-v1" ||
    v.admission !== "requires-renderer-and-native-parity" ||
    !Array.isArray(v.inputs) ||
    v.inputs.join(",") !== "input-0,input-1"
  )
    throw new Error("Unsupported native graph contract");
  const frames = numeric(v.frames, 2, 18000),
    fps = numeric(v.fps, 0.1, 120);
  if (
    !Number.isInteger(frames) ||
    !Array.isArray(v.nodes) ||
    !v.nodes.length ||
    v.nodes.length > 64
  )
    throw new Error("Invalid native graph size");
  const ids = new Set(["input-0", "input-1"]);
  const input = (id: unknown) => {
    if (typeof id !== "string" || !ids.has(id))
      throw new Error("Unresolved or cyclic native image input");
    return id;
  };
  const rawNodes = v.nodes;
  const nodes: NativeFrameNode[] = rawNodes.map(raw => {
    const n = record(raw);
    if (
      typeof n.id !== "string" ||
      !/^node-\d{1,3}$/.test(n.id) ||
      ids.has(n.id) ||
      !Array.isArray(n.samples) ||
      n.samples.length !== frames
    )
      throw new Error("Invalid native graph node");
    let node: NativeFrameNode;
    if (n.kind === "pixelCut") {
      node = { id: n.id, kind: "pixelCut", a: input(n.a), b: input(n.b),
        samples: n.samples.map(raw => {
          const s = record(raw);
          if (typeof s.incoming !== "boolean") throw new Error("Invalid native cut source");
          return { incoming: s.incoming, block: numeric(s.block, 0, 1) };
        }),
      };
    } else if (n.kind === "directionalBlur") {
      node = { id: n.id, kind: "directionalBlur", input: input(n.input),
        samples: n.samples.map(raw => {
          const s = record(raw);
          return { length: numeric(s.length, 0, 4), angle: numeric(s.angle, -100000, 100000) };
        }),
      };
    } else if (n.kind === "radialBlur") {
      node = { id: n.id, kind: "radialBlur", input: input(n.input),
        samples: n.samples.map(s => ({ strength: numeric(record(s).strength, -1, 1) })),
      };
    } else if (n.kind === "gain") {
      node = { id: n.id, kind: "gain", input: input(n.input),
        samples: n.samples.map(s => ({ gain: numeric(record(s).gain, 0, 1024) })),
      };
    } else if (n.kind === "linearGradient") {
      node = { id: n.id, kind: "linearGradient", samples: n.samples.map(raw => {
        const s = record(raw), start = point(s.start), end = point(s.end);
        if (start[0] === end[0] && start[1] === end[1])
          throw new Error("Native gradient must cover a nonzero distance");
        return { start, end, offset: numeric(s.offset, -1000, 1000) };
      }) };
    } else if (n.kind === "radialDisplace") {
      node = { id: n.id, kind: "radialDisplace", input: input(n.input), map: input(n.map),
        samples: n.samples.map(s => ({ amount: numeric(record(s).amount, 0, 1) })),
      };
    } else if (n.kind === "matte") {
      if (!isNativeMatteId(n.matteId) || rawNodes.length !== 1)
        throw new Error("Unknown native image mask");
      node = {
        id: n.id, kind: "matte", a: input(n.a), b: input(n.b), matteId: n.matteId,
        samples: n.samples.map(s => ({ mix: numeric(record(s).mix, 0, 1) })),
      };
    } else if (n.kind === "lumaMix") {
      node = {
        id: n.id,
        kind: "lumaMix",
        a: input(n.a),
        b: input(n.b),
        map: input(n.map),
        samples: n.samples.map(rawSample => {
          const sample = record(rawSample);
          return { mix: numeric(sample.mix, 0, 1), softness: numeric(sample.softness, 0, 1) };
        }),
      };
    } else if (n.kind === "mix" || n.kind === "over" || n.kind === "in") {
      node = {
        id: n.id,
        kind: n.kind,
        a: input(n.a),
        b: input(n.b),
        // Preserve sub-pixel spline overshoot from the authored dissolve.
        // Normal/Over opacity still uses its strict unit range.
        samples: n.samples.map(s => ({ mix: n.kind === "mix"
          ? numeric(record(s).mix, -0.0001, 1.0001)
          : numeric(record(s).mix, 0, 1) })),
      };
    } else if (n.kind === "shapeFill") {
      if (n.shape !== "frame" && n.shape !== "rectangle" && n.shape !== "ellipse")
        throw new Error("Unsupported native mask shape");
      node = {
        id: n.id,
        kind: "shapeFill",
        shape: n.shape,
        samples: n.samples.map(rawSample => {
          const sample = record(rawSample);
          if (!Array.isArray(sample.rgba) || sample.rgba.length !== 4)
            throw new Error("Invalid native fill");
          const [red, green, blue, alpha] = sample.rgba.map(value => numeric(value, 0, 1));
          const [width, height] = point(sample.extent);
          const [position, length] = sample.write === undefined ? [0, 1] : point(sample.write);
          return {
            rgba: [red, green, blue, alpha],
            center: point(sample.center),
            extent: [numeric(width, 0, 100), numeric(height, 0, 100)],
            angle: numeric(sample.angle, -100000, 100000),
            border: sample.border === null ? null : numeric(sample.border, 0, 1),
            write: [numeric(position, 0, 1), numeric(length, 0, 1)],
          };
        }),
      };
    } else if (n.kind === "crop") {
      node = {
        id: n.id,
        kind: "crop",
        input: input(n.input),
        samples: n.samples.map(rawSample => {
          const s = record(rawSample);
          return {
            left: numeric(s.left, 0, 1000),
            right: numeric(s.right, 0, 1000),
            top: numeric(s.top, 0, 1000),
            bottom: numeric(s.bottom, 0, 1000),
          };
        }),
      };
    } else if (n.kind === "transform") {
      if (n.nearest !== undefined && typeof n.nearest !== "boolean")
        throw new Error("Invalid native transform filter");
      node = {
        id: n.id,
        kind: "transform",
        input: input(n.input),
        ...(n.nearest === undefined ? {} : { nearest: n.nearest }),
        samples: n.samples.map(rawSample => {
          const s = record(rawSample);
          const pose = readPose(s);
          const motionBlur = numeric(s.motionBlur, 0, 1);
          const quality = numeric(s.quality, 1, 128);
          const shutterAngle = numeric(s.shutterAngle, 0, 360);
          const sample = { ...pose, motionBlur, quality, shutterAngle };
          if (motionBlur === 0 && s.shutter === undefined) return sample;
          if (motionBlur !== 1 || !Number.isInteger(quality) || quality > 10 ||
              !Array.isArray(s.shutter) || s.shutter.length !== quality * 2 + 1)
            throw new Error("Invalid native motion blur samples");
          const shutter = s.shutter.map(v => readPose(record(v)));
          if (shutter.some(subframe => subframe.edges !== pose.edges))
            throw new Error("Variable native blur edge mode is unsupported");
          return { ...sample, shutter };
        }),
      };
    } else throw new Error("Native image operation is not implemented");
    ids.add(node.id);
    return node;
  });
  const output = input(v.output);
  if (output.startsWith("input-"))
    throw new Error("Native graph output must be an image operation");
  return {
    schema: "reel-native-frame-program-v1",
    frames,
    fps,
    inputs: ["input-0", "input-1"],
    output,
    nodes,
    admission: "requires-renderer-and-native-parity",
  };
}

/** Integer frames are exact samples; fractional preview positions interpolate
 * between them. Neither wall-clock time nor playback order changes the result. */
export function nativeSampleAt<
  T extends { mix: number } | NativeLumaMixSample | NativeGradientSample | NativeDisplaceSample | { gain: number } | { strength: number } | { length: number; angle: number } | NativeTransformSample | NativeCropSample | NativeShapeFillSample,
>(samples: T[], frame: number): T {
  if (!Number.isFinite(frame) || !samples.length)
    throw new Error("Invalid native frame time");
  const t = Math.max(0, Math.min(samples.length - 1, frame)),
    i = Math.floor(t),
    f = t - i;
  const a = samples[i],
    b = samples[Math.min(i + 1, samples.length - 1)];
  if (f === 0) return a;
  if ("length" in a && "length" in b)
    return { length: a.length + (b.length - a.length) * f, angle: a.angle + (b.angle - a.angle) * f } as T;
  if ("strength" in a && "strength" in b)
    return { strength: a.strength + (b.strength - a.strength) * f } as T;
  if ("gain" in a && "gain" in b) return { gain: a.gain + (b.gain - a.gain) * f } as T;
  if ("softness" in a && "softness" in b)
    return { mix: a.mix + (b.mix - a.mix) * f,
      softness: a.softness + (b.softness - a.softness) * f } as T;
  if ("mix" in a && "mix" in b)
    return { mix: a.mix + (b.mix - a.mix) * f } as T;
  if ("left" in a && "left" in b) {
    return {
      left: a.left + (b.left - a.left) * f,
      right: a.right + (b.right - a.right) * f,
      top: a.top + (b.top - a.top) * f,
      bottom: a.bottom + (b.bottom - a.bottom) * f,
    } as T;
  }
  const lerp = (a: number, b: number) => a + (b - a) * f;
  if ("amount" in a && "amount" in b) return { amount: lerp(a.amount, b.amount) } as T;
  if ("offset" in a && "offset" in b) {
    return {
      start: [lerp(a.start[0], b.start[0]), lerp(a.start[1], b.start[1])],
      end: [lerp(a.end[0], b.end[0]), lerp(a.end[1], b.end[1])],
      offset: lerp(a.offset, b.offset),
    } as T;
  }
  if ("rgba" in a && "rgba" in b) {
    return {
      rgba: a.rgba.map((channel, index) => lerp(channel, b.rgba[index])),
      center: [lerp(a.center[0], b.center[0]), lerp(a.center[1], b.center[1])],
      extent: [lerp(a.extent[0], b.extent[0]), lerp(a.extent[1], b.extent[1])],
      angle: lerp(a.angle, b.angle),
      border: a.border === null || b.border === null ? a.border : lerp(a.border, b.border),
      write: [lerp(a.write[0], b.write[0]), lerp(a.write[1], b.write[1])],
    } as T;
  }
  if (!("pivot" in a) || !("pivot" in b))
    throw new Error("Inconsistent native samples");
  const interpolate = (a: NativeTransformPose, b: NativeTransformPose): NativeTransformPose => ({
    center: [lerp(a.center[0], b.center[0]), lerp(a.center[1], b.center[1])],
    pivot: [lerp(a.pivot[0], b.pivot[0]), lerp(a.pivot[1], b.pivot[1])],
    scaleX: lerp(a.scaleX, b.scaleX), scaleY: lerp(a.scaleY, b.scaleY),
    angle: lerp(a.angle, b.angle), edges: a.edges,
  });
  const nextShutter = b.shutter;
  const shutter = a.shutter && nextShutter?.length === a.shutter.length
    ? a.shutter.map((pose, index) => interpolate(pose, nextShutter[index]))
    : a.shutter;
  return { ...a, ...interpolate(a, b), ...(shutter && {shutter}) } as T;
}
