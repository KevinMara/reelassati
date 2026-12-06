export function compileFusionFrameProgram(
  root: unknown,
  options?: {
    frames?: number;
    fps?: number;
    sourceClock?: { frames: number; lastFrame: number };
  }
): unknown;
