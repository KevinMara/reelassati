import { describe, expect, it } from "vitest";
import { analyzerActionLines } from "./analyzer-report";
import {
  analyzerSelection, assertAnalyzerOperations, assertAnalyzerPreparation, assertAnalyzerResult, selectedAnalyzerDirection,
} from "./analyzer-selection";
import { executeAutonomousPlan } from "./autonomous-execution";
import type { EditOperation, EditProject, WorkspaceDocument } from "./workspace";
import type { VideoEditorialRecommendation } from "./video-analysis";

const recommendations: VideoEditorialRecommendation[] = [
  ["opening", 0, 4], ["middle", 8, 12], ["end", 17, 20], ["overlap", 15, 18], ["all", 0, 20],
].map(([label, start, end]) => ({
  id: String(label), label: String(label), start: +start, end: +end,
  observation: "Check contrast", action: "Adjust the lettering", reason: "Readability",
  priority: "high", confidence: 0.9,
}));
const workspace = {
  assets: [{ id: "film", kind: "video", duration: 20, status: "ready" }],
  analyzerReports: [{ assetId: "film", platform: "tiktok", duration: 20, result: {
    provenance: { recordId: "record", operation: "video-analysis" }, recommendations,
  } }],
} as unknown as WorkspaceDocument;
const origin = { assetId: "film", duration: 20, platform: "tiktok", reportRecordId: "record" };
function project(ids = ["end"], compact = false, bound = false) {
  const actions = recommendations.filter(r => ids.includes(r.id));
  const brief = ["ANALYZER OPTIMIZATION BRIEF", ...analyzerActionLines(actions, true, compact, bound ? origin : undefined), "Context"].join("\n\n");
  return {
    id: "edit", platform: "tiktok", duration: 20, proposedChanges: [], transcript: [],
    clips: [
      { id: "picture", track: "video", assetId: "film", start: 0, duration: 20, inPoint: 0, outPoint: 20, volume: 1 },
      { id: "music", track: "audio", assetId: "song", start: 0, duration: 20, inPoint: 0, outPoint: 20, volume: 0.2 },
    ],
    analyzerOptimization: {
      version: 1, assetId: "film", sourceDuration: 20, brief,
      selection: { recordId: "record", platform: "tiktok", actions },
    },
  } as unknown as EditProject;
}
const current = (p: EditProject) => analyzerSelection(p, p.analyzerOptimization!.brief, workspace)!;
const end = {
  id: "gain", type: "audio", start: 17, end: 20, targetClipIds: ["picture"],
  parameters: { volume: 0.6 }, status: "proposed",
} as EditOperation;
const open = { ...end, id: "light", type: "style", start: 0, end: 4, parameters: { brightness: 0.1 } } as EditOperation;
const reject = (fn: () => void) => expect(fn).toThrowError(expect.objectContaining({ reason: "selection_conflict" }));

describe("Analyzer selected actions", () => {
  it("uses only the checked action and rejects an out-of-scope secondary operation", () => {
    const s = current(project());
    expect(s.windows).toEqual([{ actionId: "end", clipId: "picture", start: 17, end: 20 }]);
    assertAnalyzerOperations(s, [end]);
    reject(() => assertAnalyzerOperations(s, [end, open]));
    reject(() => assertAnalyzerOperations(s, [{ ...end, start: 16.99999 }]));
    reject(() => assertAnalyzerOperations(s, [end], { preset: "classic" }));
    reject(() => assertAnalyzerOperations(s, [{ ...end, targetClipIds: ["music"] }]));
  });
  it("keeps disjoint areas separate and preserves every independent track and cue", () => {
    const p = project(["opening", "end"], true);
    p.transcript = [{ id: "words", sourceClipId: "picture", text: "middle", start: 8, end: 12 }];
    const s = current(p);
    reject(() => assertAnalyzerOperations(s, [open, end, { ...open, start: 8, end: 12 }]));
    assertAnalyzerOperations(s, [open, end]);
    const after = executeAutonomousPlan(p, [open, end], workspace.assets, undefined,
      snapshot => assertAnalyzerResult(s, snapshot));
    assertAnalyzerResult(s, after);
    expect(after.clips.map(c => [c.start, c.duration, c.volume, c.brightness ?? 0]))
      .toEqual([[0, 4, 1, 0.1], [4, 13, 1, 0], [17, 3, 0.6, 0], [0, 20, 0.2, 0]]);
    after.clips[1].brightness = 0.2;
    reject(() => assertAnalyzerResult(s, after));
    reject(() => assertAnalyzerResult(s, { ...p, transcript: [] }));
    reject(() => assertAnalyzerResult(s, { ...p, clips: p.clips.slice(0, 1) }));
  });
  it("keeps overlapping action bounds distinct", () => {
    const s = current(project(["end", "overlap"]));
    assertAnalyzerOperations(s, [end, { ...open, start: 15, end: 18 }]);
    reject(() => assertAnalyzerOperations(s, [{ ...end, start: 15 }]));
  });
  it("maps a trimmed 2x placement, rejecting trimmed-away, repeated and locked footage", () => {
    const p = project();
    Object.assign(p.clips[0], { inPoint: 10, speed: 2, start: 5, duration: 5 });
    const s = current(p);
    expect(s.windows[0]).toMatchObject({ start: 8.5, end: 10 });
    assertAnalyzerOperations(s, [{ ...end, start: 8.5, end: 10 }]);
    reject(() => assertAnalyzerOperations(s, [end]));
    for (const fields of [{ locked: true }, { hidden: true }, { outPoint: 19, duration: 4.5 }, { speed: 0 }])
      reject(() => current({ ...p, clips: [{ ...p.clips[0], ...fields }] }));
    reject(() => current({ ...p, clips: [...p.clips, { ...p.clips[0], id: "copy", start: 12 }] }));
  });
  it.each([
    { compact: true, bound: true }, { compact: false, bound: true },
    { compact: true, bound: false }, { compact: false, bound: false },
  ])("holds to the complete action list after heading edits (compact $compact, bound $bound)", ({ compact, bound }) => {
    const p = JSON.parse(JSON.stringify(project(["end"], compact, bound))) as EditProject;
    const brief = p.analyzerOptimization!.brief;
    const [, , row] = brief.split("\n\n");
    const extra = analyzerActionLines([recommendations[0]], true, compact)[1];
    for (const direction of [
      brief.replace("ANALYZER OPTIMIZATION BRIEF", "Correzioni selezionate"),
      brief.replace("ANALYZER OPTIMIZATION", "ANALYZER  OPTIMIZATION"),
      brief.replace("ANALYZER OPTIMIZATION BRIEF", "").replace("SELECTED EDITORIAL ACTIONS:", "Modifiche scelte"),
      "操作\r\n\r\n  " + row + "\r\n\r\nKeep all sound", row,
    ]) {
      expect(selectedAnalyzerDirection(p, direction)).toBe(true);
      const scope = analyzerSelection(p, direction, workspace)!;
      expect(scope.windows).toEqual([{ actionId: "end", clipId: "picture", start: 17, end: 20 }]);
      assertAnalyzerOperations(scope, [end]);
      reject(() => assertAnalyzerOperations(scope, [open]));
      reject(() => analyzerSelection({ ...p, analyzerOptimization: undefined }, direction, workspace));
      reject(() => analyzerSelection(p, direction.replace("Adjust the lettering", "Change it"), workspace));
      reject(() => analyzerSelection(p, direction.replace("17.00", "16.99"), workspace));
      reject(() => analyzerSelection(p, direction + "\n\nMore notes\n\n" + row, workspace));
      reject(() => analyzerSelection(p, extra + "\n\n" + direction, workspace));
    }
    const two = project(["opening", "end"], compact, bound);
    const [, , first, second] = two.analyzerOptimization!.brief.split("\n\n");
    for (const retry of [first, second, first.slice(0, -4), second + "\n" + first, first + "\n" + second + "\n" + extra])
      reject(() => analyzerSelection(two, retry, workspace));
    for (const retry of ["SELECTED  EDITORIAL ACTIONS :", "ANALYZER OPTIMIZATION BRIEF", "Exact source ID: film.", "HIGH 17"])
      reject(() => analyzerSelection(p, retry, workspace));
  });
  it("rejects a stale report or different action ID even with identical text and timing", () => {
    const p = project(["end"], true, true);
    const row = recommendations[2];
    const request = (change: Partial<typeof origin>, id = row.id) =>
      analyzerActionLines([{ ...row, id }], true, true, { ...origin, ...change })[1];
    const original = request({});
    expect(original).toContain('"analyzerSelection":');
    for (const stale of [
      request({ reportRecordId: "new" }), request({ assetId: "other" }), request({ platform: "youtube" }),
      request({ duration: 25 }), request({}, "duplicate"), analyzerActionLines([row], true, true)[1],
    ]) reject(() => analyzerSelection(p, stale, workspace));
    const replaced = structuredClone(p);
    replaced.analyzerOptimization!.brief = request({ reportRecordId: "new" });
    reject(() => current(replaced));
    reject(() => analyzerSelection(p, original, { ...workspace, analyzerReports: [] }));
  });
  it("keeps broad Optimize and unstructured replacement directions independent of a selection", () => {
    const selected = project();
    for (const text of ["", "  ", "Fai tu", "Use a neutral look", 'Display "HIGH 5"', '{"action":"use warmer light"}'])
      expect(analyzerSelection(selected, text, workspace)).toBeUndefined();
    const broad = project();
    const brief = analyzerActionLines(recommendations, false, false).join("\n\n");
    broad.analyzerOptimization = { ...broad.analyzerOptimization!, selection: undefined, brief };
    expect(analyzerSelection(broad, brief, workspace)).toBeUndefined();
    expect(analyzerSelection(broad, brief.replace("PRIORITIZED EDITORIAL ACTIONS:", "Priorità"), workspace)).toBeUndefined();
    const experiment = "Goal: apply ONLY the specified editorial test or selected actions.\n\nEDITORIAL TEST at 0.00–4.00s";
    expect(analyzerSelection(broad, experiment, workspace)).toBeUndefined();
  });
  it("preserves ordinary Build and detects missing or stale requests on Retry", () => {
    const p = project(), brief = p.analyzerOptimization!.brief;
    for (const text of ["", "Automatic", "Use a neutral look"])
      expect(analyzerSelection(p, text, workspace)).toBeUndefined();
    expect(analyzerSelection({ ...p, analyzerOptimization: undefined }, "Automatic", workspace)).toBeUndefined();
    expect(analyzerSelection(p, brief + "\n\nKeep all sound", workspace)).toBeDefined();
    reject(() => analyzerSelection({ ...p, analyzerOptimization: undefined }, brief, workspace));
    reject(() => analyzerSelection(project(["opening", "end"]), brief, workspace));
    reject(() => analyzerSelection(p, project(["end", "overlap"]).analyzerOptimization!.brief, workspace));
    reject(() => assertAnalyzerPreparation(p, { ...p, duration: 19 }));
    reject(() => assertAnalyzerPreparation(p, { ...p, captionStyle: "classic" }));
    const clone = structuredClone(p);
    clone.analyzerOptimization!.selection!.actions[0].action = "Other request";
    reject(() => current(clone));
    p.analyzerOptimization!.selection!.recordId = "old";
    reject(() => current(p));
  });
  it.each(["trim", "delete", "silence", "move", "pacing", "transition", "split"] as const)(
    "does not infer safety from the declared range of a %s", type => {
      reject(() => assertAnalyzerOperations(current(project()), [{ ...end, type }]));
    }
  );
});

describe("selected button wording", () => {
  function bound(action: string, ids = ["end"]) {
    const p = structuredClone(project(ids, false, true));
    const sources = structuredClone(workspace);
    const handoff = p.analyzerOptimization!;
    const rows = sources.analyzerReports![0].result.recommendations!.filter(row => ids.includes(row.id));
    const last = rows.find(row => row.id === "end")!;
    last.action = action;
    last.label = "Rewrite the button";
    handoff.selection!.actions = rows;
    handoff.brief = analyzerActionLines(rows, true, false, origin).join("\n");
    return analyzerSelection(p, handoff.brief, sources)!;
  }
  const layer = (kind = "text", text = "Original wording", secondaryText?: string) =>
    ({ ...end, type: "graphic", parameters: { graphic: { kind, text, secondaryText } } } as EditOperation);
  it.each([
    "Riformulare il pulsante (es. 'LEGGI') o riprendere la dicitura del video per coerenza semantica.",
    "Riscrivi solo la dicitura del bottone finale.",
    "Rewrite the CTA button label for clarity.",
    "Rephrase the wording on the button (e.g. “Read more”).",
  ])("restricts the checked action to candidate copy pending independent graphic checks (%s)", action => {
    const s = bound(action);
    assertAnalyzerOperations(s, []);
    assertAnalyzerOperations(s, [layer()]);
    assertAnalyzerOperations(s, [layer("callout")]);
    for (const change of [
      end, { ...open, start: 17, end: 20 }, layer("arrow", ""), layer("text", "  "),
      layer("text", "Original wording", "Extra"), { ...end, type: "caption" }, { ...end, type: "sound" },
      { ...end, type: "broll", parameters: { assetId: "other" } },
    ] as EditOperation[]) reject(() => assertAnalyzerOperations(s, [layer(), change]));
  });
  it("allows another checked assignment only across its own exact interval", () => {
    const s = bound("Rewrite the button", ["end", "overlap"]);
    assertAnalyzerOperations(s, [{ ...end, end: 18 }]);
    reject(() => assertAnalyzerOperations(s, [end]));
    assertAnalyzerOperations(s, [layer()]);
  });
  it.each(["Riformula il pulsante e alza il volume", "Rewrite the button and adjust gain",
    "Don't rewrite the button", "Fade the audio", "Review 'Rewrite the button'"])(
    "keeps existing authority for mixed and unrecognized instructions even with a wording label (%s)",
    action => assertAnalyzerOperations(bound(action), [end]));
});
