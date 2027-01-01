import { describe, it, expect, vi } from "vitest";
import type {
  Asset,
  WorkspaceEvent,
  WorkspaceDocument,
} from "@contracts/workspace";
import type { VideoInsight } from "@contracts/video-analysis";
import type { SavedAnalyzerReport } from "@contracts/analyzer-report";
import {
  registerAnalysisReport,
  registerAnalysisSource,
  savedSubmission,
  type CompletedAnalysis,
} from "./register-analysis";
import { AnalyzerSaveConflict } from "./workspace-save-error";

const asset: Asset = {
  id: "library",
  name: "Camera",
  kind: "video",
  createdAt: "2026-10-23",
  size: 5000,
  width: 720,
  height: 1280,
  contentType: "video/mp4",
  status: "ready",
  url: "blob:initial",
  duration: 6,
};
const activity = { id: "recorded" } as WorkspaceEvent;
const moment: VideoInsight = {
  start: 0,
  end: 2,
  role: "setup",
  roleReason: "The scene establishes the subject.",
  label: "Context",
  attention: 70,
  clarity: 80,
  processingLoad: 30,
  stimulation: 20,
  confidence: 0.8,
  visualEvidence: "A clearly labeled tool is shown.",
  audioEvidence: "Audio was not verified.",
  strength: "The tool stays visible.",
  improvement: "Hold the tool label for two seconds.",
  rationale: "Reading time supports comprehension.",
};

const review = (
  recordId: string,
  platform = "youtube"
): SavedAnalyzerReport => ({
  assetId: asset.id,
  platform,
  duration: 6,
  createdAt: "2026-10-23",
  creditsUsed: 10,
  result: {
    schemaVersion: "video-analysis-v2",
    summary: "Reviewed",
    hook: { score: 70, note: "Open" },
    pacing: { score: 70, note: "Tempo" },
    insights: [{ ...moment, end: 6 }],
    retention: [],
    changes: [],
    provenance: { recordId } as SavedAnalyzerReport["result"]["provenance"],
  },
});
const paid: CompletedAnalysis = {
  source: { asset, platform: "youtube" },
  report: review("paid"),
  activity,
};
const clean = () =>
  ({
    assets: [asset],
    analyzerReports: [],
    activity: [],
    revision: 2,
  }) as unknown as WorkspaceDocument;
function setup(
  before = clean(),
  beforeWrite?: (n: number, prior: WorkspaceDocument) => WorkspaceDocument
) {
  let workspace = before,
    writes = 0;
  const controller = new AbortController();
  const refreshProjectList = vi.fn(async () => workspace);
  const updateWorkspace = vi.fn(
    async (
      merge: WorkspaceDocument | ((s: WorkspaceDocument) => WorkspaceDocument),
      _undo?: unknown,
      reason?: string
    ) => {
      expect(reason).toBe("analysis");
      const proposal = typeof merge === "function" ? merge(workspace) : merge;
      const raced = beforeWrite?.(++writes, workspace) ?? workspace;
      if (raced !== workspace) {
        workspace = raced;
        throw new AnalyzerSaveConflict();
      }
      return (workspace = { ...proposal, revision: workspace.revision + 1 });
    }
  );
  return {
    signal: controller.signal,
    controller,
    assertOwner: vi.fn(),
    refreshProjectList,
    updateWorkspace,
    latest: () => workspace,
  };
}

describe("reconciliation after the caller lost the receipt", () => {
  const attempt = { source: paid.source, submission: "specific submission" };
  const filed = { ...review("paid"), submission: attempt.submission };
  const initial = { ...clean(), analyzerReports: [filed] };
  it("finds a late settlement without replaying the write or changing the report", async () => {
    const session = setup(initial);
    await expect(savedSubmission(session, attempt)).resolves.toBe(filed);
    expect(session.assertOwner).toHaveBeenCalledWith(initial);
    expect(session.updateWorkspace).not.toHaveBeenCalled();
  });
  it("cannot revive earlier, different, or ambiguous submissions", async () => {
    for (const reports of [
      [],
      [review("old")],
      [{ ...filed, submission: "another" }],
      [{ ...filed, assetId: "other" }],
      [{ ...filed, duration: 7 }],
      [{ ...filed, platform: "tiktok" }],
      [filed, filed],
    ]) {
      const session = setup({ ...initial, analyzerReports: reports });
      await expect(savedSubmission(session, attempt)).resolves.toBeUndefined();
      expect(session.updateWorkspace).not.toHaveBeenCalled();
    }
  });
  it("refuses a replaced recording, a changed owner, an unavailable workspace or a canceled read", async () => {
    const changed = setup({ ...initial, assets: [{ ...asset, size: 6000 }] });
    const denied = setup(initial);
    denied.assertOwner.mockImplementation(() => {
      throw Error("switched");
    });
    const unacknowledged = setup(initial);
    const offline = {
      ...unacknowledged,
      refreshProjectList: vi.fn(async () => undefined),
    };
    const aborted = setup(initial);
    aborted.refreshProjectList.mockImplementation(async () => {
      aborted.controller.abort();
      return initial;
    });
    for (const session of [changed, denied, offline, aborted]) {
      await expect(savedSubmission(session, attempt)).rejects.toThrow();
      expect(session.updateWorkspace).not.toHaveBeenCalled();
    }
  });
});

describe("paid report checkpoints", () => {
  it("uses a read-only estimate with a renewed link and current Library name", async () => {
    const now = {
      ...asset,
      name: "After renaming",
      url: "blob:renew",
      favorite: true,
    };
    const session = setup({
      ...clean(),
      assets: [{ ...asset, id: "first" }, now],
    });
    const uploaded = vi.fn(() => activity);
    expect(
      (await registerAnalysisSource(session, asset, asset, "youtube", uploaded))
        .asset
    ).toEqual(now);
    expect(uploaded).not.toHaveBeenCalled();
    expect(session.updateWorkspace).not.toHaveBeenCalled();
  });
  it("merges a measurement in place while preserving a simultaneous move", async () => {
    const selected = { ...asset, width: undefined };
    const moved = { ...selected, folderId: "saved" };
    const session = setup({
      ...clean(),
      assets: [{ ...asset, id: "first" }, moved],
    });
    await registerAnalysisSource(
      session,
      selected,
      asset,
      "youtube",
      () => activity
    );
    expect(session.latest().assets[1]).toEqual({ ...asset, folderId: "saved" });
    expect(session.latest().activity).toEqual([]);
  });
  it("registers an uploaded file once and never recreates one deleted elsewhere", async () => {
    const session = setup({ ...clean(), assets: [] });
    await expect(
      registerAnalysisSource(session, asset, asset, "youtube", () => activity)
    ).rejects.toThrow();
    await registerAnalysisSource(
      session,
      null,
      asset,
      "youtube",
      () => activity
    );
    await registerAnalysisSource(
      session,
      asset,
      asset,
      "youtube",
      () => activity
    );
    expect(session.latest().activity).toEqual([activity]);
    expect(session.updateWorkspace).toHaveBeenCalledTimes(1);
  });
  it("records the real upload even if the storage row already exists", async () => {
    const session = setup();
    await registerAnalysisSource(
      session,
      null,
      asset,
      "youtube",
      () => activity
    );
    await registerAnalysisSource(
      session,
      asset,
      asset,
      "youtube",
      () => activity
    );
    expect(session.latest().assets).toEqual([asset]);
    expect(session.latest().activity).toEqual([activity]);
    expect(session.updateWorkspace).toHaveBeenCalledTimes(1);
  });
  it("retries one definite conflict while keeping the other tab's work and the exact paid record", async () => {
    const other = review("remote", "tiktok");
    const session = setup(clean(), (attempt, ws) =>
      attempt === 1
        ? {
            ...ws,
            revision: 3,
            analyzerReports: [other],
            assets: [{ ...asset, favorite: true }],
          }
        : ws
    );
    await registerAnalysisReport(session, paid);
    await registerAnalysisReport(session, paid);
    expect(
      session.latest().analyzerReports?.map(r => r.result.provenance.recordId)
    ).toEqual(["paid", "remote"]);
    expect(session.latest().assets[0].favorite).toBe(true);
    expect(session.latest().activity).toEqual([activity]);
    expect(session.updateWorkspace).toHaveBeenCalledTimes(2);
  });
  it("does not overwrite a newer paid report for the same destination", async () => {
    const session = setup(clean(), (_, ws) => ({
      ...ws,
      analyzerReports: [review("newer")],
    }));
    await expect(registerAnalysisReport(session, paid)).rejects.toThrow(
      /changed/
    );
    expect(
      session.latest().analyzerReports?.[0].result.provenance.recordId
    ).toBe("newer");
    expect(session.updateWorkspace).toHaveBeenCalledTimes(1);
  });
  it.each([
    { id: "changed" },
    { createdAt: "later" },
    { duration: 6.01 },
    { width: 707 },
    { size: 5001 },
    { contentType: "video/quicktime" },
  ])(
    "will not associate a paid result with a different recording %j",
    async delta => {
      const session = setup({ ...clean(), assets: [{ ...asset, ...delta }] });
      await expect(registerAnalysisReport(session, paid)).rejects.toThrow(
        /changed/
      );
      expect(session.updateWorkspace).not.toHaveBeenCalled();
    }
  );
  it("stops on an uncertain acknowledgement, persistent conflicts or cancellation", async () => {
    const session = setup(clean(), () => {
      throw new TypeError("disconnected");
    });
    await expect(registerAnalysisReport(session, paid)).rejects.toThrow(
      "disconnected"
    );
    expect(session.updateWorkspace).toHaveBeenCalledTimes(1);
    const conflict = setup(clean(), () => clean());
    await expect(registerAnalysisReport(conflict, paid)).rejects.toBeInstanceOf(
      AnalyzerSaveConflict
    );
    expect(conflict.updateWorkspace).toHaveBeenCalledTimes(2);
    const aborted = setup();
    aborted.controller.abort();
    await expect(registerAnalysisReport(aborted, paid)).rejects.toThrow();
    expect(aborted.updateWorkspace).not.toHaveBeenCalled();
  });
});
