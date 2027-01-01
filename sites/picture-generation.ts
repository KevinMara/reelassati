import { ROUTE_MODELS } from "../contracts/model-plan";

// The public product only quotes the controls below. Never coerce an explicit
// selection into a different paid request or pass through a client model ID.
const commonKeys = [
  "requestId",
  "assetName",
  "prompt",
  "aspectRatio",
  "resolution",
  "rightsConfirmed",
  "referenceContainsRealPerson",
  "realPersonConsentConfirmed",
  "acceptedCredits",
];
const editKeys = [
  ...commonKeys,
  "sourceAssetId",
  "sourceSha256",
  "editConfirmed",
];
const videoKeys = [
  ...commonKeys,
  "duration",
  "generateAudio",
  "firstFrameUrl",
  "lastFrameUrl",
  "continuitySourceJobId",
  "projectId",
];

export function pictureInputError(
  kind: "video" | "image" | "image-edit",
  input: Record<string, unknown>
) {
  const keys =
    kind === "image-edit"
      ? editKeys
      : kind === "image"
        ? commonKeys
        : videoKeys;
  if (
    !input ||
    Array.isArray(input) ||
    typeof input !== "object" ||
    Object.keys(input).some(key => !keys.includes(key))
  )
    return "This generation request includes unsupported options. Review your settings.";
  for (const key of [
    "rightsConfirmed",
    "referenceContainsRealPerson",
    "realPersonConsentConfirmed",
    "generateAudio",
  ]) {
    if (key in input && typeof input[key] !== "boolean")
      return "Review the audio and consent settings before generating.";
  }
  for (const key of [
    "firstFrameUrl",
    "lastFrameUrl",
    "continuitySourceJobId",
  ]) {
    if (key in input && (typeof input[key] !== "string" || !input[key].trim()))
      return "Choose a valid reference or remove it.";
  }
  const ratios =
    kind !== "video"
      ? ["1:1", "4:3", "3:4", "16:9", "9:16"]
      : ["1:1", "16:9", "9:16"];
  const resolutions = kind !== "video" ? ["1K", "2K"] : ["720p", "1080p"];
  if (
    ("aspectRatio" in input && !ratios.some(v => v === input.aspectRatio)) ||
    ("resolution" in input && !resolutions.some(v => v === input.resolution))
  )
    return "Choose a supported aspect ratio and resolution.";
  if (
    kind === "image-edit" &&
    (input.editConfirmed !== true ||
      typeof input.referenceContainsRealPerson !== "boolean" ||
      typeof input.sourceSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(input.sourceSha256) ||
      typeof input.sourceAssetId !== "string" ||
      !/^[\w-]{1,128}$/.test(input.sourceAssetId) ||
      !input.requestId ||
      !input.resolution ||
      !input.aspectRatio)
  )
    return "Select a saved image and confirm permission to share it for this edit.";
  if (kind === "video") {
    const continuing = Boolean(input.continuitySourceJobId);
    if (
      "duration" in input &&
      (typeof input.duration !== "number" ||
        !Number.isInteger(input.duration) ||
        input.duration < (continuing ? 4 : 3) ||
        input.duration > 15)
    )
      return continuing
        ? "Choose a continuation of 4 to 15 whole seconds."
        : "Choose a video length of 3 to 15 whole seconds.";
    // On Seedance, frame_images can displace the video reference entirely.
    if (continuing && (input.firstFrameUrl || input.lastFrameUrl))
      return "Continue uses the saved clip. Remove the frame URLs or start a new clip.";
  }
}

export function imageRequest(
  model: string,
  prompt: string,
  aspectRatio: string,
  resolution: string,
  source?: string
) {
  if ((model === ROUTE_MODELS.advancedImage) !== Boolean(source))
    throw new Error("Missing or unexpected image edit input");
  return {
    model,
    prompt,
    n: 1,
    aspect_ratio: aspectRatio,
    resolution,
    ...(model === ROUTE_MODELS.image ? { output_format: "png" } : {}),
    ...(source
      ? {
          input_references: [{ type: "image_url", image_url: { url: source } }],
        }
      : {}),
    provider: { allow_fallbacks: false, data_collection: "deny" },
  };
}

type VideoSettings = {
  OPENROUTER_VIDEO_MODEL?: string;
  OPENROUTER_CONTINUITY_VIDEO_MODEL?: string;
};

interface Controls {
  duration: number;
  resolution: string;
  aspectRatio: string;
  generateAudio: boolean;
  continuation: boolean;
  first: boolean;
  last: boolean;
}

interface Support {
  minSeconds: number;
  maxSeconds?: number;
  durations?: number[];
  resolution?: string;
  noSquare?: boolean;
  landscapeOnly?: boolean;
  audio: "always" | "never" | "toggle";
  seed?: boolean;
  firstOnly?: boolean;
  needsFirst?: boolean;
  videoInput?: boolean;
  noAnchors?: boolean;
}

// Video Models API intersection with the controls in this app. The other
// entries only accept an explicit server pin during rollback, never fallback.
// The legacy unconfigured Kling model no longer has a listed endpoint.
const muse: Support = {
  minSeconds: 4,
  resolution: "720p",
  audio: "always",
  noAnchors: true,
};
const happyWan: Support = {
  minSeconds: 3,
  audio: "toggle",
  seed: true,
  videoInput: true,
};
const seedance: Support = { ...happyWan, minSeconds: 4 };
const seedance720: Support = { ...seedance, resolution: "720p" };
const veo: Support = {
  minSeconds: 4,
  durations: [4, 6, 8],
  noSquare: true,
  seed: true,
  audio: "toggle",
};
const grok: Support = { minSeconds: 3, audio: "toggle", firstOnly: true };
const happyHorse: Support = {
  minSeconds: 3,
  audio: "always",
  firstOnly: true,
  seed: true,
};
const omni: Support = {
  minSeconds: 3,
  noSquare: true,
  seed: true,
  audio: "always",
  videoInput: true,
};

const capabilities = new Map<string, Support>([
  [ROUTE_MODELS.video, muse],
  [ROUTE_MODELS.controlledVideo, happyWan],
  [ROUTE_MODELS.continuation, seedance],
  ["alibaba/happywan-prime", happyWan],
  ["alibaba/wan-3.0", happyWan],
  ["alibaba/wan-3.0-prime", happyWan],
  ["bytedance/seedance-2.0-mini", seedance720],
  ["bytedance/seedance-2.0-fast", seedance720],
  ["bytedance/seedance-2.5-flash", seedance720],
  ["bytedance/seedance-2.5", seedance],
  ["bytedance/seedance-2.6-flash", seedance],
  ["bytedance/seedance-2.6", seedance],
  ["google/veo-3.1", veo],
  ["google/veo-3.1-lite", veo],
  ["google/veo-3.1-fast", veo],
  ["x-ai/grok-imagine-video-1.5", grok],
  ["x-ai/grok-imagine-video-1.5-lite", grok],
  [
    "x-ai/grok-imagine-video",
    { ...grok, resolution: "720p", videoInput: true },
  ],
  ["alibaba/happyhorse-1.0", happyHorse],
  ["alibaba/happyhorse-1.1", happyHorse],
  ["google/gemini-omni-1.2-flash", omni],
  ["google/gemini-omni-1.1-flash", { ...omni, maxSeconds: 10 }],
  [
    "black-forest-labs/flux-3-video",
    { minSeconds: 5, audio: "toggle", videoInput: true },
  ],
  [
    "black-forest-labs/flux-3-1-video",
    { minSeconds: 5, audio: "always", firstOnly: true, videoInput: true },
  ],
  [
    "heygen/heygen-video-1",
    {
      minSeconds: 5,
      audio: "always",
      seed: true,
      firstOnly: true,
      resolution: "1080p",
      videoInput: true,
    },
  ],
  [
    "runway/gen-4.5",
    {
      minSeconds: 3,
      maxSeconds: 10,
      resolution: "720p",
      noSquare: true,
      audio: "never",
      firstOnly: true,
      seed: true,
    },
  ],
  [
    "minimax/hailuo-2.3",
    {
      minSeconds: 6,
      durations: [6, 10],
      resolution: "1080p",
      landscapeOnly: true,
      audio: "never",
      firstOnly: true,
    },
  ],
  [
    "tbc/mischief-1",
    {
      minSeconds: 3,
      durations: [3, 5],
      resolution: "720p",
      landscapeOnly: true,
      audio: "never",
      firstOnly: true,
      needsFirst: true,
      seed: true,
    },
  ],
]);

function previousModel(env: VideoSettings, continuation: boolean) {
  return continuation
    ? env.OPENROUTER_CONTINUITY_VIDEO_MODEL?.trim() || ROUTE_MODELS.continuation
    : env.OPENROUTER_VIDEO_MODEL?.trim() || "";
}

export function videoAvailable(
  env: VideoSettings,
  specialist: boolean,
  continuation = false
) {
  if (specialist) return true;
  const support = capabilities.get(previousModel(env, continuation));
  return Boolean(support && (!continuation || support.videoInput));
}

export function chooseVideoRoute(
  env: VideoSettings,
  specialist: boolean,
  input: Controls
) {
  const controlled =
    !input.generateAudio ||
    input.first ||
    input.last ||
    input.duration === 3 ||
    input.resolution === "1080p";
  const model = !specialist
    ? previousModel(env, input.continuation)
    : input.continuation
      ? ROUTE_MODELS.continuation
      : controlled
        ? ROUTE_MODELS.controlledVideo
        : ROUTE_MODELS.video;
  const support = capabilities.get(model);
  if (!support || (input.continuation && !support.videoInput))
    return {
      error: "This video service is temporarily unavailable.",
      status: 503,
    } as const;
  if (
    input.duration < support.minSeconds ||
    input.duration > (support.maxSeconds ?? 15) ||
    (support.durations && !support.durations.includes(input.duration)) ||
    (support.resolution && input.resolution !== support.resolution) ||
    (support.noSquare && input.aspectRatio === "1:1") ||
    (support.landscapeOnly && input.aspectRatio !== "16:9") ||
    (support.noAnchors && (input.first || input.last)) ||
    (support.firstOnly && input.last) ||
    (support.needsFirst && !input.first) ||
    (support.audio === "always" && !input.generateAudio) ||
    (support.audio === "never" && input.generateAudio)
  )
    return {
      error:
        "These video settings are unavailable together. Review length, format, frames and audio.",
      status: 422,
    } as const;
  return {
    model,
    seed: Boolean(support.seed),
    toggleAudio: support.audio === "toggle",
  } as const;
}

export type ProviderVideoJob = {
  id?: string;
  status?: string;
  polling_url?: string;
  unsigned_urls?: string[];
};

export const videoFailed = (status: unknown) =>
  status === "failed" ||
  status === "expired" ||
  status === "cancelled" ||
  status === "canceled";

// Only GETs for the issued job may use one of OpenRouter's documented
// regional URLs. Submission remains on the configured base. Once issued,
// polls and content downloads must stay on the same origin and job.
const regionalOrigins = new Set([
  "https://eu.openrouter.ai",
  "https://us.openrouter.ai",
]);
export function videoEndpoint(
  base: string,
  id: string,
  route: "status" | "content",
  returned?: unknown,
  issuedPoll?: unknown
): string {
  if (!/^[\w-]{1,256}$/.test(id)) throw new Error("Invalid video job");
  const expected = new URL(
    base + "/videos/" + id + (route === "content" ? "/content" : "")
  );
  if (issuedPoll != null) {
    const issued = new URL(videoEndpoint(base, id, "status", issuedPoll));
    expected.host = issued.host;
  }
  if (returned == null) return expected.href;
  if (typeof returned !== "string") throw new Error("Invalid video endpoint");
  const supplied = new URL(returned);
  const regional =
    issuedPoll == null &&
    route === "status" &&
    base === "https://openrouter.ai/api/v1" &&
    /^gen-vid-[0-9]{10}-[A-Za-z0-9]{20}$/.test(id) &&
    regionalOrigins.has(supplied.origin);
  if (
    supplied.username ||
    supplied.password ||
    supplied.hash ||
    (!regional && supplied.origin !== expected.origin) ||
    supplied.pathname !== expected.pathname
  )
    throw new Error("Unexpected video endpoint");
  return supplied.href;
}
