import { describe, expect, it } from "vitest";
import { analyzerActionLines } from "./analyzer-report";
import {
  analyzerSelection, assertAnalyzerOperations, assertAnalyzerPreparation, assertAnalyzerResult,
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
function project(ids = ["end"], compact = false) {
  const actions = recommendations.filter(r => ids.includes(r.id));
  const brief = ["ANALYZER OPTIMIZATION BRIEF", ...analyzerActionLines(actions, true, compact), "Context"].join("\n\n");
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
