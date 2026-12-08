import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import type { Asset } from "@contracts/workspace";
import { withFfmpegLease } from "./ffmpeg-lease";
import { localSpeechSource } from "./local-speech-source";
import { resolveVideoMetadata } from "./media-metadata";
import type { UploadRequestScope } from "./platform-api";
import { renderEngineBytes } from "./render-engine-bytes";

export function shortMediaArguments(start: number, duration: number) {
  return [
    "-y",
    "-ss",
    String(start),
    "-i",
    "/source/media",
    "-t",
    String(duration),
    "-map",
    "0:v:0",
    "-map",
    "0:a:0?",
    "-map_metadata",
    "-1",
    "-vf",
    "pad=ceil(iw/2)*2:ceil(ih/2)*2",
    "-vsync",
    "vfr",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "ultrafast",
    "-crf",
    "18",
    "-threads",
    "1",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    "/short.mp4",
  ];
}

/** Mount the original Blob without copying it into WASM memory. Accurate input
 * seeking decodes to the requested point instead of copying the previous keyframe. */
export async function encodeShortMedia(
  asset: Asset,
  start: number,
  end: number,
  signal: AbortSignal,
  scope: UploadRequestScope
) {
  return withFfmpegLease(signal, async () => {
    const source = await localSpeechSource(asset, signal, scope);
    const ffmpeg = new FFmpeg();
    const cancel = () => ffmpeg.terminate();
    let wasmUrl: string | undefined;
    let previewUrl: string | undefined;
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      wasmUrl = URL.createObjectURL(await renderEngineBytes(signal));
      await ffmpeg.load({
        classWorkerURL: new URL("/vendor/render/worker.js", location.origin)
          .href,
        coreURL: new URL("/vendor/render/core.js", location.origin).href,
        wasmURL: wasmUrl,
      });
      signal.throwIfAborted();
      await ffmpeg.createDir("/source");
      await ffmpeg.mount(
        FFFSType.WORKERFS,
        { blobs: [{ name: "media", data: source }] },
        "/source"
      );
      const code = await ffmpeg.exec(shortMediaArguments(start, end - start));
      signal.throwIfAborted();
      if (code !== 0)
        throw new Error("Could not prepare the selected video range.");
      const bytes = await ffmpeg.readFile("/short.mp4");
      if (typeof bytes === "string" || !bytes.byteLength)
        throw new Error("Could not prepare the selected video range.");
      const blob = new Blob([new Uint8Array(bytes).buffer], {
        type: "video/mp4",
      });
      previewUrl = URL.createObjectURL(blob);
      const measured = await resolveVideoMetadata(
        {
          ...asset,
          kind: "video",
          url: previewUrl,
          duration: undefined,
          width: undefined,
          height: undefined,
        },
        signal
      );
      if (
        !measured.duration ||
        Math.abs(measured.duration - (end - start)) > 0.1
      ) {
        throw new Error(
          "The prepared video does not match the selected range."
        );
      }
      return {
        blob,
        width: measured.width!,
        height: measured.height!,
        duration: measured.duration,
      };
    } finally {
      signal.removeEventListener("abort", cancel);
      ffmpeg.terminate();
      if (wasmUrl) URL.revokeObjectURL(wasmUrl);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    }
  });
}
