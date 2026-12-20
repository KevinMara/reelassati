import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";
import { describe, expect, it, vi } from "vitest";
import type { Asset, WorkspaceDocument } from "@contracts/workspace";
import * as shorts from "@contracts/short-clips";
import * as clipping from "@/lib/clipping-project";
import * as identity from "@/lib/short-project-id";
import * as shortCanvas from "@/lib/short-canvas";
import * as canvasSampling from "@/lib/short-canvas-sampling";
import * as subtitles from "@/lib/subtitle-files";
import * as shortRelease from "@/lib/short-speech-release";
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

function dialog(start = initial()) {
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
  const jsx = (type: string, props: Node["props"]) => ({type, props});
  const modules: Record<string, unknown> = {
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
    "@/lib/i18n/ui": { useUiText: () => (s: string) => s },
  };
  const module = { exports: {} as { ClipReview: (value: object) => Node } };
  init(module, (name: string) => modules[name] ?? {});
  function render() {
    i = 0;
    return elements(module.exports.ClipReview({ asset, preset: "interview", onOpenShort: opened }));
  }
  const buttons = (title: string) => render().filter(n => n.type === "button" && text(n).startsWith(title));
  const rows = () => render().filter(n => n.type === "fieldset");
  const ranges = () => rows().map(row => elements(row)
    .filter(n => n.props.type === "number").map(n => Number(n.props.value)));
  const idle = async () => vi.waitFor(() => {
    expect(buttons("Import subtitle file")[0].props.disabled).toBe(false);
  }, { interval: 5, timeout: 2000 });
  return {
    state, writes, read, opened, buttons, ranges,
    choices: () => rows().map(row => elements(row).find(n => n.props.type === "checkbox")!.props.checked),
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
