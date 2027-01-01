import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import type { Asset, WorkspaceDocument } from "@contracts/workspace";
import * as shorts from "@contracts/short-clips";
import * as direction from "@contracts/editorial-direction";
import * as clipping from "@/lib/clipping-project";
import * as identity from "@/lib/short-project-id";
import * as shortCanvas from "@/lib/short-canvas";
import * as canvasSampling from "@/lib/short-canvas-sampling";
import * as subtitles from "@/lib/subtitle-files";
import * as shortRelease from "@/lib/short-speech-release";
import * as shortOpening from "@/lib/short-speech-opening";
import * as shortEnding from "@/lib/short-speech-ending";
import { shortSpeechWarning } from "@/lib/speech-cut-safety";
import { buildRenderPlan } from "@/lib/render-plan";

// Exercise the private review component's real input and save handlers in
// Node. Only hook storage, JSX descriptors, workspace and network are fakes.
// Browser focus, playback, signing and upload behavior are outside this test.
const source = readFileSync(new URL("./ClippingDialog.tsx", import.meta.url), "utf8");
const init = compileFunction(transformSync(source + "\nexport {ClipReview};", {
  loader: "tsx", jsx: "automatic", format: "cjs", target: "es2022",
}).code, ["module", "require"]);
type Node = {
  type: string;
  props: {
    children?: unknown;
    role?: string;
    dir?: string;
    type?: string;
    disabled?: boolean;
    checked?: boolean;
    value?: string;
    onClick?: () => void;
    onChange?: (e: { target: { checked?: boolean; files?: File[]; value?: string } }) => void;
  };
};
const children = (n: Node) => [n.props.children].flat(3);
function elements(n: Node): Node[] {
  return [n, ...children(n).flatMap(c => c && typeof c === "object" ? elements(c as Node) : [])];
}
const text = (n: Node) => children(n).filter(c => typeof c === "string").join("");
const asset = { id: "original", name: "Original.mp4", status: "ready", kind: "video",
  contentType: "video/mp4", duration: 1920, width: 640, height: 360 } as Asset;
const email = "test@example.invalid";
const initial = () => ({
  projects: [], assets: [asset], profile: { email },
} as unknown as WorkspaceDocument);

function dialog(start = initial(), preview?: {
  player: EventTarget; read: typeof shortOpening.readShortOpening;
  ending?: typeof shortEnding.readShortEnding;
}) {
  const state = {
    local: start, remote: structuredClone(start), beforeWrite: () => {}, beforeRead: () => {},
    fail: false,
  };
  const writes = vi.fn(async (fn: (workspace: WorkspaceDocument) => WorkspaceDocument) => {
    state.beforeWrite();
    state.local = fn(state.local);
    if (state.fail) throw new Error("Save failed");
    state.remote = structuredClone(state.local);
    return state.remote;
  });
  const read = vi.fn(async () => {
    state.beforeRead();
    return { workspace: structuredClone(state.remote) };
  });
  const opened = vi.fn();
  const slots: unknown[] = [];
  let i = 0;
  const slot = (initial?: unknown) => {
    const index = i++;
    if (slots.length <= index) slots.push(initial);
    return [slots[index], (next: unknown) => {
      slots[index] = typeof next === "function" ? next(slots[index]) : next;
    }];
  };
  const jsx = (type: string, props: Node["props"] & { ref?: { current: unknown } }) => {
    if (type === "video" && preview && props.ref) props.ref.current = preview.player;
    return { type, props };
  };
  const modules: Record<string, unknown> = {
    "@contracts/editorial-direction":direction,
    react: {
      useState: slot, useRef: (current: unknown) => slot({ current })[0],
      useMemo: (f: () => unknown) => f(), useEffect: () => {},
      useEffectEvent: (f: unknown) => f,
    },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "fragment" },
    "@contracts/short-clips": shorts, "@contracts/local-speech-model": { LOCAL_SPEECH_MODEL: { maxSeconds: 1000 } },
    "@/lib/short-project-id": identity, "@/lib/clipping-project": clipping,
    "@/lib/short-canvas": shortCanvas, "@/lib/short-canvas-sampling": canvasSampling,
    "@/lib/subtitle-files": subtitles, "@/lib/speech-cut-safety": { shortSpeechWarning },
    "@/lib/short-speech-release": shortRelease,
    "@/lib/short-speech-opening": preview
      ? { ...shortOpening, readShortOpening: preview.read } : shortOpening,
    "@/lib/short-speech-ending": preview?.ending
      ? { ...shortEnding, readShortEnding: preview.ending } : shortEnding,
    "@/providers/workspace": { useWorkspace: () => ({
      workspace: state.local, capabilities: {}, updateWorkspace: writes,
      getWorkspaceSnapshot: () => state.local,
    }) },
    "@/lib/platform-api": {
      platformApi: { workspace: read },
      captureUploadRequestScope: async () => ({ ownerEmail: email, brandId: "test" }),
      verifyUploadRequestScope: async () => {},
    },
    "@/lib/workspace-scope": { selectedBrand: () => "test" },
    "@/lib/i18n/ui": { getUiLocale: () => "en", useUiText: () => (s: string) => s },
  };
  const module = { exports: {} as { ClipReview: (value: object) => Node } };
  init(module, (name: string) => modules[name] ?? {});
  function render() {
    i = 0;
    return elements(module.exports.ClipReview({
      asset: preview ? start.assets[0] : asset, preset: "interview", onOpenShort: opened,
    }));
  }
  const buttons = (title: string) => render().filter(n => n.type === "button" && text(n).startsWith(title));
  const rows = () => render().filter(n => n.type === "fieldset");
  const ranges = () => rows().map(row => elements(row)
    .filter(n => n.props.type === "number").map(n => Number(n.props.value)));
  const idle = async () => vi.waitFor(() => {
    expect(buttons("Import subtitle file")[0].props.disabled).toBe(false);
  }, { interval: 5, timeout: 2000 });
  return {
    state, writes, read, opened, buttons, ranges, rows,
    choices: () => rows().map(row => elements(row).find(n => n.props.type === "checkbox")!.props.checked),
    statuses: () => render().filter(n => n.props.role === "status").map(text),
    notes: () => render().filter(n => n.props.role === "note").map(text),
    errors: () => render().filter(n => n.props.role === "alert").map(text),
    async load(srt: string) {
      const field = render().find(n => n.props.type === "file")!;
      field.props.onChange!({ target: { files: [new File([srt], "clip.srt")] } });
      await idle();
    },
    async save(start = 487) {
      const choices = ranges();
      expect(choices.some(r => r[0] === start)).toBe(true);
      rows().forEach((row, index) => {
        const input = elements(row).find(n => n.props.type === "checkbox")!;
        input.props.onChange!({ target: { checked: choices[index][0] === start } });
      });
      const button = buttons("Create shorts")[0];
      expect(button.props.disabled).toBe(false);
      button.props.onClick!();
      await idle();
    },
  };
}

const question = `1
00:08:07,000 --> 00:08:10,584
Which setting should I check?`;
const answer = `2
00:08:12,000 --> 00:08:18,738
Open the panel. Keep all four corners visible.`;
const later = `3
00:30:53,000 --> 00:30:57,249
Which part should I play again?

4
00:30:58,000 --> 00:31:04,084
Play the complete ending and check the last word.`;
const original = [question, answer, later].join("\n\n");

it("offers an observed reply without timed words for explicit selection and keeps the preview editable", async () => {
  const workspace = initial();
  const observations = [{ start: 5, end: 9, visualEvidence: "The guest smiles.", audioEvidence: "A spoken reply." }];
  const review = { assetId: asset.id, reviewedAt: "2026-01-01", audio: "present", observations };
  workspace.projects = [{ id: "original-project", sourceReviews: [review] }] as never;
  const ui = dialog(structuredClone(workspace));
  expect(ui.choices()).toEqual([false]);
  expect(ui.buttons("Create shorts")[0].props.disabled).toBe(true);
  expect(ui.notes()).toContain("Preview this passage to check that it makes sense on its own.");
  elements(ui.rows()[0]).filter(n => n.props.type === "number")[1].props.onChange!({ target: { value: "10.1" } });
  expect(ui.choices()).toEqual([false]);
  await ui.save(5);
  expect(ui.errors()).toEqual([]);
  expect(ui.state.local.projects[0].clips[0]).toMatchObject({ inPoint: 5, outPoint: 10.1 });
  review.audio = "absent";
  expect(dialog(workspace).choices()).toEqual([true]);
  workspace.projects = [];
  workspace.analyzerReports = [{ assetId: asset.id, result: { insights: observations } }] as never;
  expect(dialog(workspace).choices()).toEqual([false]);
});

it("extends only a verified recording's final response and saves the chosen clock without stretching speech", async () => {
  const spoken = "1\n00:31:40,000 --> 00:31:58,500\nThat was the last time we met.";
  const observation = {
    start: 1918.9, end: 1919.95, visualEvidence: "The speaker laughs.",
    audioEvidence: "Brief laughter.", confidence: .93,
  };
  const reviewed = (sourceDuration: number | null, confidence = .93, report = false) => {
    const workspace = initial();
    const observations = [{ ...observation, confidence }];
    const review = { assetId: asset.id, reviewedAt: "2026-01-01", audio: "present", observations,
      visualProtection: { sourceDuration } };
    if (report) workspace.analyzerReports = [{ assetId: asset.id, duration: sourceDuration,
      result: { insights: observations } }] as never;
    else workspace.projects = [{ id: "original-project", sourceReviews: [review] }] as never;
    return dialog(workspace);
  };
  for (const ui of [reviewed(1920), reviewed(1920, .93, true)]) {
    await ui.load(spoken);
    expect(ui.ranges()).toEqual([[1900, 1919.95]]);
    expect(ui.choices()).toEqual([true]);
  }
  for (const ui of [reviewed(null), reviewed(1919), reviewed(1920, .5), reviewed(1919, .93, true)]) {
    await ui.load(spoken);
    expect(ui.ranges()).toEqual([[1900, 1918.5], [1918.9, 1919.95]]);
    expect(ui.choices()).toEqual([true, false]);
    expect(ui.notes()).toContain("Preview this passage to check that it makes sense on its own.");
    await ui.save(1918.9);
    expect(ui.errors()).toEqual([]);
    expect(ui.state.remote.projects[0].clips[0]).toMatchObject({ inPoint: 1918.9, outPoint: 1919.95 });
  }
  const ui = reviewed(1920);
  await ui.load(spoken);
  const end = elements(ui.rows()[0]).filter(n => n.props.type === "number")[1];
  end.props.onChange!({ target: { value: "1919.6" } });
  await ui.save(1900);
  expect(ui.errors()).toEqual([]);
  expect(ui.state.remote.projects[0].clips[0]).toMatchObject({ inPoint: 1900, outPoint: 1919.6 });
  expect(ui.state.remote.projects[0].transcript.at(-1)?.end).toBe(18.5);
});

describe("previewing the source before the first subtitle", () => {
  const opening = "1\n00:00:00,550 --> 00:00:03,000\nMy sister was there.";
  const setup = async (read: typeof shortOpening.readShortOpening,
    ending?: typeof shortEnding.readShortEnding, track = opening) => {
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("VideoFrame", class {});
    vi.stubGlobal("OfflineAudioContext", class {});
    const workspace = initial();
    workspace.assets = [{ ...asset, duration: 10, size: 12000, url: "blob:local", createdAt: "first" }];
    const panel = {
      clientHeight: 670, clientTop: 1, scrollTop: 123, getBoundingClientRect: () => ({ top: 24 }),
    };
    const player = Object.assign(new EventTarget(), {
      currentTime: 9, paused: true, pause: vi.fn(), play: vi.fn(async () => {}), focus: vi.fn(),
      closest: () => panel, getAttribute: () => null,
      getBoundingClientRect: () => ({ top: 80 - panel.scrollTop, bottom: 256 - panel.scrollTop, height: 176 }),
    });
    const ui = dialog(workspace, { player, read, ending });
    await ui.load(track);
    const option = () => elements(ui.rows()[0]).filter(n => n.props.type === "checkbox")[1];
    return { ui, option, panel, player };
  };
  const imported = "1\n00:00:00,550 --> 00:00:08,500\nMy sister was there.";
  it.each([true, false])("keeps explicit choices at either edge independently, ending first %s", async first => {
    try {
      const read = vi.fn(async () => true);
      const ending = vi.fn(async () => true);
      const { ui, player } = await setup(read, ending, imported);
      const check = (finish: boolean) => {
        const label = elements(ui.rows()[0]).find(n => n.type === "label" &&
          text(n).includes(finish ? "Include the extra time" : "Include the original opening"));
        return label && elements(label).find(n => n.props.type === "checkbox");
      };
      expect(check(true)).toBeUndefined();
      expect(ending).not.toHaveBeenCalled();
      for (const finish of [first, !first]) {
        const before = ui.ranges();
        ui.buttons(finish ? "Preview past the cut" : "Preview from the start")[0].props.onClick!();
        await vi.waitFor(() => expect(check(finish)?.props.checked).toBe(false), { interval: 5 });
        expect(player.currentTime).toBeCloseTo(finish ? 6.9 : 0);
        expect(ui.ranges()).toEqual(before);
        check(finish)!.props.onChange!({ target: { checked: true } });
        expect(check(finish)?.props.checked).toBe(true);
      }
      expect(ui.ranges()).toEqual([[0, 10]]);
      check(true)!.props.onChange!({ target: { checked: false } });
      expect(ui.ranges()).toEqual([[0, 8.5]]);
      expect(check(false)?.props.checked).toBe(true);
      check(true)!.props.onChange!({ target: { checked: true } });
      check(false)!.props.onChange!({ target: { checked: false } });
      expect(check(true)?.props.checked).toBe(true);
      expect(ui.ranges()).toEqual([[.55, 10]]);
      check(false)!.props.onChange!({ target: { checked: true } });
      expect(ending).toHaveBeenCalledTimes(1);
      await ui.save(0);
      expect(ui.errors()).toEqual([]);
      expect(ui.state.remote.projects[0].clips[0]).toMatchObject({ inPoint: 0, outPoint: 10 });
      expect(ui.state.remote.projects[0].transcript[0]).toMatchObject({ start: .55, end: 8.5 });
    } finally { vi.unstubAllGlobals(); }
  });
  it("ignores an earlier audition when the user types a clock or replaces the subtitle track", async () => {
    try {
      let finish!: (value: boolean) => void;
      const read = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
      const { ui, option } = await setup(async () => false, read, imported);
      ui.buttons("Preview past the cut")[0].props.onClick!();
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1), { interval: 5 });
      elements(ui.rows()[0]).filter(n => n.props.type === "number")[1].props.onChange!({ target: { value: "9" } });
      finish(true);
      await Promise.resolve();
      expect(option()).toBeUndefined();
      expect(ui.buttons("Preview past the cut")).toHaveLength(0);
      expect(ui.ranges()).toEqual([[.55, 9]]);
      await ui.load(imported);
      ui.buttons("Preview past the cut")[0].props.onClick!();
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2), { interval: 5 });
      await ui.load(imported.replace("sister", "mother"));
      finish(true);
      await Promise.resolve();
      expect(option()).toBeUndefined();
      expect(ui.ranges()).toEqual([[.55, 8.5]]);
    } finally { vi.unstubAllGlobals(); }
  });
  it("leaves a failed ending decode available for listening without suggesting a different cut", async () => {
    try {
      const read = vi.fn(async () => { throw new Error("unsupported"); });
      const { ui, option, player } = await setup(async () => false, read, imported);
      ui.buttons("Preview past the cut")[0].props.onClick!();
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1), { interval: 5 });
      expect(player.play).toHaveBeenCalledOnce();
      expect(option()).toBeUndefined();
      await ui.save(.55);
      expect(ui.state.remote.projects[0].clips[0]).toMatchObject({ inPoint: .55, outPoint: 8.5 });
    } finally { vi.unstubAllGlobals(); }
  });
  it.each(["ready", "muted", "scrub", "manual", "failed"])(
    "copies a quiet preview endpoint only by choice after playback (%s)", async mode => {
      try {
        const read = vi.fn(async () => {
          if (mode === "failed") throw new Error("unsupported");
          return false;
        });
        const { ui, option, player } = await setup(async () => false, read,
          imported.replace("08,500", "08,537"));
        const preview = ui.buttons("Preview past the cut")[0];
        preview.props.onClick!();
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce(), { interval: 5 });
        expect(option()).toBeUndefined();
        if (mode === "manual") {
          const field = elements(ui.rows()[0]).filter(n => n.props.type === "number")[1];
          field.props.onChange!({ target: { value: "8.77" } });
        }
        if (mode === "scrub") {
          player.currentTime = 9.5;
          player.dispatchEvent(new Event("seeking"));
        }
        Object.assign(player, {
          paused: false, muted: mode === "muted", volume: 1, readyState: 4,
          playbackRate: 1, currentTime: 9.99,
        });
        player.dispatchEvent(new Event("timeupdate"));
        expect(ui.ranges()).toEqual([[.55, mode === "manual" ? 8.77 : 8.537]]);
        if (mode !== "ready") {
          expect(option()).toBeUndefined();
          return;
        }
        expect(elements(preview).map(text).join("")).toContain("6.937–10 s");
        expect(option().props.checked).toBe(false);
        for (const checked of [true, false, true]) {
          option().props.onChange!({ target: { checked } });
          expect(ui.ranges()).toEqual([[.55, checked ? 10 : 8.537]]);
        }
        await ui.save(.55);
        expect(ui.state.remote.projects[0].clips[0].outPoint).toBe(10);
        expect(ui.state.remote.projects[0].transcript[0].end).toBeCloseTo(7.987);
      } finally { vi.unstubAllGlobals(); }
    }
  );

  it("uses the requested opening only after playing the source and explicit choice", async () => {
    try {
      const read = vi.fn(async () => true);
      const { ui, player, panel, option } = await setup(read);
      expect(read).not.toHaveBeenCalled();
      expect(option()).toBeUndefined();
      ui.buttons("Preview from the start")[0].props.onClick!();
      await vi.waitFor(() => expect(option()?.props.checked).toBe(false), { interval: 5 });
      expect(player.currentTime).toBe(0);
      expect(player.getBoundingClientRect().top).toBe(33);
      expect(player.focus).not.toHaveBeenCalled();
      expect(ui.ranges()).toEqual([[.55, 3]]);
      panel.scrollTop = 90;
      player.dispatchEvent(new Event("timeupdate"));
      expect(panel.scrollTop).toBe(90);
      option().props.onChange!({ target: { checked: true } });
      expect(ui.ranges()).toEqual([[0, 3]]);
      option().props.onChange!({ target: { checked: false } });
      expect(ui.ranges()).toEqual([[.55, 3]]);
      ui.buttons("Preview from the start")[0].props.onClick!();
      expect(read).toHaveBeenCalledTimes(1);
      option().props.onChange!({ target: { checked: true } });
      await ui.save(0);
      expect(ui.errors()).toEqual([]);
      expect(ui.state.remote.projects[0].clips[0]).toMatchObject({ inPoint: 0, outPoint: 3 });
      expect(ui.state.remote.projects[0].transcript[0]).toMatchObject({ start: .55, end: 3 });
    } finally { vi.unstubAllGlobals(); }
  });
  it("keeps a visible player still and ignores a late result after manual editing", async () => {
    try {
      let finish!: (value: boolean) => void;
      const read = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
      const { ui, option, panel, player } = await setup(read);
      panel.scrollTop = 0;
      ui.buttons("Preview from the start")[0].props.onClick!();
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1), { interval: 5 });
      expect(panel.scrollTop).toBe(0);
      elements(ui.rows()[0]).find(n => n.props.type === "number")!.props.onChange!({ target: { value: "0.33" } });
      finish(true);
      await Promise.resolve();
      expect(option()).toBeUndefined();
      expect(ui.buttons("Preview from the start")).toHaveLength(0);
      expect(ui.ranges()).toEqual([[.33, 3]]);
      panel.scrollTop = 123;
      ui.buttons("Preview")[0].props.onClick!();
      expect(player.getBoundingClientRect().top).toBe(33);
      expect(player.currentTime).toBe(.33);
      expect(player.focus).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});

it("keeps context-dependent passages available for explicit selection", async () => {
  const ui = dialog();
  await ui.load("1\n00:00:01,000 --> 00:00:22,000\nWe made it home.\n\n2\n00:00:26,000 --> 00:00:29,000\nMerci, and thank you.");
  expect(ui.choices()).toEqual([true, false]);
  expect(ui.notes()).toContain("Preview this passage to check that it makes sense on its own.");
  await ui.save(26);
  expect(ui.errors()).toEqual([]);
  expect(ui.state.local.projects[0].clips[0]).toMatchObject({ inPoint: 26, outPoint: 29 });
});

it("asks to check unreviewed multilingual recognition without overriding an import or preventing manual selection", async () => {
  const workspace = initial();
  const provenance = {
    operation: "transcription", origin: "ai-assisted", provider: "Local browser",
    model: "onnx-community/whisper-base_timestamped", recordId: "test-local",
    marking: {status: "verified"}, humanReview: {status: "not-reviewed"},
  };
  workspace.projects = [{ id: "original-project", sourceSpeech: [{
    assetId: asset.id, localRecognition: { language: "mul", revision: "speech-passages-v1" },
    segments: [{id: "one", start: 487, end: 493, text: "First in French, puis en anglais."}],
    provenance,
  }] }] as never;
  const ui = dialog(structuredClone(workspace));
  expect(ui.choices()).toEqual([true]);
  expect(ui.notes()).toContain("Check names and language changes against the recording, then select the cuts to save.");
  expect(ui.buttons("Create shorts")[0].props.disabled).toBe(false);
  await ui.save();
  expect(ui.errors()).toEqual([]);
  expect(ui.state.local.projects).toHaveLength(2);
  const imported = dialog(structuredClone(workspace));
  await imported.load(original);
  expect(imported.choices()).toEqual([true, true]);
  expect(imported.notes()).toEqual([]);
  provenance.humanReview.status = "approved";
  const approved = dialog(workspace);
  expect(approved.choices()).toEqual([true]);
  expect(approved.notes()).toEqual([]);
});
const correction = question + `

2
00:08:12,000 --> 00:08:14,163
Open the panel.

3
00:08:15,050 --> 00:08:18,738
Keep all four corners visible.`;

async function existing() {
  const ui = dialog();
  await ui.load(original);
  await ui.save();
  expect(ui.errors()).toEqual([]);
  expect(ui.state.local.projects).toHaveLength(1);
  return ui;
}

describe("Create shorts with a same-range imported correction", () => {
  it("listens to a changed opinion in the source and warns only while the edit splits it", async () => {
    const ui = dialog();
    await ui.load(question + "\n\n" + answer.replace("Open the panel. Keep all four corners visible.", "I used to say leave it open.") +
      "\n\n3\n00:08:19,000 --> 00:08:23,000\nBut now I say close it.");
    const warning = "This cut leaves out part of the comparison between then and now.";
    const listen = () => ui.buttons("Listen to both statements");
    const trim = (i: number, value: string) => elements(ui.rows()[0]).filter(n => n.props.type === "number")[i]
      .props.onChange!({ target: { value } });
    expect(ui.notes()).not.toContain(warning);
    expect(listen()).toHaveLength(0);
    ui.buttons("Transcript")[0].props.onClick!();
    const times = elements(listen()[0]).filter(n => n.props.dir === "ltr").map(text);
    expect(times.join(" ")).toContain("8:12.00");
    expect(times.join(" ")).toContain("8:23.00");
    ui.buttons("Transcript")[0].props.onClick!();
    trim(1, "498.738");
    expect(ui.notes()).toContain(warning);
    expect(listen()).toHaveLength(1);
    expect(ui.choices()[0]).toBe(true);
    expect(ui.ranges()[0]).toEqual([487, 498.738]);
    trim(1, "503");
    trim(0, "492");
    expect(ui.notes()).not.toContain(warning);
    trim(0, "499");
    expect(ui.notes()).toContain(warning);
    trim(0, "");
    expect(ui.notes()).not.toContain(warning);
    expect(listen()).toHaveLength(0);
    expect(ui.writes).not.toHaveBeenCalled();
  });
  it("carries a rounded cue clock into the next minute without moving the audio", async () => {
    const ui = dialog();
    await ui.load(original.replace("08:07,000", "07:59,999"));
    ui.buttons("Transcript")[0].props.onClick!();
    const row = elements(ui.rows()[0]);
    expect(row.filter(n => n.props.dir === "ltr").map(text)).toContain("8:00.00");
    expect(row.filter(n => n.type === "legend").map(text).join(" ")).not.toContain("7:60.");
    expect(ui.ranges()[0][0]).toBeCloseTo(479.999, 4);
  });
  it("keeps a whole code point on older browsers without Intl.Segmenter", async () => {
    const ui = dialog();
    const segmenter = Intl.Segmenter;
    try {
      Object.defineProperty(Intl, "Segmenter", { value: undefined, configurable: true });
      await ui.load(original.replace("Which setting should I check?", "語".repeat(99) + "📸拍攝"));
      const title = elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
      expect(title.props.value).toBe("語".repeat(99));
    } finally {
      Object.defineProperty(Intl, "Segmenter", { value: segmenter, configurable: true });
    }
  });
  it("uses the last complete thought even when the introduction is short", async () => {
    const ui = dialog();
    const introduction = "My name is Sandra. I came from Guyana in 1995.";
    const rest = "And when I was little, I always wanted to come to America.";
    await ui.load(original.replace("Which setting should I check?", introduction+" "+rest));
    const title = elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
    expect(title.props.value).toBe(introduction);
  });
  it("shows truncation instead of implying a clipped quote is a complete sentence", async () => {
    const ui = dialog();
    await ui.load(original.replace("Which setting should I check?", "Eventually, Aitchison was able to hear the clearance from ATC to make an emergency landing at Southampton Airport in Hampshire."));
    const title = elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
    expect(title.props.value).toMatch(/landing…$/u);
    expect(String(title.props.value).length).toBeLessThanOrEqual(100);
  });
  it("ends a generated long title at a complete question without rewriting the transcript", async () => {
    const ui = dialog();
    const lead = "मैं पहले भी कहती थी मत जाइए। आप भी बोलती थी कि वहाँ मत जाइए?";
    await ui.load(original.replace("Which setting should I check?", lead));
    const title = elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
    expect(title.props.value).toBe(lead + " Open the panel.");
  });
  it("uses a single line for the title without joining words or flattening the captions", async () => {
    const ui = dialog();
    const multi = original.replace("Which setting", "Which\nsetting").replace("the panel", "the\npanel");
    await ui.load(multi);
    const title = () => elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
    expect(title().props.value).toBe("Which setting should I check? Open the panel. Keep all four corners visible.");
    await ui.save();
    const saved = ui.state.remote.projects[0];
    expect(saved.title).toBe(title().props.value);
    expect(saved.captionAppearance).toMatchObject({
      position: "top", fontId: "roboto-bold", size: 4.8, margin: 25,
    });
    expect(saved.transcript.map(c => c.text)).toEqual([
      "Which\nsetting should I check?", "Open the\npanel. Keep all four corners visible.",
    ]);
  });
  it("reveals every selected cue after the excerpt, respects a new stop and resets on reimport", async () => {
    const ui = dialog();
    const long = Array(25).fill("Listen first.").join(" ");
    const srt = question + "\n\n" + answer.replace("Open the panel.", long) +
      "\n\n3\n00:08:19,000 --> 00:08:20,000\nNow check the result.";
    await ui.load(srt);
    const transcript = () => elements(ui.rows()[0]).filter(n => n.type === "bdi").map(text);
    expect(transcript()).toEqual([]);
    ui.buttons("Transcript")[0].props.onClick!();
    expect(transcript()).toEqual(["Which setting should I check?", long + " Keep all four corners visible.", "Now check the result."]);
    const end = elements(ui.rows()[0]).filter(n => n.props.type === "number")[1];
    end.props.onChange!({ target: { checked: false, value: "498.9" } });
    expect(transcript()).toEqual(["Which setting should I check?", long + " Keep all four corners visible."]);
    await ui.load(original);
    expect(transcript()).toEqual([]);
    expect(ui.writes).not.toHaveBeenCalled();
  });
  it("keeps a playable range available when a selected title is missing", async () => {
    const ui = dialog();
    await ui.load(original);
    const title = () => elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
    const checkbox = () => elements(ui.rows()[0]).find(n => n.props.type === "checkbox")!;
    expect(checkbox().props.checked).toBe(true);
    title().props.onChange!({ target: { value: "  " } });
    expect(title().props).toMatchObject({ required: true, "aria-invalid": true });
    expect(checkbox().props).toMatchObject({ "aria-label": "Original.mp4 · 1" });
    expect(ui.statuses()).toContain("Enter a title.");
    expect(ui.statuses()).not.toContain("Choose times within the source video.");
    expect(ui.buttons("Preview")[0].props.disabled).toBe(false);
    expect(ui.buttons("Create shorts")[0].props.disabled).toBe(true);
    checkbox().props.onChange!({ target: { checked: false } });
    expect(title().props).toMatchObject({ required: false, "aria-invalid": false });
    expect(ui.statuses()).not.toContain("Enter a title.");
    checkbox().props.onChange!({ target: { checked: true } });
    title().props.onChange!({ target: { value: "First answer" } });
    expect(checkbox().props).toMatchObject({ "aria-label": "First answer" });
    expect(ui.buttons("Create shorts")[0].props.disabled).toBe(false);
    elements(ui.rows()[0]).find(n => n.props.type === "number")!.props.onChange!({ target: { value: "" } });
    expect(ui.statuses()).toContain("Choose times within the source video.");
    expect(ui.buttons("Preview")[0].props.disabled).toBe(true);
    expect(ui.buttons("Create shorts")[0].props.disabled).toBe(true);
  });

  it("drops the old question after a trim, respects a typed title and hides invalid playback", async () => {
    const ui = dialog();
    await ui.load(original);
    const title = () => elements(ui.rows()[0]).find(n => n.type === "input" && !n.props.type)!;
    const edge = (v: string) => elements(ui.rows()[0]).filter(n => n.props.type === "number")[0]
      .props.onChange!({ target: { checked: false, value: v } });
    ui.buttons("Transcript")[0].props.onClick!();
    edge("492");
    expect(title().props.value).toBe("Open the panel. Keep all four corners visible.");
    title().props.onChange!({ target: { checked: false, value: "Only the answer" } });
    edge("499");
    expect(ui.buttons("Transcript")[0].props).toMatchObject({ disabled: true, "aria-expanded": false });
    edge("491");
    expect(title().props.value).toBe("Only the answer");
    expect(ui.buttons("Transcript")[0].props).toMatchObject({ disabled: false, "aria-expanded": true });
  });
  it("forks only the selected short, renders corrected times and reuses a fresh parse", async () => {
    const ui = await existing();
    const original = structuredClone(ui.state.local.projects[0]);
    expect(original.transcript).toHaveLength(2);
    expect(ui.buttons("Open in editor")).toHaveLength(1);
    await ui.load(correction);
    expect(ui.buttons("Open in editor")).toHaveLength(0);
    await ui.save();
    expect(ui.errors()).toEqual([]);
    const [copy, prior] = ui.state.local.projects;
    expect(prior).toEqual(original);
    expect(copy.id).not.toBe(prior.id);
    expect(copy.sourceSpeech?.[0].range).toEqual({start:487,end:498.738});
    expect(copy.transcript.map(c => c.text)).toEqual([
      "Which setting should I check?", "Open the panel.", "Keep all four corners visible.",
    ]);
    const rendered = buildRenderPlan(copy,[asset],new Set(),{resolution:720,videoOnly:true});
    const last = copy.transcript[2];
    expect(last.start).toBeCloseTo(8.05, 6);
    expect(last.end).toBeCloseTo(11.738, 6);
    // The movie samples on the 30 fps grid. Check the first and last
    // visible frames, independently of how centisecond ASS edges round.
    const line = rendered.ass.split("\n").find(row => row.includes("visible."));
    expect(line).toBeDefined();
    const [start, end] = line!.split(",").slice(1, 3).map(stamp => {
      const [h, m, s] = stamp.split(":").map(Number);
      return h * 3600 + m * 60 + s;
    });
    expect([241, 242, 352, 353].map(n => start <= n / 30 && n / 30 < end))
      .toEqual([false, true, true, false]);
    expect(ui.buttons("Open in editor")).toHaveLength(1);
    ui.buttons("AI auto-edit")[0].props.onClick!();
    expect(ui.opened).toHaveBeenCalledWith(copy, true);
    await ui.load(correction);
    await ui.save();
    expect(ui.writes).toHaveBeenCalledTimes(2);
    expect(ui.read).toHaveBeenCalledOnce();
    expect(ui.state.local.projects).toHaveLength(2);
    ui.buttons("Open in editor")[0].props.onClick!();
    expect(ui.opened).toHaveBeenLastCalledWith(copy, false);
    const reopened = dialog(structuredClone(ui.state.remote));
    expect(reopened.ranges()).toContainEqual([1853,1864.084]);
    await reopened.save(1853);
    expect(reopened.state.local.projects[0].transcript.at(-1)?.text).toContain("last word.");
  });

  it("preserves prior controls on invalid import and retries only a failed write", async () => {
    const ui = await existing();
    await ui.load("bad SRT");
    expect(ui.errors()).toHaveLength(1);
    expect(ui.buttons("Open in editor")).toHaveLength(1);
    ui.state.fail = true;
    await ui.load(correction);
    await ui.save();
    expect(ui.errors()).toContain("Save failed");
    expect(ui.buttons("Open in editor")).toHaveLength(0);
    ui.state.fail = false;
    await ui.save();
    expect(ui.errors()).toEqual([]);
    expect(ui.state.remote.projects).toHaveLength(2);
    expect(ui.state.remote.projects[0].transcript).toHaveLength(3);
    expect(ui.buttons("Open in editor")).toHaveLength(1);
  });

  it.each(["wrong words", "blocked parent"])("refuses a stale server shortcut with %s", async reason => {
    const ui = await existing();
    await ui.load(original);
    ui.state.beforeRead = () => {
      const prior = ui.state.remote.projects[0].sourceSpeech![0];
      if (reason === "wrong words") prior.segments[0].text = "Changed in another tab.";
      else {
        prior.parentSpeechRecordId = "bad";
        ui.state.remote.analyzerReports = [{assetId:asset.id, sourceSpeech:{
          assetId:asset.id, segments:prior.segments,
          provenance:{recordId:"bad", humanReview:{status:"rejected"}},
        }} as never];
      }
    };
    await ui.save();
    expect(ui.read).toHaveBeenCalledOnce();
    expect(ui.errors()).toHaveLength(1);
    expect(ui.buttons("Open in editor")).toHaveLength(0);
    expect(ui.writes).toHaveBeenCalledOnce();
  });

  it.each(["edited", "deleted"])("rechecks a locally %s result after server confirmation", async change => {
    const ui = await existing();
    await ui.load(original);
    ui.state.beforeRead = () => {
      const current = structuredClone(ui.state.local);
      current.projects[0].sourceSpeech![0].segments[0].text = "Changed locally while loading.";
      current.projects[0].transcript[0].text = "Changed locally while loading.";
      if (change === "deleted") current.projects = [];
      ui.state.local = current;
    };
    await ui.save();
    expect(ui.read).toHaveBeenCalledOnce();
    expect(ui.errors()).toHaveLength(1);
    expect(ui.buttons("Open in editor")).toHaveLength(0);
    expect(ui.writes).toHaveBeenCalledOnce();
  });

  it("checks a competing first save at mutation time and leaves the winner unchanged", async () => {
    const winner = (await existing()).state.remote;
    const ui = dialog();
    await ui.load(correction);
    ui.state.beforeWrite = () => { ui.state.local = winner; };
    await ui.save();
    expect(ui.errors()).toHaveLength(1);
    expect(ui.buttons("Open in editor")).toHaveLength(0);
    expect(winner.projects[0].transcript).toHaveLength(2);
  });
});

describe("an editable margin after an ordinary full portrait preview", () => {
  const spoken = "1\n00:00:01,000 --> 00:00:04,000\nThe result.";
  const setup = async () => {
    const pixels = new Uint8ClampedArray(360 * 192 * 4);
    for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
    pixels.fill(255, (101 * 360 + 130) * 4, (101 * 360 + 230) * 4);
    const media = { ...asset, duration: 10, width: 720, height: 1280, size: 4000,
      url: "blob:local", createdAt: "first" };
    const workspace = initial();
    workspace.assets = [media];
    let next: VideoFrameRequestCallback | undefined;
    const player = Object.assign(new EventTarget(), {
      currentTime: 0, paused: false, seeking: false, readyState: 4, playbackRate: 1,
      src: media.url, currentSrc: media.url, getAttribute: () => media.url, duration: 10,
      videoWidth: 720, videoHeight: 1280, closest: () => null,
      play: vi.fn(async () => {}), pause: vi.fn(),
      requestVideoFrameCallback: vi.fn((f: VideoFrameRequestCallback) => { next = f; return 73; }),
      cancelVideoFrameCallback: vi.fn(() => { next = undefined; }),
    });
    const close = vi.fn();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({
      drawImage: () => {}, getImageData: () => ({ data: pixels }),
    }) }) });
    vi.stubGlobal("VideoFrame", class {
      timestamp = Math.round(player.currentTime * 1e6);
      displayWidth = 720;
      displayHeight = 1280;
      close = close;
    });
    const ui = dialog(workspace, { player, read: async () => false });
    await ui.load(spoken);
    expect(ui.ranges()).toEqual([[1, 4]]);
    const option = () => {
      const label = elements(ui.rows()[0]).find(n => n.type === "label" && text(n).includes("Move captions into"));
      return label && elements(label).find(n => n.props.type === "checkbox");
    };
    const tick = (i: number) => {
      const f = next;
      next = undefined;
      player.currentTime = 1 + i / 25;
      f?.(0, { presentedFrames: 100 + i, mediaTime: player.currentTime,
        width: media.width, height: media.height } as VideoFrameCallbackMetadata);
    };
    const preview = async () => {
      ui.buttons("Preview")[0].props.onClick!();
      for (let i = 0; i < 75; i++) tick(i);
      await vi.waitFor(() => expect(option()?.props.checked).toBe(false), { interval: 5 });
    };
    const save = async () => {
      ui.buttons("Create shorts")[0].props.onClick!();
      await vi.waitFor(() => expect(ui.buttons("Import subtitle file")[0].props.disabled).toBe(false),
        { interval: 5 });
    };
    const edge = (value: string) => elements(ui.rows()[0]).filter(n => n.props.type === "number")[1]
      .props.onChange!({ target: { value } });
    return { ui, player, media, close, tick, preview, option, save, edge };
  };

  it("adds only a confirmed margin to the new short and leaves the saved edit alone on reuse", async () => {
    try {
      for (const enabled of [false, true]) {
        const { ui, option, preview, save, close } = await setup();
        expect(option()).toBeUndefined();
        await preview();
        expect(close).toHaveBeenCalledTimes(75);
        option()!.props.onChange!({ target: { checked: true } });
        expect(option()!.props.checked).toBe(true);
        option()!.props.onChange!({ target: { checked: enabled } });
        await save();
        expect(ui.errors()).toEqual([]);
        expect(option()).toBeUndefined();
        const prior = structuredClone(ui.state.remote.projects[0]);
        expect(prior.captionAppearance).toEqual(enabled ? { margin: 9 } : undefined);
        expect(prior.transcript[0]).toMatchObject({ start: 0, end: 3, text: "The result." });
        expect(prior.clips[0]).toMatchObject({ fit: "contain", inPoint: 1, outPoint: 4 });
        await save();
        expect(ui.errors()).toEqual([]);
        expect(ui.state.remote.projects).toEqual([prior]);
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it("invalidates old offers on a manual edit, even when reverted, a new subtitle file or changed source", async () => {
    try {
      const { ui, option, preview, edge } = await setup();
      await preview();
      edge("4.1");
      expect(option()).toBeUndefined();
      edge("4");
      expect(option()).toBeUndefined();
      await preview();
      await ui.load(spoken);
      expect(option()).toBeUndefined();
      await preview();
      ui.state.local = { ...ui.state.local, assets: [{ ...ui.state.local.assets[0], url: "blob:other" }] };
      expect(option()).toBeUndefined();
    } finally { vi.unstubAllGlobals(); }
  });

  it("ignores individual cue playback, interrupted previews and unreadable frames without blocking play", async () => {
    try {
      const { ui, option, player, tick, edge } = await setup();
      ui.buttons("Transcript")[0].props.onClick!();
      const cue = elements(ui.rows()[0]).find(n => n.type === "button" &&
        elements(n).some(e => e.type === "bdi" && text(e) === "The result."));
      cue!.props.onClick!();
      expect(player.play).toHaveBeenCalledTimes(1);
      expect(player.requestVideoFrameCallback).not.toHaveBeenCalled();
      ui.buttons("Preview")[0].props.onClick!();
      for (let i = 0; i < 74; i++) tick(i);
      expect(option()).toBeUndefined();
      edge("4.1");
      expect(player.cancelVideoFrameCallback).toHaveBeenCalledWith(73);
      tick(74);
      expect(option()).toBeUndefined();
      vi.stubGlobal("VideoFrame", class { constructor() { throw new Error("Unreadable"); } });
      ui.buttons("Preview")[0].props.onClick!();
      tick(0);
      expect(player.play).toHaveBeenCalledTimes(3);
      expect(option()).toBeUndefined();
      expect(ui.errors()).toEqual([]);
    } finally { vi.unstubAllGlobals(); }
  });

  it("refuses a confirmed move when the source dimensions change during the write", async () => {
    try {
      const { ui, preview, option, save } = await setup();
      await preview();
      option()!.props.onChange!({ target: { checked: true } });
      ui.state.beforeWrite = () => {
        ui.state.local = { ...ui.state.local, assets: [{ ...ui.state.local.assets[0], width: 1080 }] };
      };
      await save();
      expect(ui.errors()).toContain("Your edit changed. Please try again with the current timeline.");
      expect(ui.state.remote.projects).toEqual([]);
    } finally { vi.unstubAllGlobals(); }
  });
});
