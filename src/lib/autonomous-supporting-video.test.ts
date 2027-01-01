import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditorChatMessage } from "@contracts/editor-chat";
import { creditReceiptSummary } from "@contracts/credit-receipt";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import {
  editorFailureMessage,
  SAVED_SHOT_UNAVAILABLE,
} from "@contracts/editor-errors";
import type {
  Asset,
  EditOperation,
  EditProject,
  GenerationJob,
} from "@contracts/workspace";
import { frameRetryUi } from "./i18n/locales/ui-frame-retry";
import {
  measuredSupportingVideo,
  reconcileMediaReceipts,
  verifiedVideoReceipt,
  recoverableMediaRequests,
  supportingShotRequests,
} from "./autonomous-supporting-video";

const date = "2026-01-01T00:00:00Z";
const scope = {
  ownerId: "owner",
  ownerEmail: "artist@example.test",
  brandId: "brand",
};
const options = {
  style: "Quiet street",
  generateMedia: true,
  model: "test",
  captions: false,
};
const project: EditProject = {
  id: "edit",
  title: "Street",
  template: "blank",
  status: "editing",
  platform: "instagram",
  aspectRatio: "9:16",
  duration: 12,
  playhead: 0,
  createdAt: date,
  updatedAt: date,
  clips: [
    {
      id: "clip",
      assetId: "source",
      track: "video",
      start: 0,
      duration: 12,
      inPoint: 0,
      outPoint: 12,
      label: "Original",
      color: "#aaa",
      locked: false,
    },
  ],
  transcript: [],
  proposedChanges: [],
  qualitySignals: [],
  revisions: [],
};
const shot: EditOperation = {
  id: "shot",
  type: "broll",
  label: "Street",
  reason: "Show a detail",
  confidence: 0.9,
  intensity: "light",
  start: 4,
  end: 7,
  targetClipIds: ["clip"],
  status: "proposed",
  parameters: { mediaKind: "video", prompt: "A street detail", sourceIn: 1 },
};
const first = supportingShotRequests(
  [shot],
  scope,
  project,
  options,
  new Set()
).fresh(shot.id);
const issued = new Set([first]);
describe("paid supporting shots on explicit retry", () => {
  it.each(["video", "image"] as const)(
    "matches only the saved %s settings on reopen",
    kind => {
      const op = {
        ...shot,
        parameters: { ...shot.parameters, mediaKind: kind, sourceIn: 0 },
      };
      const plan = (
        intent: Record<string, unknown>,
        previous = new Set<string>()
      ) =>
        supportingShotRequests(
          [op],
          scope,
          project,
          { ...options, ...intent },
          previous,
          kind
        );
      const range = {
        durationMode: "range",
        minimumDuration: "10",
        maximumDuration: "15",
      };
      const original = plan({
        ...range,
        minimumDuration: "10.00",
        maximumDuration: "15.0",
        style: "  Quiet street  ",
      }).fresh(op.id);
      const retry = (changes: Record<string, unknown>) =>
        plan({ ...range, ...changes }, new Set([original])).reused.get(op.id);
      expect(retry({})).toBe(original);
      for (const different of [
        { minimumDuration: "10.5" },
        { maximumDuration: "15.1" },
        { durationMode: "none" },
        { style: "Quiet  street" },
        { style: "Different street" },
        { referenceBrief: "Other" },
        { generateMedia: false },
        { captions: true },
        { automaticDuration: false },
      ])
        expect(retry(different)).toBeUndefined();
      const open = plan({ ...range, durationMode: "none", style: "" }).fresh(
        op.id
      );
      const revisit = (style: string) =>
        plan(
          {
            ...range,
            durationMode: "none",
            minimumDuration: "3.1",
            maximumDuration: "6.2",
            style,
          },
          new Set([open])
        ).reused.get(op.id);
      expect(revisit(" ")).toBe(open);
      expect(revisit("Automatico")).toBeUndefined();
    }
  );
  it.each(["failed", "stopped", "ready", "completed", "running", "partial"])(
    "round-trips only unsuccessful activity handles (%s)",
    status => {
      const original = {
        id: "build",
        createdAt: date,
        text: "Build",
        role: "assistant",
        status,
        activity: {
          kind: "auto-edit",
          steps: [],
          supportingMediaRequests: [
            first,
            "video-123",
            false,
            first,
            "bad-" + first,
            first + "/path",
          ],
        },
      };
      const [message, user] = normalizeEditorChatState({
        messages: [original, { ...original, id: "input", role: "user" }],
      })!.messages;
      const keep = status === "failed" || status === "stopped";
      expect(message.activity?.supportingMediaRequests).toEqual(
        keep || status === "running" ? [first] : undefined
      );
      expect([...recoverableMediaRequests(message)]).toEqual(
        keep ? [first] : []
      );
      expect(user.activity?.supportingMediaRequests).toBeUndefined();
      expect(recoverableMediaRequests().size).toBe(0);
    }
  );
  it("keeps a handle per occurrence across reloads and fresh plan IDs", () => {
    const ops = [
      { ...shot, id: "new" },
      shot,
      {
        ...shot,
        id: "library",
        parameters: { ...shot.parameters, assetId: "other" },
      },
      {
        ...shot,
        id: "still",
        parameters: { ...shot.parameters, mediaKind: "image" as const },
      },
    ];
    const resume = supportingShotRequests(
      ops,
      scope,
      { ...project, playhead: 4, updatedAt: "later" },
      { ...options },
      issued
    );
    expect([...resume.reused]).toEqual([["new", first]]);
    for (const id of ["new", "library", "still"])
      expect(() => resume.fresh(id)).toThrow();
    const second = resume.fresh(shot.id);
    expect(second).not.toEqual(first);
    const next = supportingShotRequests(
      ops,
      scope,
      project,
      options,
      new Set([first, second])
    );
    expect([...next.reused]).toEqual([
      ["new", first],
      [shot.id, second],
    ]);
    const independent = supportingShotRequests(
      [shot],
      scope,
      project,
      options,
      new Set()
    );
    expect(independent.reused.size).toBe(0);
    expect(independent.fresh(shot.id)).not.toBe(first);
  });
  it("does not recover by text, copied IDs, brand, owner, project or earlier settings", () => {
    for (const different of [
      { ownerId: "else" },
      { ownerEmail: "else@example.test" },
      { brandId: "else" },
    ])
      expect(
        supportingShotRequests(
          [shot],
          { ...scope, ...different },
          project,
          options,
          issued
        ).reused.size
      ).toBe(0);
    for (const edit of [
      { id: "copy" },
      { duration: 11 },
      { clips: [{ ...project.clips[0], inPoint: 2 }] },
    ])
      expect(
        supportingShotRequests(
          [shot],
          scope,
          { ...project, ...edit },
          options,
          issued
        ).reused.size
      ).toBe(0);
    for (const setting of [
      { style: "Other" },
      { model: "other" },
      { generateMedia: false },
      { captions: true },
    ])
      expect(
        supportingShotRequests(
          [shot],
          scope,
          project,
          { ...options, ...setting },
          issued
        ).reused.size
      ).toBe(0);
    for (const change of [
      { start: 1 },
      { end: 8 },
      { targetClipIds: [] },
      { parameters: { ...shot.parameters, sourceIn: 0 } },
      { parameters: { ...shot.parameters, prompt: "Another street" } },
    ])
      expect(
        supportingShotRequests(
          [{ ...shot, ...change }],
          scope,
          project,
          options,
          issued
        ).reused.size
      ).toBe(0);
    expect(
      supportingShotRequests(
        [shot],
        scope,
        project,
        options,
        new Set([first + "/path"])
      ).reused.size
    ).toBe(0);
  });
});

const asset: Asset = {
  id: "video-" + first,
  name: "Street",
  kind: "video",
  status: "ready",
  url: "/media/owned",
  size: 500,
  contentType: "video/mp4",
  createdAt: date,
};
const job: GenerationJob = {
  id: first,
  type: "video",
  projectId: project.id,
  prompt: shot.parameters!.prompt,
  continuity: { mode: "new", rootJobId: first },
  status: "completed",
  progress: 100,
  resultAssetId: asset.id,
  createdAt: date,
  updatedAt: date,
};
const measured = { ...asset, duration: 4.03125, width: 720, height: 1280 };
const read = (
  a: Asset | undefined = measured,
  change: Partial<GenerationJob> = {},
  signal?: AbortSignal
) =>
  measuredSupportingVideo(
    { asset: a, job: { ...job, ...change } },
    first,
    project.id,
    shot,
    signal
  );
afterEach(() => vi.unstubAllGlobals());
describe("an image paid for on a previous Build", () => {
  const picture: EditOperation = {
    ...shot,
    id: "image",
    parameters: { ...shot.parameters, mediaKind: "image" },
  };
  const next = { ...picture, id: "replacement-id" };
  const other = { ...picture, id: "another-visit" };
  const request = supportingShotRequests(
    [picture, other],
    scope,
    project,
    options,
    new Set(),
    "image"
  );
  const paid = request.fresh(picture.id),
    copy = request.fresh(other.id);
  const charge = {
    id: "picture-debit",
    status: "settled" as const,
    credits: 5,
  };
  const plan = { ...charge, id: "plan-debit" };
  const initial = {
    id: "build",
    createdAt: date,
    text: "Build",
    role: "assistant",
    status: "failed",
    creditReceipts: [plan],
    creditReceiptsComplete: false,
    activity: {
      kind: "auto-edit",
      steps: [],
      missingMediaReceipt: paid,
      supportingMediaRequests: [
        paid,
        first,
        copy,
        paid,
        paid.slice(0, -1),
        paid + "0",
        "aei1-" + first.slice(5),
      ],
    },
  };
  const read = (message: unknown) =>
    normalizeEditorChatState({ messages: [message] })!.messages[0];
  const failed = read(initial);
  const previous = recoverableMediaRequests(failed);
  it("uses an opaque bounded key per kind and occurrence after a fresh load", () => {
    expect(paid.length).toBeLessThanOrEqual(80);
    expect([...previous]).toEqual([paid, first, copy]);
    const changes = [shot, next, other];
    const images = supportingShotRequests(
      changes,
      scope,
      project,
      options,
      previous,
      "image"
    );
    const videos = supportingShotRequests(
      changes,
      scope,
      project,
      options,
      previous
    );
    expect([...images.reused]).toEqual([
      [next.id, paid],
      [other.id, copy],
    ]);
    expect([...videos.reused]).toEqual([[shot.id, first]]);
    for (const change of changes)
      expect(() => images.fresh(change.id)).toThrow();
    for (const status of ["ready", "completed", "partial"]) {
      const restored = read({ ...initial, status });
      expect(recoverableMediaRequests(restored).size).toBe(0);
      expect(restored.activity?.missingMediaReceipt).toBeUndefined();
    }
  });
  it("preserves the pending key through a tab close without authorizing live use", () => {
    const pending = read({ ...initial, status: "running" });
    expect(recoverableMediaRequests(pending).size).toBe(0);
    expect(pending.activity?.missingMediaReceipt).toBe(paid);
    const posted = new Map([[paid, charge]]);
    expect(reconcileMediaReceipts([pending], posted)[0]).toBe(pending);
    const reopened = read({ ...pending, status: "stopped" });
    expect(recoverableMediaRequests(reopened).has(paid)).toBe(true);
    const repaired = reconcileMediaReceipts([reopened], posted);
    expect(repaired[0].creditReceipts).toEqual([plan, charge]);
    expect(repaired[0].creditReceiptsComplete).toBe(true);
  });
  it("refuses a different workspace, project, shot, price context or display name", () => {
    for (const [owner, edit, op, settings] of [
      [{ ...scope, ownerId: "other" }, project, next, options],
      [{ ...scope, ownerEmail: "other@example.test" }, project, next, options],
      [{ ...scope, brandId: "other" }, project, next, options],
      [scope, { ...project, id: "other" }, next, options],
      [scope, { ...project, aspectRatio: "16:9" }, next, options],
      [scope, project, { ...next, start: 5 }, options],
      [scope, project, { ...next, label: "Other" }, options],
      [
        scope,
        project,
        {
          ...next,
          parameters: { ...next.parameters, prompt: "Another street" },
        },
        options,
      ],
      [scope, project, next, { ...options, model: "different" }],
    ] as const) {
      expect(
        supportingShotRequests([op], owner, edit, settings, previous, "image")
          .reused.size
      ).toBe(0);
    }
  });
  it("restores only the lost image receipt, once, on the issuing turn", () => {
    const retry = read({
      ...initial,
      id: "retry",
      creditReceipts: [{ ...plan, id: "retry-plan" }],
      activity: { ...initial.activity, missingMediaReceipt: undefined },
    });
    const before = [failed, retry];
    for (const id of [copy, first, paid + "a"])
      expect(reconcileMediaReceipts(before, new Map([[id, charge]]))).toBe(
        before
      );
    const confirmed = new Map([[paid, charge]]);
    const messages = reconcileMediaReceipts(before, confirmed);
    const restored = read(messages[0]);
    expect(restored.creditReceipts).toEqual([plan, charge]);
    expect(restored.creditReceiptsComplete).toBe(true);
    expect(restored.activity?.missingMediaReceipt).toBeUndefined();
    expect(messages[1]).toBe(retry);
    expect(reconcileMediaReceipts(messages, confirmed)).toBe(messages);
  });
});

describe("supporting file verification", () => {
  it("decodes the authenticated output clock and dimensions, independent of the order duration", async () => {
    const media = {
      set src(value: string) {
        expect(value).toBe(asset.url);
        queueMicrotask(() => this.onloadedmetadata?.());
      },
      onloadedmetadata: null as null | (() => void),
      videoWidth: measured.width,
      videoHeight: measured.height,
      duration: measured.duration,
      removeAttribute: vi.fn(),
      load: vi.fn(),
    };
    vi.stubGlobal("document", { createElement: () => media });
    expect(await read(asset)).toEqual(measured);
    expect(asset.duration).toBeUndefined();
    expect(media.load).toHaveBeenCalledOnce();
  });
  it("keeps the original source-in and rejects a short file without inventing time", async () => {
    expect(await read()).toBe(measured);
    await expect(read({ ...measured, duration: 3.98 })).rejects.toThrow(
      SAVED_SHOT_UNAVAILABLE
    );
    const reopened = editorFailureMessage(
      editorFailureMessage(new Error(SAVED_SHOT_UNAVAILABLE))
    );
    expect(reopened).toBe(SAVED_SHOT_UNAVAILABLE);
    for (const locale of Object.values(frameRetryUi))
      expect(locale[reopened]).toBeTruthy();
  });
  it("does not turn a cancelled measurement into an unusable-shot warning", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(read(asset, {}, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });
  it("reads only that job’s matching completed video, never a continuation or unrelated asset", async () => {
    expect(
      await measuredSupportingVideo(
        { job: { ...job, status: "pending" } },
        first,
        project.id,
        shot
      )
    ).toBeUndefined();
    for (const change of [
      { id: "other" },
      { projectId: "other" },
      { prompt: "Other" },
      { resultAssetId: "other" },
      { status: "failed" as const },
      { continuity: { mode: "continue" as const, rootJobId: first } },
      { continuity: { mode: "new" as const, rootJobId: "other" } },
    ])
      await expect(read(measured, change)).rejects.toThrow();
    for (const change of [
      { kind: "image" as const },
      { projectId: "other" },
      { id: "other" },
      { status: "processing" as const },
    ])
      await expect(read({ ...measured, ...change })).rejects.toThrow();
  });
});

describe("restoring an original Build receipt from a recovered job", () => {
  const settled = {
    id: "video-charge",
    status: "settled" as const,
    credits: 170,
  };
  const held = { ...settled, status: "reserved" as const, credits: 0 };
  const recovered = new Map([[first, settled]]);
  const plan = { id: "planning", status: "settled" as const, credits: 5 };
  const failed: EditorChatMessage = {
    id: "prior",
    role: "assistant",
    status: "failed",
    createdAt: date,
    text: "Build",
    creditReceipts: [plan],
    creditReceiptsComplete: false,
    activity: {
      kind: "auto-edit",
      steps: [],
      supportingMediaRequests: [first],
      missingMediaReceipt: first,
    },
  };
  const restored = (input: EditorChatMessage) =>
    normalizeEditorChatState({ messages: [input] })!.messages[0];
  it("requires the actual poll, matching asset and terminal state even if the order price is known", () => {
    const poll = { job, asset, creditReceipt: settled };
    expect(verifiedVideoReceipt(poll, first, project.id, shot)).toEqual(
      settled
    );
    for (const other of [
      { creditReceipt: undefined },
      { creditReceipt: held },
      { job: { ...job, projectId: "unrelated" } },
      { asset: { ...asset, id: "unrelated" } },
      { job: { ...job, status: "failed" as const } },
    ])
      expect(
        verifiedVideoReceipt({ ...poll, ...other }, first, project.id, shot)
      ).toBeUndefined();
    const released = verifiedVideoReceipt(
      {
        job: { ...job, status: "failed" },
        creditReceipt: { ...settled, status: "released" },
      },
      first,
      project.id,
      shot
    );
    expect(released).toEqual({
      id: settled.id,
      status: "released",
      credits: 0,
    });
  });
  it.each([[], [held]])(
    "recovers a missing submit or final poll on the original turn only",
    (...prior) => {
      const messages = [
        restored({ ...failed, creditReceipts: [plan, ...prior] }),
        {
          ...failed,
          id: "retry",
          activity: { ...failed.activity!, missingMediaReceipt: undefined },
          creditReceipts: [{ ...plan, id: "other-plan" }],
        },
      ];
      const updated = reconcileMediaReceipts(messages, recovered);
      expect(updated[1]).toBe(messages[1]);
      expect(updated[0].creditReceipts).toEqual([plan, settled]);
      expect(updated[0].activity?.missingMediaReceipt).toBeUndefined();
      expect(updated[0].creditReceiptsComplete).toBe(true);
      expect(reconcileMediaReceipts(updated, recovered)).toBe(updated);
    }
  );
  it("updates a known reservation while leaving a separate gap and hold unresolved", () => {
    const other = { ...held, id: "other" };
    const previous = restored({
      ...failed,
      status: "stopped",
      activity: { ...failed.activity!, missingMediaReceipt: undefined },
      creditReceipts: [plan, held, other],
    });
    const [updated] = reconcileMediaReceipts([previous], recovered);
    expect(updated.creditReceipts).toEqual([plan, other, settled]);
    expect(updated.creditReceiptsComplete).toBe(false);
    expect(creditReceiptSummary(updated.creditReceipts)).toEqual({
      credits: 175,
      reserved: true,
    });
  });
  it("ignores an unknown gap, a damaged history, duplicate ownership, an unrelated hold and a finished turn", () => {
    const damaged = normalizeEditorChatState({
      messages: [{ ...failed, creditReceipts: [plan, {}] }],
    })!.messages[0];
    expect(damaged.activity?.missingMediaReceipt).toBeUndefined();
    const other = { ...held, id: "other" };
    for (const prior of [
      [damaged],
      [restored({ ...failed, status: "completed" })],
      [restored({ ...failed, creditReceipts: [plan, other] })],
      [failed, { ...failed, id: "ambiguous" }],
      [failed, { ...failed, id: "else", creditReceipts: [settled] }],
      [restored({ ...failed, creditReceipts: [plan, held, held] })],
      [
        restored({
          ...failed,
          activity: { ...failed.activity!, supportingMediaRequests: [] },
        }),
      ],
    ])
      expect(reconcileMediaReceipts(prior, recovered)).toBe(prior);
  });
});
