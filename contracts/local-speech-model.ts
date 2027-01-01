/** Public ONNX conversion of Whisper base. This timestamped export contains
 * cross_attentions.0–5 in the q8 decoder as well as the alignment heads. */
export const LOCAL_SPEECH_MODEL = {
  id: "onnx-community/whisper-base_timestamped",
  revision: "608c49e61301901684bc36cac8f74b95ff6b5a8e",
  sampleRate: 16000,
  maxSeconds: 600,
} as const;

/** Fresh English word timings with one independently corroborated pause. */
export const LOCAL_PAUSE_RECOGNITION = "word-pause-v1" as const;

/** Source-channel measurement recorded when recognition is unnecessary. */
export const LOCAL_SILENCE_CHECK = "web-audio/digital-silence-v1" as const;

/** Multiple independently detected passages, with unreviewed ASR text. */
export const LOCAL_MULTILINGUAL = { language: "mul", revision: "speech-passages-v2" } as const;

/** Bump only for a change in the local decoding procedure, not for each app build. */
export const LOCAL_WORD_RECOGNITION = {
  revision: "word-split-v1",
  maxSeconds: 27,
} as const;

/** v4 checks a stalled window before a measured restart on fresh speech.
 * Saved v1–3 transcripts remain usable without re-recognition. */
export const LOCAL_WINDOW_RECOGNITION = {
  revision: "word-overlap-v4",
  joined: "word-overlap-v3",
  previous: "word-overlap-v1",
  recovered: "word-overlap-v2",
  maxSeconds: LOCAL_SPEECH_MODEL.maxSeconds,
} as const;
