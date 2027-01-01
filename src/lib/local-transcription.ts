import { translateUi } from "./i18n/ui";
import { localSpeechSource } from "./local-speech-source";
import type { AnalyzerSpeechEvidence } from "./analyzer-speech-evidence";
import type { SourceReview } from "@contracts/source-review";
import { transcriptionWitnesses } from "./local-speech-refrain";
import type { Asset, TranscriptSegment } from "@contracts/workspace";
import { LOCAL_MULTILINGUAL, LOCAL_PAUSE_RECOGNITION, LOCAL_SILENCE_CHECK, LOCAL_SPEECH_MODEL, LOCAL_WINDOW_RECOGNITION, LOCAL_WORD_RECOGNITION } from "@contracts/local-speech-model";
import { LocalSpeechUnavailable } from "./local-speech-cache";
import { isItalianSpeech, ITALIAN_RANGE } from "./local-speech-range";
import { decodedWaveform, TIMELINE_MEDIA_LIMITS } from "./timeline-media";
import {
  localSpeechSegments,
  type LocalSpeechOutput,
} from "./local-speech-segments";
import {
  platformApi,
  captureUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";

/** Web Audio decoding cannot be cancelled, but a cancelled caller must stop
 * waiting and must never launch inference or save a late result. */
function whileActive<T>(
  signal: AbortSignal,
  run: () => Promise<T>
): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return run();
      })
      .then(resolve, reject)
      .finally(() => {
        signal.removeEventListener("abort", aborted);
      });
  });
}

async function decodedChannelsAreSilent(audio: AudioBuffer, signal: AbortSignal) {
  if (!audio.numberOfChannels || !audio.length) return false;
  for (let channel = 0; channel < audio.numberOfChannels; channel++) {
    const samples = audio.getChannelData(channel);
    if (samples.length !== audio.length) return false;
    for (let from = 0; from < samples.length; from += 1_048_576) {
      signal.throwIfAborted();
      const end = Math.min(from + 1_048_576, samples.length);
      for (let i = from; i < end; i++) {
        if (samples[i] !== 0) return false;
      }
      if (end < samples.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
  return true;
}

export async function decodeOriginal(source: Blob, signal: AbortSignal, expectedSha256?: string) {
  const context = new AudioContext();
  try {
    const bytes = await whileActive(signal, () => source.arrayBuffer());
    if (expectedSha256) {
      const digest = await whileActive(signal, () => crypto.subtle.digest("SHA-256", bytes));
      const actual = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
      if (actual !== expectedSha256)
        throw new LocalSpeechUnavailable("The analyzed source is no longer in this workspace.", undefined, "source");
    }
    return await whileActive(signal, () => context.decodeAudioData(bytes)).catch(cause => {
      signal.throwIfAborted();
      throw new LocalSpeechUnavailable("The media has no decodable audio.", { cause }, "decode");
    });
  } finally {
    await context.close();
  }
}

/** Optional measurement only. A silent catalog picture can be the whole edit.
 * Never run recognition, download a speech model or register an empty guess. */
export async function measureCatalogSourceSilence(
  asset: Asset,
  projectId: string,
  scope: UploadRequestScope,
  signal: AbortSignal,
  checkpoint: () => void
) {
  signal.throwIfAborted();
  const item = asset.catalog;
  if (!item || item.kind !== "video" || asset.kind !== "video" ||
      asset.variantGroupId !== "shared-catalog:" + item.id ||
      !asset.duration || asset.duration !== item.duration ||
      asset.duration > TIMELINE_MEDIA_LIMITS.audioSeconds ||
      !item.media || item.media.contentType !== asset.contentType ||
      asset.size !== item.media.bytes || !Number.isSafeInteger(asset.size) ||
      asset.size <= 0 || asset.size > TIMELINE_MEDIA_LIMITS.audioBytes ||
      !globalThis.crypto?.subtle || typeof AudioContext === "undefined") return;
  const page = new AbortController();
  const stop = () => page.abort();
  const current = AbortSignal.any([signal, page.signal]);
  window.addEventListener("pagehide", stop, { once: true });
  try {
    const source = await whileActive(current, () => localSpeechSource(asset, current, scope))
      .catch(cause => {
        current.throwIfAborted();
        if (cause instanceof LocalSpeechUnavailable) return;
        throw cause;
      });
    if (!source || source.size !== asset.size) return;
    const digest = await whileActive(current, async () =>
      crypto.subtle.digest("SHA-256", await source.arrayBuffer())
    );
    if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") !== item.media.sha256)
      return;
    const decoded = await decodeOriginal(source, current).catch(() => {
      current.throwIfAborted();
      return undefined;
    });
    // A missing track, a truncated decoder result and a silent excerpt are unknown.
    if (!decoded || !Number.isFinite(decoded.duration) || decoded.duration <= 0 ||
        !Number.isSafeInteger(decoded.sampleRate) || decoded.sampleRate <= 0 ||
        Math.abs(decoded.length / decoded.sampleRate - asset.duration) > 1 / decoded.sampleRate + 1e-6 ||
        !(await decodedChannelsAreSilent(decoded, current))) return;
    current.throwIfAborted();
    checkpoint();
    const { segments, provenance } = await whileActive(current, () =>
      platformApi.registerLocalTranscript(
        { assetId: asset.id, projectId, segments: [], method: LOCAL_SILENCE_CHECK },
        { scope, signal: current }
      )
    );
    current.throwIfAborted();
    return { assetId: asset.id, segments, provenance };
  } finally {
    window.removeEventListener("pagehide", stop);
  }
}

/** Local inference runs only while this foreground caller owns the worker. */
export async function transcribeMediaLocally(
  asset: Asset,
  language?: string,
  projectId?: string,
  onProgress?: (message: string) => void,
  signal?: AbortSignal,
  requestScope?: UploadRequestScope,
  measureCaptionWaveform = false,
  observed?: SourceReview | AnalyzerSpeechEvidence
) {
  const abort = new AbortController();
  const current = AbortSignal.any([abort.signal, ...(signal ? [signal] : [])]);
  const timeout = window.setTimeout(
    () =>
      abort.abort(
        new DOMException(
          "Local transcription timed out. No paid fallback was started.",
          "TimeoutError"
        )
      ),
    10 * 60_000
  );
  const stop = () =>
    abort.abort(
      new DOMException(
        "The page closed. Local transcription stopped.",
        "AbortError"
      )
    );
  window.addEventListener("pagehide", stop, { once: true });
  let worker: Worker | undefined;
  const terminate = () => worker?.terminate();
  current.addEventListener("abort", terminate, { once: true });
  try {
    current.throwIfAborted();
    const scope =
      requestScope ?? (await whileActive(current, captureUploadRequestScope));
    onProgress?.(translateUi("Preparing local speech timing…"));
    if (asset.duration && asset.duration > LOCAL_SPEECH_MODEL.maxSeconds)
      throw new Error(
        "Local transcription supports clips up to 10 minutes. Use the quoted provider option for longer media."
      );
    const source = await whileActive(current, () =>
      localSpeechSource(asset, current, scope)
    );
    const review = !language?.trim() && observed?.assetId === asset.id ? observed : undefined;
    const evidence = review && "originalSha256" in review ? review : undefined;
    const decoded = await decodeOriginal(source, current, evidence?.originalSha256);
    current.throwIfAborted();
    const counts = evidence && Math.abs(evidence.duration - decoded.duration) <= .1
      ? evidence.counts : [];
    if (!Number.isFinite(decoded.duration) || decoded.duration <= 0)
      throw new LocalSpeechUnavailable("The media has no decodable audio.", undefined, "decode");
    if (decoded.duration > LOCAL_SPEECH_MODEL.maxSeconds)
      throw new Error("Local transcription supports clips up to 10 minutes.");
    const waveform = measureCaptionWaveform && decoded.duration <= TIMELINE_MEDIA_LIMITS.audioSeconds
      ? await decodedWaveform(decoded, current)
      : undefined;
    let recognizedLanguage: string | undefined;
    let multilingual = false;
    let confirmedPause = false;
    const register = async (segments: TranscriptSegment[], method?: typeof LOCAL_SILENCE_CHECK) => {
      current.throwIfAborted();
      onProgress?.(translateUi("Saving local speech timing · no AI credits…"));
      const result = await whileActive(current, () =>
        platformApi.registerLocalTranscript(
          { assetId: asset.id, projectId, segments, ...(method ? { method } : {}) },
          { scope, signal: current }
        )
      );
      current.throwIfAborted();
      const localRecognition = multilingual ? LOCAL_MULTILINGUAL : recognizedLanguage && {
          revision: confirmedPause && recognizedLanguage === "en" ? LOCAL_PAUSE_RECOGNITION
            : isItalianSpeech(recognizedLanguage)
            ? (counts.length ? ITALIAN_RANGE.observed : ITALIAN_RANGE.revision)
            : decoded.duration > 30 && /^(en|english)$/i.test(recognizedLanguage)
              ? LOCAL_WINDOW_RECOGNITION.revision
              : LOCAL_WORD_RECOGNITION.revision,
          language: recognizedLanguage,
      };
      return {
        ...result,
        ...(waveform && { waveform }),
        ...(localRecognition && { localRecognition }),
      };
    };
    // A mono downmix can cancel opposite-phase stereo. Inspect each decoded channel.
    if (await decodedChannelsAreSilent(decoded, current))
      return await register([], LOCAL_SILENCE_CHECK);
    const offline = new OfflineAudioContext(
        1,
        Math.ceil(decoded.duration * LOCAL_SPEECH_MODEL.sampleRate),
        LOCAL_SPEECH_MODEL.sampleRate
      ),
      node = offline.createBufferSource();
    node.buffer = decoded;
    node.connect(offline.destination);
    node.start();
    let audio: Float32Array<ArrayBuffer>;
    try {
      audio = (
        await whileActive(current, () => offline.startRendering())
      ).getChannelData(0);
    } finally {
      node.stop();
      node.disconnect();
    }
    current.throwIfAborted();
    onProgress?.(
      translateUi("Running Whisper locally · first use downloads the speech model…")
    );
    current.throwIfAborted();
    worker = new Worker(
      new URL("./local-transcription.worker.ts", import.meta.url),
      { type: "module" }
    );
    const output = await new Promise<LocalSpeechOutput>((resolve, reject) => {
      const activeWorker = worker!;
      const cleanup = () => {
        current.removeEventListener("abort", aborted);
        activeWorker.onmessage = null;
        activeWorker.onerror = null;
        activeWorker.onmessageerror = null;
      };
      const fail = (error: unknown) => {
        cleanup();
        reject(error);
      };
      const aborted = () => fail(current.reason);
      current.addEventListener("abort", aborted, { once: true });
      activeWorker.onerror = activeWorker.onmessageerror = () => {
        fail(
          new LocalSpeechUnavailable(
            "The local speech engine could not run in this browser. No paid fallback was started.",
            undefined, "worker"
          )
        );
      };
      activeWorker.onmessage = event => {
        if (current.aborted) {
          aborted();
          return;
        }
        if (event.data.type === "language" && import.meta.env.DEV)
          console.info(`[local-speech-language] ${event.data.language}`);
        else if (event.data.type === "progress")
          // Each download event belongs to one file, not the whole pipeline.
          // Never leave a completed-file percentage on screen during inference.
          onProgress?.(
            translateUi("Downloading speech model · current file {{percent}}%", { percent: event.data.percent })
          );
        else if (event.data.type === "stage") {
          if (event.data.stage === "preparing")
            onProgress?.(translateUi("Preparing speech recognition…"));
          else if (event.data.stage === "detecting-language")
            onProgress?.(translateUi("Detecting the spoken language…"));
          else if (event.data.stage === "transcribing")
            onProgress?.(translateUi("Transcribing speech and measuring word timing…"));
        }
        else if (event.data.type === "result") {
          cleanup();
          confirmedPause = !language?.trim() && event.data.confirmedPause === true;
          if (event.data.multilingual === true && !language?.trim()) multilingual = true;
          else if (typeof event.data.language === "string")
            recognizedLanguage = event.data.language;
          resolve(
            Array.isArray(event.data.output)
              ? event.data.output[0]
              : event.data.output
          );
        } else if (event.data.type === "word-clock") {
          fail(new LocalSpeechUnavailable("Speech timings could not be verified for this source.", undefined, "word-clock"));
        } else if (event.data.type === "error") {
          fail(new LocalSpeechUnavailable(event.data.message, undefined, "recognition"));
        }
      };
      try {
        current.throwIfAborted();
        activeWorker.postMessage(
          {
            audio, language: language?.trim() || undefined,
            ...(counts.length ? { counts } : {}),
            ...(review && "visualProtection" in review &&
              Math.abs((review.visualProtection?.sourceDuration ?? -1) - decoded.duration) <= 0.1
              ? { witnesses: transcriptionWitnesses(review) } : {}),
          },
          [audio.buffer]
        );
      } catch (error) {
        fail(error);
      }
    });
    current.throwIfAborted();
    let segments: TranscriptSegment[];
    try {
      segments = localSpeechSegments(output, decoded.duration);
    } catch (cause) {
      throw new LocalSpeechUnavailable("Speech timings could not be verified for this source.", { cause }, "word-clock");
    }
    return await register(segments);
  } finally {
    window.clearTimeout(timeout);
    current.removeEventListener("abort", terminate);
    window.removeEventListener("pagehide", stop);
    worker?.terminate();
  }
}
