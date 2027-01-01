import { beforeEach, describe, expect, it, vi } from "vitest";
import { isValidElement, type ReactNode } from "react";
import { EDITOR_CHAT_SAVE_LIMIT, REFERENCE_UNAVAILABLE } from "@contracts/editor-errors";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import type { EditProject } from "@contracts/workspace";
import { editorChatTargetContext } from "@/lib/editor-chat-target";
import { EditorChat } from "./EditorChat";

// Drive the real component handlers across renders and delayed saves. No DOM,
// uploads, workspace writes, model requests or paid actions run in this suite.
const state = vi.hoisted(() => ({
  slots: [] as unknown[], next: 0, dirty: false,
  send: vi.fn(), attachFiles: vi.fn(), busy: false, pricing: false,
  assets: Array.from({ length: 8 }, (_, i) => ({ id: "a" + i, name: "File" + i })),
}));
vi.mock("react", async importOriginal => ({
  ...(await importOriginal<typeof import("react")>()),
  useState(initial: unknown) {
    const index = state.next++;
    if (!(index in state.slots))
      state.slots[index] = typeof initial === "function" ? initial() : initial;
    return [state.slots[index], (next: unknown) => {
      const was = state.slots[index];
      state.slots[index] = typeof next === "function" ? next(was) : next;
      if (!Object.is(was, state.slots[index])) state.dirty = true;
    }];
  },
  useMemo: (fn: () => unknown) => fn(),
  useRef: (current: unknown) => state.slots[state.next++] ??= { current },
  useEffect: () => {},
  useLayoutEffect: () => {},
}));
vi.mock("@/lib/i18n/ui", () => ({
  useUiText: () => (key: string, values?: Record<string, string>) =>
    key.replace(/{{(.*?)}}/g, (_, field) => values?.[field] ?? ""),
}));
vi.mock("@/providers/workspace", () => ({
  useWorkspace: () => ({ workspace: { assets: state.assets } }),
}));
vi.mock("./useEditorChat", () => ({
  useEditorChat: (project: EditProject) => ({
    state: project.editorChat ?? { messages: [], mode: "ask", maxCredits: 5 }, busy: state.busy,
    send: state.send, attachFiles: state.attachFiles, pricing: state.pricing,
  }),
}));

type Props = Parameters<typeof EditorChat>[0];
type ElementProps = {
  children?: ReactNode; role?: string; disabled?: boolean; value?: string;
  type?: string; "aria-label"?: string; id?: string;
  onClick(): void; onChange(e: object): void; onSubmit(e: object): void;
  onKeyDown(e: object): void; onDrop(e: object): void; onValueChange(value: string): void;
};
const spans = [{ start: 0, end: 2 }, { start: 8, end: 10 }];
const sections = spans.map((span, i) => ({
  ...span, id: "s" + i, kind: i ? "cta" as const : "hook" as const,
  label: i ? "CTA" : "Hook", origin: "manual" as const, evidenceIds: [], evidenceKey: "",
}));
const seed = { id: 1, text: "Two places", range: { start: 0, end: 10 }, ranges: spans, sections };
const context = editorChatTargetContext(seed);
let props: Props;
beforeEach(() => {
  state.slots = [];
  state.pricing = false;
  state.busy = false;
  state.send.mockReset().mockResolvedValue(true);
  state.attachFiles.mockReset().mockResolvedValue([]);
  props = {
    project: {
      id: "p", duration: 10, proposedChanges: [],
      clips: ["X", "Y"].map((id, i) => ({
        id, label: id, start: i * 5, duration: 5, track: "video",
      })),
    } as unknown as EditProject,
    playhead: 0, onSeek: vi.fn(), onAutoEdit: vi.fn(),
  };
});

function elements() {
  for (let pass = 0; pass < 10; pass++) {
    state.next = 0;
    state.dirty = false;
    const tree = EditorChat(props);
    if (state.dirty) continue;
    const result: Array<{ tag: unknown; attrs: ElementProps }> = [];
    function collect(node: ReactNode) {
      if (Array.isArray(node)) node.forEach(collect);
      if (!isValidElement<ElementProps>(node)) return;
      result.push({ tag: node.type, attrs: node.props });
      collect(node.props.children);
    }
    collect(tree);
    return result;
  }
  throw Error("Render loop");
}
function control(label: string) {
  const match = elements().find(({ attrs }) => attrs["aria-label"] === label);
  if (!match) throw Error("No control " + label);
  return match.attrs;
}
function byTag(tag: string) {
  return elements().find(row => row.tag === tag)!.attrs;
}
function clickText(text: string) {
  const row = elements().find(({ tag, attrs }) => tag === "button" &&
    [attrs.children].flat().includes(text));
  if (!row) throw Error("No button " + text);
  row.attrs.onClick();
}
function warning() {
  return elements().find(row => row.attrs.role === "alert")?.attrs.children;
}
function write(value: string) {
  byTag("textarea").onChange({ target: { value, selectionStart: value.length } });
}
function drop(count: number, files = false) {
  byTag("section").onDrop({
    preventDefault: vi.fn(), stopPropagation: vi.fn(),
    dataTransfer: {
      types: [files ? "Files" : "application/x-reelassati-asset-id"],
      getData: () => files ? "" : "a" + count,
      files: files ? Array.from({ length: count }, () => ({})) : [],
    },
  });
}
function send() {
  byTag("form").onSubmit({ preventDefault: vi.fn() });
}
function deferred() {
  let finish!: (ok: boolean) => void;
  let reject!: (e: Error) => void;
  state.send.mockReturnValueOnce(new Promise<boolean>((resolve, fail) => {
    finish = resolve;
    reject = fail;
  }));
  return async (throws = false) => {
    if (throws) reject(Error("The workspace changed."));
    else finish(false);
    await Promise.resolve();
  };
}

describe("composer selection and attachments", () => {
  it("keeps the draft and blocks submission until a missing reference is removed", () => {
    write("Use this file");
    drop(0);
    const original = state.assets;
    try {
      state.assets = original.slice(1);
      expect(control("Send to Reel").disabled).toBe(true);
      expect(warning()).toContain(REFERENCE_UNAVAILABLE);
      byTag("textarea").onKeyDown({ key: "Enter", nativeEvent: {}, preventDefault: vi.fn() });
      send();
      expect(state.send).not.toHaveBeenCalled();
      expect(byTag("textarea").value).toBe("Use this file");
      control("Remove Unavailable").onClick();
      expect(warning()).toBeUndefined();
      send();
      expect(state.send).toHaveBeenCalledExactlyOnceWith(
        "Use this file", [], undefined, undefined, expect.anything(), 5
      );
    } finally { state.assets = original; }
  });

  it.each([false, true])("counts sections before Enter or submit and keeps the full draft until corrected (busy=%s)", busy => {
    state.busy = busy;
    for (let i = 0; i < 8; i++) drop(i);
    props.seed = seed;
    expect(control("Send to Reel").disabled).toBe(true);
    expect(warning()).toContain("Attach up to 8 references per message. Remove one to make room.");
    byTag("textarea").onKeyDown({ key: "Enter", nativeEvent: {}, preventDefault: vi.fn() });
    send();
    expect(state.send).not.toHaveBeenCalled();
    expect(byTag("textarea").value).toBe(seed.text);
    control("Remove File7").onClick();
    expect(warning()).toBeUndefined();
    expect(control("Send to Reel").disabled).toBeFalsy();
    send();
    expect(state.send).toHaveBeenCalledExactlyOnceWith(
      seed.text, [...state.assets.slice(0, 7).map(({ id }) => ({ assetId: id })), context.sectionReference],
      seed.range, undefined, expect.objectContaining({ ranges: spans }), 5
    );
  });

  it("counts a section before an upload, permits duplicate drops and clears the hint when the section is removed", () => {
    props.seed = seed;
    props.selectedClipIds = ["Y"];
    for (let i = 0; i < 7; i++) drop(i);
    drop(0);
    drop(1, true);
    expect(state.attachFiles).not.toHaveBeenCalled();
    expect(warning()).toContain("Attach up to 8 references per message. Remove one to make room.");
    control("Remove Hook + CTA").onClick();
    expect(warning()).toBeUndefined();
    drop(7);
    send();
    expect(state.send).toHaveBeenCalledExactlyOnceWith(
      seed.text, state.assets.map(({ id }) => ({ assetId: id })), undefined, ["Y"],
      expect.objectContaining({ ranges: undefined }), 5
    );
  });

  it("permits eight references with an explicit range that adds no section", () => {
    props.seed = { id: 1, text: "These seconds only", range: spans[1] };
    props.selectedClipIds = ["X", "Y"];
    for (let i = 0; i < 8; i++) drop(i);
    send();
    expect(state.send).toHaveBeenCalledExactlyOnceWith(
      props.seed.text, state.assets.map(({ id }) => ({ assetId: id })), spans[1], undefined, expect.anything(), 5
    );
  });

  it("counts the section JSON in the text limit and keeps it intact after removing the extra character", async () => {
    props.seed = seed;
    const detail = context.sectionReference!;
    const sizes = [16000, 16000, 8000 - ("text" in detail ? detail.text.length : 0), 1];
    const refs = sizes.map((n, i) => ({ name: i + ".txt", text: "x".repeat(n) }));
    state.attachFiles.mockResolvedValue(refs);
    drop(4, true);
    await Promise.resolve();
    send();
    expect(state.send).not.toHaveBeenCalled();
    expect(warning()).toContain("Shorten text references to 16,000 characters each and 40,000 total before sending.");
    control("Remove 3.txt").onClick();
    send();
    expect(state.send).toHaveBeenCalledExactlyOnceWith(seed.text, [...refs.slice(0, 3), detail],
      seed.range, undefined, expect.objectContaining({ ranges: spans }), 5);
  });
});

describe("late save failures", () => {
  it.each([false, true])("restores an unopposed draft once without sending it (throws=%s)", async throws => {
    props.seed = seed;
    drop(2);
    const fail = deferred();
    send();
    expect(byTag("textarea").value).toBe("");
    await fail(throws);
    expect(byTag("textarea").value).toBe(seed.text);
    expect(state.send).toHaveBeenCalledOnce();
    send();
    expect(state.send.mock.calls[1]).toEqual(state.send.mock.calls[0]);
  });

  it("keeps a second addition separate and switches back with the original clips, preset, effort and plan mode", async () => {
    props.selectedClipIds = ["X"];
    write("Plan the opening");
    clickText("Edit plan");
    clickText("Add captions");
    control("Reel effort").onValueChange("balanced");
    drop(0);
    const fail = deferred();
    send();
    props.selectedClipIds = ["Y"];
    state.busy = true;
    control("Exit planning mode").onClick();
    control("Reel effort").onValueChange("max");
    drop(1);
    write("Adjust only the close");
    await fail(true);
    expect(byTag("textarea").value).toBe("Adjust only the close");
    expect(state.send).toHaveBeenCalledOnce();
    clickText("Open");
    expect(byTag("textarea").value).toBe("Plan the opening");
    expect(state.send).toHaveBeenCalledOnce();
    send();
    expect(state.send.mock.calls[1]).toEqual(state.send.mock.calls[0]);
    expect(state.send.mock.calls[1][3]).toEqual(["X"]);
    clickText("Open");
    send();
    expect(state.send.mock.calls[2]).toEqual(["Adjust only the close", [{ assetId: "a1" }], undefined, ["Y"],
      expect.objectContaining({ executionMode: "execute", effort: "max", taskPreset: undefined }), 5]);
  });

  it("does not narrow a whole-project draft to a later selection or merge even identical instructions", async () => {
    write("Use only these");
    const fail = deferred();
    send();
    props.selectedClipIds = ["Y"];
    write("Use only these");
    await fail();
    clickText("Open");
    send();
    expect(state.send.mock.calls[1][3]).toBeUndefined();
    clickText("Open");
    send();
    expect(state.send.mock.calls[2][3]).toEqual(["Y"]);
  });

  it("never broadens a failed selection when a clip vanished, then lets the user explicitly reset it", async () => {
    props.selectedClipIds = ["X", "Y"];
    write("Only the chosen clips");
    const fail = deferred();
    send();
    props.project.clips = props.project.clips.slice(1);
    props.selectedClipIds = ["Y"];
    write("New instructions");
    await fail();
    clickText("Open");
    expect(control("Send to Reel").disabled).toBe(true);
    send();
    expect(state.send).toHaveBeenCalledOnce();
    clickText("Reset");
    send();
    expect(state.send.mock.calls[1][3]).toEqual(["Y"]);
  });

  it("keeps the later sections and references when discarding a failed draft", async () => {
    props.seed = seed;
    drop(0);
    const fail = deferred();
    send();
    props.seed = { id: 2, text: "Only the ending", range: spans[1], section: { id: "s1", label: "CTA" } };
    drop(1);
    await fail();
    clickText("Delete");
    expect(byTag("textarea").value).toBe(props.seed.text);
    send();
    expect(state.send.mock.calls[1]).toEqual([props.seed.text,
      [{ assetId: "a1" }, editorChatTargetContext({ range: spans[1], section: props.seed.section }).sectionReference],
      spans[1], undefined, expect.objectContaining({ ranges: undefined }), 5]);
  });

  it("drops late completions and all held drafts after a project switch", async () => {
    write("First project");
    const fail = deferred();
    send();
    props.project = { ...props.project, id: "other" };
    write("Other project");
    await fail(true);
    expect(byTag("textarea").value).toBe("Other project");
    expect(warning()).toBeUndefined();
    expect(elements().some(({ attrs }) => attrs.children === "Open")).toBe(false);
  });
});

describe("correcting a draft", () => {
  it("checks a mute against the actual duration before dispatch and clears the old error when corrected", async () => {
    props.project.duration = 19.687;
    const hint = "Choose one valid sound interval on unlocked clips.";
    write("Mute only from 21 to 28 seconds.");
    expect(warning()).toContain(hint);
    expect(control("Send to Reel").disabled).toBe(true);
    send();
    expect(state.send).not.toHaveBeenCalled();
    write("Mute only from 1.001 to 1.023 seconds.");
    expect(warning()).toBeUndefined();
    expect(control("Send to Reel").disabled).toBeFalsy();
    expect(elements().find(row => row.attrs.role === "status")?.attrs.children)
      .toBe("Mute 1.001–1.023 s only · 0 credits");
    state.send.mockRejectedValueOnce(Error(hint));
    send();
    await Promise.resolve();
    expect(warning()).toContain(hint);
    write("Mute only from 1.002 to 1.023 seconds.");
    expect(warning()).toBeUndefined();
    send();
    expect(state.send.mock.calls.at(-1)?.[0]).toBe("Mute only from 1.002 to 1.023 seconds.");
  });

  it("scopes the time check to a plain edit and preserves plan-only intent", () => {
    write("Mute only from 21 to 28 seconds.");
    clickText("Edit plan");
    expect(warning()).toBeUndefined();
    send();
    expect(state.send.mock.calls[0][4].executionMode).toBe("plan");
  });

  it("keeps a second draft with only attachments and waits for an ongoing upload before switching", async () => {
    write("First");
    const fail = deferred();
    send();
    let uploaded!: (value: object[]) => void;
    state.attachFiles.mockReturnValueOnce(new Promise(resolve => { uploaded = resolve; }));
    drop(1, true);
    await fail();
    expect(byTag("textarea").value).toBe("");
    expect(elements().find(row => row.attrs.children === "Open")?.attrs.disabled).toBe(true);
    uploaded([{ name: "script.txt", text: "Later" }]);
    await Promise.resolve();
    clickText("Open");
    expect(byTag("textarea").value).toBe("First");
    send();
    expect(state.send.mock.calls[1][1]).toEqual([]);
    clickText("Open");
    expect(byTag("textarea").value).toBe("");
    write("Second");
    send();
    expect(state.send.mock.calls[2][1]).toEqual([{ name: "script.txt", text: "Later" }]);
  });

  it("preserves all drafts when two failures arrive in reverse order, even while busy", async () => {
    state.busy = true;
    const first = deferred(), second = deferred();
    write("First");
    drop(1);
    send();
    write("Second");
    drop(2);
    send();
    write("Third");
    drop(3);
    await second(true);
    await first();
    send();
    clickText("Open");
    send();
    clickText("Open");
    send();
    expect(state.send.mock.calls.map(([text, refs]) => [text, refs[0].assetId])).toEqual([
      ["First", "a1"], ["Second", "a2"], ["Third", "a3"], ["Second", "a2"], ["First", "a1"],
    ]);
  });

  it("rejects late callbacks even on an A to B to A return and never reattaches old project files", async () => {
    write("Old");
    const fail = deferred();
    send();
    let done!: (value: object[]) => void;
    state.attachFiles.mockReturnValueOnce(new Promise(resolve => { done = resolve; }));
    drop(1, true);
    props.project = { ...props.project, id: "B" };
    elements();
    props.project = { ...props.project, id: "p" };
    write("New");
    await fail(true);
    done([{ assetId: "a0" }]);
    await Promise.resolve();
    expect(warning()).toBeUndefined();
    expect(elements().some(({ attrs }) => attrs.children === "Open")).toBe(false);
    send();
    expect(state.send.mock.calls[1].slice(0, 2)).toEqual(["New", []]);
  });
});

describe("reopened section targets", () => {
  function reopen(ranges: unknown, planner = false) {
    const selection = { range: seed.range, ranges };
    props.project.editorChat = normalizeEditorChatState({
      messages: [{
        id: "request-0123456789", role: "user", text: "Two places", createdAt: "2026-10-25T10:00:00Z",
        ...(planner ? { request: { requestId: "request-0123456789", projectId: props.project.id,
          prompt: seed.text, ...selection } } : selection),
      }],
    });
    props.project.editorChat = normalizeEditorChatState(JSON.parse(JSON.stringify(props.project.editorChat)));
    return props.project.editorChat!.messages[0];
  }
  it.each([false, true])("shows the two sections and seeks to each start, omitting the gap (planner=%s)", planner => {
    const message = reopen(spans, planner);
    expect((message.request ?? message).ranges).toEqual(spans);
    const buttons = elements().filter(row => row.tag === "button" &&
      Array.isArray(row.attrs.children) && row.attrs.children.some(item =>
        isValidElement<ElementProps>(item) && item.props.children === "0.0–10.0s"));
    expect(buttons).toHaveLength(0);
    for (const interval of ["0.0–2.0s", "8.0–10.0s"]) {
      const row = elements().find(row => row.tag === "button" && [row.attrs.children].flat().some(item =>
        isValidElement<ElementProps>(item) && item.props.children === interval));
      expect(row).toBeDefined();
      row!.attrs.onClick();
    }
    expect(props.onSeek).toHaveBeenNthCalledWith(1, 0);
    expect(props.onSeek).toHaveBeenNthCalledWith(2, 8);
    expect(state.send).not.toHaveBeenCalled();
  });

  it("merges touching intervals, keeps legacy bounds and drops invalid selections instead of inventing a broad scope", () => {
    expect(reopen([...spans, { start: 2, end: 8 }]).ranges).toEqual([seed.range]);
    expect(reopen(undefined).range).toEqual(seed.range);
    for (const ranges of [[], [null], [spans[0], { start: 8, end: 12 }], Array(33).fill(spans[0])]) {
      const message = reopen(ranges);
      expect(message.range).toBeUndefined();
      expect(message.ranges).toBeUndefined();
    }
  });
});

describe("recoverable reference errors", () => {
  it("keeps a full-conversation error distinct from remote failure and clears it after a correction", async () => {
    props.seed = seed;
    drop(0);
    state.send.mockRejectedValueOnce(Error(EDITOR_CHAT_SAVE_LIMIT));
    send();
    await Promise.resolve();
    expect(warning()).toContain(EDITOR_CHAT_SAVE_LIMIT);
    expect(byTag("textarea").value).toBe(seed.text);
    control("Remove File0").onClick();
    expect(warning()).toBeUndefined();
    send();
    expect(state.send.mock.calls[1][1]).toEqual([context.sectionReference]);
  });

  it("keeps local text and PDF limits actionable without exposing an arbitrary upload error", async () => {
    const hint = "Shorten text references to 16,000 characters each and 40,000 total before sending.";
    write("Use these notes");
    for (const error of [Error(hint), Object.assign(Error("private PDF detail"), {
      name: "PdfReferenceError", code: "text-limit",
    })]) {
      state.attachFiles.mockRejectedValueOnce(error);
      drop(1, true);
      await Promise.resolve();
      expect(warning()).toContain(hint);
      expect(byTag("textarea").value).toBe("Use these notes");
    }
    state.attachFiles.mockRejectedValueOnce(Error("private service detail"));
    drop(1, true);
    await Promise.resolve();
    expect(warning()).toContain("Reel is unavailable right now. Please try again.");
    drop(0);
    expect(warning()).toBeUndefined();
  });

  it("leaves an invalid link editable and accepts a corrected 2,000-character URL once", () => {
    const link = () => elements().find(row => row.attrs.id === "reel-reference-url")!.attrs;
    const prefix = "https://example.test/";
    const url = prefix + "x".repeat(2000 - prefix.length);
    write("Use this reference");
    for (const value of ["http://example.test/", "https://name:pw@example.test/", url + "y"]) {
      link().onChange({ target: { value } });
      clickText("Attach link");
      expect(link().value).toBe(value);
      expect(warning()).toContain("Enter a complete public https:// reference link.");
    }
    link().onChange({ target: { value: url } });
    clickText("Attach link");
    expect(warning()).toBeUndefined();
    send();
    expect(state.send.mock.calls[0][1]).toEqual([{ url }]);
  });
});


describe("displayed planning quote", () => {
  function prepare() {
    state.pricing = true;
    props.selectedClipIds = ["X"];
    props.project.clips[0].assetId = "source";
    props.project.transcript = [];
    props.project.editorChat = normalizeEditorChatState({ maxCredits: 2, messages: [] });
  }
  const status = () => elements().filter(row => row.attrs.role === "status")
    .map(row => [row.attrs.children].flat().filter(t => typeof t !== "object").join("")).join(" ");
  it("quotes the exact local action and blocks a conflicting target", () => {
    prepare();
    props.project.clips[0].assetId="a0";
    const saved=state.assets[0];
    state.assets[0]=Object.assign({...saved},{kind:"video",status:"ready"});
    try {
      write("Set the selected clip volume to 50%");
      expect(status()).toContain("Gain · 50% · 0 credits");
      expect(control("Send to Reel").disabled).toBeFalsy();
      props.selectedClipIds=["X","Y"];
      expect(control("Send to Reel").disabled).toBe(true);
      expect(status()).not.toContain("credits");
      props.selectedClipIds=["X"];
      send();
      expect(state.send.mock.calls.at(-1)?.[5]).toBe(0);
    } finally {state.assets[0]=saved;}
  });
  it("switches between 2, 5 and local 0 before sending a changed command or scope", () => {
    prepare();
    write("Lower only the selected audio");
    expect(status()).toContain("Small AI revision · 2 credits");
    expect(control("Send to Reel").disabled).toBeFalsy();
    props.selectedClipIds = ["X", "Y"];
    expect(status()).toContain("Edit plan · 5 credits");
    expect(control("Send to Reel").disabled).toBe(true);
    send();
    expect(state.send).not.toHaveBeenCalled();
    props.selectedClipIds = ["X"];
    write("Mute only the selected sound");
    expect(status()).toContain("Mute audio · 0 credits");
    send();
    expect(state.send.mock.calls.at(-1)?.[5]).toBe(0);
  });
  it("passes the exact displayed narrow price and never silently increases a two-credit cap", () => {
    prepare();
    write("Lower only the selected audio");
    send();
    expect(state.send.mock.calls.at(-1)?.[5]).toBe(2);
    state.pricing = false;
    write("Lower only the selected audio");
    expect(status()).toContain("Edit plan · 5 credits");
    expect(control("Send to Reel").disabled).toBe(true);
  });
});
