import { describe, expect, it } from "vitest";
import type { EditOperation, EditProject } from "../contracts/workspace";
import type { EditorChatAction } from "../contracts/editor-chat";
import {
  aiCreditCosts,
  imageCreditCost,
  imageEditCreditCost,
  speechCharacterCount,
  speechCreditCost,
  videoCreditCost,
} from "../contracts/billing";
import {
  soundEffectCredits,
  soundEffectQuote,
} from "../contracts/audio-generation";
import {
  acceptsActionPrice,
  canonicalActionPath,
  quotedActionPath,
} from "../contracts/action-tariff";
import { availableVoices, VOXTRAL_DEFAULT_VOICE_ID } from "../contracts/voices";
import {
  editPlanningCredits,
  matchesSmallRevision,
  smallRevision,
} from "../contracts/revision-tariff";
import {
  editorChatModelContext,
  normalizeEditorChatPlan,
  parseEditorChatRequest,
  type EditorChatContext,
} from "./editor-chat";
import { requestedVoiceIds } from "./editor-voice-review";
import { musicQuote } from "./music-generation";

const clip = {
  id: "c",
  assetId: "a",
  start: 0,
  duration: 10,
  inPoint: 0,
  outPoint: 10,
  label: "Shot",
  track: "video",
  locked: false,
  color: "#aaa",
} as const;
const project: EditProject = {
  id: "p",
  title: "Test",
  template: "blank",
  status: "editing",
  platform: "instagram",
  aspectRatio: "9:16",
  duration: 20,
  playhead: 0,
  createdAt: "2026-10-01",
  updatedAt: "2026-10-01",
  clips: [clip],
  transcript: [],
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
};
const original = {
  prompt: "Lower only the selected audio",
  selectedClipIds: ["c"],
};
const base = {
  id: "a",
  label: "Action",
  reason: "A direct request",
  scope: "requested" as const,
  dependsOn: [],
};
function context(prompt: string, specialistModels = true): EditorChatContext {
  return {
    specialistModels,
    request: parseEditorChatRequest({
      requestId: "request-0123456789",
      projectId: "p",
      prompt,
      mode: "ask",
      maxCredits: 1_000,
      voiceReview: true,
    }),
    project,
    assets: [],
    capability: () => true,
    normalizeOperations: raw => raw as EditOperation[],
    quoteAudio: (kind, seconds) =>
      kind === "music"
        ? musicQuote(seconds, specialistModels)
        : soundEffectQuote(seconds),
    makeId: () => "action-id",
  };
}
function generated(
  input: Record<string, unknown>,
  prompt = "Generate media",
  specialist = true
) {
  return normalizeEditorChatPlan(
    {
      message: "Ready",
      actions: [
        {
          ...base,
          kind: "generate",
          requestExcerpt: prompt,
          prompt: "A".repeat(1_000),
          ...input,
        },
      ],
    },
    context(prompt, specialist)
  );
}
function action(operation: Partial<EditOperation>): EditorChatAction[] {
  return [
    {
      ...base,
      kind: "edit",
      credits: 0,
      status: "pending",
      requestExcerpt: original.prompt,
      operation: {
        id: "op",
        label: "Edit",
        reason: "Requested",
        status: "proposed",
        type: "style",
        targetClipIds: ["c"],
        intensity: "light",
        confidence: 0.9,
        start: 0,
        end: 10,
        ...operation,
      },
    },
  ];
}

describe("customer action price contract", () => {
  it("uses only the explicit policy, refuses invalid prices and quotes special operations separately", () => {
    expect(aiCreditCosts().script).toBe(5);
    expect(aiCreditCosts("true" as never).script).toBe(5);
    expect(aiCreditCosts(true).script).toBe(3);
    expect(acceptsActionPrice(undefined, 5, 5)).toBe(true);
    for (const forged of [undefined, 0, 1.9, "2", true, 5, null])
      expect(acceptsActionPrice(forged, 2, 5)).toBe(false);
    expect(acceptsActionPrice(2, 2, 5)).toBe(true);
    expect(["1K", "2K"].map(r => imageCreditCost(r, true))).toEqual([5, 10]);
    expect(["1K", "2K"].map(r => imageCreditCost(r))).toEqual([20, 40]);
    expect(["1K", "2K", "4K", ""].map(imageEditCreditCost)).toEqual([
      20,
      40,
      undefined,
      undefined,
    ]);
    expect(soundEffectQuote(4)).toBe(150);
    expect(soundEffectCredits(4)).toBe(5);
    expect(soundEffectCredits(6)).toBe(8);
  });
  it("limits the alias to approved exact action paths", () => {
    for (const path of [
      "/api/ai/script",
      "/api/ai/publication-copy",
      "/api/ai/image",
      "/api/video/jobs",
      "/api/ai/editor-chat",
      "/api/ai/edit-plan",
      "/api/ai/speech",
      "/api/ai/transcribe",
      "/api/trends",
    ]) {
      expect(quotedActionPath(path)).not.toBe(path);
      expect(canonicalActionPath(quotedActionPath(path))).toBe(path);
      expect(quotedActionPath(quotedActionPath(path))).toBe(
        quotedActionPath(path)
      );
    }
    for (const path of [
      "/api/checkout",
      "/api/ai/script/",
      "/api/ai/image-edit",
      "/api/ai/speech/",
      "/api/ai/transcribe-now",
      "/api/trends/past",
      "/api/video/jobs/a",
      "/api/quoted/ai/scripts",
    ]) {
      expect(quotedActionPath(path)).toBe(path);
      expect(canonicalActionPath(path)).toBe(path);
    }
  });
  it("retains old continuation prices and exact voice billing, including fractional and Unicode boundaries", () => {
    for (const duration of [3, 4, 5, 15])
      for (const generateAudio of [true, false]) {
        for (const resolution of ["720p", "1080p"]) {
          const input = {
            duration,
            generateAudio,
            resolution,
            continuation: false,
          };
          expect(videoCreditCost(input, true)).toBe(
            duration * (resolution === "720p" ? 34 : 80)
          );
          expect(videoCreditCost(input, false)).toBe(
            duration *
              (resolution === "720p"
                ? generateAudio
                  ? 60
                  : 40
                : generateAudio
                  ? 120
                  : 90)
          );
          const continuation = { ...input, continuation: true };
          expect(videoCreditCost(continuation, true)).toBe(
            videoCreditCost(continuation)
          );
        }
      }
    for (const [voice, charge] of [
      [VOXTRAL_DEFAULT_VOICE_ID, 5],
      ["sarah", 20],
      ["English_Graceful_Lady", 30],
    ] as const) {
      expect(
        speechCreditCost(
          speechCharacterCount("😀".repeat(1000)),
          voice,
          undefined,
          true
        )
      ).toBe(charge);
      expect(speechCreditCost(1_001, voice, undefined, true)).toBe(charge + 1);
    }
  });
  it("keeps broad, locked, overlong, ambiguous, repeated and deterministic work outside a small AI plan", () => {
    expect(editPlanningCredits(project, original, true)).toBe(2);
    expect(editPlanningCredits(project, original)).toBe(5);
    for (const brief of [
      { prompt: "Improve it" },
      { ...original, selectedClipIds: [] },
      { ...original, selectedClipIds: ["c", "d"] },
      { ...original, references: [{ assetId: "reference" }] },
      { ...original, prompt: "Mute only the selected sound" },
      {
        ...original,
        prompt: "Lower only the selected audio. Also change the video.",
      },
      { ...original, prompt: "Delete only the selected clip" },
      {
        ...original,
        ranges: [
          { start: 0, end: 1 },
          { start: 4, end: 5 },
        ],
      },
    ])
      expect(smallRevision(project, brief)).toBeUndefined();
    for (const patch of [
      { locked: true },
      { linkId: "x" },
      { groupId: "x" },
      { duration: 16 },
      { hidden: true },
      { muted: true },
    ])
      expect(
        smallRevision({ ...project, clips: [{ ...clip, ...patch }] }, original)
      ).toBeUndefined();
  });
  it("quotes only the exact empty caption range or the selected graphic's literal text", () => {
    const brief = {
      prompt: 'Add only the caption "Watch closely"',
      range: { start: 0, end: 2 },
    };
    const caption = smallRevision(project, brief)!;
    const update = action({
      type: "caption",
      end: 2,
      parameters: { text: "Watch closely" },
    });
    expect(matchesSmallRevision(caption, update, project)).toBe(true);
    expect(
      matchesSmallRevision(
        caption,
        action({ type: "caption", end: 2, parameters: { text: "Rewritten" } }),
        project
      )
    ).toBe(false);
    expect(
      smallRevision(
        {
          ...project,
          transcript: [{ id: "s", start: 1, end: 3, text: "Words" }],
        },
        brief
      )
    ).toBeUndefined();
    const graphic = { text: "Former", width: 0.5, height: 0.4 } as never;
    const title = { ...project, clips: [{ ...clip, graphic }] };
    const revision = smallRevision(title, {
      ...original,
      prompt: 'Change only the selected title to "Today"',
    })!;
    const changed = (width: number) =>
      action({
        type: "graphic",
        parameters: {
          graphicMode: "update",
          graphic: { height: 0.4, width, text: "Today" } as never,
        },
      });
    expect(matchesSmallRevision(revision, changed(0.5), title)).toBe(true);
    expect(matchesSmallRevision(revision, changed(0.8), title)).toBe(false);
  });
  it("compares gain to a reopened clip's actual level even when the file stores a percentage", () => {
    const restored = { ...project, clips: [{ ...clip, volume: 50 }] };
    const revision = smallRevision(restored, original)!;
    const at = (volume: number) =>
      action({ type: "audio", parameters: { volume } });
    expect(matchesSmallRevision(revision, at(0.4), restored)).toBe(true);
    for (const gain of [0.5, 0.7, 1.3, 1.9])
      expect(matchesSmallRevision(revision, at(gain), restored)).toBe(false);
    const up = smallRevision(restored, {
      ...original,
      prompt: "Raise only the selected audio",
    })!;
    expect(matchesSmallRevision(up, at(0.6), restored)).toBe(true);
    expect(matchesSmallRevision(up, at(0.4), restored)).toBe(false);
  });
  it("accepts a directed single color control and rejects the opposite adjustment", () => {
    const revision = smallRevision(project, {
      ...original,
      prompt: "Brighten only the selected clip",
    })!;
    expect(
      matchesSmallRevision(
        revision,
        action({ parameters: { brightness: 0.15 } }),
        project
      )
    ).toBe(true);
    expect(
      matchesSmallRevision(
        revision,
        action({ parameters: { brightness: -0.15 } }),
        project
      )
    ).toBe(false);
    expect(
      matchesSmallRevision(
        revision,
        action({ parameters: { brightness: 0.15, volume: 0.1 } }),
        project
      )
    ).toBe(false);
  });
});

describe("editor server quote and explicit media controls", () => {
  it("round trips editing profile, model context and exact default or saved voices", () => {
    expect(editorChatModelContext(context("Generate narration"))).toMatchObject(
      {
        planningCredits: 5,
        musicSecondsLimit: 300,
        defaultVoice: VOXTRAL_DEFAULT_VOICE_ID,
      }
    );
    expect(
      editorChatModelContext(context("Generate narration", false))
    ).toMatchObject({ musicSecondsLimit: 30 });
    expect(generated({ media: "speech" }).actions).toMatchObject([
      { voice: VOXTRAL_DEFAULT_VOICE_ID, credits: 5 },
    ]);
    expect(
      generated({ media: "speech" }, "Use Sarah for narration").actions
    ).toMatchObject([
      {
        voiceChoices: [{ id: "sarah", credits: 20 }],
        status: "awaiting-approval",
      },
    ]);
    expect(
      generated({ media: "speech" }, "Use English_Graceful_Lady").actions
    ).toMatchObject([
      { voiceChoices: [{ id: "English_Graceful_Lady", credits: 30 }] },
    ]);
    expect(
      generated(
        { media: "speech", voice: VOXTRAL_DEFAULT_VOICE_ID },
        "Use Sarah for narration"
      ).actions
    ).toEqual([]);
    expect(generated({ media: "speech", voice: "missing" }).actions).toEqual(
      []
    );
    expect(
      generated(
        { media: "speech", voice: VOXTRAL_DEFAULT_VOICE_ID },
        "Generate media",
        false
      ).actions
    ).toEqual([]);
    expect(
      generated({ media: "speech" }, "Generate media", false).actions
    ).toMatchObject([{ voice: "sarah", credits: 20 }]);
  });
  it("respects explicitly requested durations and extended rates", () => {
    for (const [media, seconds, credits] of [
      ["music", 3, 15],
      ["music", 30, 15],
      ["music", 31, 40],
      ["music", 300, 40],
      ["sfx", 0.5, 150],
      ["video", 3, 102],
      ["video", 15, 510],
    ] as const)
      expect(generated({ media, seconds }).actions).toMatchObject([
        { media, seconds, credits },
      ]);
    for (const [media, seconds] of [
      ["music", 2.99],
      ["music", 301],
      ["music", "4"],
      ["sfx", 0.49],
      ["sfx", 31],
      ["video", 15.1],
      ["video", 4.4],
    ])
      expect(generated({ media, seconds }).actions).toEqual([]);
    expect(
      generated({ media: "music", seconds: 31 }, "Generate media", false)
        .actions
    ).toEqual([]);
    expect(generated({ media: "image" }).actions).toMatchObject([
      { credits: 5 },
    ]);
    expect(
      generated({ media: "image" }, "Generate media", false).actions
    ).toMatchObject([{ credits: 20 }]);
  });
});

describe("voice continuity and user control", () => {
  it.each([
    ["Use Sarah for narration", "sarah"],
    ["Usa Sarah", "sarah"],
    ["Use English_Graceful_Lady", "English_Graceful_Lady"],
    ["Use the Graceful Lady voice", "English_Graceful_Lady"],
    ["Use voice: English Graceful Lady", "English_Graceful_Lady"],
    ["Voice: “Graceful Lady”", "English_Graceful_Lady"],
    ["USA LA VOCE SARAH", "sarah"],
    ["Usa la voce Italian Narrator", "Italian_Narrator"],
    ["Usa la voce English Graceful Lady", "English_Graceful_Lady"],
    ["voice ID: eNGLish_gRaceful_LADY", "English_Graceful_Lady"],
  ])("holds the exact selected catalog voice for %s", (prompt, id) => {
    const action = generated({ media: "speech" }, prompt).actions[0];
    expect(action).toMatchObject({
      media: "speech",
      voice: "selection-required",
      status: "awaiting-approval",
      voiceChoices: [{ id }],
    });
  });
  it("holds all duplicate names until explicitly resolved and never inserts a person mentioned inside narration", () => {
    const action = generated(
      { media: "speech", voice: "English_CalmWoman" },
      "Use the Calm Woman voice"
    ).actions[0];
    if (action?.kind !== "generate") throw new Error("Missing speech proposal");
    expect(action.voiceChoices).toHaveLength(6);
    expect(action.voiceChoices).toContainEqual({
      id: "English_CalmWoman",
      credits: 30,
    });
    expect(action.voiceChoices).toContainEqual({
      id: "Turkish_CalmWoman",
      credits: 30,
    });
    for (const prompt of [
      "Say “Sarah will be here tomorrow.”",
      'Read "Use Sarah for narration."',
      "Narration: use the Calm Woman voice.",
      "Tell the story of Sarah and Will",
      "Read the line about English_Graceful_Lady",
    ]) {
      expect(generated({ media: "speech" }, prompt).actions).toMatchObject([
        { voice: VOXTRAL_DEFAULT_VOICE_ID, credits: 5 },
      ]);
    }
    expect(
      generated({ media: "speech", voice: "sarah" }, "Read the text").actions
    ).toMatchObject([
      {
        status: "awaiting-approval",
        voiceChoices: [
          { id: VOXTRAL_DEFAULT_VOICE_ID, credits: 5 },
          { id: "sarah", credits: 20 },
        ],
      },
    ]);
  });
  it("keeps a requested voice language separate from the language of the words", () => {
    const italian = availableVoices(true).filter(v => v.language === "Italian");
    for (const prompt of [
      "Usa una voce italiana",
      "Use an Italian voice",
      "Una voce italiana per la narrazione",
    ]) {
      const expected = italian.map(v => ({ id: v.id, credits: 30 }));
      expect(requestedVoiceIds(prompt, project, [])).toEqual(
        italian.map(v => v.id)
      );
      for (const voice of [
        undefined,
        VOXTRAL_DEFAULT_VOICE_ID,
        "Italian_Narrator",
      ])
        expect(
          generated({ media: "speech", voice }, prompt).actions
        ).toMatchObject([
          {
            voice: "selection-required",
            status: "awaiting-approval",
            voiceChoices: expected,
          },
        ]);
    }
    for (const prompt of [
      "Leggi il testo in italiano",
      "Add a voiceover in Italian",
      'Read "Do not use Paul."',
      "Leggi “Non usare la voce Paul”",
      "No music. Use the Paul voice.",
    ])
      expect(generated({ media: "speech" }, prompt).actions).toMatchObject([
        { voice: VOXTRAL_DEFAULT_VOICE_ID },
      ]);
    expect(
      generated(
        { media: "speech" },
        "Use an Italian voice. Voice: Italian_Narrator"
      ).actions
    ).toMatchObject([
      {
        voiceChoices: [{ id: "Italian_Narrator", credits: 30 }],
      },
    ]);
    expect(
      generated({ media: "speech" }, "Use an Italian voice. Voice: Paul")
        .actions
    ).toEqual([]);
    expect(
      generated({ media: "speech" }, "Usa Paul. Usa una voce italiana").actions
    ).toEqual([]);
    expect(
      generated({ media: "speech" }, "Use a Vietnamese voice", false).actions
    ).toMatchObject([
      {
        voice: "selection-required",
        status: "awaiting-approval",
      },
    ]);
    expect(generated({ media: "speech" }, "Use Jane").actions).toMatchObject([
      { voice: "gb_jane_neutral" },
    ]);
  });

  it("never substitutes a denied voice or buys a fallback", () => {
    for (const prompt of [
      "Non usare mai Paul",
      "Non usare più Paul",
      "Non usare “Paul”",
      "Non usare la voce di “Paul”",
      "No narration",
      "No voiceover",
      "Non aggiungere una narrazione",
      "No new speech",
      "Non usare la voce Paul",
      "Non usare Paul",
      "Non usare la voce di Paul",
      "Evita la voce di Paul",
      "Non utilizzare en_paul_neutral",
      "Don't use Paul",
      "Do not use the voice Paul",
      "Do not use the same voice",
      "Avoid the Paul voice",
      "Use the Paul voice, not Paul",
      "Non usare la voce precedente",
    ]) {
      expect(generated({ media: "speech" }, prompt).actions, prompt).toEqual(
        []
      );
      expect(
        generated({ media: "speech", voice: VOXTRAL_DEFAULT_VOICE_ID }, prompt)
          .actions,
        prompt
      ).toEqual([]);
    }
    for (const prompt of [
      "Use Jane, not Paul",
      "Non usare Paul, usa la voce Jane",
      "Avoid the voice Paul. Voice: Jane",
    ])
      expect(
        generated({ media: "speech" }, prompt).actions,
        prompt
      ).toMatchObject([{ voice: "gb_jane_neutral" }]);
  });

  it("does not substitute an unavailable, unknown or older-client voice", () => {
    for (const prompt of [
      "Voice: Unknown",
      "Use the Made Up voice",
      "Use the same voice",
    ])
      expect(generated({ media: "speech" }, prompt).actions).toEqual([]);
    const c = context("Use Sarah for narration");
    delete c.request.voiceReview;
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "generate",
            media: "speech",
            prompt: "Words",
            requestExcerpt: c.request.prompt,
          },
        ],
      },
      c
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons.join(" ")).toContain(
      "Choose an available voice"
    );
  });
  it("requires a completed take in this saved project and a retained owned audio file for continuity", () => {
    const c = context("Use the same voice");
    const previous = generated(
      { media: "speech", voice: "sarah" },
      "Generate media",
      false
    );
    previous.actions[0].runtime = { assetId: "take" };
    previous.actions[0].status = "completed";
    c.project = {
      ...project,
      editorChat: {
        mode: "ask",
        maxCredits: 100,
        messages: [
          {
            id: "m",
            role: "assistant",
            text: "Done",
            createdAt: "2026-12-01",
            plan: previous,
          },
        ],
      },
    };
    const propose = () =>
      normalizeEditorChatPlan(
        {
          actions: [
            {
              ...base,
              kind: "generate",
              media: "speech",
              prompt: "Words",
              requestExcerpt: c.request.prompt,
            },
          ],
        },
        c
      );
    expect(propose().actions).toEqual([]);
    c.assets = [{ id: "take", kind: "audio", status: "ready" } as never];
    expect(propose().actions).toMatchObject([
      { voiceChoices: [{ id: "sarah", credits: 1 }] },
    ]);
    for (const prompt of [
      "Usa la voce salvata",
      "Non cambiare la voce",
      "Do not change the voice",
      "Usa la stessa voce, non Paul",
      "Use the same voice, not Paul",
    ]) {
      c.request.prompt = prompt;
      expect(propose().actions, prompt).toMatchObject([
        { voiceChoices: [{ id: "sarah", credits: 1 }] },
      ]);
    }
    for (const prompt of [
      "Usa la stessa voce, non Sarah",
      "Use the same voice, not Sarah",
      "Do not use the same voice",
      "Non usare la voce precedente",
      "Use the same voice. Use an Italian voice.",
    ]) {
      c.request.prompt = prompt;
      expect(propose().actions, prompt).toEqual([]);
    }
    c.request.prompt = "Use the same voice";
    previous.projectId = "somewhere-else";
    expect(propose().actions).toEqual([]);
  });
});

describe("quoted lines and voice names stay separate", () => {
  it.each(["Voice this with English_Graceful_Lady", "Use Sarah’s voice"])(
    "preserves %s",
    prompt => {
      expect(generated({ media: "speech" }, prompt).actions[0]).toMatchObject({
        status: "awaiting-approval",
        voiceChoices: [
          {
            id: prompt.startsWith("Voice") ? "English_Graceful_Lady" : "sarah",
          },
        ],
      });
    }
  );
});

describe("voice choice boundaries", () => {
  it("keeps explicitly cross-priced choices; blocks a denied voice or truncated narration", () => {
    const choices = generated(
      { media: "speech" },
      "Use Sarah or Jane for narration"
    ).actions;
    expect(choices).toMatchObject([
      {
        voiceChoices: [
          { id: "sarah", credits: 20 },
          { id: "gb_jane_neutral", credits: 5 },
        ],
      },
    ]);
    expect(
      generated({ media: "speech" }, "Do not use Sarah for narration").actions
    ).toEqual([]);
    expect(
      generated({ media: "speech", prompt: "A".repeat(4_999) + "😀" }).actions
    ).toEqual([]);
  });
});

it("recognizes all exact catalog IDs and display names without reducing Mandarin identifiers or collapsing duplicates", () => {
  for (const voice of availableVoices(true)) {
    const ids = requestedVoiceIds(
      "Voice ID: " + voice.id.toUpperCase(),
      project,
      []
    );
    expect(ids, voice.id).toEqual([voice.id]);
    const choices = requestedVoiceIds(
      "Voice: “" + voice.name + "”",
      project,
      []
    );
    expect(choices, voice.name).toContain(voice.id);
    expect(
      requestedVoiceIds(
        "Usa la voce " + voice.language + " " + voice.name,
        project,
        []
      ),
      voice.id
    ).toContain(voice.id);
  }
  expect(
    generated({ media: "speech" }, "Do not use English_Graceful_Lady").actions
  ).toEqual([]);
});
