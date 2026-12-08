import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { normalizeEditorChatState } from "../contracts/editor-chat-state";
import { parseEditorChatRequest } from "./editor-chat";
import { oversizedAutoEditField } from "../contracts/editor-chat";
import { editorialConversationText } from "../contracts/editorial-notes";

const action = {
  id: "action-paid",
  kind: "transcribe",
  label: "Captions",
  reason: "Requested",
  scope: "requested",
  requestExcerpt: "Add captions",
  credits: 2,
  status: "interrupted",
  dependsOn: [],
  assetIds: ["source"],
  replace: true,
};
const message = {
  id: "message",
  role: "assistant",
  text: "Adding captions",
  createdAt: "2026-09-19T10:00:00.000Z",
  status: "stopped",
  plan: {
    assistant: "Reel",
    requestId: "request-0123456789",
    projectId: "project",
    message: "Adding captions",
    actions: [action],
    totalCredits: 7,
    planCredits: 5,
    maxCredits: 100,
    budgetExceeded: false,
    blockedReasons: [],
    projectUpdatedAt: "2026-09-19",
  },
};

describe("saved editing chat continuity", () => {
  it("preserves the final character of a full chat instruction through save, reopen and planner history", () => {
    const prompt = "a".repeat(5999) + "Z";
    const request = {
      requestId: "request-0123456789",
      projectId: "project",
      prompt,
      mode: "ask" as const,
      maxCredits: 20,
    };
    const state = normalizeEditorChatState({
      messages: [{ id: "input", role: "user", createdAt: message.createdAt, text: prompt, request }],
    })!;
    const saved = state.messages[0];
    expect(saved.text).toBe(prompt);
    expect(saved.request?.prompt).toBe(prompt);
    const history = [{ role: "user", text: editorialConversationText(saved) }];
    expect(parseEditorChatRequest({ ...request, history })).toMatchObject({ prompt, history });
    expect(() => parseEditorChatRequest({ ...request, prompt: prompt + "!" })).toThrow(/6,000/);
    expect(() => parseEditorChatRequest({ ...request, history: [{ role: "user", text: prompt + "!" }] })).toThrow(/6,000/);
  });

  it("preserves long Analyzer briefs and every accepted auto-edit input through workspace projection", () => {
    const analyzer = "ANALYZER OPTIMIZATION BRIEF".padEnd(8625, ".") + "Z";
    const full = "a".repeat(11999) + "Z";
    for (const brief of [analyzer, full]) {
      expect(oversizedAutoEditField(brief, full)).toBeUndefined();
      const inputDetails = [{ label: "Instructions", value: brief }, { label: "Reference", value: full }];
      const state = normalizeEditorChatState({
        messages: [{ id: "input", role: "user", createdAt: message.createdAt, text: "AI auto-edit", inputDetails }],
      })!;
      expect(state.messages[0].inputDetails).toEqual(inputDetails);
    }
    expect(oversizedAutoEditField(full + "!", "")).toBe("Describe the style and outcome");
    expect(oversizedAutoEditField(analyzer, full + "!")).toBe("Reference");
  });
  it.each(["running", "completed", "failed", "stopped", "partial"])(
    "preserves pending additions, their inputs, and their %s parent beyond the history limit",
    status => {
      const rows = [
        { ...message, id: "parent-input", role: "user", plan: undefined },
        { ...message, id: "parent", status },
        ...Array.from({ length: 35 }, (_, index) => {
          const id = `addition-000000000${index}`;
          return [
            {
              ...message,
              id,
              role: "user",
              requestId: id,
              plan: undefined,
              text: `Input ${index}`,
            },
            {
              ...message,
              id: `${id}-reel`,
              requestId: id,
              pendingAddition: true,
              plan: undefined,
            },
          ];
        }).flat(),
      ];
      const state = normalizeEditorChatState({ messages: rows })!;
      expect(state.messages.map(row => row.id)).toEqual(
        rows.map(row => row.id)
      );
      expect(
        normalizeEditorChatState(JSON.parse(JSON.stringify(state)))
      ).toEqual(state);
    }
  );

  it("prunes completed history before an accepted addition even at the byte limit", () => {
    const addition = {
      ...message,
      id: "pending",
      pendingAddition: true,
      plan: undefined,
      requestId: "pending-user",
    };
    const state = normalizeEditorChatState({
      messages: [
        { ...message, id: "pending-user", role: "user", plan: undefined },
        addition,
        ...Array.from({ length: 65 }, (_, index) => ({
          ...message,
          id: `finished-${index}`,
          status: "completed",
          text: "x".repeat(6000),
          inputDetails: [
            { label: "Completed brief", value: "y".repeat(12000) },
          ],
          plan: { ...message.plan, actions: [] },
        })),
      ],
    })!;
    expect(state.messages.map(row => row.id)).toContain("pending-user");
    expect(state.messages.map(row => row.id)).toContain("pending");
    expect(state.messages.length).toBeLessThanOrEqual(60);
    expect(
      new TextEncoder().encode(JSON.stringify(state.messages)).byteLength
    ).toBeLessThanOrEqual(400000);
  });

  it("preserves a saved addition without converting it into an active run", () => {
    const state = normalizeEditorChatState({
      messages: [
        {
          ...message,
          pendingAddition: true,
          planningAttempted: false,
          status: "stopped",
          plan: undefined,
          text: "Your addition is saved. Resume it when you're ready.",
        },
      ],
    })!;
    expect(state.messages[0].pendingAddition).toBe(true);
    expect(state.messages[0].planningAttempted).toBe(false);
    expect(state.messages[0].status).toBe("stopped");
    expect(state.messages[0].plan).toBeUndefined();
    expect(normalizeEditorChatState(JSON.parse(JSON.stringify(state)))).toEqual(
      state
    );
    expect(
      normalizeEditorChatState({
        messages: [{ ...message, pendingAddition: "true" }],
      })!.messages[0].pendingAddition
    ).toBeUndefined();
  });
  it("round-trips chat-only editorial notes for both direct and automatic edits", () => {
    const note = {
      kind: "limitation",
      text: "The label is part of the imported source.",
    };
    const state = normalizeEditorChatState({
      messages: [
        { ...message, plan: { ...message.plan, editorialNotes: [note] } },
        {
          ...message,
          id: "auto-notes",
          activity: {
            kind: "auto-edit",
            steps: [],
            editorialNotes: [
              note,
              { kind: "question", text: "Do you have the clean source?" },
            ],
          },
        },
      ],
    })!;
    expect(state.messages[0].plan?.editorialNotes).toEqual([note]);
    expect(state.messages[0].plan?.actions).toHaveLength(1);
    expect(state.messages[1].activity?.editorialNotes).toHaveLength(2);
    expect(state.messages[1].activity?.steps).toEqual([]);
    expect(normalizeEditorChatState(JSON.parse(JSON.stringify(state)))).toEqual(
      state
    );
  });
  it("preserves bounded execution notices separately from successful steps", () => {
    const state = normalizeEditorChatState({
      messages: [
        {
          ...message,
          status: "partial",
          activity: {
            kind: "auto-edit",
            steps: ["Grade applied"],
            notices: [
              null,
              "",
              " Skipped overlays: 2. ",
              "Skipped overlays: 2.",
              "x".repeat(1200),
            ],
          },
        },
      ],
    })!;
    expect(state.messages[0].activity?.notices).toEqual([
      "Skipped overlays: 2.",
      "x".repeat(1000),
    ]);
    expect(state.messages[0].activity?.steps).toEqual(["Grade applied"]);
    expect(normalizeEditorChatState(JSON.parse(JSON.stringify(state)))).toEqual(
      state
    );
    expect(
      normalizeEditorChatState({ messages: [message] })!.messages[0].activity
    ).toBeUndefined();
  });
  it("round-trips the user's automatic-edit settings alongside the reply", () => {
    const input = {
      id: "auto-input",
      role: "user",
      text: "AI auto-edit",
      createdAt: message.createdAt,
      inputDetails: [
        {
          label: "Direction",
          value: "Keep the complete explanation.\nUse understated graphics.",
        },
        { label: "Style", value: "Clean editorial" },
        { label: "Duration", value: "20–35 seconds" },
        { label: "Reference", value: "Owned reference: pacing and graphics" },
      ],
    };
    const state = normalizeEditorChatState({ messages: [input, message] })!;
    expect(state.messages[0]).toMatchObject(input);
    expect(normalizeEditorChatState(JSON.parse(JSON.stringify(state)))).toEqual(
      state
    );
  });
  it("drops malformed input details without losing the user's message", () => {
    const state = normalizeEditorChatState({
      messages: [
        {
          id: "input",
          role: "user",
          text: "My instructions",
          createdAt: message.createdAt,
          inputDetails: [
            null,
            "invalid",
            { label: "Direction", value: 42 },
            { label: "Style", value: "Editorial" },
          ],
        },
      ],
    })!;
    expect(state.messages[0].text).toBe("My instructions");
    expect(state.messages[0].inputDetails).toEqual([
      { label: "Style", value: "Editorial" },
    ]);
  });
  it("retains only supported completed-operation categories without inventing legacy evidence", () => {
    const state = normalizeEditorChatState({
      messages: [
        {
          ...message,
          id: "new",
          status: "completed",
          activity: {
            kind: "auto-edit",
            steps: ["Saved the finished edit"],
            appliedTypes: ["caption", "caption", "trim", "provider-call", null],
            planSummary: "Long original rationale. ".repeat(100),
          },
        },
        {
          ...message,
          id: "old",
          status: "completed",
          activity: {
            kind: "auto-edit",
            steps: ["Saved the finished edit"],
          },
        },
      ],
    })!;
    expect(state.messages[0].activity?.appliedTypes).toEqual([
      "caption",
      "trim",
    ]);
    expect(state.messages[1].activity).not.toHaveProperty("appliedTypes");
    expect(state.messages[0].activity?.planSummary).toBe(
      "Long original rationale. ".repeat(100)
    );
    expect(normalizeEditorChatState(JSON.parse(JSON.stringify(state)))).toEqual(
      state
    );
  });
  it("retains supported FPS and legacy settings while dropping malformed FPS actions", () => {
    const settings = (frameRate?: unknown) => ({
      ...action,
      kind: "settings",
      credits: 0,
      aspectRatio: "1:1",
      ...(frameRate !== undefined ? { frameRate } : {}),
    });
    const state = normalizeEditorChatState({
      messages: [
        {
          ...message,
          plan: {
            ...message.plan,
            actions: [
              settings(),
              ...[24, 25, 30, 60].map(settings),
              ...[48, 29.97, NaN, Infinity, "30", null].map(settings),
            ],
          },
        },
      ],
    })!;
    const saved = state.messages[0].plan!.actions;
    expect(saved).toHaveLength(5);
    expect(
      saved.map(a => (a.kind === "settings" ? a.frameRate : undefined))
    ).toEqual([undefined, 24, 25, 30, 60]);
  });
  it("preserves paid result JSON and recovery identifiers exactly", () => {
    const result = JSON.stringify([
      {
        assetId: "source",
        segments: [
          { id: "segment", start: 0, end: 2, text: "Complete source words" },
        ],
        provenance: { recordId: "record-id" },
      },
    ]);
    const state = normalizeEditorChatState({
      mode: "ask",
      maxCredits: 100,
      messages: [
        {
          ...message,
          plan: {
            ...message.plan,
            actions: [
              {
                ...action,
                runtime: {
                  result,
                  generationId: "generation-uuid",
                  jobId: "provider-job",
                  assetId: "real-asset",
                  approved: true,
                },
              },
            ],
          },
        },
      ],
    })!;
    expect(state.messages[0].plan!.actions[0].runtime).toEqual({
      result,
      generationId: "generation-uuid",
      jobId: "provider-job",
      assetId: "real-asset",
      approved: true,
    });
  });
  it("never saves truncated JSON as a recoverable paid result", () => {
    const state = normalizeEditorChatState({
      messages: [
        {
          ...message,
          plan: {
            ...message.plan,
            actions: [
              {
                ...action,
                status: "running",
                runtime: {
                  result: JSON.stringify({ text: "x".repeat(132000) }),
                },
              },
            ],
          },
        },
      ],
    })!;
    expect(state.messages[0].plan!.actions[0].runtime?.result).toBeUndefined();
    expect(state.messages[0].plan!.actions[0].status).toBe("interrupted");
  });
  it("preserves normalized request bytes for no-charge same-id plan recovery", () => {
    const request = parseEditorChatRequest({
      requestId: "request-0123456789",
      projectId: "project",
      prompt: "Add captions",
      maxCredits: 100,
      mode: "ask",
      references: [{ name: "brief.md", text: "q".repeat(16000) }],
      history: [{ role: "user", text: "Existing context" }],
      selectedClipIds: ["clip"],
    });
    const state = normalizeEditorChatState({
      messages: [{ ...message, request }],
    })!;
    expect(
      JSON.stringify(parseEditorChatRequest(state.messages[0].request))
    ).toBe(JSON.stringify(request));
  });
  it("preserves the normalized child-request fingerprint across JSON save/load at every request bound", () => {
    const sourceEvidence = JSON.stringify({
      result: {
        captions: "Measured source evidence",
        cutTimes: [1.25, 4.75],
        note: "Quoted result keys inside reference text remain data",
      },
    });
    const request = parseEditorChatRequest({
      requestId: "followup-request-0123456789",
      projectId: "project",
      mode: "auto",
      maxCredits: 100000,
      prompt: "scene ".repeat(1000).trim(),
      range: { start: 1.125, end: 12345.875 },
      selectedClipIds: Array.from(
        { length: 20 },
        (_, index) => `clip-${index}`
      ),
      references: [
        { name: "full-brief.txt", text: "b".repeat(16000) },
        {
          name: "source-observations.txt",
          text: sourceEvidence + "e".repeat(16000 - sourceEvidence.length),
        },
        { name: "notes.txt", text: "n".repeat(8000) },
        { url: "https://example.com/" + "u".repeat(1980) },
        ...Array.from({ length: 4 }, (_, index) => ({
          assetId: `reference-${index}`,
        })),
      ],
      history: Array.from({ length: 12 }, (_, index) => ({
        role: index % 2 ? "assistant" : "user",
        text: `${index}:` + "h".repeat(1997),
      })),
    });
    const fingerprint = (value: unknown) =>
      createHash("sha256")
        .update(JSON.stringify(parseEditorChatRequest(value)))
        .digest("hex");
    const original = {
      ...message,
      plan: {
        ...message.plan,
        actions: [
          {
            ...action,
            id: "followup",
            kind: "replan",
            prompt: "Use the measured evidence",
            credits: 5,
            runtime: {
              request,
              result: sourceEvidence,
              generationId: "paid-generation-id",
              startedAt: "2026-09-19T10:00:00.000Z",
            },
          },
        ],
      },
    };
    const stored = normalizeEditorChatState(
      JSON.parse(
        JSON.stringify({
          mode: "auto",
          maxCredits: 100000,
          messages: [original],
        })
      )
    )!;
    const restored = normalizeEditorChatState(
      JSON.parse(JSON.stringify(stored))
    )!;
    const runtime = restored.messages[0].plan!.actions[0].runtime!;
    expect(fingerprint(runtime.request)).toBe(fingerprint(request));
    expect(runtime.request!.maxCredits).toBe(100000);
    expect(runtime.request!.references).toEqual(request.references);
    expect(runtime.request!.history).toEqual(request.history);
    expect(runtime.result).toBe(sourceEvidence);
    expect(runtime.generationId).toBe("paid-generation-id");
  });
  it("bounds retained history and drops unsupported executable action types", () => {
    const messages = Array.from({ length: 70 }, (_, index) => ({
      ...message,
      id: `message-${index}`,
      text: "x".repeat(8000),
      plan: {
        ...message.plan,
        actions: [{ ...action, kind: "arbitrary-http-request" }],
      },
    }));
    const state = normalizeEditorChatState({ messages })!;
    expect(state.messages.length).toBeLessThanOrEqual(60);
    expect(
      new TextEncoder().encode(JSON.stringify(state.messages)).byteLength
    ).toBeLessThanOrEqual(400000);
    expect(state.messages.at(-1)!.id).toBe("message-69");
    expect(
      state.messages.every(
        row => row.text.length <= 6000 && !row.plan!.actions.length
      )
    ).toBe(true);
  });
});
