import { describe, expect, it, vi } from "vitest";
import type { EditProject } from "@contracts/workspace";
import { currentEditBrief, editBriefHold } from "./current-edit-brief";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { editorReceiptUi } from "./i18n/locales/ui-editor-receipts";

const clips = [2.5, 2.5, 2.5, 2.5, 4].map((duration, i) => ({
  id: String(i),
  assetId: "a" + i,
  track: "video",
  duration,
  start: 2.5 * i,
  inPoint: 0,
  outPoint: duration,
  volume: 1,
  locked: false,
  label: "Shot",
}));
const project = {
  id: "p",
  title: "Test",
  aspectRatio: "9:16",
  platform: "instagram",
  frameRate: 30,
  duration: 14,
  clips,
  transcript: [{ id: "cue", start: 0, end: 1, text: "Hello" }],
  proposedChanges: [
    { id: "signed", status: "accepted" },
    { id: "new", status: "proposed" },
  ],
} as EditProject;
const server = (overrides = {}) => ({
  filename: "saved-edit-brief.json",
  brief: {
    schema: "reelassati-edit-brief/v3",
    project: {
      id: project.id,
      title: project.title,
      platform: project.platform,
      aspectRatio: project.aspectRatio,
      frameRate: project.frameRate,
      duration: project.duration,
      clips,
      transcript: project.transcript,
      acceptedChanges: [project.proposedChanges[0]],
      pendingChanges: [project.proposedChanges[1]],
      sourceReviews: [],
      sourceSpeech: [],
      transcriptText: "hello plus server marker",
      transcriptProvenance: { immutable: true },
      ...overrides,
    },
  },
});
const previous = server({ duration: 10, clips: clips.slice(0, 4) });

describe("current server edit brief", () => {
  it("allows a saved brief during insertion speech only, without clearing other editor holds", () => {
    const ui = (key: string) => key;
    expect(editBriefHold(null, null, ui)).toBeUndefined();
    expect(editBriefHold("local-speech", null, ui)).toBeUndefined();
    expect(editBriefHold("local-speech", "", ui)).toBe("Project title · Draft");
    expect(editBriefHold(null, "New title", ui)).toBe("Project title · Draft");
    for (const action of ["upload", "library-handoff", "library-asset"])
      expect(editBriefHold(action, null, ui)).toBe("Importing…");
    for (const action of ["transcribe", "create", "duplicate-project", "export-brief", "prepare-short", "other"])
      expect(editBriefHold(action, null, ui)).toBe("Working…");
  });

  it("drops a brief if insertion speech arrives mid-read and then accepts the matching saved reply", async () => {
    const signal = new AbortController().signal;
    const sourceSpeech = [{ assetId: "a0", segments: [{ id: "s", start: 0, end: 1, text: "Three" }] }];
    const latest = { ...project, sourceSpeech };
    const previous = server();
    let current = project;
    const interrupted = vi.fn(async () => {
      current = latest;
      return previous;
    });
    expect(await currentEditBrief(project, () => current, interrupted, signal)).toBeUndefined();
    expect(interrupted).toHaveBeenCalledOnce();
    const saved = server({ sourceSpeech });
    const retry = vi.fn().mockResolvedValueOnce(previous).mockResolvedValueOnce(saved);
    expect(await currentEditBrief(latest, () => current, retry, signal)).toBe(saved);
    expect(retry).toHaveBeenCalledTimes(2);
  });

  it("explains a failed download in every translated interface", () => {
    for (const code of INTERFACE_LANGUAGE_CODES.filter(code => code !== "en")) {
      const key = "Could not download the edit brief. Try again.";
      const labels: Record<string, string> = editorReceiptUi[code];
      expect(labels[key]?.trim().length, code).toBeGreaterThan(0);
      expect(labels[key]).not.toBe(key);
    }
  });
  it("rechecks a stale four-clip read once and passes the exact signed five-clip response through", async () => {
    const newest = server();
    const read = vi
      .fn()
      .mockResolvedValueOnce(previous)
      .mockResolvedValueOnce(newest);
    const latest = () => ({ ...project, playhead: 8, updatedAt: "later" });
    expect(
      await currentEditBrief(
        project,
        latest,
        read,
        new AbortController().signal
      )
    ).toBe(newest);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([
    previous,
    server({ clips: [...clips].reverse() }),
    server({ clips: clips.map(c => ({ ...c, volume: 0 })) }),
    server({
      clips: clips.map(c => ({ ...c, inPoint: 1, outPoint: c.duration + 1 })),
    }),
    server({ transcript: [] }),
    server({ sourceReviews: [{ assetId: "new" }] }),
    server({ sourceSpeech: [{ assetId: "other" }] }),
    server({ pendingChanges: [] }),
    server({ acceptedChanges: [] }),
    server({ trackSettings: { audio: { muted: true } } }),
    server({ captionAppearance: { size: 6 } }),
    server({ frameRate: 25 }),
    server({ title: "old" }),
  ])("never releases a mismatched decision record %#", async stale => {
    const read = vi.fn().mockResolvedValue(stale);
    expect(
      await currentEditBrief(
        project,
        () => project,
        read,
        new AbortController().signal
      )
    ).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("accepts key reordering but stops on a project switch, malformed schema or local change", async () => {
    const signal = new AbortController().signal;
    const reordered = server({
      clips: clips.map(c => Object.fromEntries(Object.entries(c).reverse())),
    });
    const read = vi.fn().mockResolvedValue(reordered);
    expect(await currentEditBrief(project, () => project, read, signal)).toBe(
      reordered
    );
    expect(read).toHaveBeenCalledOnce();
    for (const bad of [
      server({ id: "other" }),
      { brief: {}, filename: "bad" },
    ]) {
      const wrong = vi.fn().mockResolvedValue(bad);
      expect(
        await currentEditBrief(project, () => project, wrong, signal)
      ).toBeUndefined();
      expect(wrong).toHaveBeenCalledOnce();
    }
    let latest = project;
    const changed = vi.fn(async () => {
      latest = { ...project, clips: [] };
      return server();
    });
    expect(
      await currentEditBrief(project, () => latest, changed, signal)
    ).toBeUndefined();
    expect(changed).toHaveBeenCalledOnce();
    expect(
      await currentEditBrief(project, () => undefined, changed, signal)
    ).toBeUndefined();
    expect(changed).toHaveBeenCalledOnce();
  });

  it("does not retry transport errors or hand off a canceled download", async () => {
    const controller = new AbortController();
    const failure = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(
      currentEditBrief(project, () => project, failure, controller.signal)
    ).rejects.toThrow("offline");
    expect(failure).toHaveBeenCalledOnce();
    const cancel = vi.fn(async () => {
      controller.abort();
      return server();
    });
    await expect(
      currentEditBrief(project, () => project, cancel, controller.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(cancel).toHaveBeenCalledOnce();
  });
});
