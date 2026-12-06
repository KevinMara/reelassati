import { fields, resolvedFusionTools } from "./fusion-setting.mjs";
import { fusionParameterEvaluator } from "./fusion-curves.mjs";

/** Compile verified data operations to a neutral, sampled render graph.
 * This is a conversion artifact, not catalog admission or a parity certificate.
 * Preserve original group pin order even when it differs from A-to-B convention.
 */
export function compileFusionFrameProgram(
  root,
  { frames = 180, fps = 30, sourceClock } = {}
) {
  if (
    !Number.isInteger(frames) ||
    frames < 2 ||
    frames > 18000 ||
    !Number.isFinite(fps) ||
    fps <= 0 ||
    fps > 120
  )
    throw new Error("Invalid native reference clock");
  const tools = resolvedFusionTools(root);
  const groups = Object.values(fields(fields(root).Tools)).filter(n =>
    ["GroupOperator", "MacroOperator"].includes(n.tag)
  );
  if (groups.length !== 1)
    throw new Error("A single explicit native root group is required");
  const group = groups[0],
    external = new Map();
  const inputs = Object.entries(fields(fields(group).Inputs)).filter(
    ([, n]) =>
      n?.tag === "InstanceInput" &&
      ["Input", "Foreground", "Background"].includes(fields(n).Source)
  );
  if (inputs.length !== 2)
    throw new Error("Exactly two authored image inputs are required");
  inputs.forEach(([, n], index) => {
    const p = fields(n),
      key = `${p.SourceOp}.${p.Source}`;
    if (external.has(key)) throw new Error("Duplicate native image pin");
    external.set(key, `input-${index}`);
  });
  const outputs = Object.values(fields(fields(group).Outputs));
  if (
    outputs.length !== 1 ||
    outputs[0].tag !== "InstanceOutput" ||
    fields(outputs[0]).Source !== "Output"
  )
    throw new Error("A single explicit native image output is required");
  if (
    sourceClock &&
    (!Number.isInteger(sourceClock.frames) ||
      !Number.isInteger(sourceClock.lastFrame) ||
      sourceClock.lastFrame < 1 ||
      sourceClock.lastFrame >= sourceClock.frames)
  )
    throw new Error("Invalid authored transition window");
  const evaluator = fusionParameterEvaluator(root, {
    frames: sourceClock?.frames ?? frames,
  });
  // Keep the original curve clock when a reference includes a settled tail.
  const input = (name, key, time, fallback) =>
    evaluator.input(
      name,
      key,
      sourceClock ? (time * sourceClock.lastFrame) / (frames - 1) : time,
      fallback
    );
  const ids = new Map(),
    visiting = new Set(),
    nodes = [];
  const number = (name, key, frame, fallback) => {
    const v = input(name, key, frame, fallback);
    if (typeof v !== "number" || !Number.isFinite(v))
      throw new Error(`Invalid numeric input ${name}.${key}`);
    return v;
  };
  const point = (name, key, frame, fallback = [.5, .5]) => {
    const v = fields(
      input(name, key, frame, {
        tag: null,
        entries: { 1: fallback[0], 2: fallback[1] },
      })
    );
    if (![v[1], v[2]].every(Number.isFinite))
      throw new Error(`Invalid point ${name}.${key}`);
    return [v[1], v[2]];
  };
  function append(record) {
    const id = `node-${nodes.length}`;
    nodes.push({ id, ...record });
    return id;
  }
  function shapeMask(link, colors, seen = new Set()) {
    const mask = fields(link),
      id = mask.SourceOp,
      tool = tools.get(id);
    if (!tool || mask.Source !== "Mask" || !["RectangleMask", "EllipseMask"].includes(tool.tag))
      throw new Error("Unsupported native background mask");
    if (seen.has(id)) throw new Error("Cyclic native mask graph");
    const source = fields(fields(tool).Inputs);
    const maskKeys = [
      "Filter", "MaskWidth", "MaskHeight", "PixelAspect", "UseFrameFormatSettings",
      "ClippingMode", "Center", "Width", "Height", "Angle", "Solid", "BorderWidth",
      "EffectMask", "WritePosition", "WriteLength",
    ];
    if (Object.keys(source).some(key => !maskKeys.includes(key)))
      throw new Error("Native mask contains an unverified input");
    const centerModifier = fields(source.Center).SourceOp;
    const centerUsesVector = !fields(source.Center).Expression &&
      tools.get(centerModifier)?.tag === "Vector";
    const white = [1, 1, 1, 1];
    const shape = {
      kind: "shapeFill",
      shape: tool.tag === "RectangleMask" ? "rectangle" : "ellipse",
      samples: Array.from({ length: frames }, (_, t) => {
        const aspect = fields(input(id, "PixelAspect", t, {
          tag: null, entries: { 1: 1, 2: 1 },
        }));
        const solid = number(id, "Solid", t, 1);
        const writes = source.WritePosition || source.WriteLength;
        if (number(id, "UseFrameFormatSettings", t, 1) !== 1 ||
          aspect[1] !== 1 || aspect[2] !== 1 ||
          input(id, "ClippingMode", t, "None") !== "None" ||
          input(id, "Filter", t, "Fast Gaussian") !== "Fast Gaussian" ||
          ![0, 1].includes(solid) ||
          (writes && (tool.tag !== "EllipseMask" || solid !== 0)))
          throw new Error("Unsupported native mask format");
        const center = point(id, "Center", t);
        if (centerUsesVector) {
          // A mask's Vector distance is measured against source width, even
          // for its Y component. Direct Center coordinates are normalized.
          const width = number(id, "MaskWidth", t, 1920);
          const height = number(id, "MaskHeight", t, 1080);
          if (width <= 0 || height <= 0)
            throw new Error("Invalid native mask dimensions");
          const origin = point(centerModifier, "Origin", t);
          center[1] = origin[1] + (center[1] - origin[1]) * width / height;
        }
        const height = number(id, "Height", t, .5);
        const width = tool.tag === "EllipseMask" && fields(source.Width).Expression === "Height"
          ? height
          : number(id, "Width", t, .5);
        return {
          rgba: source.EffectMask || !colors ? white : colors[t],
          center,
          extent: [width, height],
          angle: number(id, "Angle", t, 0),
          border: solid ? null : number(id, "BorderWidth", t, 0),
          write: [number(id, "WritePosition", t, 0), number(id, "WriteLength", t, 1)],
        };
      }),
    };
    if (!source.EffectMask) return shape;
    seen.add(id);
    // Fusion's default mask Paint Mode is Merge. Source chains with an
    // explicit non-default mode fail the input allowlist above.
    const base = append(shapeMask(source.EffectMask, null, seen));
    seen.delete(id);
    const samples = Array.from({ length: frames }, () => ({ mix: 1 }));
    const union = { kind: "over", a: base, b: append(shape), samples };
    if (!colors) return union;
    return {
      kind: "in", a: append(union), b: append(frameFill(colors)), samples,
    };
  }
  function frameFill(colors) {
    return {
      kind: "shapeFill",
      shape: "frame",
      samples: colors.map(rgba => ({ rgba, center: [.5, .5], extent: [1, 1], angle: 0, border: null, write: [0, 1] })),
    };
  }
  function shapeFill(name) {
    if (input(name, "Type", 0, "Solid") === "Gradient") {
      return {
        kind: "linearGradient",
        samples: Array.from({ length: frames }, (_, t) => {
          if (input(name, "Type", t, "Solid") !== "Gradient" ||
              number(name, "UseFrameFormatSettings", t, 1) !== 1 ||
              input(name, "Repeat", t, "Once") !== "Repeat")
            throw new Error("Unsupported native gradient parameters");
          return {
            start: point(name, "Start", t, [0, .5]),
            end: point(name, "End", t),
            offset: number(name, "Offset", t, 0),
          };
        }),
      };
    }
    const colors = Array.from({ length: frames }, (_, t) => {
      if (number(name, "UseFrameFormatSettings", t, 1) !== 1 ||
        input(name, "Type", t, "Solid") !== "Solid")
        throw new Error("Unsupported native background format or gradient");
      return ["Red", "Green", "Blue", "Alpha"].map((key, index) =>
        number(name, "TopLeft" + key, t, index === 3 ? 1 : 0));
    });
    const mask = fields(fields(tools.get(name)).Inputs).EffectMask;
    return mask ? shapeMask(mask, colors) : frameFill(colors);
  }
  function imageInput(name, key) {
    if (external.has(`${name}.${key}`)) return external.get(`${name}.${key}`);
    const node = tools.get(name);
    return imageLink(fields(fields(node).Inputs)[key], `${name}.${key}`,
      node.tag === "Transform" && key === "Input");
  }
  function imageLink(link, label, allowMask) {
    const p = fields(link);
    if (allowMask && p.Source === "Mask" && typeof p.SourceOp === "string") {
      if (!ids.has(p.SourceOp)) ids.set(p.SourceOp, append(shapeMask(link, null)));
      return ids.get(p.SourceOp);
    }
    if (p.Source !== "Output" || typeof p.SourceOp !== "string")
      throw new Error(`Unresolved native image input ${label}`);
    return compile(p.SourceOp);
  }
  function compile(name) {
    if (visiting.has(name)) throw new Error("Cyclic native image graph");
    if (ids.has(name)) return ids.get(name);
    const node = tools.get(name);
    if (!node) throw new Error(`Unresolved native image node ${name}`);
    const dissolve = node.tag === "Dissolve" || node.tag === "ReelUnitDissolve";
    const luma = node.tag === "Dissolve" && input(name, "Operation", 0, "DFTDissolve") === "DFTLumaRamp";
    if (!dissolve && !["Transform", "Merge", "Background", "BrightnessContrast", "ReelRadialBlur", "DirectionalBlur", "Displace"].includes(node.tag))
      throw new Error(`Native renderer operation not implemented: ${node.tag}`);
    visiting.add(name);
    const allowed =
      node.tag === "Background"
        ? ["Type", "EffectMask", "GlobalOut", "Width", "Height", "UseFrameFormatSettings",
            "Gamut.SLogVersion", ...(input(name, "Type", 0, "Solid") === "Gradient"
              ? ["Start", "End", "Offset", "Repeat"]
              : ["TopLeftRed", "TopLeftGreen", "TopLeftBlue", "TopLeftAlpha"])]
        : node.tag === "Displace"
        ? ["Input", "Foreground", "RefractionStrength"]
        : node.tag === "DirectionalBlur"
        ? ["Input", "Length", "Angle"]
        : node.tag === "ReelRadialBlur"
        ? ["Input", "Amount", "Strength"]
        : node.tag === "BrightnessContrast"
        ? ["Input", "Gain"]
        : luma
        ? ["Background", "Foreground", "Mix", "Operation", "Map", "DFTLumaRamp.Softness"]
        : dissolve
        ? ["Background", "Foreground", "Mix"]
        : node.tag === "Merge"
          ? [
              "Background",
              "Foreground",
              "Blend",
              "PerformDepthMerge",
              "ApplyMode",
              "Operator",
              "Center",
              "Size",
              "Angle",
              "FlipHoriz",
              "FlipVert",
            ]
          : [
              "Input",
              "Center",
              "Pivot",
              "Size",
              "Aspect",
              "XSize",
              "YSize",
              "UseSizeAndAspect",
              "ReferenceSize",
              "Angle",
              "Edges",
              "MotionBlur",
              "FilterMethod",
              "Quality",
              "ShutterAngle",
              "FlipHoriz",
              "FlipVert",
            ];
    for (const [key, value] of Object.entries(fields(fields(node).Inputs)))
      if (!allowed.includes(key) && Object.keys(fields(value)).length)
        throw new Error(
          `Native renderer input not implemented: ${node.tag}.${key}`
        );
    let record;
    if (node.tag === "Background") {
      if (input(name, "Type", 0, "Solid") === "Gradient" && fields(fields(node).Inputs).EffectMask)
        throw new Error("A native gradient with a mask requires a separate renderer operation");
      record = shapeFill(name);
    } else if (node.tag === "Displace") {
      record = { kind: "radialDisplace", input: imageInput(name, "Input"),
        map: imageInput(name, "Foreground"),
        samples: Array.from({ length: frames }, (_, t) => {
          const strength = number(name, "RefractionStrength", t, .1);
          if (strength < 0 || strength > 1)
            throw new Error("Unsupported native radial refraction strength");
          // Calibrated against the authored Resolve radial operator on a coordinate plate.
          return { amount: .51 * strength };
        }),
      };
    } else if (node.tag === "DirectionalBlur") {
      record = { kind: "directionalBlur", input: imageInput(name, "Input"),
        samples: Array.from({ length: frames }, (_, t) => ({
          length: number(name, "Length", t, 0), angle: number(name, "Angle", t, 0),
        })),
      };
    } else if (node.tag === "ReelRadialBlur") {
      record = { kind: "radialBlur", input: imageInput(name, "Input"),
        samples: Array.from({ length: frames }, (_, t) => ({
          strength: number(name, "Amount", t, 0) * number(name, "Strength", t, 1),
        })),
      };
    } else if (node.tag === "BrightnessContrast") {
      record = {
        kind: "gain",
        input: imageInput(name, "Input"),
        samples: Array.from({ length: frames }, (_, t) => ({
          gain: number(name, "Gain", t, 1),
        })),
      };
    } else if (dissolve) {
      const transitions = Object.values(fields(fields(node).Transitions));
      if (luma ? transitions.length > 0 && !transitions.includes("DFTLumaRamp")
        : transitions.some(v => v !== "DFTDissolve"))
        throw new Error("Native custom dissolve plug-in is not implemented");
      const map = luma
        ? imageLink(fields(fields(node).Inputs).Map, `${name}.Map`, true)
        : null;
      record = {
        ...(luma ? { kind: "lumaMix", map } : { kind: "mix" }),
        a: imageInput(name, "Background"),
        b: imageInput(name, "Foreground"),
        samples: Array.from({ length: frames }, (_, t) => {
          if (luma && input(name, "Operation", t, "DFTDissolve") !== "DFTLumaRamp")
            throw new Error("Unsupported native gradient wipe mode");
          const mix = number(name, "Mix", t, 0.5);
          if (luma) return { mix, softness: number(name, "DFTLumaRamp.Softness", t, 0.2) };
          return { mix: node.tag === "ReelUnitDissolve" ? Math.max(0, Math.min(1, mix)) : mix };
        }),
      };
    } else if (node.tag === "Merge") {
      const background = imageInput(name, "Background");
      let foreground = imageInput(name, "Foreground");
      // Fusion's Merge sizing controls transform only the foreground before
      // compositing (Fusion manual, Composite Nodes / Foreground Sizing).
      // Keep that operation separate so input order and alpha remain explicit.
      const sourceInputs = fields(fields(node).Inputs);
      if (
        ["Center", "Size", "Angle", "FlipHoriz", "FlipVert"].some(
          key => sourceInputs[key]
        )
      ) {
        const transformId = `node-${nodes.length}`;
        nodes.push({
          id: transformId,
          kind: "transform",
          input: foreground,
          samples: Array.from({ length: frames }, (_, t) => {
            const size = number(name, "Size", t, 1),
              flipX = number(name, "FlipHoriz", t, 0),
              flipY = number(name, "FlipVert", t, 0);
            if (size < 0 || ![0, 1].includes(flipX) || ![0, 1].includes(flipY))
              throw new Error("Invalid native merge sizing or flip mode");
            return {
              center: point(name, "Center", t),
              pivot: [0.5, 0.5],
              scaleX: size * (flipX ? -1 : 1),
              scaleY: size * (flipY ? -1 : 1),
              angle: number(name, "Angle", t, 0),
              edges: 0,
              motionBlur: 0,
              quality: 2,
              shutterAngle: 180,
            };
          }),
        });
        foreground = transformId;
      }
      const operator = input(name, "Operator", 0, "Over");
      const operators = { Over: "over", In: "in" };
      if (!Object.hasOwn(operators, operator))
        throw new Error("Native merge operator requires a separate implementation");
      record = {
        kind: operators[operator],
        a: background,
        b: foreground,
        samples: Array.from({ length: frames }, (_, t) => {
          if (
            number(name, "PerformDepthMerge", t, 0) !== 0 ||
            input(name, "ApplyMode", t, "Normal") !== "Normal" ||
            input(name, "Operator", t, "Over") !== operator
          )
            throw new Error(
              "Native merge mode requires a separate implementation"
            );
          return { mix: number(name, "Blend", t, 1) };
        }),
      };
    } else {
      const filter = fields(fields(node).Inputs).FilterMethod;
      const poseAt = t => {
        // Fusion displays Center and Pivot in pixels when Reference Size is on.
        // The serialized coordinates are still normalized. Explicit custom
        // reference dimensions remain unsupported by the input allowlist.
        const referenceSize = number(name, "ReferenceSize", t, 0);
        if (referenceSize !== 0 && referenceSize !== 1)
          throw new Error("Unsupported native transform reference size mode");
        const linked = number(name, "UseSizeAndAspect", t, 1),
          size = number(name, "Size", t, 1),
          aspect = number(name, "Aspect", t, 1);
        const flipX = number(name, "FlipHoriz", t, 0),
          flipY = number(name, "FlipVert", t, 0);
        if (
          ![0, 1].includes(linked) ||
          ![0, 1].includes(flipX) ||
          ![0, 1].includes(flipY) ||
          (linked && aspect <= 0)
        )
          throw new Error("Invalid native transform aspect or flip mode");
        return {
          center: point(name, "Center", t),
          pivot: point(name, "Pivot", t),
          scaleX:
            (linked
              ? size * Math.max(1, aspect)
              : number(name, "XSize", t, 1)) * (flipX ? -1 : 1),
          scaleY:
            (linked
              ? size / Math.min(1, aspect)
              : number(name, "YSize", t, 1)) * (flipY ? -1 : 1),
          angle: number(name, "Angle", t, 0),
          edges: number(name, "Edges", t, 0),
        };
      };
      record = {
        kind: "transform",
        input: imageInput(name, "Input"),
        ...(filter ? { nearest: true } : {}),
        samples: Array.from({ length: frames }, (_, t) => {
          if (filter && number(name, "FilterMethod", t, -1) !== 0)
            throw new Error("Unsupported native transform filter");
          const pose = poseAt(t);
          const motionBlur = number(name, "MotionBlur", t, 0);
          const quality = number(name, "Quality", t, 2);
          const shutterAngle = number(name, "ShutterAngle", t, 180);
          if (motionBlur !== 0 && motionBlur !== 1)
            throw new Error("Unsupported native motion blur mode");
          if (!motionBlur)
            return { ...pose, motionBlur, quality, shutterAngle };
          if (
            !Number.isInteger(quality) ||
            quality < 1 ||
            quality > 10 ||
            shutterAngle < 0 ||
            shutterAngle > 360
          )
            throw new Error("Unsupported native shutter settings");
          // Fusion samples both sides of the frame. Evaluate the actual source
          // splines at those times, including the two edges of the exposure.
          const shutter = Array.from({ length: quality * 2 + 1 }, (_, i) =>
            poseAt(t + ((i / (2 * quality) - 0.5) * shutterAngle) / 360)
          );
          return { ...pose, motionBlur, quality, shutterAngle, shutter };
        }),
      };
    }
    const id = append(record);
    ids.set(name, id);
    visiting.delete(name);
    return id;
  }
  const output = compile(fields(outputs[0]).SourceOp);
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
