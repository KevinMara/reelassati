import { expect, it, vi } from "vitest";
import { measuredAacFile, renderWithMeasuredAac } from "./render-aac";

type Listener = (data: { message: string }) => void;
function trial(peak: string, issue = "") {
  const controller = new AbortController();
  const listeners = new Set<Listener>();
  const emit = (message: string) => listeners.forEach(fn => fn({ message }));
  const engine = {
    on: (_: "log", fn: Listener) => { listeners.add(fn); },
    off: (_: "log", fn: Listener) => { listeners.delete(fn); },
    deleteFile: vi.fn(async () => true),
    exec: vi.fn(async (args: string[]) => {
      if (args.at(-1) === measuredAacFile) {
        if (issue === "encode") return 1;
        if (issue === "abort encode") controller.abort();
        return 0;
      }
      emit("    Peak:   -7 dBFS");
      if (issue !== "missing summary") emit("[Parsed_ebur128_0 @ 0x123] Summary:");
      emit("  True peak:");
      emit("    Peak:     " + peak + " dBFS");
      if (issue === "abort decode") controller.abort();
      if (issue === "throw") throw new Error("Cannot read temporary mix");
      return issue === "decode" ? 1 : 0;
    }),
  };
  const render = vi.fn<(reuse: boolean) => Promise<number>>(async () => {
    if (issue === "render") throw new Error("Render error");
    return 0;
  });
  const run = () => renderWithMeasuredAac(engine, controller.signal,
    issue === "bypass" ? undefined : ["-y", measuredAacFile], render);
  return { run, render, engine, listeners };
}

it.each([
  ["-0.1", "", true], ["-0.0", "", false], ["0.0", "", false], ["+0.1", "", false],
  ["NaN", "", false], ["-inf", "", false], ["-1.0", "encode", false],
  ["-1.0", "decode", false], ["-1.0", "missing summary", false], ["-1.0", "throw", false],
] as const)("checks the decoded AAC before reusing a peak of %s dB (%s)", async (peak, issue, reuse) => {
  const { run, render, engine, listeners } = trial(peak, issue);
  expect(await run()).toBe(0);
  expect(render).toHaveBeenCalledExactlyOnceWith(reuse);
  expect(listeners.size).toBe(0);
  expect(engine.deleteFile).toHaveBeenCalledExactlyOnceWith(measuredAacFile);
});

it.each(["abort encode", "abort decode", "render"])("cleans up after %s without retrying picture", async issue => {
  const { run, render, engine, listeners } = trial("-0.8", issue);
  await expect(run()).rejects.toMatchObject({ name: issue === "render" ? "Error" : "AbortError" });
  expect(render).toHaveBeenCalledTimes(issue === "render" ? 1 : 0);
  expect(listeners.size).toBe(0);
  expect(engine.deleteFile).toHaveBeenCalledExactlyOnceWith(measuredAacFile);
});

it("keeps the same worker's progress callbacks available for the film", async () => {
  const { run, engine } = trial("-5.1");
  await run();
  const check = engine.exec.mock.calls[1][0];
  expect(check).toContain("ebur128=peak=true:framelog=verbose");
  expect(check).not.toContain("-nostats");
});

it("does no extra work without a candidate", async () => {
  const { run, render, engine } = trial("-0.8", "bypass");
  expect(await run()).toBe(0);
  expect(render).toHaveBeenCalledExactlyOnceWith(false);
  expect(engine.exec).not.toHaveBeenCalled();
  expect(engine.deleteFile).not.toHaveBeenCalled();
});
