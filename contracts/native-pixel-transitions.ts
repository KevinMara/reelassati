import sources from "./native-motion-pixel.json";
import type { NativeFrameProgram } from "./native-frame-program";

export type NativePixelId = keyof typeof sources;
export const pixelIds = Object.keys(sources) as NativePixelId[];
export function isNativePixelId(id: string): id is NativePixelId {
  return Object.hasOwn(sources, id);
}

export function pixelProgram(id: NativePixelId, frames: number, fps: number): NativeFrameProgram {
  const source = sources[id];
  const samples = Array.from({ length: frames }, (_, i) => {
    const time = i * (source.frames - 1) / (frames - 1);
    const incoming = time >= source.cut;
    const curve = incoming ? source.incoming : source.outgoing;
    const fraction = Math.max(0, Math.min(1, (time - curve.first) / (curve.last - curve.first)));
    const pixels = curve.start + (curve.end - curve.start) * fraction;
    return { incoming, block: time < curve.active || pixels <= 1 ? 0 : pixels / source.width };
  });
  return {
    schema: "reel-native-frame-program-v1", frames, fps, inputs: ["input-0", "input-1"],
    output: "node-0", admission: "requires-renderer-and-native-parity",
    nodes: [{ id: "node-0", kind: "pixelCut", a: "input-0", b: "input-1", samples }],
  };
}
