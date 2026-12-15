import { expect, it } from "vitest";
import { crossedDigits, strokeEdge } from "./measure-label-changes";

function patch(state: "old" | "line" | "new", at: number, time: number) {
  const width = 48, height = 40, pixels = new Uint8ClampedArray(width*height*4);
  for (let y=0; y<height; y++)
    for (let x=0; x<width; x++) {
      const field = y >= 7 && y < 31 && ((x >= 4 && x < 17) || (x >= 28 && x < 42));
      const line = y >= at && y < at+3 && x > 2 && x < width-3;
      const color = line && state === "line" ? [220,52,48] :
        !field ? [25,31,34] : state === "new" ? [110,220,150] : [232,177,106];
      pixels.set([...color,255],4*(y*width+x));
    }
  return { width,time,pixels };
}
it("rejects decoration, a line along the base of the numeral and a later unrelated change", () => {
  for (const at of [17,29,33]) {
    const frames = Array.from({length:10},(_,i) => patch(i<5?"old":"line",at,i/10));
    const strike = strokeEdge(frames)!;
    expect(strike).toBeDefined();
    const next = {before:patch("line",at,2),after:patch("new",at,2.1)};
    expect(crossedDigits(strike,next)).toBe(at===17);
    expect(crossedDigits(strike,{...next,before:patch("old",at,2)})).toBe(false);
    expect(crossedDigits(strike,{...next,after:patch("old",at,2.1)})).toBe(false);
  }
});
