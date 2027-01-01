import { loadLocalTransformers } from "./local-transformers";
import type { CountEvidence } from "./analyzer-speech-evidence";
import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { detectLocalSpeechLanguage } from "./local-speech-language";
import { transcribeWithSpeechConsensus } from "./local-speech-consensus";
import { conflictingSpeechGap } from "./local-speech-gap";
import { conflictingReply } from "./local-speech-reply";
import { confirmSpeechOpening } from "./local-speech-opening";
import { confirmSpeechPause } from "./local-speech-pauses";
import { recoverSeparatedTurns } from "./local-speech-turns";
import { recoverMultilingualSpeech } from "./local-speech-multilingual";
import { confirmRepeatedSpeech, type transcriptionWitnesses } from "./local-speech-refrain";
self.onmessage = async (
  event: MessageEvent<{ audio: Float32Array; language?: string; counts?: CountEvidence[]; witnesses?: ReturnType<typeof transcriptionWitnesses> }>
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
    const detect = (audio: Float32Array) => detectLocalSpeechLanguage(transcriber, Tensor, audio);
    const explicit = event.data.language?.trim();
    const vote = async (samples: Float32Array) => {
      let share = 0;
      const language = await detectLocalSpeechLanguage(transcriber, Tensor, samples,
        (_, value) => { share = value; });
      return { language, share };
    };
    const detected = explicit ? undefined : await vote(event.data.audio);
    const language = detected?.language ?? explicit!;
    if (import.meta.env.DEV) self.postMessage({ type: "language", language });
    self.postMessage({ type: "stage", stage: "transcribing" });
    const recognize = (samples: Float32Array, language: string) => transcribeWithSpeechConsensus(
      samples,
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
      },
      !explicit && samples === event.data.audio ? event.data.counts : undefined
    );
    const first = await recognize(event.data.audio, language);
    const read = async (samples: Float32Array) => {
      const result = await transcriber(samples, {
        chunk_length_s: 30, stride_length_s: 5, return_timestamps: "word",
        task: "transcribe", language,
      });
      return Array.isArray(result) ? result[0] : result;
    };
    const output = explicit ? first : await confirmRepeatedSpeech(
      first, event.data.audio, language, event.data.witnesses, read
    );
    const turns = explicit ? undefined :
      await recoverSeparatedTurns(event.data.audio, output, language, detect, recognize);
    const mixed = explicit || turns ? undefined : await recoverMultilingualSpeech(
      event.data.audio, output, language, vote, recognize
    );
    // Do not label a mixed recording with the first detected language.
    if (mixed) self.postMessage({type: "result", output: mixed, multilingual: true});
    else if (turns) self.postMessage({type: "result", output: turns});
    else {
      if (detected && (await conflictingReply(event.data.audio, output, detected, vote, read) ||
          await conflictingSpeechGap(event.data.audio, output, read))) {
        self.postMessage({ type: "word-clock" });
        return;
      }
      const timed = explicit ? output : await confirmSpeechPause(event.data.audio, output, language, read);
      const result = explicit || timed !== output ? timed :
        await confirmSpeechOpening(event.data.audio, timed, language, read);
      self.postMessage({
        type: "result", output: result, language,
        ...(result !== output && { confirmedPause: true }),
      });
    }
  } catch (error) {
    self.postMessage({
      type: "error",
      message:
        error instanceof Error ? error.message : "Local transcription failed.",
    });
  }
};
