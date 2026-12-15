import { expect, it } from "vitest";
import type { Asset, EditProject, WorkspaceDocument } from "@contracts/workspace";
import { publishAutonomousSteps } from "./autonomous-live-publish";
import { createVerifiedTakeScope } from "./verified-take-scope";

function staged() {
  const asset = {
    id: "source", createdAt: "upload", kind: "video", status: "ready", size: 6000,
    duration: 16, contentType: "video/mp4", width: 270, height: 480,
  } as Asset;
  const original = {
    id: "project", platform: "instagram", duration: 16, playhead: 0, aspectRatio: "9:16",
    clips: [{ id: "clip", assetId: asset.id, track: "video", start: 0, duration: 16,
      inPoint: 0, outPoint: 16 }], transcript: [], proposedChanges: [], revisions: [],
    sourceSpeech: [{ assetId: asset.id, segments: [{ id: "line", start: 8, end: 9, text: "One" }],
      provenance: { recordId: "speech", operation: "transcription", marking: { status: "verified" } } }],
    sourceReviews: [{ assetId: asset.id, reviewedAt: "prior", captions: "unknown", observations: [] }],
  } as unknown as EditProject;
  const prepared = structuredClone(original);
  prepared.sourceReviews![0].reviewedAt = "fresh";
  prepared.sourceReviews![0].captions = "present";
  prepared.clips = [{ ...original.clips[0], duration: 3, outPoint: 3 },
    { ...original.clips[0], id: "retained", start: 3, duration: 8, inPoint: 8 }];
  prepared.duration = 11;
  const workspace = {
    projects: [structuredClone(original)], assets: [asset],
    analyzerReports: [{ assetId: asset.id, duration: 16, platform: original.platform,
      createdAt: "review", result: { insights: [], review: { captions: "present" },
        provenance: { recordId: "layout" } } }],
  } as unknown as WorkspaceDocument;
  const scope = createVerifiedTakeScope(original, prepared, workspace.assets, workspace.analyzerReports);
  return { scope, original, prepared, workspace };
}

it("detects stale source evidence or a changed original timeline before planning", () => {
  const edits: Array<(p: EditProject, w: WorkspaceDocument) => void> = [
    p => p.clips[0].inPoint += .1,
    p => p.transcript.push({ id: "manual", text: "Keep", start: 2, end: 3 }),
    p => p.referenceStyleBrief = "Keep all takes",
    p => p.sourceSpeech![0].segments[0].text = "Changed",
    p => p.sourceSpeech![0].provenance!.humanReview = { status: "rejected" },
    p => p.sourceReviews![0].captions = "absent",
    p => p.sourceReviews = [],
    (_, w) => w.analyzerReports![0].result.review!.captions = "absent",
    (_, w) => w.analyzerReports = [],
    (_, w) => w.assets[0].size++,
    (_, w) => w.assets[0].status = "failed",
    (_, w) => w.projects = [],
  ];
  for (const edit of edits) {
    const { workspace, scope } = staged();
    expect(scope.current(workspace)).toBe(true);
    edit(workspace.projects[0], workspace);
    expect(scope.current(workspace)).toBe(false);
  }
});

it("rejects stale prepared words even if the current project still matches its checkpoint", () => {
  const { original, workspace, prepared } = staged();
  prepared.sourceSpeech![0].segments[0].end += .2;
  const guard = createVerifiedTakeScope(original, prepared, workspace.assets, workspace.analyzerReports);
  expect(guard.current(workspace)).toBe(false);
});

it("rechecks a sibling rejection on a cached plan before the first save", () => {
  const { original, workspace, scope } = staged();
  const other = structuredClone(original);
  other.id = "sibling";
  workspace.projects.push(other);
  expect(scope.current(workspace)).toBe(true);
  other.sourceSpeech![0].provenance!.humanReview = { status: "rejected" };
  expect(scope.current(workspace)).toBe(false);
});

it("refuses to advance to a changed registration or unverified source review", () => {
  for (const edit of ["speech", "review"]) {
    const { workspace, scope, prepared } = staged();
    if (edit === "speech") prepared.sourceSpeech![0].provenance!.recordId = "other";
    else prepared.sourceReviews![0].captions = "absent";
    scope.advance(prepared);
    workspace.projects[0] = prepared;
    expect(scope.current(workspace)).toBe(false);
  }
});

it("honors existing and later Analyzer speech rejections across platforms for the same asset", () => {
  const { original, workspace, prepared, scope } = staged();
  const rejected = structuredClone(original.sourceSpeech![0]);
  rejected.provenance!.humanReview = { status: "rejected" };
  const report = { ...workspace.analyzerReports![0], sourceSpeech: rejected };
  const other = { ...report, platform: "tiktok" };
  workspace.analyzerReports!.push({ ...other, assetId: "unrelated" });
  expect(scope.current(workspace)).toBe(true);
  workspace.analyzerReports!.push(other);
  expect(scope.current(workspace)).toBe(false);
  workspace.analyzerReports = [report];
  const prior = createVerifiedTakeScope(original, prepared, workspace.assets, workspace.analyzerReports);
  expect(prior.current(workspace)).toBe(false);
});

it("ignores imports, chat, navigation, renewed URLs and field ordering", () => {
  const { workspace, scope, original } = staged();
  workspace.assets.unshift({ ...workspace.assets[0], id: "import" });
  workspace.analyzerReports!.unshift({ ...workspace.analyzerReports![0], assetId: "unrelated" });
  Object.assign(workspace.assets[1], { url: "renewed", name: "Renamed" });
  const p = workspace.projects[0];
  Object.assign(p, { title: "Renamed", playhead: 2, editorChat: { messages: [] } });
  p.clips[0] = Object.fromEntries(Object.entries(original.clips[0]).reverse()) as typeof p.clips[0];
  p.sourceSpeech![0].provenance!.humanReview = { status: "not-reviewed" };
  expect(scope.current(workspace)).toBe(true);
});

it.each(["ok", "sibling rejection", "prior review changed", "unrelated import"])(
  "advances only with the publisher's own steps and checks between saves for %s", async event => {
    const { scope, original, workspace, prepared } = staged();
    let current = workspace;
    const last = structuredClone(prepared);
    last.clips[0].exposure = .2;
    last.lastCommand = "Automatic";
    const steps = [prepared, last].map(project => ({ label: "step", project }));
    const saving = publishAutonomousSteps({
      original, steps,
      checkpoint: (live = current) => {
        if (!scope.current(live)) throw new Error("changed");
      },
      update: async fn => {
        current = fn(current);
        return structuredClone(current);
      },
      onStep: (_, index) => {
        scope.advance(steps[index].project);
        expect(scope.current(current)).toBe(true);
        if (index) return;
        if (event === "sibling rejection") {
          const other = structuredClone(original);
          other.id = "sibling";
          other.sourceSpeech![0].provenance!.humanReview = { status: "rejected" };
          current.projects.push(other);
        }
        if (event === "prior review changed") current.projects[0].sourceReviews![0].captions = "absent";
        if (event === "unrelated import") current.assets.push({ ...current.assets[0], id: "stock" });
      },
    });
    if (event === "sibling rejection" || event === "prior review changed") {
      await expect(saving).rejects.toThrow("changed");
      expect(current.projects[0].clips[0].exposure).toBeUndefined();
    } else {
      await saving;
      expect(current.projects[0].clips[0].exposure).toBe(.2);
      expect(scope.current(current)).toBe(true);
    }
  }
);
