import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@contracts/workspace";
import { repeatedPictureStable } from "./repeated-picture";

const fake = vi.hoisted(() => ({
  load: vi.fn(),
  terminate: vi.fn(),
  exec: vi.fn(),
  read: vi.fn(),
  timing: vi.fn(),
}));
vi.mock("@contracts/analysis-proxy", () => ({
  readMp4VideoTimingByRange: fake.timing,
}));
vi.mock("./render-engine-bytes", () => ({
  renderEngineBytes: async () => new Blob(["engine"]),
}));
vi.mock("@ffmpeg/ffmpeg", () => ({
  FFFSType: { WORKERFS: "WORKERFS" },
  FFmpeg: class {
    load = fake.load;
    terminate = fake.terminate;
    exec = fake.exec;
    createDir = async () => true;
    mount = async () => true;
    ffprobe = async () => -1;
    readFile = fake.read;
  },
}));

const blob = new Blob(["fixture"]);
const asset = {
  id: "local", kind: "video", status: "ready", contentType: "video/mp4",
  duration: 2, size: blob.size,
} as Asset;
const timing = {
  width: 320, height: 180, rotation: 0, videoDuration: 2,
  frameTimes: Float64Array.from({ length: 60 }, (_, i) => i / 30),
};
const signal = new AbortController().signal;
const review = (input = asset, stop = signal) =>
  repeatedPictureStable(input, [0.41, 1.21], stop, blob);

function fixture() {
  vi.stubGlobal("location", { origin: "https://example.invalid" });
  fake.timing.mockResolvedValue(timing);
  fake.exec.mockResolvedValue(0);
  const rows = Array.from(timing.frameTimes.slice(12, 37), (t, i) =>
    "frame:" + i + "    pts:" + i + " pts_time:" + t + "\n" +
    ["YMAX", "UMAX", "VMAX", "YAVG", "UAVG", "VAVG"]
      .map(key => "lavfi.signalstats." + key + "=0\n").join("")
  );
  const stream = {
    width: 320, height: 180, nb_frames: "60", codec_name: "h264",
    field_order: "progressive", pix_fmt: "yuv420p",
  };
  const reports = {
    "video.json": JSON.stringify({ streams: [stream] }),
    "raw.txt": rows.join(""),
    "low.txt": rows.join(""),
  };
  fake.read.mockImplementation(async (name: keyof typeof reports) => reports[name]);
  return { rows, reports };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("picture evidence for a repeated recording", () => {
  it("uses every source frame covering the requested interval", async () => {
    fixture();
    expect(await review()).toBe(true);
    const graph = fake.exec.mock.calls[0][0].join(" ");
    expect(graph).toContain("trim=start_frame=12:end_frame=37");
    expect(graph).not.toMatch(/scale=|fps=/);
    expect(fake.terminate).toHaveBeenCalledOnce();
  });
  it("vetoes a single changed picture, a slow drift, or incomplete timing", async () => {
    const { rows, reports } = fixture();
    for (const [file, changed] of [
      ["raw.txt", rows[12].replace("YMAX=0", "YMAX=90")],
      ["low.txt", rows[12].replace("YMAX=0", "YMAX=22")],
      ["raw.txt", rows[12].replace("UMAX=0", "UMAX=23")],
      ["raw.txt", rows[12].replace("YAVG=0", "YAVG=0.4")],
      ["raw.txt", rows[12].replace("UAVG=0", "UAVG=NaN")],
      ["raw.txt", rows[12].replace("VAVG=0", "other=0")],
      ["raw.txt", rows[12].replace("pts_time:0.8", "pts_time:0.9")],
      ["low.txt", rows[13]],
      ["low.txt", ""],
    ] as const) {
      reports[file] = rows.join("").replace(rows[12], changed);
      expect(await review()).toBe(false);
      reports[file] = rows.join("");
    }
  });
  it("bounds bytes, pixel work, presentation gaps and decoder time", async () => {
    fixture();
    expect(await review({ ...asset, size: 33 * 1024 * 1024 })).toBe(false);
    expect(await review({ ...asset, contentType: "video/webm" })).toBe(false);
    expect(await review({ ...asset, size: 99 })).toBe(false);
    for (const patch of [
      { rotation: 90 }, { width: 7680, height: 4320 },
      { frameTimes: new Float64Array([0, 0.1, 0.2]) },
    ]) {
      fake.timing.mockResolvedValueOnce({ ...timing, ...patch });
      expect(await review()).toBe(false);
    }
    expect(fake.load).not.toHaveBeenCalled();
    fake.exec.mockResolvedValueOnce(1);
    expect(await review()).toBe(false);
    expect(fake.exec.mock.calls[0][1]).toBe(12_000);
    fake.load.mockRejectedValueOnce(new Error("unsupported"));
    expect(await review()).toBe(false);
  });
  it("can hold a stationary practice prompt without vetoing an unrelated word", async () => {
    // A deterministic bitmap alphabet keeps this geometry test independent
    // of host fonts. Source and reference use different pixel sizes.
    const glyphs: Record<string, string[]> = {
      R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
      E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
      P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
      A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
      N: ["10001", "11001", "11001", "10101", "10011", "10011", "10001"],
      T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    };
    function paint(letter: string, scale: number, ink: (x: number, y: number) => void) {
      glyphs[letter]?.forEach((row, j) => [...row].forEach((pixel, i) => {
        if (pixel !== "1") return;
        for (let x = 0; x < scale; x++) for (let y = 0; y < scale; y++)
          ink(i * scale + x, j * scale + y);
      }));
    }
    vi.stubGlobal("OffscreenCanvas", class {
      width: number;
      height: number;
      constructor(width: number, height: number) { this.width = width; this.height = height; }
      getContext() {
        const data = new Uint8ClampedArray(this.width * this.height * 4);
        return {
          fillText: (c: string, left: number, bottom: number) =>
            paint(c, 4, (x, y) => { data[4 * ((bottom - 28 + y) * this.width + left + x) + 3] = 255; }),
          getImageData: () => ({ data }),
        };
      }
    });
    const { reports } = fixture();
    for (const word of ["REPEAT", "REPENT"]) {
      const plane = new Uint8Array(320 * 180);
      [...word].forEach((letter, i) =>
        paint(letter, 3, (x, y) => { plane[(y + 40) * 320 + 12 + i * 18 + x] = 220; }));
      Object.assign(reports, { "label.y": plane });
      expect(await review()).toBe(word === "REPENT");
    }
    const graph = fake.exec.mock.calls[0][0].join(" ");
    expect(graph).toContain("trim=end_frame=1,extractplanes=y");
    Object.assign(reports, { "label.y": new Uint8Array(0) });
    expect(await review()).toBe(false);
  });
  it("propagates cancellation and releases the worker", async () => {
    fixture();
    const stop = new AbortController();
    fake.exec.mockImplementationOnce(async () => {
      stop.abort();
      throw new Error("worker terminated");
    });
    await expect(review(asset, stop.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fake.terminate).toHaveBeenCalled();
    expect(await review()).toBe(true);
  });
});
