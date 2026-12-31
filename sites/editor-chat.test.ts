import { describe, expect, it, vi } from "vitest";
import type { Asset, EditOperation, EditProject } from "../contracts/workspace";
import { editorChatNeedsApproval } from "../contracts/editor-chat";
import { captureEditStyle } from "../contracts/edit-style-template";
import { captureEditBlueprint } from "../contracts/edit-template-blueprint";
import { normalizeGraphic } from "../contracts/motion-graphics";
import { nativeGraphicTemplate, nativeTextValue } from "../contracts/native-graphics";
import {
  editorChatModelContext,
  normalizeEditorChatPlan,
  parseEditorChatRequest,
  runEditorChatOnce,
  type EditorChatCachedRequest,
  type EditorChatContext,
  type EditorChatRequestStore,
} from "./editor-chat";

const project: EditProject = {
  id: "project",
  title: "Demo",
  template: "blank",
  status: "editing",
  platform: "instagram",
  aspectRatio: "9:16",
  duration: 30,
  playhead: 4,
  createdAt: "2026-09-19",
  updatedAt: "2026-09-19",
  clips: [
    {
      id: "clip",
      assetId: "source",
      track: "video",
      start: 0,
      duration: 30,
      inPoint: 0,
      outPoint: 30,
      label: "Source",
      locked: false,
      color: "#888888",
    },
    {
      id: "locked",
      assetId: "source",
      track: "video",
      start: 25,
      duration: 5,
      inPoint: 0,
      outPoint: 5,
      label: "Locked",
      locked: true,
      color: "#888888",
    },
  ],
  transcript: [{ id: "speech", start: 1, end: 3, text: "Real source words" }],
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
};
const assets: Asset[] = [
  {
    id: "source",
    name: "Camera.mp4",
    kind: "video",
    contentType: "video/mp4",
    size: 10,
    duration: 65,
    url: "/api/assets/source",
    status: "ready",
    createdAt: "2026-09-19",
  },
];
function context(patch: Partial<EditorChatContext> = {}): EditorChatContext {
  let id = 0;
  return {
    request: parseEditorChatRequest({
      requestId: "request-0123456789",
      projectId: "project",
      prompt: "Add captions and generate an image of a cat",
      mode: "ask",
      maxCredits: 100,
    }),
    project,
    assets,
    normalizeOperations: raw => raw as EditOperation[],
    quoteAudio: () => 15,
    capability: () => true,
    makeId: () => `action-${++id}`,
    ...patch,
  };
}
const base = {
  id: "a",
  label: "Action",
  reason: "A direct request",
  scope: "requested",
  requestExcerpt: "Add captions",
  dependsOn: [],
};
const operation = (patch: Partial<EditOperation> = {}): EditOperation => ({
  id: "operation",
  type: "audio",
  label: "Volume",
  reason: "Balance",
  start: 0,
  end: 10,
  confidence: 0.8,
  intensity: "balanced",
  targetClipIds: ["clip"],
  status: "proposed",
  parameters: { volume: 0.2 },
  ...patch,
});

describe("Reel authorization and actual cost planning", () => {
  it("keeps editorial reasoning and a useful question separate from executable actions", () => {
    const notes = [
      { kind: "decision", text: "Keep the demonstrated sequence intact." },
      {
        kind: "question",
        text: "Do you have a version without the burned-in title?",
        operation: operation({ type: "graphic" }),
      },
    ];
    const plan = normalizeEditorChatPlan(
      {
        message: "I can balance the sound.",
        editorialNotes: notes,
        actions: [{ ...base, kind: "edit", operation: operation() }],
      },
      context()
    );
    expect(plan.editorialNotes).toEqual([
      { kind: "decision", text: "Keep the demonstrated sequence intact." },
      {
        kind: "question",
        text: "Do you have a version without the burned-in title?",
      },
    ]);
    expect(plan.actions).toHaveLength(1);
    expect(plan.actions[0].kind).toBe("edit");
    expect(plan.editTimeBasis).toBe("original-timeline");
    expect(plan.totalCredits).toBe(5);
    expect(plan.blockedReasons).toEqual([]);
  });
  it("uses the same saved trait scope in the model data, directions, shortlist and layer application", () => {
    const prompt = "Use only the color treatment from the saved Style.";
    const donor = {
      ...project, captionStyle: "classic", captionAppearance: { fontId: "roboto-bold" },
      clips: [
        { ...project.clips[0], temperature: 0.35, fit: "cover" as const, fadeIn: 0.3 },
        { ...project.clips[1], track: "overlay" as const, graphic: normalizeGraphic({
          kind: "text", text: "Old title", color: "#ABC123",
        }) },
      ],
    };
    const template = {
      id: "saved", name: "Use my old captions", source: "edit" as const,
      profile: captureEditStyle(donor), blueprint: captureEditBlueprint(donor),
    };
    const normalizeOperations = vi.fn(raw => raw as EditOperation[]);
    const selected = context({ project: { ...project, editStyleTemplate: template },
      request: { ...context().request, prompt }, normalizeOperations });
    const data = editorChatModelContext(selected).project;
    expect(data.editingStyle?.grade?.temperature).toBe(0.35);
    expect(data.editingStyle?.captionTreatment).toBeUndefined();
    expect(data.savedGraphicSources).toEqual([]);
    expect(data.styleAdaptation).not.toMatch(/roboto-bold|#ABC123|fadeIn|cover/);
    normalizeEditorChatPlan({
      summary: "Apply the color",
      actions: [{ ...base, kind: "edit", requestExcerpt: prompt, operation: {
        ...operation({ type: "style" }), parameters: { templateClipId: "layer-0" },
      } }],
    }, selected);
    expect((normalizeOperations.mock.calls[0][0] as EditOperation[])[0].parameters).toEqual({
      templateClipId: "layer-0", temperature: 0.35,
    });
    const direct = editorChatModelContext({
      ...selected, project: { ...selected.project, referenceStyleBrief: "Direct reference" },
    }).project;
    expect(direct.referenceStyleBrief).toBe("Direct reference");
    expect(direct.editingStyle).toBeUndefined();
    expect(direct.styleAdaptation).toBeUndefined();
    expect(direct.savedGraphicSources).toBeUndefined();
  });

  it("resolves the selected style example instead of the base layer with the same index", () => {
    const baseline = captureEditBlueprint(project);
    baseline.clips[0].brightness = -0.2;
    const example = structuredClone(baseline);
    example.clips[0].brightness = 0.3;
    const styleProject = {
      ...project,
      editStyleTemplate: {
        id: "multiple",
        name: "Multiple",
        source: "edit" as const,
        profile: captureEditStyle(project),
        blueprint: baseline,
        examples: [
          {
            id: "example",
            name: "Example",
            source: "edit" as const,
            profile: captureEditStyle(project),
            blueprint: example,
          },
        ],
      },
    };
    const normalizeOperations = vi.fn(raw => raw as EditOperation[]);
    normalizeEditorChatPlan(
      {
        summary: "Apply the example look",
        actions: [
          {
            ...base,
            kind: "edit",
            operation: {
              ...operation({ type: "style" }),
              parameters: {
                templateExampleId: "example",
                templateClipId: "layer-0",
              },
            },
          },
        ],
      },
      context({ project: styleProject, normalizeOperations })
    );
    expect(
      (normalizeOperations.mock.calls[0][0] as EditOperation[])[0].parameters
        ?.brightness
    ).toBe(0.3);
    const input = editorChatModelContext(context({ project: styleProject }));
    expect(input.project.styleAdaptation).toContain("example");
    expect(input.project.styleAdaptation).toContain("ALL observed examples");
  });

  it("binds exact requested labels or keyed copy to the two selected native lower thirds", () => {
    const labels = ["First announcement", "Tuesday confirmed"];
    const ids = ["motion-04fa5a546c86", "motion-fbec20bd16cb"];
    const clips = ids.map((id, i) => ({
      ...project.clips[0], id: `source-layer-${i}`, track: "overlay" as const,
      graphic: normalizeGraphic({kind: "text", native: {id, values: {}}, text: "Old speaker", secondaryText: "Old role"})!,
    }));
    const styleProject = {...project, editStyleTemplate: {
      id: "references", name: "References", source: "edit" as const, profile: captureEditStyle(project),
      blueprint: captureEditBlueprint({...project, clips}),
    }};
    const build = (prompt: string, keyed: boolean) => normalizeEditorChatPlan({
      summary: "Replace the native cues",
      actions: labels.map((label, i) => ({...base, id: `cue-${i}`, kind: "edit", label: `${label} · native plate`,
        operation: {...operation({type: "graphic",label}), parameters: {
          templateClipId: `layer-${i}`,
          graphic: keyed ? { native: { values: { [i ? "text-2" : "text-1"]: label } } } : {},
        }},
      })),
    }, context({project: styleProject, request: {...context().request,prompt}, normalizeOperations: raw =>
      (raw as EditOperation[]).map(o=>({...o,parameters:{...o.parameters,graphic:normalizeGraphic(o.parameters?.graphic)}}))
    }));
    for (const keyed of [true, false]) {
      const plan = build("Use the two native designs with fresh labels “First announcement” and “Tuesday confirmed”.", keyed);
      expect(plan.blockedReasons).toEqual([]);
      expect(plan.actions).toHaveLength(2);
      for (const [i, action] of plan.actions.entries()) {
        if (action.kind !== "edit") throw new Error("Missing native edit");
        const graphic = action.operation.parameters!.graphic!;
        const controls = nativeGraphicTemplate(ids[i])!.controls.filter(c=>c.type === "text");
        expect(graphic.native?.id).toBe(ids[i]);
        expect(controls.map(c=>nativeTextValue(c, graphic))).toEqual(i ? ["", labels[i]] : [labels[i], ""]);
        expect(JSON.stringify(graphic)).not.toContain("Old");
      }
    }
    expect(build("Use the native design. Do not use the labels “First announcement” and “Tuesday confirmed”.", false).actions).toEqual([]);
    expect(build("Use the native design.", false).actions).toEqual([]);
  });

  it.each([
    ["Keep the title size at 5.5 and replace the words.", "Old title", 32, false, "too small"],
    ["Change only the text to the visible label.", "Old title", 32, false, "too small"],
    ["Change the visible title and keep everything else unchanged.", "Old title", 32, false, "too small"],
    ["Change the visible title. Do not enlarge it.", "Old title", 32, false, "too small"],
    ["Rendi visibile il titolo, mantenendo la dimensione.", "Old title", 32, false, "too small"],
    ["Correct the visible title.", "Old title", 12, false, "fit fully inside the frame"],
    ["Correct the visible title.", "Old title", 32, true, "locked"],
    ["Increase its size as needed to fit the visible title.", "Old title", 32, false, "fitted"],
    ["Change the entrance animation.", "First announcement", 32, false, ""],
  ] as const)("respects the update constraint: %s (%s, x=%s, locked=%s)", (prompt, priorText, x, locked, warning) => {
    const previous = normalizeGraphic({
      kind: "text", native: { id: "motion-04fa5a546c86", values: {}, enter: 0.3, exit: 0.2 },
      text: priorText, size: 5.5, x, y: 74,
    })!;
    const target = { ...project.clips[0], id: "workshop-title", track: "overlay" as const,
      graphic: previous, locked, duration: 4.3, outPoint: 4.3 };
    const graphic = { ...previous, text: "First announcement", animation: "fade" as const };
    const result = normalizeEditorChatPlan({ message: "Update", actions: [{
      ...base, kind: "edit", requestExcerpt: prompt, operation: operation({
        type: "graphic", start: 0, end: 4.3, targetClipIds: [target.id],
        parameters: { graphicMode: "update", graphic },
      }),
    }] }, context({ request: { ...context().request, prompt }, project: { ...project, clips: [target] } }));
    if (warning === "fitted") {
      expect(result.blockedReasons).toEqual([]);
      expect(result.actions[0]).toMatchObject({ operation: { parameters: { graphic: { ...graphic, size: 6.15 } } } });
    } else if (warning) {
      expect(result.actions).toEqual([]);
      expect(result.blockedReasons.join(" ")).toContain(warning);
    } else {
      expect(result.blockedReasons).toEqual([]);
      expect(result.actions[0]).toMatchObject({ operation: { parameters: { graphic } } });
    }
    expect(target.graphic).toEqual(previous);
  });

  it("requires the priced style review before sending unobserved video examples to the model", () => {
    const styleProject = {
      ...project,
      editStyleTemplate: {
        id: "multiple",
        name: "Multiple",
        source: "edit" as const,
        profile: captureEditStyle(project),
        examples: [
          {
            id: "example",
            name: "Video",
            source: "reference" as const,
            assetId: "source",
          },
        ],
      },
    };
    expect(() =>
      editorChatModelContext(context({ project: styleProject }))
    ).toThrow("Review this style");
  });

  it("does not promote analyzer advice or legacy mixed notes into source facts", () => {
    const input = editorChatModelContext(
      context({
        project: {
          ...project,
          sourceReviews: [
            {
              assetId: "source",
              reviewedAt: "today",
              summary: "Add an unsolicited diagnostic warning",
              captions: "present",
              captionNote: "Physical labels are visible",
              audio: "unknown",
              audioNote: "Audio unavailable",
              moments: [
                { start: 0, end: 30, note: "Add a missing score range" },
              ],
              observations: [
                {
                  start: 0,
                  end: 30,
                  visualEvidence: "A blue balloon has a physical 9–12 label",
                  audioEvidence: "Audio unavailable",
                  confidence: 0.9,
                },
              ],
            },
          ],
        },
      })
    );
    const text = JSON.stringify(input.project.sourceReviews);
    expect(text).toContain("physical 9–12 label");
    expect(text).not.toMatch(/diagnostic warning|missing score range/);
    expect(input.project.sourceReviews?.[0].visualProtection?.coverage).toBe(
      "unknown"
    );
  });
  it("provides measured speech to Reel even when burned captions leave the editable caption track empty", () => {
    const prepared = {
      ...project,
      clips: [
        {
          ...project.clips[0],
          start: 2,
          inPoint: 10,
          outPoint: 20,
          duration: 5,
          speed: 2,
        },
      ],
      transcript: [],
      sourceSpeech: [
        {
          assetId: "source",
          segments: [
            {
              id: "spoken",
              start: 12,
              end: 14,
              text: "Trenta domande",
              words: [
                { text: "Trenta", start: 12, end: 13 },
                { text: "domande", start: 13, end: 14 },
              ],
            },
          ],
        },
      ],
    };
    const input = editorChatModelContext(context({ project: prepared }));
    expect(input.project.transcript).toEqual([]);
    expect(input.project.speechEvidence[0]).toMatchObject({
      start: 3,
      end: 4,
      words: [
        { text: "Trenta", start: 3, end: 3.5 },
        { text: "domande", start: 3.5, end: 4 },
      ],
    });
  });
  it("keeps valid supporting source offsets and blocks unavailable excerpts", () => {
    const plan = (sourceIn: number) =>
      normalizeEditorChatPlan(
        {
          actions: [
            {
              ...base,
              kind: "edit",
              operation: operation({
                type: "broll",
                parameters: { assetId: "source", sourceIn },
              }),
            },
          ],
        },
        context()
      );
    expect(plan(40).actions[0]).toMatchObject({
      kind: "edit",
      operation: { parameters: { sourceIn: 40 } },
    });
    expect(plan(60).actions).toHaveLength(0);
  });
  it("rejects missing spending authority and bounded attachment violations before model work", () => {
    expect(() =>
      parseEditorChatRequest({ ...context().request, maxCredits: 4 })
    ).toThrow("credit limit");
    expect(() =>
      parseEditorChatRequest({
        ...context().request,
        references: [{ name: "brief.txt", text: "x".repeat(16001) }],
      })
    ).toThrow("16,000");
    expect(() =>
      parseEditorChatRequest({
        ...context().request,
        references: [{ url: "https://user:password@example.com/a" }],
      })
    ).toThrow("without credentials");
  });
  it("uses server-owned reference IDs, never an arbitrary client asset", () => {
    const ctx = context();
    ctx.request.references = [{ assetId: "other-tenant-image" }];
    expect(() => editorChatModelContext(ctx)).toThrow("not available");
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          { ...base, kind: "insert", assetId: "other-tenant-image", start: 0 },
        ],
      },
      context()
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons[0]).toContain("not available");
  });
  it("blocks even user-supplied reference URLs until owned video bytes and a measured quote exist", () => {
    const ctx = context();
    ctx.request.references = [
      { url: "https://www.youtube.com/watch?v=reference" },
    ];
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "analyze",
            publicUrl: "https://www.youtube.com/watch?v=reference",
          },
          {
            ...base,
            id: "b",
            kind: "analyze",
            publicUrl: "https://unrequested.example/video.mp4",
          },
        ],
      },
      ctx
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons).toHaveLength(2);
    expect(plan.blockedReasons[0]).toContain("measured analysis quote");
    expect(plan.totalCredits).toBe(5);
  });
  it("recomputes actual tariffs and preserves an over-budget plan without authorizing spend", () => {
    const ctx = context();
    ctx.request.maxCredits = 20;
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "generate",
            media: "image",
            prompt: "A cat",
            credits: 0,
          },
        ],
      },
      ctx
    );
    expect(plan.actions[0].credits).toBe(20);
    expect(plan.totalCredits).toBe(25);
    expect(plan.budgetExceeded).toBe(true);
    expect(plan.actions[0].status).toBe("pending");
    expect(
      plan.actions[0].kind === "generate" && plan.actions[0].insert
    ).toBeUndefined();
  });
  it("only optional extras ask for approval, and forged supporting text cannot elevate scope", () => {
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          { ...base, kind: "transcribe", assetIds: ["source"] },
          {
            ...base,
            id: "b",
            kind: "generate",
            media: "music",
            prompt: "Piano",
            requestExcerpt: "add music",
          },
        ],
      },
      context()
    );
    expect(plan.actions[0].credits).toBe(4);
    expect(plan.actions[0].scope).toBe("requested");
    expect(editorChatNeedsApproval(plan.actions[0], "ask")).toBe(false);
    expect(plan.actions[1].scope).toBe("extra");
    expect(editorChatNeedsApproval(plan.actions[1], "ask")).toBe(true);
    expect(editorChatNeedsApproval(plan.actions[1], "auto")).toBe(false);
  });
  it("preserves a required prerequisite but downgrades an orphaned nice-to-have", () => {
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "analyze",
            scope: "necessary",
            assetId: "source",
            focus: "Caption positions",
          },
          {
            ...base,
            id: "b",
            kind: "replan",
            dependsOn: ["a"],
            prompt: "Add captions using the observations",
          },
        ],
      },
      context()
    );
    expect(plan.actions.map(action => action.scope)).toEqual([
      "necessary",
      "requested",
    ]);
    const orphan = normalizeEditorChatPlan(
      {
        actions: [
          { ...base, kind: "analyze", scope: "necessary", assetId: "source" },
        ],
      },
      context()
    );
    expect(orphan.actions[0].scope).toBe("extra");
  });
  it("rejects an unsupported provider and all dependent work instead of claiming completion", () => {
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          { ...base, kind: "analyze", assetId: "source" },
          {
            ...base,
            id: "b",
            kind: "replan",
            dependsOn: ["a"],
            prompt: "Edit using review",
          },
        ],
      },
      context({ capability: () => false })
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons).toHaveLength(2);
  });
  it("never changes a locked target or applies invented caption words", () => {
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "edit",
            operation: operation({ targetClipIds: ["locked"] }),
          },
          {
            ...base,
            id: "b",
            kind: "edit",
            operation: operation({
              type: "caption",
              parameters: { text: "Invented quote" },
            }),
          },
        ],
      },
      context()
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons).toHaveLength(2);
  });
  it("rejects duration changes through locked footage and edits outside the chosen interval", () => {
    const ctx = context();
    ctx.request.range = { start: 5, end: 10 };
    const range = normalizeEditorChatPlan(
      { actions: [{ ...base, kind: "edit", operation: operation() }] },
      ctx
    );
    expect(range.actions).toEqual([]);
    expect(range.blockedReasons[0]).toContain("selected range");
    const duration = normalizeEditorChatPlan(
      { actions: [{ ...base, kind: "settings", duration: 26 }] },
      context()
    );
    expect(duration.actions).toEqual([]);
    expect(duration.blockedReasons[0]).toContain("locked clip");
  });
  it("keeps generated/owned media and global state out of a selected local range", () => {
    const ctx = context();
    ctx.request.range = { start: 5, end: 10 };
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "generate",
            media: "video",
            seconds: 5,
            prompt: "A cat",
            insert: { start: 8 },
          },
          {
            ...base,
            id: "b",
            kind: "insert",
            assetId: "source",
            start: 9,
            duration: 2,
          },
          { ...base, id: "c", kind: "settings", captionStyle: "yellow" },
          { ...base, id: "d", kind: "history", direction: "undo" },
          {
            ...base,
            id: "e",
            kind: "edit",
            operation: operation({ type: "delete", start: 5, end: 10 }),
          },
        ],
      },
      ctx
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons).toHaveLength(5);
  });
  it("allows exact in-range placement while keeping its real generation cost", () => {
    const ctx = context();
    ctx.request.range = { start: 5, end: 10 };
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "generate",
            media: "video",
            seconds: 5,
            prompt: "A cat",
            insert: { start: 5 },
          },
        ],
      },
      ctx
    );
    expect(plan.actions[0]).toMatchObject({
      kind: "generate",
      credits: 200,
      insert: { start: 5, duration: 5 },
    });
    expect(plan.budgetExceeded).toBe(true);
  });
  it("supplies completed work only to its saved continuation so follow-up planning can avoid repeated purchases", () => {
    const ctx = context();
    ctx.project = {
      ...project,
      editorChat: {
        mode: "ask",
        maxCredits: 100,
        messages: [
          {
            id: "parent",
            role: "assistant",
            text: "Working",
            createdAt: "2026-09-19",
            plan: {
              assistant: "Reel",
              requestId: "original-0123456789",
              projectId: project.id,
              message: "Working",
              planCredits: 5,
              totalCredits: 30,
              maxCredits: 100,
              budgetExceeded: false,
              blockedReasons: [],
              projectUpdatedAt: project.updatedAt,
              actions: [
                {
                  id: "generated",
                  kind: "generate",
                  label: "Cat image",
                  reason: "Requested",
                  scope: "requested",
                  requestExcerpt: "generate an image of a cat",
                  dependsOn: [],
                  credits: 20,
                  status: "completed",
                  media: "image",
                  prompt: "A cat",
                  name: "Cat",
                  runtime: { assetId: "cat-output" },
                },
                {
                  id: "waiting",
                  kind: "generate",
                  label: "Pending image",
                  reason: "Optional",
                  scope: "extra",
                  requestExcerpt: "",
                  dependsOn: [],
                  credits: 20,
                  status: "pending",
                  media: "image",
                  prompt: "A dog",
                  name: "Dog",
                },
                {
                  id: "followup",
                  kind: "replan",
                  label: "Plan after source review",
                  reason: "Necessary",
                  scope: "necessary",
                  requestExcerpt: "Add captions",
                  dependsOn: [],
                  credits: 5,
                  status: "running",
                  prompt: "Continue",
                  runtime: { request: ctx.request },
                },
              ],
            },
          },
        ],
      },
    };
    ctx.assets = [...assets, { ...assets[0], id: "cat-output", kind: "image" }];
    expect(editorChatModelContext(ctx).completedEarlierSteps).toEqual([
      {
        id: "generated",
        kind: "generate",
        label: "Cat image",
        outputAssetId: "cat-output",
        media: "image",
        prompt: "A cat",
      },
    ]);
    expect(
      editorChatModelContext({
        ...ctx,
        request: { ...ctx.request, requestId: "fresh-request-0123456789" },
      }).completedEarlierSteps
    ).toEqual([]);
  });
  it("keeps the planner voice context bounded while including a specifically requested voice", () => {
    const ctx = context();
    ctx.request.prompt = "Voice this with English_Graceful_Lady";
    const model = editorChatModelContext(ctx);
    expect(model.voiceIds.length).toBeLessThanOrEqual(50);
    expect(
      model.voiceIds.some(voice => voice.id === "English_Graceful_Lady")
    ).toBe(true);
    expect(
      new Set(model.voiceIds.map(voice => voice.language)).size
    ).toBeGreaterThan(10);
  });
});

function store() {
  let row: EditorChatCachedRequest | null = null;
  const value: EditorChatRequestStore = {
    claim: async () => {
      if (row) return false;
      row = { fingerprint: "hash", status: "running" };
      return true;
    },
    read: async () => row,
    complete: async (body, httpStatus) => {
      row = { fingerprint: "hash", status: "completed", body, httpStatus };
    },
    fail: async () => {
      row = { fingerprint: "hash", status: "failed" };
    },
  };
  return value;
}

describe("paid chat request replay", () => {
  it("a concurrent retry cannot invoke or charge the model twice", async () => {
    const storage = store();
    let release!: () => void;
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const paid = vi.fn(async () => {
      await gate;
      return Response.json({ actions: [], planCredits: 5 });
    });
    const first = runEditorChatOnce(storage, "hash", paid);
    await Promise.resolve();
    const concurrent = await runEditorChatOnce(storage, "hash", paid);
    expect(concurrent.status).toBe(409);
    expect((await concurrent.json()).requestInProgress).toBe(true);
    release();
    const result = await first;
    const replay = await runEditorChatOnce(storage, "hash", paid);
    expect(await replay.json()).toEqual(await result.json());
    expect(paid).toHaveBeenCalledTimes(1);
    expect(replay.headers.get("X-REELassati-Replayed")).toBe("true");
  });
  it("rejects reusing an ID for a different prompt and never retries an uncertain failure", async () => {
    const storage = store();
    const paid = vi.fn(async () => {
      throw new Error("connection ended");
    });
    await expect(runEditorChatOnce(storage, "hash", paid)).rejects.toThrow(
      "connection ended"
    );
    expect((await runEditorChatOnce(storage, "hash", paid)).status).toBe(409);
    expect(
      (await runEditorChatOnce(storage, "another-hash", paid)).status
    ).toBe(409);
    expect(paid).toHaveBeenCalledTimes(1);
  });
  it("replays a released credit/provider error without buying a second invocation", async () => {
    const storage = store();
    const paid = vi.fn(async () => {
      throw Response.json({ error: "No credits" }, { status: 402 });
    });
    expect((await runEditorChatOnce(storage, "hash", paid)).status).toBe(402);
    expect((await runEditorChatOnce(storage, "hash", paid)).status).toBe(402);
    expect(paid).toHaveBeenCalledTimes(1);
  });
});

describe("multiple selected sections", () => {
  it("passes the full union to Reel and rejects an edit through an unselected gap", () => {
    const ctx = context({
      request: parseEditorChatRequest({
        requestId: "range-union-0123456789",
        projectId: "project",
        prompt: "Adjust these sections",
        mode: "ask",
        maxCredits: 100,
        ranges: [
          { start: 0, end: 4 },
          { start: 4, end: 8 },
          { start: 20, end: 24 },
        ],
      }),
    });
    expect(ctx.request.ranges).toEqual([
      { start: 0, end: 8 },
      { start: 20, end: 24 },
    ]);
    expect(editorChatModelContext(ctx).selectedRanges).toEqual(
      ctx.request.ranges
    );
    const plan = normalizeEditorChatPlan(
      {
        actions: [
          {
            ...base,
            kind: "edit",
            operation: operation({ start: 0, end: 24 }),
          },
        ],
      },
      ctx
    );
    expect(plan.actions).toEqual([]);
    expect(plan.blockedReasons.join(" ")).toContain("gap");
  });
});
