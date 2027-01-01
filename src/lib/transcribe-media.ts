import { renderEngineBytes } from "./render-engine-bytes";
import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import type { Asset } from "@contracts/workspace";
import { AI_CREDIT_COSTS, timedCreditCost } from "@contracts/billing";
import { pcmWaveHasSignal } from "@contracts/audio-chunks";
import {
  captureUploadRequestScope,
  platformApi,
  type UploadRequestScope,
} from "./platform-api";

/** Decode speech separately; the original video is never resized or re-encoded. */
export async function transcribeMedia(
  asset: Asset,
  language: string | undefined,
  projectId: string | undefined,
  onProgress?: (stage: string) => void,
  signal?: AbortSignal,
  requestScope?: UploadRequestScope,
  onCreditReceipt?: import("./platform-api").UploadRequestOptions["onCreditReceipt"],
  chatStep?: { messageId: string; actionId: string }
) {
  const scope = requestScope ?? (await captureUploadRequestScope());
  const ffmpeg = new FFmpeg();
  const temporary: string[] = [];
  const partHashes: string[] = [];
  let hasSignal = false;
  let wasmUrl = "";
  const cancel = () => ffmpeg.terminate();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    onProgress?.(`Preparing speech from ${asset.name}…`);
    const wasm = await renderEngineBytes(signal);
    wasmUrl = URL.createObjectURL(
      new Blob([wasm], { type: "application/wasm" })
    );
    await ffmpeg.load({
      classWorkerURL: new URL("/vendor/render/worker.js", location.origin).href,
      coreURL: new URL("/vendor/render/core.js", location.origin).href,
      wasmURL: wasmUrl,
    });
    signal?.throwIfAborted();
    const source = await platformApi.downloadAssetBlob(asset.id, signal, {
      scope,
    });
    await ffmpeg.createDir("/source");
    await ffmpeg.mount(
      FFFSType.WORKERFS,
      { blobs: [{ name: "media", data: source }] },
      "/source"
    );
    let hasAudio = false;
    const probe = ({ message }: { message: string }) => {
      if (/Stream #.*Audio:/.test(message)) hasAudio = true;
    };
    ffmpeg.on("log", probe);
    await ffmpeg.exec(["-i", "/source/media"]);
    ffmpeg.off("log", probe);
    if (!hasAudio)
      return { transcript: "", segments: [], provenance: undefined };
    // PCM is lossless at the speech model's native 16 kHz sample rate. Ten-minute
    // chunks are under 20 MB; extraction is sequential to bound WASM memory.
    for (let index = 0; ; index++) {
      signal?.throwIfAborted();
      const start = index * 600;
      onProgress?.(
        `Preparing captions · ${Math.floor(start / 60)} min processed`
      );
      const code = await ffmpeg.exec([
        "-y",
        "-ss",
        String(start),
        "-i",
        "/source/media",
        "-t",
        "600",
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-c:a",
        "pcm_s16le",
        "speech.wav",
      ]);
      if (code !== 0)
        throw new Error("Speech could not be extracted from this media");
      const data = await ffmpeg.readFile("speech.wav");
      await ffmpeg.deleteFile("speech.wav");
      if (typeof data === "string")
        throw new Error("Speech extraction returned an invalid file");
      if (data.length < 100) break;
      const bytes = new Uint8Array(data).buffer;
      hasSignal ||= pcmWaveHasSignal(bytes);
      // A silent initial chunk can precede speech. Keep its exact offset.
      if (!hasSignal && bytes.byteLength < 600 * 16000 * 2) break;
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      partHashes.push(Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join(""));
      const file = new File(
        [bytes],
        `Caption source ${index + 1}.wav`,
        { type: "audio/wav" }
      );
      signal?.throwIfAborted();
      const uploaded = await platformApi.uploadAsset(
        file,
        "audio",
        undefined,
        undefined,
        { scope, signal }
      );
      temporary.push(uploaded.id);
      if (data.length < 600 * 16000 * 2) break;
    }
    if (!temporary.length || !hasSignal)
      return { transcript: "", segments: [], provenance: undefined };
    signal?.throwIfAborted();
    onProgress?.(`Transcribing ${asset.name}…`);
    // Two tabs may run the same saved step. A later plan is a new intent.
    const requestId = chatStep && Array.from(new Uint8Array(await crypto.subtle.digest(
      "SHA-256", new TextEncoder().encode(JSON.stringify([
        projectId, chatStep.messageId, chatStep.actionId, asset.id,
      ]))
    )), byte => byte.toString(16).padStart(2, "0")).join("");
    return await platformApi.transcribe(
      asset.id,
      language,
      projectId,
      temporary,
      {
        scope, signal, onCreditReceipt, partHashes, requestId,
        acceptedCredits: timedCreditCost(asset.duration, AI_CREDIT_COSTS.transcriptionPerMinute),
      }
    );
  } finally {
    signal?.removeEventListener("abort", cancel);
    ffmpeg.terminate();
    if (wasmUrl) URL.revokeObjectURL(wasmUrl);
    await Promise.allSettled(
      temporary.map(id => platformApi.deleteAsset(id, scope))
    );
  }
}
