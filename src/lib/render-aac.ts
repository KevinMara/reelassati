/** A temporary file in this export worker, never an asset in the project. */
export const measuredAacFile = "measured-mix.m4a";

interface AudioEngine {
  exec(args: string[]): Promise<number>;
  deleteFile(path: string): Promise<boolean>;
  on(event: "log", listener: (event: { message: string }) => void): void;
  off(event: "log", listener: (event: { message: string }) => void): void;
}

async function cleanAac(engine: AudioEngine, signal: AbortSignal, encode: string[]) {
  if (await engine.exec(encode) !== 0) return false;
  signal.throwIfAborted();

  // Read only the decoded true peak in the EBU summary. A rounded -0.0,
  // missing measurement or unsuccessful decode cannot authorize reuse.
  let summary = false, measuring = false;
  let peak: number | undefined;
  const collect = ({ message }: { message: string }) => {
    if (message.startsWith("[Parsed_ebur128_") && message.endsWith(" Summary:")) summary = true;
    if (summary && message.trim() === "True peak:") measuring = true;
    if (!measuring) return;
    const value = /^\s*Peak:\s+([-+]?\d+(?:\.\d+)?) dBFS\s*$/.exec(message)?.[1];
    if (value !== undefined) peak = Math.max(peak ?? -Infinity, Number(value));
  };
  engine.on("log", collect);
  try {
    // The WASM core retains -nostats across reset(). Suppressing the meter
    // here also suppresses every intermediate tick of the following movie.
    const code = await engine.exec([
      "-v", "info", "-xerror", "-i", measuredAacFile,
      "-map", "0:a:0", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-",
    ]);
    return code === 0 && peak !== undefined && Number.isFinite(peak) && peak < 0;
  } finally {
    engine.off("log", collect);
  }
}

/** Measure the normal mix before encoding any picture. Clean AAC packets
 * go straight into the film. If needed, the guarded mix runs with the video. */
export async function renderWithMeasuredAac(
  engine: AudioEngine,
  signal: AbortSignal,
  encode: string[] | undefined,
  render: (useMeasuredAudio: boolean) => Promise<number>
) {
  signal.throwIfAborted();
  if (encode) {
    try {
      const reuse = await cleanAac(engine, signal, encode).catch(() => false);
      signal.throwIfAborted();
      if (reuse) return await render(true);
    } finally {
      // A failed encoder may never create the file. On cancellation the
      // worker has already been terminated with its in-memory filesystem.
      try { await engine.deleteFile(measuredAacFile); } catch { /* no file */ }
    }
  }
  signal.throwIfAborted();
  return render(false);
}
