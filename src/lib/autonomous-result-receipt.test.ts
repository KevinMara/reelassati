import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";
import { STORY_CUT_HELD } from "@contracts/editor-errors";
import { describe, expect, it } from "vitest";
import {
  autonomousReceiptReview,
  autonomousResultReceipt,
  autonomousStopReceipt,
  persistedAutonomousReceipt,
  savedAutoEditPlan,
} from "./autonomous-result-receipt";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import {
  CAMERA_CONTINUITY_NOTE,
  ORIGINAL_FRAME_NOTE,
  MARGIN_NOTE, MARGIN_AND_QUIET_NOTE, MARGIN_AND_SCORE_NOTE,
  TRAVEL_AND_QUIET_NOTE, TRAVEL_AND_SCORE_NOTE,
  EDGE_NOTE,
  TRAVEL_NOTE,
  SCORE_ROOM_NOTE,
  SPEECH_ROOM_NOTE,
  FRAME_AND_QUIET_NOTE,
  QUIET_ROOM_NOTE,
  FRAME_AND_SCORE_NOTE,
  FOCUS_NOTE,
  STYLE_CALLOUT_NOTE,
} from "@contracts/editorial-repair-notes";
import { loadUiLocale } from "./i18n/load-ui-locale";
import type { EditOperation, EditProject } from "@contracts/workspace";
import type { EditorChatMessage } from "@contracts/editor-chat";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import type { EditorialCoverageReview } from "@contracts/editorial-coverage";

const unresolvedCoverage: EditorialCoverageReview = {
  version: 1,
  status: "partial",
  scenes: [
    {
      sceneId: "scene:0",
      start: 0,
      end: 5,
      purpose: "Explain the missing step",
      decision: "improve",
      reason: "The current source skips the demonstration.",
      speechIds: ["speech:0"],
      observationIndexes: [],
      operationIds: ["grade"],
      issues: ["cosmetic-only"],
    },
  ],
};

describe("stopped Auto-edit receipts", () => {
  const stopped = (text: string): EditorChatMessage => ({
    id: "stop-estimate",
    createdAt: "2026-12-12T10:00:00Z",
    role: "assistant",
    status: "stopped",
    text,
    activity: { kind: "auto-edit", steps: [] },
  });
  const legacy = "Stopped. Provider work already submitted may still finish in your Library; no further steps will start. ";

  it.each(INTERFACE_LANGUAGE_CODES)("translates only fixed Auto-edit repair notices in %s", async language => {
    const catalog = await loadUiLocale(language);
    const ui = (key: string) => catalog[key] || key;
    for (const suffix of [
      CAMERA_CONTINUITY_NOTE,
      ORIGINAL_FRAME_NOTE,
      MARGIN_NOTE, MARGIN_AND_QUIET_NOTE, MARGIN_AND_SCORE_NOTE,
      TRAVEL_AND_QUIET_NOTE, TRAVEL_AND_SCORE_NOTE,
      EDGE_NOTE,
      TRAVEL_NOTE,
      SCORE_ROOM_NOTE,
      SPEECH_ROOM_NOTE,
      FRAME_AND_QUIET_NOTE,
      QUIET_ROOM_NOTE,
      FRAME_AND_SCORE_NOTE,
      FOCUS_NOTE,
      STYLE_CALLOUT_NOTE,
    ]) {
      const notice = language === "en" ? suffix : catalog[suffix];
      expect(notice).toBeTruthy();
      if (suffix === FRAME_AND_QUIET_NOTE)
        expect(notice).toBe(ui(ORIGINAL_FRAME_NOTE) + " " + ui(QUIET_ROOM_NOTE));
      for (const [prefix, quiet, score] of [
        [MARGIN_NOTE, MARGIN_AND_QUIET_NOTE, MARGIN_AND_SCORE_NOTE],
        [TRAVEL_NOTE, TRAVEL_AND_QUIET_NOTE, TRAVEL_AND_SCORE_NOTE],
      ]) {
        if (suffix === quiet) expect(notice).toBe(ui(prefix) + " " + ui(QUIET_ROOM_NOTE));
        if (suffix === score) expect(notice).toBe(ui(prefix) + " " + ui(SCORE_ROOM_NOTE));
      }
      if (suffix === FRAME_AND_SCORE_NOTE)
        expect(notice).toBe(ui(ORIGINAL_FRAME_NOTE) + " " + ui(SCORE_ROOM_NOTE));
      if (language !== "en") expect(notice).not.toBe(suffix);
      const planSummary = `${suffix} Keep the original words. ${suffix}`;
      const msg = { activity: { kind: "auto-edit", planSummary } } as EditorChatMessage;
      expect(savedAutoEditPlan(msg, ui)).toBe(`${ui("Edit plan")}: ${suffix} Keep the original words. ${notice}`);
      expect(msg.activity?.planSummary).toBe(planSummary);

      const raw = `Prepared 3 changes. ${suffix}`;
      const counted = { activity: { kind: "auto-edit", planSummary: raw } } as EditorChatMessage;
      const label = ui("Prepared changes");
      if (language !== "en") {
        expect(label.trim()).toBeTruthy();
        expect(label).not.toBe("Prepared changes");
      }
      const expected = language === "en" ? raw : `${label} (3) · ${notice}`;
      expect(savedAutoEditPlan(counted, ui)).toBe(`${ui("Edit plan")}: ${expected}`);
      expect(counted.activity?.planSummary).toBe(raw);
      const single = `Prepared 1 change. ${suffix}`;
      const one = { activity: { kind: "auto-edit", planSummary: single } } as EditorChatMessage;
      const expectedSingle = language === "en" ? single : `${label} (1) · ${notice}`;
      expect(savedAutoEditPlan(one, ui)).toBe(`${ui("Edit plan")}: ${expectedSingle}`);
      expect(one.activity?.planSummary).toBe(single);

      const prose = `Prepared 3 changes. Keep the timing. ${suffix}`;
      const mixed = { activity: { kind: "auto-edit", planSummary: prose } } as EditorChatMessage;
      expect(savedAutoEditPlan(mixed, ui)).toBe(`${ui("Edit plan")}: Prepared 3 changes. Keep the timing. ${notice}`);
      const quoted = `Keep this sentence. ${suffix} Do not rewrite it.`;
      const authored = { activity: { kind: "auto-edit", planSummary: quoted } } as EditorChatMessage;
      expect(savedAutoEditPlan(authored, ui)).toBe(`${ui("Edit plan")}: ${quoted}`);
      const legacy = { activity: { kind: "auto-edit" }, text: raw } as EditorChatMessage;
      expect(savedAutoEditPlan(legacy, ui)).toBe(`${ui("Edit plan")}: ${raw}`);
    }
  });

  it.each(INTERFACE_LANGUAGE_CODES)(
    "shows the current language before and during a save, including reopened messages in %s",
    async language => {
      const catalog = await loadUiLocale(language);
      const ui = (key: string) => {
        if (language === "en") return key;
        expect(catalog[key], key).toBeTruthy();
        expect(catalog[key], key).not.toBe(key);
        return catalog[key];
      };
      for (const saving of [false, true]) {
        const receipt = autonomousStopReceipt(saving, ui);
        const original = legacy + (saving
          ? "The timeline save had already started; review your project and use Undo if needed."
          : "Your original timeline is intact.");
        const chat = normalizeEditorChatState(JSON.parse(JSON.stringify({
          messages: [stopped(receipt.text)],
        })))!;
        const project = { editorChat: chat } as EditProject;
        const saved = chat.messages[0];
        expect(saved.status).toBe("stopped");
        expect(persistedAutonomousReceipt(saved, project, ui)).toBe(receipt.summary);
        expect(persistedAutonomousReceipt(stopped(original), project, ui)).toBe(receipt.summary);
        expect(receipt.summary.length).toBeLessThanOrEqual(240);
        expect(receipt.summary).not.toContain("{undo}");
        if (saving) expect(receipt.summary).toContain(ui("Undo"));
        if (language !== "en") expect(receipt.summary).not.toMatch(/Stopped\.|your Library|original timeline/);
        if (language === "it") {
          expect(receipt.summary).toContain("I lavori già inviati possono ancora concludersi e apparire nella Libreria.");
          expect(receipt.summary).toContain("Non verranno avviati altri passaggi.");
          expect(receipt.summary).toContain(saving
            ? "Il salvataggio della timeline era già iniziato. Controlla il progetto e usa Annulla se necessario."
            : "La timeline originale è intatta.");
        }
      }
    }
  );

  it("leaves other saved messages and user text untouched", () => {
    const message = stopped(autonomousStopReceipt(false, key => key).text);
    for (const other of [
      { ...message, text: message.text + " Custom note." },
      { ...message, role: "user" as const },
      { ...message, activity: undefined },
      { ...message, status: "ready" as const },
    ]) {
      expect(persistedAutonomousReceipt(other, {} as EditProject, key => key)).toBeUndefined();
    }
  });
});

describe("auto-edit execution receipt", () => {
  it("reports an evidenced all-preserve result on completion and reopening, including any actual finishing", () => {
    const coverage: EditorialCoverageReview = { version: 1, status: "accounted",
      scenes: [{ ...unresolvedCoverage.scenes[0], decision: "preserve", operationIds: [], issues: [] }] };
    const review = { changes: [], omitted: [], warnings: [] };
    const ui = (s: string) => s;
    expect(autonomousResultReceipt("", [], review, ui, coverage).summary).toBe("No changes made");
    expect(autonomousResultReceipt("", [{type:"style"}], review, ui, coverage).summary).toBe("Updated the visual treatment.");
    const message = { id:"keep-ending", createdAt:"2026-12-08T19:00:00Z", status:"completed",
      activity:{ kind:"auto-edit", steps:[], appliedTypes:[], editorialCoverage:coverage } } as unknown as EditorChatMessage;
    const project = { editorChat:{ messages:[message] } } as EditProject;
    expect(persistedAutonomousReceipt(message, project, ui)).toBe("No changes made");
  });

  it("persists an omitted stock insert as partial without claiming the proposed shot was added", () => {
    const receipt = autonomousResultReceipt(
      "Added the exact result shot",
      [{ type: "style" }],
      { changes: [], omitted: [], warnings: [] },
      text => text,
      undefined,
      { omitted: [{ operationId: "stock-shot", reason: "unverified-excerpt" }] }
    );
    expect(receipt.status).toBe("partial");
    expect(receipt.summary).toBe(
      "Partial edit saved. Updated the visual treatment."
    );
    expect(receipt.details).toEqual([
      "Supporting shots left out: 1. Their source timing or availability could not be verified.",
    ]);
    expect(receipt.summary).not.toContain("Added");
    const state = normalizeEditorChatState({
      messages: [
        {
          id: "stock-result",
          role: "assistant",
          createdAt: "2026-11-11T16:00:00Z",
          status: receipt.status,
          text: receipt.summary,
          activity: {
            kind: "auto-edit",
            steps: [],
            appliedTypes: ["style"],
            notices: receipt.details,
          },
        },
      ],
    })!;
    const reopened = normalizeEditorChatState(
      JSON.parse(JSON.stringify(state))
    )!;
    expect(reopened.messages[0].activity?.notices).toEqual(receipt.details);
    expect(
      persistedAutonomousReceipt(
        reopened.messages[0],
        { editorChat: reopened } as EditProject,
        text => text
      )
    ).toBe(receipt.summary);
  });
  it("keeps an unresolved content objective partial even when every cosmetic operation executes", () => {
    const receipt = autonomousResultReceipt(
      "Complete professional edit",
      [{ type: "style" }, { type: "sound" }],
      { changes: [], omitted: [], warnings: [] },
      text => text,
      unresolvedCoverage
    );
    expect(receipt.status).toBe("partial");
    expect(receipt.summary).toBe(
      "Partial edit saved. Updated the visual treatment. Updated the sound."
    );
    expect(receipt.details).toContain("Content decisions need review: 1.");
  });
  it("does not demand effects when source-linked preservation accounts for the content", () => {
    const preserved: EditorialCoverageReview = {
      ...unresolvedCoverage,
      status: "accounted",
      scenes: [
        {
          ...unresolvedCoverage.scenes[0],
          decision: "preserve",
          issues: [],
          operationIds: [],
        },
      ],
    };
    expect(
      autonomousResultReceipt(
        "Retain the demonstrated story",
        [],
        { changes: [], omitted: [], warnings: [] },
        text => text,
        preserved
      ).status
    ).toBe("completed");
  });
  it("retains server withdrawals in the final receipt after remaining operations succeed", () => {
    const review = autonomousReceiptReview(
      { changes: [], omitted: [], warnings: [] },
      [
        {
          operationId: "withdrawn-before-execution",
          label: "Unrequested missing-range note",
          issues: [
            { reason: "unsupported-source-copy", detail: "Untrusted text" },
          ],
        },
      ]
    );
    const receipt = autonomousResultReceipt(
      "Grade and source-led graphics",
      [{ type: "style" }, { type: "sound" }],
      review,
      text => text
    );
    expect(receipt.status).toBe("partial");
    expect(receipt.summary).toBe(
      "Partial edit saved. Updated the visual treatment. Updated the sound.\nSkipped overlays: 1. Overlay adds unsupported text."
    );
    expect(receipt.details).toEqual([
      "Skipped overlays: 1. Overlay adds unsupported text.",
    ]);
    expect(JSON.stringify(receipt)).not.toContain("Untrusted text");
  });
  it("explains a protected key moment without repeating stale cut promises", () => {
    const review = autonomousReceiptReview({ changes: [], omitted: [], warnings: [], heldStoryCut: true });
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const copy: Record<string, string> = editorReceiptUi[language];
      const ui = (text: string) => copy[text] ?? text;
      const receipt = autonomousResultReceipt("Remove the reveal.", [{ type: "style" }], review, ui);
      expect(receipt.planSummary, language).toBe("");
      expect(receipt.details, language).toEqual([copy[STORY_CUT_HELD]]);
      if (language !== "en") expect(copy[STORY_CUT_HELD], language).not.toBe(STORY_CUT_HELD);
    }
  });
  it("merges server and execution checks without counting the same omission twice", () => {
    const local = {
      changes: [],
      warnings: [],
      omitted: [
        {
          operationId: "card",
          label: "Card",
          issues: [
            { reason: "source-overlap" as const, detail: "Overlap" },
            { reason: "unsupported-source-copy" as const, detail: "Copy" },
          ],
        },
      ],
      omittedSounds: [
        { operationId: "sound", label: "Cue", reason: "Unavailable" },
      ],
    };
    const review = autonomousReceiptReview(local, [
      {
        operationId: "card",
        label: "Card",
        issues: [{ reason: "unsupported-source-copy", detail: "Source copy" }],
      },
    ]);
    expect(review.omitted).toHaveLength(1);
    expect(review.omitted[0].issues).toHaveLength(2);
    expect(review.omittedSounds).toEqual(local.omittedSounds);
    expect(local.omitted[0].issues).toHaveLength(2);
    expect(
      autonomousResultReceipt("", [], review, text => text).details
    ).toEqual([
      "Skipped sound cues: 1.",
      "Skipped overlays: 1. Overlay adds unsupported text. Overlay would cover source content.",
    ]);
  });
  it("explains a missed action separately from a missing overlay in every language", () => {
    const key = "Skipped {labels} because the expected graphic action was missing at that time.";
    const generic = "Prepared 1 change. Sound cues without their planned visual event were left out.";
    const review = autonomousReceiptReview({ changes: [], omitted: [], warnings: [] }, [], [
      { operationId: "tick", label: "Arrival", reason: "Missing movement", missingGraphic: true, missingGraphicAction: true },
      { operationId: "tick-2", label: "Launch", reason: "Missing entrance", missingGraphic: true, missingGraphicAction: true },
    ]);
    for (const language of INTERFACE_LANGUAGE_CODES) {
      const copy: Record<string, string> = editorReceiptUi[language];
      const ui = (text: string) => copy[text] ?? text;
      expect(copy[key], language).toContain("{labels}");
      if (language !== "en") expect(copy[key], language).not.toBe(key);
      const receipt = autonomousResultReceipt(generic, [{ type: "graphic" }], review, ui);
      expect(receipt.planSummary, language).toBe("");
      expect(receipt.details, language).toEqual([
        ui("Skipped sound cues: {count}.").replace("{count}", "2"),
        ui(key).replace("{labels}", "Arrival, Launch"),
      ]);
      const saved = {
        role: "assistant", status: "partial",
        activity: { kind: "auto-edit", notices: receipt.details, planSummary: generic },
      } as EditorChatMessage;
      expect(savedAutoEditPlan(saved, ui), language).toBeUndefined();
    }
  });
  it("reports unavailable sound omissions without claiming they were applied", () => {
    const generic = "Prepared 4 changes. Sound cues without their planned graphics were left out.";
    const named = autonomousResultReceipt(generic, [], { changes: [], omitted: [], warnings: [], omittedSounds: [{
      operationId: "tick", label: "Confirmation tick", reason: "Graphic absent at checked time.", missingGraphic: true,
      graphicDependency: { label: "Confirmation cue", at: 11.06, alignment: "peak" }
    }] }, text => text);
    expect(named.summary).toBe("No changes made");
    expect(named.planSummary).toBe("");
    const saved = (planSummary: string) => ({
      role: "assistant", status: "partial",
      activity: { kind: "auto-edit", notices: named.details, planSummary },
    }) as EditorChatMessage;
    expect(savedAutoEditPlan(saved(generic), text => text)).toBeUndefined();
    expect(savedAutoEditPlan(saved("Conserva la voce."), () => "Piano")).toBe("Piano: Conserva la voce.");
    expect(named.details).toContain("No visible graphic at the sound cue: Confirmation tick → Confirmation cue (11.06 s).");
    const receipt = autonomousResultReceipt(
      "Added three sound cues",
      [{ type: "style" }],
      {
        changes: [],
        omitted: [],
        warnings: [],
        omittedSounds: [
          { operationId: "missing", label: "Cue", reason: "Unavailable audio" },
        ],
      },
      text => text
    );
    expect(receipt.summary).toBe(
      "Partial edit saved. Updated the visual treatment."
    );
    expect(receipt.status).toBe("partial");
    expect(receipt.details).toEqual(["Skipped sound cues: 1."]);
  });
  it("cannot repeat a planner's discarded-overlay claim in the saved answer", () => {
    const receipt = autonomousResultReceipt(
      "Added scorecards and the missing score range",
      [{ type: "sound" }, { type: "audio" }] as EditOperation[],
      {
        changes: [],
        warnings: [],
        omitted: [
          {
            operationId: "card",
            label: "Score card",
            issues: [
              {
                reason: "unsupported-source-copy",
                detail: "Untrusted proposal detail",
              },
              { reason: "source-overlap", detail: "Untrusted proposal detail" },
            ],
          },
        ],
      },
      text => text
    );
    expect(receipt.summary).toBe("Partial edit saved. Updated the sound.\nSkipped overlays: 1. Overlay adds unsupported text.");
    expect(receipt.status).toBe("partial");
    expect(receipt.details).toEqual([
      "Skipped overlays: 1. Overlay adds unsupported text. Overlay would cover source content.",
    ]);
    expect(receipt.planSummary).toBe(
      "Added scorecards and the missing score range"
    );
    expect(receipt.summary).not.toMatch(
      /Added scorecards|missing score|Untrusted/
    );
  });
  it("does not claim verified placement for requested overlays with unknown coverage", () => {
    const receipt = autonomousResultReceipt(
      "Safely placed your title",
      [{ type: "graphic" }] as EditOperation[],
      {
        changes: [],
        omitted: [],
        warnings: [
          {
            operationId: "title",
            label: "Title",
            issues: [
              {
                reason: "unknown-source-layout",
                detail: "Unknown",
                uncertain: true,
              },
            ],
          },
        ],
      },
      text => text
    );
    expect(receipt.details).toContain("Source layout is unverified.");
    expect(receipt.summary).toBe("Updated the graphics.");
    expect(receipt.summary).not.toContain("Safely placed");
  });
  it("uses a neutral fallback and can report preparation independently of omitted proposals", () => {
    const review = {
      changes: [],
      warnings: [],
      omitted: [
        {
          operationId: "card",
          label: "Card",
          issues: [
            {
              reason: "unsupported-source-copy" as const,
              detail: "Unsupported",
            },
          ],
        },
      ],
    };
    expect(
      autonomousResultReceipt("Added a card", [], review, text => text).summary
    ).toBe("No changes made\nSkipped overlays: 1. Overlay adds unsupported text.");
    expect(
      autonomousResultReceipt(
        "Added a card",
        [{ type: "caption" }],
        review,
        text => text
      ).summary
    ).toBe("Partial edit saved. Updated the captions.\nSkipped overlays: 1. Overlay adds unsupported text.");
    expect(
      autonomousResultReceipt(
        "Added a card",
        [{ type: "style" }],
        review,
        text => text
      ).summary
    ).toBe("Partial edit saved. Updated the visual treatment.\nSkipped overlays: 1. Overlay adds unsupported text.");
  });
  it("always describes applied categories even when the plan needed no omissions", () => {
    const receipt = autonomousResultReceipt(
      "Preserve the complete demonstration and add an authoritative title",
      [
        { type: "sound" },
        { type: "audio" },
        { type: "style" },
        { type: "caption" },
      ],
      { changes: [], omitted: [], warnings: [] },
      text => text
    );
    expect(receipt.summary).toBe(
      "Updated the sound. Updated the visual treatment."
    );
    expect(receipt.details).toEqual([]);
    expect(receipt.planSummary).toBe(
      "Preserve the complete demonstration and add an authoritative title"
    );
    expect(
      autonomousResultReceipt(
        "Added a title",
        [],
        { changes: [], omitted: [], warnings: [] },
        text => text
      ).summary
    ).toBe("Edit saved.");
  });
});

describe("display-only receipts for saved auto-edit messages", () => {
  it("explains the saved Creator omissions in the current language without promoting proposed graphics", () => {
    const notices = [
      "Scelte sui contenuti da rivedere: 3.",
      "Grafiche omesse: 5. La grafica ripete testo già presente. Le grafiche si sovrappongono.",
    ];
    const state = normalizeEditorChatState({
      messages: [
        {
          id: "215a8f41-b5b7-4085-8612-713edec51aa2",
          role: "assistant",
          createdAt: "2026-12-04T17:47:08.284Z",
          status: "partial",
          text: "Montaggio parziale salvato.",
          activity: {
            kind: "auto-edit",
            steps: [],
            appliedTypes: ["sound", "style", "audio"],
            notices,
            planSummary:
              "Prepared 6 changes; 5 overlays were left out after visual review.",
          },
        },
      ],
    })!;
    const msg = state.messages[0];
    const project = { editorChat: state } as EditProject;
    const en = (key: string) => key;
    const expected =
      "Partial edit saved. Updated the sound. Updated the visual treatment.\nSkipped overlays: 5. Overlay repeats existing text. Would you like to try a graphic without text?";
    expect(persistedAutonomousReceipt(msg, project, en)).toBe(expected);
    const review = {
      changes: [],
      warnings: [],
      omitted: Array.from({ length: 5 }, (_, i) => ({
        operationId: String(i),
        label: "Proposed",
        issues: [
          { reason: "repeated-source-text" as const, detail: "model prose" },
        ],
      })),
    };
    const types = msg.activity!.appliedTypes!.map(type => ({ type }));
    for (const [language, copy] of Object.entries(editorReceiptUi) as [
      string,
      Record<string, string>,
    ][]) {
      const ui = (key: string) => copy[key] ?? key;
      const fresh = autonomousResultReceipt("", types, review, ui);
      expect(fresh.summary, language).toBe(
        persistedAutonomousReceipt(msg, project, ui)
      );
      expect(fresh.summary, language).toContain(
        ui("Would you like to try a graphic without text?")
      );
      expect(fresh.details).toHaveLength(1);
      const localized = {
        ...msg,
        activity: { ...msg.activity!, notices: fresh.details },
      };
      expect(
        persistedAutonomousReceipt(
          localized,
          { ...project, editorChat: { ...state, messages: [localized] } },
          en
        ),
        language
      ).toBe(expected);
    }
    const heldOnly = {
      ...msg,
      activity: { ...msg.activity!, appliedTypes: [] },
    };
    expect(
      persistedAutonomousReceipt(
        heldOnly,
        { ...project, editorChat: { ...state, messages: [heldOnly] } },
        en
      )
    ).toBe(
      "No changes made\nSkipped overlays: 5. Overlay repeats existing text. Would you like to try a graphic without text?"
    );
    expect(
      persistedAutonomousReceipt(
        msg,
        { ...project, editorChat: { ...state, messages: [] } },
        en
      )
    ).toBe("Partial edit saved.");
    expect(
      persistedAutonomousReceipt({ ...msg, status: "ready" }, project, en)
    ).toBeUndefined();
    const unknown = {
      ...msg,
      activity: {
        ...msg.activity!,
        notices: ["Skipped overlays: 5. I will render five new graphics."],
      },
    };
    expect(
      persistedAutonomousReceipt(
        unknown,
        { ...project, editorChat: { ...state, messages: [unknown] } },
        en
      )
    ).toBe(
      "Partial edit saved. Updated the sound. Updated the visual treatment."
    );
  });
  it("preserves content limitations on reopening even if an old completion flag is inconsistent", () => {
    const state = normalizeEditorChatState({
      messages: [
        {
          id: "coverage",
          role: "assistant",
          createdAt: "2026-11-11T16:00:00Z",
          status: "completed",
          text: "Complete edit",
          activity: {
            kind: "auto-edit",
            steps: [],
            appliedTypes: ["style"],
            editorialCoverage: unresolvedCoverage,
          },
        },
      ],
    })!;
    expect(state.messages[0].activity?.editorialCoverage).toEqual(
      unresolvedCoverage
    );
    expect(
      persistedAutonomousReceipt(
        state.messages[0],
        { editorChat: state } as EditProject,
        text => text
      )
    ).toBe("Partial edit saved. Updated the visual treatment.");
    expect(normalizeEditorChatState(JSON.parse(JSON.stringify(state)))).toEqual(
      state
    );
  });
  it("persists partial completion and keeps the omission visible after reopening", () => {
    const state = normalizeEditorChatState({
      mode: "ask",
      maxCredits: 100,
      messages: [
        {
          id: "partial",
          role: "assistant",
          createdAt: "2026-11-10T16:00:00Z",
          status: "partial",
          text: "Partial edit saved. Updated the visual treatment.",
          activity: {
            kind: "auto-edit",
            steps: ["Skipped overlays: 5."],
            appliedTypes: ["style", "sound"],
            planSummary: "Five editable callouts",
          },
        },
      ],
    })!;
    const partial = state.messages[0];
    expect(partial.status).toBe("partial");
    expect(partial.activity?.planSummary).toBe("Five editable callouts");
    expect(
      persistedAutonomousReceipt(
        partial,
        { editorChat: state } as EditProject,
        text => text
      )
    ).toBe(
      "Partial edit saved. Updated the visual treatment. Updated the sound."
    );
  });
  const message = {
    id: "auto",
    role: "assistant",
    createdAt: "2026-10-26T09:00:00Z",
    status: "completed",
    text: "Planned explanatory title",
    activity: {
      kind: "auto-edit",
      steps: ["Quiet cue", "Title", "Saved the finished edit"],
    },
  } as EditorChatMessage;
  const project = {
    id: "project",
    editorChat: {
      messages: [message, { id: "later", createdAt: "2026-10-26T09:05:00Z" }],
    },
    revisions: [{ label: "Auto-edit", createdAt: "2026-10-26T09:01:00Z" }],
    proposedChanges: [
      {
        type: "sound",
        label: "Quiet cue",
        status: "accepted",
        reviewedAt: "2026-10-26T09:00:30Z",
      },
      { type: "graphic", label: "Title", status: "proposed" },
      {
        type: "caption",
        label: "Unrelated",
        status: "accepted",
        reviewedAt: "2026-10-26T09:00:30Z",
      },
      {
        type: "graphic",
        label: "Title",
        status: "accepted",
        reviewedAt: "2026-10-26T09:03:00Z",
      },
    ],
  } as unknown as EditProject;
  it("uses only exact saved steps applied before that run's completed revision", () => {
    expect(persistedAutonomousReceipt(message, project, text => text)).toBe(
      "Updated the sound."
    );
    expect(message.text).toBe("Planned explanatory title");
    expect(project.proposedChanges[1].status).toBe("proposed");
  });
  it("does not borrow actions from another selected project or incomplete history", () => {
    expect(
      persistedAutonomousReceipt(
        message,
        { ...project, editorChat: undefined },
        text => text
      )
    ).toBe("Edit saved.");
    expect(
      persistedAutonomousReceipt(
        message,
        { ...project, revisions: [] },
        text => text
      )
    ).toBe("Edit saved.");
    expect(
      persistedAutonomousReceipt(
        { ...message, status: "running" },
        project,
        text => text
      )
    ).toBeUndefined();
    expect(
      persistedAutonomousReceipt(
        { ...message, activity: undefined },
        project,
        text => text
      )
    ).toBeUndefined();
  });
  it("keeps completed execution and preparation receipts when older revision history is trimmed", () => {
    const completed = {
      ...message,
      activity: {
        ...message.activity!,
        appliedTypes: ["caption", "trim"] as const,
      },
    };
    const saved = {
      ...completed,
      activity: {
        ...completed.activity,
        appliedTypes: [...completed.activity.appliedTypes],
      },
    };
    expect(
      persistedAutonomousReceipt(
        saved,
        {
          ...project,
          revisions: [],
          proposedChanges: [],
          editorChat: { mode: "ask", maxCredits: 100, messages: [saved] },
        },
        text => text
      )
    ).toBe("Updated the captions. Refined the pacing and cuts.");
  });
});
