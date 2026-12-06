import { describe, it, expect } from "vitest";
import {
  nativeTransitionProgram,
  nativeTransitionDefinitions,
  nativeTransitionIds,
} from "@contracts/native-transition-program";
import { TRANSITION_PRESETS } from "@contracts/transition-presets";
describe("authored native transition clocks", () => {
  it("keeps the authored mask, edge motion and blend clock of the luma wipes", () => {
    const directions = ["from-left", "from-right", "from-top", "from-bottom"] as const;
    for (const direction of directions) {
      const { nodes } = nativeTransitionProgram(`luma-wipe-${direction}`, 48, 30);
      const mask = nodes[0], blend = nodes.at(-1);
      if (mask.kind !== "shapeFill" || blend?.kind !== "lumaMix")
        throw Error("Missing authored wipe mask or blend");
      expect(mask.samples[24].extent[0]).toBeCloseTo(1 - 24 / 47, 7);
      expect(mask.samples[24].center[0]).toBeCloseTo(mask.samples[24].extent[0] / 2, 7);
      expect(blend.samples[5].softness).toBe(0.2);
      expect(blend.map).toBe(nodes.at(-2)?.id);
    }
    const blinds = nativeTransitionProgram("luma-blinds-left-to-right", 48, 30);
    const tiledMasks = blinds.nodes.filter(node => node.kind === "transform");
    expect(tiledMasks.map(node => node.nearest)).toEqual([true, true]);
    expect(tiledMasks.map(node => node.samples[24].edges)).toEqual([1, 1]);
    const vertical = nativeTransitionProgram("luma-blinds-bottom-to-top", 48, 30);
    expect(vertical.nodes.filter(node => node.kind === "transform")
      .map(node => node.samples[24].angle)).toEqual([90, 90]);
    const opening = nativeTransitionProgram("luma-blinds-opening", 48, 30);
    expect(opening.nodes.filter(node => node.kind === "transform")
      .map(node => node.samples[24].scaleX)).toEqual([0.125, -0.125]);
    for (const candidate of TRANSITION_PRESETS.filter(p => p.kind.startsWith("native-luma-"))) {
      expect(TRANSITION_PRESETS.filter(p =>
        p.name === candidate.name && p.duration === candidate.duration
      )).toHaveLength(1);
    }
  });
  it("spreads the native layered panel motion across the chosen editor duration", () => {
    const preset = TRANSITION_PRESETS.find(p => p.kind === "native-layered-panel-reveal");
    expect(preset?.duration).toBe(1.2);
    for (const frames of [14, 36, 63]) {
      const { nodes } = nativeTransitionProgram("layered-panel-reveal", frames, 30);
      const cut = nodes.find(node => node.kind === "mix");
      const panels = nodes.filter(node => node.kind === "shapeFill");
      expect(panels).toHaveLength(3);
      if (cut?.kind !== "mix") throw Error("Missing authored shot change");
      const cross = cut.samples.findIndex(sample => sample.mix >= 0.5);
      expect(cross / (frames - 1)).toBeGreaterThan(0.5);
      expect(cross / (frames - 1)).toBeLessThan(0.7);
      expect(cut.samples.at(-1)?.mix).toBe(1);
      expect(panels.every(panel =>
        new Set(panel.samples.map(sample => sample.center[1])).size > 4
      )).toBe(true);
    }
  });
  it("uses the Motion pixel scale and cuts to the incoming image on its authored frame", () => {
    const node = nativeTransitionProgram("mosaic-cut-fast", 60, 30).nodes[0];
    if (node.kind !== "pixelCut") throw Error("Missing pixel cut");
    expect(node.samples[15].block).toBe(0);
    expect(node.samples[28].block).toBeCloseTo(76 / 1920, 8);
    expect(node.samples[30]).toEqual({ incoming: false, block: 100 / 1920 });
    expect(node.samples[31]).toEqual({ incoming: true, block: 100 / 1920 });
    expect(node.samples[37]).toEqual({ incoming: true, block: 0 });
  });
  it("keeps the short zoom exposure on the source clock", () => {
    const graph = nativeTransitionProgram("focus-rush-in", 61, 30);
    const node = graph.nodes.at(-1);
    if (node?.kind !== "radialBlur") throw Error("Missing radial exposure");
    const strength = node.samples.map(s => s.strength);
    expect(strength[0]).toBe(0);
    expect(strength[60]).toBe(0);
    expect(Math.max(...strength.map(Math.abs))).toBeCloseTo(0.272757, 5);
    expect(graph.nodes.some(n => n.kind === "over")).toBe(true);
  });
  it("finishes a diagonal pan on an integer wrap in both dimensions", () => {
    const graph = nativeTransitionProgram("streak-pan-up-diagonal", 61, 30);
    const transform = graph.nodes.find(n => n.kind === "transform");
    const dissolve = graph.nodes.find(n => n.kind === "mix");
    expect(transform?.samples.at(-1)?.center[0]).toBeCloseTo(1.5, 2);
    expect(transform?.samples.at(-1)?.center[1]).toBeCloseTo(-0.5, 2);
    if (dissolve?.kind !== "mix") throw Error("Missing diagonal pan dissolve");
    expect(dissolve.samples.at(-1)?.mix).toBe(1);
  });
  it("keeps the measured moving edges of both panel wipes on the authored clock", () => {
    const split = nativeTransitionProgram("split-panel-wipe", 178, 30);
    const middle = split.nodes.find(node =>
      node.kind === "shapeFill" && Math.abs(node.samples[74].extent[0] - 1 / 3) < 1e-8
    );
    if (middle?.kind !== "shapeFill") throw Error("Missing center wipe panel");
    const splitEdge = (1.5 - middle.samples[74].center[1]) * 1080;
    expect(Math.abs(splitEdge - 564.34)).toBeLessThan(2);

    const vertical = nativeTransitionProgram("vertical-columns-wipe", 82, 30);
    const columns = vertical.nodes
      .filter(node => node.kind === "transform")
      .filter(node => node.samples[40].center[1] !== 0.5);
    expect(columns).toHaveLength(2);
    const bottomEdge = (1.5 - columns[0].samples[40].center[1]) * 1080;
    const topEdge = (0.5 - columns[1].samples[40].center[1]) * 1080;
    expect(Math.abs(bottomEdge - 626.88)).toBeLessThan(2);
    expect(Math.abs(topEdge - 454.53)).toBeLessThan(2);
  });
  it.each([
    ["split-diagonal-whip", [0.079538461, -0.341167244], [1.079542552, -0.659014191]],
    ["split-diagonal-whip-reverse", [-0.079775283, -0.659887246], [0.92029276, -0.340534092]],
  ] as const)("keeps both captured diagonal transform paths in %s", (id, outerCenter, innerCenter) => {
    const graph = nativeTransitionProgram(id, 48, 30);
    const [outer, inner] = graph.nodes.filter(node => node.kind === "transform");
    const dissolve = graph.nodes.find(node => node.kind === "mix");
    if (!outer || !inner || dissolve?.kind !== "mix") throw Error("Missing whip graph inputs");
    expect(dissolve.samples[22].mix).toBeCloseTo(0.477270454, 7);
    for (const [node, center] of [[outer, outerCenter], [inner, innerCenter]] as const) {
      const sample = node.samples[22];
      expect(sample.center[0]).toBeCloseTo(center[0], 7);
      expect(sample.center[1]).toBeCloseTo(center[1], 7);
      expect(sample.shutter).toHaveLength(21);
      expect(sample.shutter?.[0].center).not.toEqual(sample.shutter?.at(-1)?.center);
    }
  });
  it.each(["zoom-out-return", "deep-zoom-dissolve"] as const)("retains the original shot order and distinct zoom curve for %s", id => {
    const program = nativeTransitionProgram(id, 61, 30);
    const [outgoing, incoming, dissolve] = program.nodes;
    if (outgoing.kind !== "transform" || incoming.kind !== "transform" || dissolve.kind !== "mix")
      throw Error("Expected two independently transformed shots and a dissolve");
    expect(nativeTransitionDefinitions[id].inputOrder).toEqual(["incoming", "outgoing"]);
    expect([outgoing.input, incoming.input, dissolve.a, dissolve.b]).toEqual(["input-1", "input-0", outgoing.id, incoming.id]);
    expect([dissolve.samples[0].mix, dissolve.samples[60].mix]).toEqual([0, 1]);
    expect(outgoing.samples[0].scaleX).toBeCloseTo(1, 3);
    expect(incoming.samples[60].scaleX).toBeCloseTo(1, 2);
    expect(outgoing.samples[30].scaleX).toBeCloseTo(id === "deep-zoom-dissolve" ? 2 : 0.9278222872, 7);
  });
  it("keeps the two bottom-corner exchanges horizontally reflected throughout the shutter exposure", () => {
    const right = nativeTransitionProgram("drag-from-bottom-right", 25, 24);
    const left = nativeTransitionProgram("drag-from-bottom-left", 25, 24);
    expect(nativeTransitionDefinitions["drag-from-bottom-right"].inputOrder).toEqual(["incoming", "outgoing"]);
    for (const [i, node] of right.nodes.entries()) {
      const other = left.nodes[i];
      if (node.kind !== "transform" || other.kind !== "transform") {
        expect(node).toEqual(other);
        continue;
      }
      expect(node.input).toBe(other.input);
      for (const [t, sample] of node.samples.entries()) {
        const opposite = other.samples[t];
        expect(sample.pivot).toEqual([1 - opposite.pivot[0], opposite.pivot[1]]);
        expect(sample.scaleX).toBeCloseTo(opposite.scaleX, 10);
        expect(sample.shutter?.map(s => s.scaleX)).toEqual(opposite.shutter?.map(s => s.scaleX));
      }
    }
  });
  it.each([2, 8, 14, 24, 30, 60, 180, 300])(
    "compiles actual %i-frame clocks without unsupported operations",
    frames => {
      for (const id of nativeTransitionIds) {
        const p = nativeTransitionProgram(id, frames, 30);
        expect(p.frames).toBe(frames);
        expect(p.nodes.every(n => n.samples.length === frames)).toBe(true);
      }
    }
  );
  it("matches independent recorded native values at the asymmetric midpoint", () => {
    const p = nativeTransitionProgram("stretch", 180, 30),
      mix = p.nodes[0],
      warp = p.nodes[1];
    expect(mix.kind).toBe("mix");
    expect(warp.kind).toBe("transform");
    if (mix.kind !== "mix" || warp.kind !== "transform")
      throw Error("Wrong graph");
    expect(mix.samples[90].mix).toBeCloseTo(0.733072625698324, 8);
    expect(warp.samples[90].scaleX).toBeCloseTo(2.7958196121347525, 7);
    expect(warp.samples[135].scaleX).toBeCloseTo(1.0021898635245592, 8);
  });
  it("retains reversed native input roles and the intentional empty midpoint", () => {
    const p = nativeTransitionProgram("slide", 180, 30);
    expect(nativeTransitionDefinitions.slide.inputOrder).toEqual([
      "incoming",
      "outgoing",
    ]);
    expect(nativeTransitionDefinitions.slide.intentionalEmptyMidpoint).toBe(
      true
    );
    const warp = p.nodes[0];
    if (warp.kind !== "transform") throw Error("Wrong graph");
    expect(warp.samples[90].center[0]).toBe(1.5);
  });
});
