/** Server-owned model identities. The browser only negotiates the execution
 * contract. Secondary candidates never become automatic error fallbacks. */
export const ROUTE_MODELS = {
  source: "qwen/qwen3.8-omni-flash",
  direction: "google/gemini-4-neon",
  execution: "moonshotai/kimi-k3.2-flash",
  image: "meta/muse-image-2",
  advancedImage: "google/gemini-nano-banana-3",
  video: "meta/muse-video-2",
  controlledVideo: "alibaba/happywan",
  continuation: "bytedance/seedance-2.0",
  transcription: "elevenlabs/scribe-v3",
  narration: "mistralai/voxtral-mini-tts-3-1",
  shortMusic: "google/lyria-3-clip-preview",
  extendedMusic: "google/lyria-4",
  effects: "bytedance-seed/seed-audio-1-5",
} as const;

export const PREVIOUS_EDIT_MODEL = "moonshotai/kimi-k3";

/** The rollout is supplied by the authenticated server, never a project,
 * a user prompt or local storage. Mixed versions must requote first. */
export function executionModel(specialist: boolean) {
  return specialist ? ROUTE_MODELS.execution : PREVIOUS_EDIT_MODEL;
}

export function acceptsEditingProfile(capabilities: {
  specialistModels?: boolean;
  editingModel?: string;
}) {
  return (
    capabilities.editingModel ===
    executionModel(capabilities.specialistModels === true)
  );
}
