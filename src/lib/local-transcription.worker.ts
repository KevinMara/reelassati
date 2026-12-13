import { loadLocalTransformers } from "./local-transformers";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { detectLocalSpeechLanguage } from "./local-speech-language";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
self.onmessage = async (
  event: MessageEvent<{ audio: Float32Array; language?: string }>
) => {
  // Each foreground caller creates and owns exactly one disposable worker.
  self.onmessage = null;
  try {
    const { env, pipeline, Tensor } = await loadLocalTransformers();
    env.allowLocalModels = false;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.numThreads = 1;
      env.backends.onnx.wasm.wasmPaths = "/vendor/search/ort/";
      env.backends.onnx.wasm.proxy = false;
    }
    const transcriber = await pipeline(
      "automatic-speech-recognition",
      LOCAL_SPEECH_MODEL.id,
      {
        dtype: "q8",
        revision: LOCAL_SPEECH_MODEL.revision,
        device: "wasm",
        progress_callback: progress => {
          if ("status" in progress && progress.status === "progress")
            self.postMessage({
              type: "progress",
              file: progress.file,
              percent: Math.round(progress.progress),
            });
          else if ("status" in progress && progress.status === "done")
            self.postMessage({ type: "stage", stage: "preparing" });
        },
      }
    );
    self.postMessage({
      type: "stage",
      stage: event.data.language?.trim() ? "transcribing" : "detecting-language",
    });
    const language =
      event.data.language?.trim() ||
      (await detectLocalSpeechLanguage(transcriber, Tensor, event.data.audio));
    if (import.meta.env.DEV) self.postMessage({ type: "language", language });
    self.postMessage({ type: "stage", stage: "transcribing" });
    const output = await transcribeWithSpeechConsensus(
      event.data.audio,
      language,
      async (audio, observe) => {
        const result = await transcriber(audio, {
          chunk_length_s: 30,
          stride_length_s: 5,
          return_timestamps: "word",
          task: "transcribe",
          language,
          ...(observe && { logits_processor: [observe] }),
        });
        return Array.isArray(result) ? result[0] : result;
      },
      token => transcriber.tokenizer.decode([token]),
      async (audio, context) => {
        // This is a separate, text-only confirmation on a short source crop.
        // Never register the prompt, its attention positions or its timestamps.
        const prefix = transcriber.tokenizer.encode(
          "<|startofprev|>" + context +
          "<|startoftranscript|><|it|><|transcribe|><|notimestamps|>",
          { add_special_tokens: false }
        );
        const result = await transcriber(audio, {
          chunk_length_s: 30,
          stride_length_s: 5,
          return_timestamps: "word",
          task: "transcribe",
          language: "it",
          ...{ decoder_input_ids: prefix },
        });
        const text = (Array.isArray(result) ? result[0] : result).text;
        return text.startsWith(context + " ") ? text.slice(context.length) : "";
      }
    );
    self.postMessage({ type: "result", output, language });
  } catch (error) {
    self.postMessage({
      type: "error",
      message:
        error instanceof Error ? error.message : "Local transcription failed.",
    });
  }
};
