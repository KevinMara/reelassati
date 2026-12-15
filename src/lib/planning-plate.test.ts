import { afterEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { encodeEditRequest } from "@contracts/planning-footage";
import { observedPlate, capturePlate } from "./planning-plate";

afterEach(() => vi.unstubAllGlobals());
const chars: Record<string, string[]> = {
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  N: ["10001", "11001", "11001", "10101", "10011", "10011", "10001"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
};
function letter(c: string, k: number, put: (x: number, y: number) => void) {
  chars[c]?.forEach((row, v) =>
    [...row].forEach((pixel, u) => {
      if (pixel === "1")
        for (let i = 0; i < k; i++)
          for (let j = 0; j < k; j++) put(u * k + i, v * k + j);
    })
  );
}
function plane(pts: number, text = "", prior = 225) {
  const w = 320,
    h = 240,
    y = new Uint8Array(w * h).fill(prior);
  if (text) {
    for (let i = 100; i < 142; i++) y.fill(20, w * i + 32, w * i + 146);
    [...text].forEach((c, n) =>
      letter(c, 3, (u, v) => {
        y[(v + 110) * w + 48 + n * 21 + u] = 240;
      })
    );
  }
  return { w, h, y, pts };
}
const tokenHash = createHash("sha256").update("DONE").digest("hex");
it("keeps a single matching word, requiring a fresh stable plate on adjacent native probes", async () => {
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      w: number;
      h: number;
      constructor(w: number, h: number) {
        this.w = w;
        this.h = h;
      }
      getContext() {
        const w = this.w,
          data = new Uint8ClampedArray(w * this.h * 4);
        return {
          fillText(c: string, x: number, y: number) {
            letter(c, 4, (u, v) => {
              data[((y + v - 28) * w + x + u) * 4 + 3] = 255;
            });
          },
          getImageData() {
            return { data };
          },
        };
      }
    }
  );
  const a = plane(1.96),
    b = plane(2, "DONE"),
    c = plane(2.16, "DONE");
  expect(await observedPlate([c, a, b], 2)).toEqual({
    before: 1.96,
    held: 2.16,
    tokenHash,
  });
  for (const set of [
    [a, b],
    [a, b, b, c],
    [plane(1.9), b, c],
    [a, b, plane(2.04, "DONE")],
    [a, b, plane(2.16)],
    [a, b, plane(2.16, "NONE")],
    [plane(1.96, "DONE"), b, c],
    [plane(1.96, "NONE"), b, c],
    [plane(1.96, "", 35), b, c],
    [a, b, { ...c, w: 12 }],
  ])
    expect(await observedPlate(set, 2)).toBeUndefined();
});
it("never requires a canvas or unbounded pixel capture to keep the picture", async () => {
  const ctor = vi.fn();
  vi.stubGlobal("OffscreenCanvas", ctor);
  capturePlate({ displayWidth: 1280, displayHeight: 720 } as VideoFrame, []);
  expect(ctor).not.toHaveBeenCalled();
  vi.stubGlobal("OffscreenCanvas", undefined);
  expect(
    await observedPlate([plane(0.96), plane(1, "DONE"), plane(1.16, "DONE")], 1)
  ).toBeUndefined();
});
it("spends bytes on every picture and earlier measurements before an optional plate", () => {
  const f = { clipId: "clip", sourceTime: 2, url: "png" };
  const plate = { before: 1.96, held: 2.16, tokenHash };
  const base = {
    sourceStills: [f],
    speechRestarts: [1],
    contactPeaks: [2],
    body: "",
  };
  const request = { ...base, sourceStills: [{ ...f, plate }] };
  const pkt = JSON.parse(encodeEditRequest(request, "id"));
  expect(pkt).toEqual({
    ...base,
    requestId: "id",
    sampledPlate: { clipId: "clip", sourceTime: 2, ...plate },
  });
  const body = "a".repeat(1_999_994 - encodeEditRequest(base, "id").length);
  expect(encodeEditRequest({ ...request, body }, "id")).toBe(
    encodeEditRequest({ ...base, body }, "id")
  );
  const duplicate = {
    ...request,
    sourceStills: [...request.sourceStills, { ...f, sourceTime: 4, plate }],
  };
  expect(
    JSON.parse(encodeEditRequest(duplicate, "id")).sampledPlate
  ).toBeUndefined();
});
