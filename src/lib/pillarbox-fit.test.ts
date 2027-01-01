import { expect, it, vi } from "vitest";
import { normalizeVisual } from "@contracts/clip-visual";
import { normalizeEditorChatState } from "@contracts/editor-chat-state";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import {
  createEmptyWorkspace,
  type Asset,
  type EditOperation,
  type EditProject,
  type TimelineClip,
} from "@contracts/workspace";
import { autoEditDirectionInput } from "./auto-edit-direction";
import { autonomousCreditEstimate } from "./autonomous-credit-estimate";
import {
  executeAutonomousPlan,
  preflightAutonomousPlan,
} from "./autonomous-execution";
import { publishAutonomousSteps } from "./autonomous-live-publish";
import {
  createAutonomousPlanCache,
  type AutonomousPlanResult,
} from "./autonomous-plan-cache";
import { restoreEditorRevision } from "./editor-history";
import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";
import { placeLibraryAsset } from "./library-insertion";
import {
  fitPillarbox,
  measurePillarbox,
  pillarboxRequestCurrent,
  pillarboxScale,
  possiblePillarbox,
} from "./pillarbox-fit";
import { lightSample, measureShotLight } from "./shot-light";

const createdAt = "2026-10-03T00:00:00Z";
const source: Asset = {
  id: "original",
  name: "Footage.webm",
  url: "blob:local",
  kind: "video",
  status: "ready",
  width: 1280,
  height: 720,
  size: 800_000,
  duration: 6,
  createdAt,
  contentType: "video/webm",
};
const grade: EditOperation = {
  id: "change",
  type: "style",
  label: "Contrast",
  reason: "Lift the midtones",
  start: 0,
  end: 6,
  intensity: "light",
  confidence: 0.9,
  targetClipIds: ["clip"],
  status: "proposed",
  parameters: { contrast: 1.04 },
};
const inspect = vi.fn(async () => ({ columns: 384, frames: 180 }));
const signal = new AbortController().signal;
const activity = (id: string, value: string, status = "running") => [
  {
    id: id + "-input",
    role: "user",
    text: "Auto-edit",
    inputDetails: [autoEditDirectionInput(value)],
    createdAt,
  },
  {
    id,
    role: "assistant",
    createdAt,
    text: "Auto-edit",
    status,
    activity: { kind: "auto-edit", steps: [] },
  },
];
function input(
  clip: Partial<TimelineClip> = {},
  messages = activity("build", "")
): EditProject {
  const project: EditProject = {
    id: "project",
    title: "Test",
    createdAt,
    updatedAt: createdAt,
    aspectRatio: "9:16",
    platform: "instagram",
    template: "blank",
    status: "editing",
    duration: 6,
    playhead: 0,
    transcript: [],
    proposedChanges: [],
    clips: [],
    revisions: [],
    qualitySignals: [],
    editorChat: normalizeEditorChatState({ messages }),
  };
  project.clips = [
    { ...placeLibraryAsset(project, source, "clip", 0), ...clip },
  ];
  return project;
}
const measure = (
  project = input(),
  direction = "",
  changes: EditOperation[] = [],
  assets = [source]
) =>
  measurePillarbox(
    project,
    assets,
    direction,
    changes,
    "build",
    signal,
    inspect
  );

function previews(x0 = 80, x1 = 160, flat = false) {
  const width = 240,
    height = 135;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    if (x >= x0 && x < x1)
      data.fill(flat || x % 8 < 4 ? 210 : 100, i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  const image = { data, width, height } as ImageData;
  return Array.from({ length: 12 }, (_, i) => ({
    ...lightSample((i + 0.5) / 2, data),
    image,
  }));
}

it("reuses the existing twelve light samples as a veto, never as geometry", async () => {
  const candidate = vi.fn(),
    panel = previews();
  expect(possiblePillarbox(panel.slice(1), 6)).toBe(false);
  expect(possiblePillarbox([...panel.slice(0, 11), panel[0]], 6)).toBe(false);
  for (const frames of [
    previews(0, 240),
    previews(80, 160, true),
    previews(44, 125),
    [...panel.slice(0, 11), previews(0, 240)[11]],
  ]) {
    const read = vi.fn(async () => frames);
    await measureShotLight(
      input(),
      [source],
      signal,
      read,
      undefined,
      candidate
    );
    expect(read).toHaveBeenCalledTimes(1);
    expect(candidate).not.toHaveBeenCalled();
  }
  const read = vi.fn(async () => panel);
  await measureShotLight(input(), [source], signal, read, undefined, candidate);
  expect(read).toHaveBeenCalledTimes(1);
  expect(candidate).toHaveBeenCalledExactlyOnceWith();
});

it("chooses one bounded scale per measured window and never invents missing evidence", async () => {
  expect(pillarboxScale(1280, 720, 384)).toBe(2.3);
  expect(pillarboxScale(1280, 720, 320)).toBe(1.84);
  expect(pillarboxScale(1280, 720, 500)).toBe(2.9);
  expect(pillarboxScale(1280, 720, 120)).toBeUndefined();
  expect(pillarboxScale(1280, 720, 540)).toBeUndefined();
  for (const direction of [
    "",
    "You decide.",
    "Fai tu!",
    "Per favore, decidi tu",
  ]) {
    expect(await measure(input(), direction)).toMatchObject({
      frames: 180,
      columns: 384,
    });
  }
  for (const probe of [
    async () => undefined,
    async () => {
      throw Error("Decoder unavailable");
    },
    async () => ({ columns: 384, frames: 0 }),
    async () => ({ columns: 128, frames: 180 }),
  ])
    expect(
      await measurePillarbox(input(), [source], "", [], "build", signal, probe)
    ).toBeUndefined();
  const controller = new AbortController();
  await expect(
    measurePillarbox(
      input(),
      [source],
      "",
      [],
      "build",
      controller.signal,
      async () => {
        controller.abort(new Error("Stop"));
        return inspect();
      }
    )
  ).rejects.toThrow("Stop");
});

it("skips even the local source read for chosen framing, Style, references and mixed directions", async () => {
  inspect.mockClear();
  for (const direction of [
    "Keep the black bars",
    "You decide but keep my framing",
    "Fai tu, senza zoom",
    "Mantieni l'inquadratura originale",
    "Just grade it",
    "Use the reference",
  ])
    expect(await measure(input(), direction)).toBeUndefined();
  for (const clip of [
    { fit: "contain" },
    { fit: "cover" },
    { locked: true },
    { hidden: true },
    { speed: 2 },
    { visual: normalizeVisual() },
    { visualStart: 0 },
    { fadeIn: 0.5 },
    { contrast: 1.01 },
    { inPoint: 1, duration: 5 },
    { visual: normalizeVisual({ x: 2 }) },
    { linkId: "sound" },
  ] satisfies Partial<TimelineClip>[])
    expect(await measure(input(clip))).toBeUndefined();
  for (const patch of [
    { duration: 5 },
    { template: "story" },
    { lastCommand: "Keep both side bars" },
    { aspectRatio: "1:1" },
    { aspectRatio: "16:9" },
    { analyzerOptimization: {} },
    { editStyleTemplate: { id: "saved" } },
    { referenceStyleBrief: "Tight closeups" },
    { transcript: [{ id: "cue", start: 1, end: 2, text: "Press here" }] },
    { clips: [...input().clips, { track: "overlay" }] },
    { proposedChanges: [grade] },
    { revisions: [{ clips: input({ fit: "contain" }).clips }] },
    { revisions: [{ clips: [] }, { clips: [] }], revisionIndex: 0 },
  ])
    expect(
      await measure({ ...input(), ...patch } as EditProject)
    ).toBeUndefined();
  for (const assets of [
    [source, source],
    [],
    [{ ...source, size: 32 * 1024 * 1024 }],
    [{ ...source, timelineExport: true as const }],
    [{ ...source, parentAssetId: "prior" }],
    [{ ...source, width: 720, height: 1280 }],
    [{ ...source, contentType: "video/quicktime" }],
  ])
    expect(await measure(input(), "", [], assets)).toBeUndefined();
  expect(inspect).not.toHaveBeenCalled();
});

it("respects cuts, titles, cues, fades and source evidence even after measuring", async () => {
  const fit = (await measure())!;
  const sound = {
    ...grade,
    type: "sound" as const,
    parameters: { assetId: "audio" },
  };
  expect(await measure(input(), "", [sound])).toEqual(fit);
  for (const change of [
    { ...grade, type: "graphic" },
    { ...grade, type: "caption" },
    { ...grade, type: "trim" },
    { ...grade, start: 0.1 },
    { ...grade, parameters: { visual: { scale: 1.1 } } },
    { ...sound, parameters: { ...sound.parameters, syncGraphicLabel: "Next" } },
    { ...sound, parameters: { ...sound.parameters, syncGraphicSourceTime: 0 } },
  ] satisfies EditOperation[])
    expect(await measure(input(), "", [change])).toBeUndefined();
  const review = (x: number) =>
    ({
      ...input(),
      sourceReviews: [
        {
          assetId: source.id,
          visualProtection: {
            regions: [{ rect: { x, y: 0, width: 0.15, height: 1 } }],
          },
        },
      ],
    }) as EditProject;
  for (const p of [
    input({ fit: "contain" }),
    input({ visual: normalizeVisual() }),
    input({ fadeOut: 0.4 }),
    input({ locked: true }),
    review(0.22),
    review(0.62),
  ])
    expect(fitPillarbox(p, [source], fit, [])).toBe(p);
  expect(
    fitPillarbox(review(0.36), [source], fit, []).clips[0].visual?.scale
  ).toBe(2.3);
  const p = input();
  expect(fitPillarbox(p, [source, source], fit, [])).toBe(p);
  expect(fitPillarbox(p, [{ ...source, createdAt: "replaced" }], fit, [])).toBe(
    p
  );
});

it("rejects older estimates, stale retries, source changes and later instructions during publication", async () => {
  const fit = (await measure())!;
  const quoted = { ...fit, origin: "estimate" };
  const estimate = activity("estimate", "", "ready"),
    build = activity("build", "");
  const later = activity("next", "Leave this shot alone.");
  const workspace = (messages: typeof build) => ({
    projects: [input({}, messages)],
    assets: [source],
  });
  expect(pillarboxRequestCurrent(fit, workspace(build), "build", "")).toBe(
    true
  );
  expect(
    pillarboxRequestCurrent(
      quoted,
      workspace([...estimate, ...build]),
      "build",
      ""
    )
  ).toBe(true);
  expect(pillarboxRequestCurrent(quoted, workspace(build), "build", "")).toBe(
    false
  );
  for (const messages of [
    [...estimate, ...later, ...build],
    [...estimate, ...build, ...later],
    [...activity("estimate", "", "failed"), ...build],
    [...estimate, ...activity("build", "Fai tu")],
    [...estimate, ...activity("build", "", "stopped")],
  ])
    expect(
      pillarboxRequestCurrent(quoted, workspace(messages), "build", "")
    ).toBe(false);
  const changed = { ...workspace(build), assets: [{ ...source, size: 36 }] };
  expect(pillarboxRequestCurrent(fit, changed, "build", "")).toBe(false);
  const original = input();
  const live = {
    ...createEmptyWorkspace("owner@example.test"),
    ...workspace(build),
  };
  await expect(
    publishAutonomousSteps({
      original,
      steps: [
        { label: "Finish", project: fitPillarbox(original, [source], fit, []) },
      ],
      checkpoint: (ws = live) => {
        if (!pillarboxRequestCurrent(fit, ws, "build", ""))
          throw new Error("Changed");
      },
      onStep: () => {
        throw Error("Unexpected save");
      },
      update: async fn => fn({ ...live, ...workspace([...build, ...later]) }),
    })
  ).rejects.toThrow("Changed");
  expect(live.projects[0].clips[0].visual).toBeUndefined();
});

it("keeps the approved operation and quote separate through publication, reopen, Undo and Redo", async () => {
  const original = input();
  const result = {
    changes: [grade],
    summary: "A contrast adjustment.",
    provenance: { recordId: "plan" },
  } as AutonomousPlanResult;
  const fit = (await measure(original, "", result.changes))!;
  const quote = createAutonomousPlanCache();
  quote.write("a", original, result, false, [], fit);
  quote.read("a")!.pillarboxFit!.columns = 0;
  const cached = quote.read("a")!;
  expect(cached.pillarboxFit).toEqual(fit);
  expect(cached.result).toEqual(result);
  expect(autonomousCreditEstimate(cached.result.changes, 8)).toEqual({
    minimum: 8,
    maximum: 8,
    images: 0,
    videos: 0,
  });
  const review = preflightAutonomousPlan(
    original,
    result.changes,
    [source],
    () => {},
    { request: "" },
    [],
    true
  );
  const proposed = { ...original, proposedChanges: review.changes };
  const executed = executeAutonomousPlan(proposed, review.changes, [source]);
  const fitted = fitPillarbox(executed, [source], fit, review.changes);
  expect(fitted.clips[0].visual?.scale).toBe(2.3);
  expect(fitted.clips[0].contrast).toBe(1.04);
  expect(fitted.proposedChanges).toEqual(executed.proposedChanges);
  expect(fitted.proposedChanges[0]).toMatchObject({
    ...grade,
    status: "accepted",
  });
  expect(result.changes).toEqual([grade]);
  let workspace = {
    ...createEmptyWorkspace("owner@example.test"),
    projects: [original],
    assets: [source],
  };
  await publishAutonomousSteps({
    original,
    steps: [
      { label: grade.label, project: executed },
      { label: "Finish", project: fitted },
    ],
    checkpoint: () => {},
    onStep: () => {},
    update: async fn => {
      workspace = JSON.parse(JSON.stringify(fn(workspace)));
      return workspace;
    },
  });
  const saved = workspace.projects[0];
  expect(saved.revisions.at(-1)?.autoEditKeys).toHaveLength(1);
  const undone = restoreEditorRevision(saved, saved.revisionIndex! - 1);
  const redone = restoreEditorRevision(undone, saved.revisionIndex!);
  expect(undone.clips).toEqual(original.clips);
  expect(redone.clips).toEqual(fitted.clips);
  expect(redone.proposedChanges).toEqual(executed.proposedChanges);
  quote.clear();
  expect(quote.read("a")).toBeUndefined();
  const note = "Enlarged the picture by trimming only the black side borders.";
  for (const code of INTERFACE_LANGUAGE_CODES) {
    const locale: Record<string, string> = editorReceiptUi[code];
    expect(locale[note]).toBeTruthy();
    if (code !== "en") expect(locale[note]).not.toBe(note);
  }
});
