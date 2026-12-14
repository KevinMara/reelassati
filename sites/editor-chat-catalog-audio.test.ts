import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { EditProject } from "../contracts/workspace";
import { editorAudioCatalog } from "../contracts/editor-audio-catalog";
import { editorChatNeedsApproval } from "../contracts/editor-chat";
import {
  editorChatModelContext,
  normalizeEditorChatPlan,
  parseEditorChatRequest,
  type EditorChatContext,
} from "./editor-chat";

const project: EditProject = {
  id: "edit",
  title: "Edit",
  template: "blank",
  status: "editing",
  platform: "instagram",
  aspectRatio: "9:16",
  duration: 30,
  playhead: 4,
  createdAt: "2026-09-19",
  updatedAt: "2026-09-19",
  clips: [],
  transcript: [],
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
};
const sound = editorAudioCatalog.find(entry => entry.type === "sfx")!;
const music = editorAudioCatalog.find(
  entry => entry.type === "music" && entry.duration > 5
)!;
const action = {
  id: "a",
  kind: "catalog-audio",
  catalogId: sound.id,
  label: "Add a whoosh",
  scope: "requested",
  requestExcerpt: "Add a whoosh",
  dependsOn: [],
};
function context(): EditorChatContext {
  let id = 0;
  return {
    request: parseEditorChatRequest({
      requestId: "request-1234567890",
      projectId: "edit",
      prompt: "Add a whoosh at 4 seconds",
      mode: "ask",
      maxCredits: 5,
    }),
    project,
    assets: [],
    normalizeOperations: () => [],
    quoteAudio: vi.fn(() => {
      throw new Error("No paid provider");
    }),
    capability: () => false,
    makeId: () => `sound-${++id}`,
  };
}

describe("free audio in Reel plans", () => {
  it("offers the same real catalog as the sound browser, even when paid audio is disconnected", () => {
    const model = editorChatModelContext(context());
    expect(model.freeAudioCatalog).toHaveLength(editorAudioCatalog.length);
    expect(model.freeAudioCatalog.every(entry => entry.credits === 0)).toBe(
      true
    );
    expect(
      model.freeAudioCatalog.find(entry => entry.id === sound.id)
    ).toMatchObject({
      name: sound.name,
      duration: sound.duration,
      tags: sound.tags,
    });
    expect(model.capabilities.sfx).toBe(false);
  });
  it("places a short real sound without buying generation or rounding its duration to a longer clip", () => {
    const ctx = context();
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          { ...action, credits: 999, insert: { start: 4, volume: 0.12 } },
        ],
      },
      ctx
    );
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0]).toMatchObject({
      kind: "catalog-audio",
      catalogId: sound.id,
      credits: 0,
      scope: "requested",
      insert: { start: 4, duration: sound.duration, volume: 0.12 },
    });
    expect(plan.totalCredits).toBe(5);
    expect(plan.budgetExceeded).toBe(false);
    expect(ctx.quoteAudio).not.toHaveBeenCalled();
  });
  it("defaults to Library-only and does not treat the request to save a file as timeline insertion", () => {
    const ctx = context();
    ctx.request.prompt = "Save a whoosh to my library";
    const plan = normalizeEditorChatPlan(
      { actions: [{ ...action, requestExcerpt: "Save a whoosh" }] },
      ctx
    );
    expect(plan.actions[0]).toMatchObject({
      kind: "catalog-audio",
      credits: 0,
    });
    expect(plan.actions[0]).not.toHaveProperty("insert");
  });
  it("rejects invented IDs and never accepts a model-supplied external audio URL", () => {
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...action,
            catalogId: "https://untrusted.example/free.mp3",
            url: "https://untrusted.example/free.mp3",
          },
        ],
      },
      context()
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons[0]).toContain("available free audio catalog");
  });
  it("fits a music bed to a selected range without extending the video or inventing a loop", () => {
    const ctx = context();
    ctx.request.range = { start: 5, end: 10 };
    const plan = normalizeEditorChatPlan(
      { actions: [{ ...action, catalogId: music.id, insert: { start: 5 } }] },
      ctx
    );
    expect(plan.actions[0]).toMatchObject({
      insert: { start: 5, duration: 5 },
    });
    const full = normalizeEditorChatPlan(
      { actions: [{ ...action, catalogId: music.id, insert: { start: 28 } }] },
      context()
    );
    expect(full.actions[0]).toMatchObject({
      insert: { start: 28, duration: 2 },
    });
  });
  it.each([
    { start: -1 },
    { start: Number.NaN },
    { start: 30 },
    { start: 4, duration: Number.POSITIVE_INFINITY },
    { start: 4, duration: 0 },
    { start: 4, duration: sound.duration + 0.01 },
  ])(
    "rejects invalid placement rather than silently coercing it: %j",
    insert => {
      const plan = normalizeEditorChatPlan(
        { actions: [{ ...action, insert }] },
        context()
      );
      expect(plan.actions).toEqual([]);
      expect(plan.blockedReasons).toHaveLength(1);
    }
  );
  it("rejects a requested placement outside the selected interval and keeps extras subject to approval", () => {
    const ctx = context();
    ctx.request.range = { start: 5, end: 10 };
    const invalid = normalizeEditorChatPlan(
      { actions: [{ ...action, insert: { start: 4 } }] },
      ctx
    );
    expect(invalid.actions).toEqual([]);
    expect(invalid.blockedReasons[0]).toContain("selected range");
    const extras = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...action,
            requestExcerpt: "make music louder",
            insert: { start: 5 },
          },
        ],
      },
      ctx
    );
    expect(extras.actions[0].scope).toBe("extra");
    expect(editorChatNeedsApproval(extras.actions[0], "ask")).toBe(true);
  });
});

describe("typed catalog cues on saved graphics", () => {
  // Independent 48 kHz stereo decode of the shipped MP3, reproducible with
  // scripts/check-sfx-peaks.mjs --print. Keep the fixture independent of
  // the runtime lookup. The display waveform puts the hit 221 frames later.
  const peakFrame = 26_854;
  const alignedStart = (edge: number) =>
    Number((edge - peakFrame / 48_000).toFixed(6));

  it("reports the decoded achievement peak to Reel instead of the display bin", () => {
    const entry = editorAudioCatalog.find(s => s.id === "zen-achievement")!;
    const bytes = readFileSync(`public/shared-assets/audio/${entry.file}`);
    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(digest).toBe("bce4bd4abc21de63decb728b5f4087f0a37148c2068be147d88f4c9f765fe7fc");
    expect(entry.sha256).toBe(digest);
    const cue = editorChatModelContext(context()).freeAudioCatalog.find(
      sound => sound.id === entry.id
    );
    expect(cue?.peakSeconds).toBeCloseTo(peakFrame / 48_000, 6);
  });

  const cueClip = {
    id: "graphic-a",
    track: "overlay" as const,
    label: "Opening plate",
    start: 7,
    duration: 2,
    inPoint: 0,
    outPoint: 2,
    color: "#fff",
    locked: false,
    graphic: {
      kind: "text" as const,
      text: "Opening",
      color: "#fff",
      background: "#000",
      animation: "none" as const,
      x: 50,
      y: 50,
      size: 5,
      from: 0,
      to: 100,
      prefix: "",
      suffix: "",
      rotation: 0,
    },
  };
  function prepare(
    prompt: string,
    options: {
      cue?: unknown;
      duplicate?: boolean;
      catalogId?: string;
      selected?: string[];
      range?: { start: number; end: number };
      library?: "trusted" | "unverified";
      duration?: number;
    } = {}
  ) {
    const ctx = context();
    ctx.request = {
      ...ctx.request,
      prompt,
      selectedClipIds: options.selected,
      range: options.range,
    };
    ctx.project = {
      ...project,
      clips: [
        cueClip,
        ...(options.duplicate
          ? [{ ...cueClip, id: "graphic-b", start: 14 }]
          : []),
      ],
    };
    const raw = {
      start: 7,
      volume: 0.2,
      ...(options.duration ? { duration: options.duration } : {}),
      ...(options.cue ? { cue: options.cue } : {}),
    };
    if (options.library)
      ctx.assets = [
        {
          id: "library-file",
          name: "My copy",
          kind: "audio",
          status: "ready",
          url: "/api/assets/library-file",
          contentType: "audio/mpeg",
          size: 128,
          duration: 0.911179,
          createdAt: "2026-12-08",
          ...(options.library === "trusted"
            ? { variantGroupId: "builtin-audio:zen-achievement" }
            : {}),
        },
      ];
    return normalizeEditorChatPlan(
      {
        actions: [
          {
            ...action,
            requestExcerpt: prompt,
            ...(options.library
              ? { kind: "insert", assetId: "library-file", ...raw }
              : {
                  catalogId: options.catalogId ?? "zen-achievement",
                  insert: raw,
                }),
          },
        ],
      },
      ctx
    );
  }
  it.each([
    "Zen achievement",
    "catalog:zen-achievement",
    "builtin-audio:zen-achievement",
  ])(
    "recovers an alternate English direction with exact catalog alias %s",
    catalogId => {
      const plan = prepare(
        "Line up its peak with the end of the graphic called Opening plate.",
        { catalogId }
      );
      expect(plan.actions[0]).toMatchObject({
        catalogId: "zen-achievement",
        insert: {
          start: alignedStart(cueClip.start + cueClip.duration),
          duration: 0.911179,
          volume: 0.2,
          graphicCue: { graphicClipId: "graphic-a", edge: "end" },
        },
      });
    }
  );
  it("uses the chosen saved graphic on an Italian peak request", () => {
    const prompt =
      "Allinea il picco misurato all’inizio della grafica selezionata.";
    expect(
      prepare(prompt, { selected: ["graphic-a"] }).actions[0]
    ).toMatchObject({ insert: { start: alignedStart(cueClip.start) } });
    expect(
      prepare(prompt, { selected: ["graphic-a", "graphic-b"], duplicate: true })
        .actions
    ).toEqual([]);
  });
  it("checks a structured cue and separately respects explicitly directed file onset", () => {
    const prompt =
      "Sync its peak to the start of the graphic called Opening plate.";
    const cue = {
      graphicClipId: "graphic-a",
      edge: "start",
      align: "peak",
      requestExcerpt: prompt,
    };
    expect(prepare(prompt, { cue }).actions[0]).toMatchObject({
      insert: { start: alignedStart(cueClip.start) },
    });
    expect(
      prepare(prompt, { cue: { ...cue, graphicClipId: "graphic-b" } }).actions
    ).toEqual([]);
    const invented =
      "Place the effect at the start of the graphic called Opening plate.";
    expect(
      prepare(invented, { cue: { ...cue, requestExcerpt: invented } }).actions
    ).toEqual([]);
    const forbidden =
      "Do not sync its peak to the start of the graphic called Opening plate.";
    expect(
      prepare(forbidden, {
        cue: { ...cue, requestExcerpt: forbidden.slice(7) },
      }).actions
    ).toEqual([]);
    const wrongSelection =
      "Sync its peak to the start of the selected graphic named Other title.";
    expect(
      prepare(wrongSelection, { selected: ["graphic-a"] }).actions
    ).toEqual([]);
    const ordinary =
      "Sync the sound onset to the end of the graphic named Opening plate.";
    expect(
      prepare(ordinary, {
        cue: { ...cue, edge: "end", align: "start", requestExcerpt: ordinary },
      }).actions[0]
    ).toMatchObject({ insert: { start: 9 } });
    expect(
      prepare(
        "Place the sound at 7 seconds. Do not align its peak to the start of the graphic named Opening plate."
      ).actions[0]
    ).toMatchObject({ insert: { start: 7 } });
  });
  it("requires the actual Library variant identity even when a file was renamed", () => {
    const prompt =
      "Sync its peak to the start of the graphic called Opening plate.";
    expect(prepare(prompt, { library: "trusted" }).actions[0]).toMatchObject({
      kind: "insert",
      assetId: "library-file",
      start: alignedStart(cueClip.start),
      graphicCue: { graphicClipId: "graphic-a", edge: "start" },
      duration: 0.911179,
      volume: 0.2,
    });
    expect(prepare(prompt, { library: "unverified" }).actions).toEqual([]);
  });
  it.each([
    [
      "Sync its peak to the start of the graphic named Opening plate.",
      { duplicate: true },
    ],
    [
      "Sync its peak to the start of the graphic named Opening plate extra.",
      {},
    ],
    [
      "Sync its peak to the start of the graphic named Opening plate, at 8 seconds.",
      {},
    ],
    [
      "Sync its peak to the start of the graphic named Opening plate.",
      { range: { start: 7, end: 12 } },
    ],
    [
      "Sync its peak to the start of the graphic named Opening plate.",
      { duration: 0.1 },
    ],
    [
      "Use Zen check. Sync its peak to the start of the graphic named Opening plate.",
      {},
    ],
  ] as const)(
    "holds an unresolved instruction without a guessed placement: %s %o",
    (prompt, options) => {
      const plan = prepare(prompt, options);
      expect(plan.actions).toEqual([]);
      expect(plan.blockedReasons).toHaveLength(1);
    }
  );
});
