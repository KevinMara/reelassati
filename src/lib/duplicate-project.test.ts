import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEmptyWorkspace,
  type EditProject,
  type WorkspaceDocument,
} from "@contracts/workspace";
import { INTERFACE_LANGUAGE_CODES } from "@contracts/interface-language";
import { clippingSpeech, createClippingProject } from "./clipping-project";
import { createAutonomousPreparationCache, prepareAutonomousSources } from "./autonomous-preparation";
import { speechCaptionDraft } from "./speech-caption-draft";
import type { SourceSpeech } from "@contracts/source-speech";
import { duplicateSavedProject } from "./duplicate-project";
import { restoreEditorRevision } from "./editor-history";
import { loadUiLocale } from "./i18n/load-ui-locale";
import {
  setShortCanvas,
  shortCanvas,
  shortCanvasColor,
  shortSource,
} from "./short-canvas";

const owner = "owner@example.test";
const fixture = () => {
  const workspace = createEmptyWorkspace(owner);
  const asset = {
    id: "original",
    name: "Original.mp4",
    kind: "video" as const,
    size: 1000,
    status: "ready" as const,
    contentType: "video/mp4",
    duration: 12,
    url: "/original",
    createdAt: "",
  };
  workspace.assets = [asset];
  const project = createClippingProject({
    asset,
    start: 5,
    end: 9,
    title: "Test",
    projectId: "source",
    sourceSpeech: {
      assetId: asset.id,
      segments: [{ id: "one", start: 6, end: 7, text: "First" }],
      range: { start: 5, end: 9 },
    },
  });
  const first = project.clips[0];
  Object.assign(first, {
    groupId: "one",
    linkId: "video-audio",
    exposure: 0.2,
    muted: true,
  });
  project.clips.push({
    ...first,
    id: "audio",
    track: "audio",
    muted: false,
    volume: 0.7,
  });
  project.status = "published";
  project.folderId = "work";
  project.frameRate = 25;
  project.playhead = 2;
  project.trackSettings = [
    { kind: "audio", number: 1, name: "Dialogue", gain: 0.88 },
  ];
  project.captionStyle = "editorial";
  project.referenceStyleBrief = "Keep the cut tight.";
  project.storyBeats = [
    {
      id: "intro",
      kind: "hook",
      label: "Hook",
      start: 0,
      end: 2,
      evidenceIds: ["one"],
      evidenceKey: "opening",
      origin: "manual",
    },
  ];
  const signed = {
    recordId: "original-only",
  } as EditProject["transcriptProvenance"];
  project.transcriptProvenance = signed;
  project.sourceSpeech![0].provenance = signed;
  project.revisions = [
    {
      id: "old",
      label: "Previous edit",
      createdAt: "",
      clips: [],
      transcript: [],
      transcriptProvenance: signed,
    },
  ];
  project.lastCommand = "Publish";
  Object.assign(project, {
    proposedChanges: [{ id: "pending" }],
    editorChat: { messages: [{ id: "old" }] },
    qualitySignals: [{ id: "obsolete" }],
  });
  workspace.projects = [project];
  workspace.projectFolders = [{ id: "work", name: "Work" }];
  let current = workspace;
  vi.stubGlobal("sessionStorage", { getItem: () => "brand" });
  const options = {
    sourceId: project.id,
    owner,
    brand: "brand",
    copyTitle: (name: string) => "Copy of " + name,
    getWorkspaceSnapshot: () => current,
    updateWorkspace: async (
      apply: (doc: WorkspaceDocument) => WorkspaceDocument
    ) => {
      current = apply(current);
      return current;
    },
  };
  return { workspace, project, options };
};

function matchedShort(prepared = true) {
  const { workspace, project, options } = fixture();
  const [asset] = workspace.assets;
  const [clip] = project.clips;
  const originalId = "project-short-" + "a".repeat(32);
  project.id = prepared ? "project-auto-short-" + "b".repeat(40) : originalId;
  options.sourceId = project.id;
  Object.assign(asset, {
    createdAt: "2026-03-04",
    width: 640,
    height: 360,
    ...(prepared && { projectId: project.id, parentAssetId: "parent" }),
  });
  clip.id = "clip-" + originalId;
  project.transcript[0].sourceClipId = clip.id;
  if (!prepared) delete clip.exposure;
  clip.canvasMatch = {
    source: shortSource(asset)!,
    projectId: project.id,
    from: clip.inPoint,
    to: clip.outPoint,
    color: "#202936",
    enabled: true,
    ...(prepared && { prepared: { clipId: clip.id, parentId: "parent" } }),
  };
  return { workspace, project, options, asset };
}

afterEach(() => vi.unstubAllGlobals());

describe("speech eligibility on saved copies", () => {
  const receipt: SourceSpeech = {
    assetId: "original",
    segments: [{ id: "s", start: 6, end: 7, text: "Old", words: [{ text: "Old", start: 6, end: 7 }] }],
    provenance: { recordId: "speech", operation: "transcription", origin: "ai-assisted" } as never,
  };
  const blocked = {
    ...receipt, provenance: { ...receipt.provenance, humanReview: { status: "rejected" } } as never,
  };
  const excerpt = { ...receipt, provenance: undefined, range: { start: 5, end: 9 }, parentSpeechRecordId: "speech" };
  async function captions(project: EditProject, workspace: WorkspaceDocument) {
    const result = await prepareAutonomousSources({
      project, sources: workspace.assets, workspaceProjects: workspace.projects,
      savedReports: workspace.analyzerReports, captions: true, context: "test",
      cache: createAutonomousPreparationCache(), checkpoint: () => {},
      review: async () => ({ summary: "", review: { captions: "absent", audio: "present" }, retention: [] }) as never,
      transcribe: async () => ({ transcript: "Fresh", segments: [{ id: "s2", start: 6, end: 7, text: "Fresh" }] }),
    });
    return result.working.transcript.map(row => row.text);
  }
  it.each(["direct", "other project", "report", "excerpt", "excerpt report"])(
    "keeps rejected speech out of automated captions and fallback from %s", async kind => {
      const { project, workspace, options } = fixture();
      project.sourceSpeech = [kind === "direct" ? blocked : kind.startsWith("excerpt") ? excerpt : receipt];
      project.transcript = [];
      if (kind.endsWith("report"))
        workspace.analyzerReports = [{ assetId: receipt.assetId, sourceSpeech: blocked } as never];
      else if (kind !== "direct")
        workspace.projects.push({ ...project, id: "other", sourceSpeech: [blocked] });
      const copy = await duplicateSavedProject(options);
      const current = options.getWorkspaceSnapshot();
      expect(await captions(copy, current)).toEqual(["Fresh"]);
      expect(copy.sourceSpeech).toEqual([]);
      expect(speechCaptionDraft(copy, current)).toBeUndefined();
      expect(clippingSpeech(current, receipt.assetId)).toBeUndefined();
    }
  );
  it.each([receipt, excerpt])("keeps usable words through archival and follows a later rejection (#%#)", async row => {
    const { project, options } = fixture();
    project.transcript = [];
    project.sourceSpeech = [row];
    const first = await duplicateSavedProject(options);
    const copy = await duplicateSavedProject({ ...options, sourceId: first.id });
    const current = { ...options.getWorkspaceSnapshot(), projects: [copy] };
    expect(copy.sourceSpeech?.[0]).toMatchObject({
      range: row.range ?? { start: 0, end: 12 }, parentSpeechRecordId: "speech", segments: row.segments,
    });
    expect(copy.sourceSpeech?.[0].provenance).toBeUndefined();
    expect(clippingSpeech(current, receipt.assetId)).toBeUndefined();
    expect(await captions(copy, current)).toEqual(["Old"]);
    current.analyzerReports = [{ assetId: "other", sourceSpeech: blocked } as never];
    expect(await captions(copy, current)).toEqual(["Old"]);
    current.analyzerReports = [{ assetId: receipt.assetId, sourceSpeech: blocked } as never];
    expect(await captions(copy, current)).toEqual(["Fresh"]);
    expect(speechCaptionDraft(copy, current)).toBeUndefined();
  });
  it("keeps a manual correction editable and selected over machine copies", async () => {
    const { project, workspace, options } = fixture();
    const manual = { ...receipt, provenance: undefined };
    project.sourceSpeech = [manual];
    workspace.projects.push({ ...project, id: "other", sourceSpeech: [blocked] });
    const copy = await duplicateSavedProject(options);
    expect(copy.transcript).toEqual(project.transcript);
    expect(copy.sourceSpeech).toEqual([manual]);
    expect(clippingSpeech(options.getWorkspaceSnapshot(), receipt.assetId)).toBe(copy.sourceSpeech![0]);
  });
});

describe("saved project copies", () => {
  it.each([true, false])(
    "preserves a verified canvas and its independent Undo history (prepared %s)",
    async prepared => {
      const { workspace, project, options } = matchedShort(prepared);
      const original = structuredClone(workspace);
      const copy: EditProject = JSON.parse(
        JSON.stringify(await duplicateSavedProject(options))
      );
      const choice = shortCanvas(copy, workspace.assets)!;
      expect(choice).toEqual({
        ...project.clips[0].canvasMatch,
        sourceProjectId: project.id,
        projectId: copy.id,
      });
      expect(copy.revisions).toHaveLength(1);
      expect(copy.revisions[0].clips).toEqual(copy.clips);
      expect(copy.transcript[0].sourceClipId).toBe(project.clips[0].id);
      const black = setShortCanvas(copy, workspace.assets, choice, false)!;
      expect(shortCanvasColor(black, workspace.assets)).toBeUndefined();
      expect(
        shortCanvasColor(restoreEditorRevision(black, 0), workspace.assets)
      ).toBe("#202936");
      expect(workspace).toEqual(original);
    }
  );

  it("keeps Black on every copied piece and the original derivative owner across copies", async () => {
    const { workspace, project, options, asset } = matchedShort();
    const [clip] = project.clips;
    clip.canvasMatch!.enabled = false;
    project.clips.push({
      ...clip,
      id: clip.id + "-after",
      start: 2,
      duration: 2,
      inPoint: 7,
    });
    clip.duration = 2;
    clip.outPoint = 7;
    const first = await duplicateSavedProject(options);
    const copy = await duplicateSavedProject({
      ...options,
      sourceId: first.id,
    });
    const choice = shortCanvas(copy, workspace.assets)!;
    expect(choice).toMatchObject({
      enabled: false,
      projectId: copy.id,
      sourceProjectId: project.id,
      prepared: { parentId: "parent", clipId: clip.id },
    });
    expect(asset.projectId).toBe(project.id);
    expect(copy.clips[2].canvasMatch).toEqual(choice);
    expect(
      shortCanvasColor(setShortCanvas(copy, [asset], choice, true)!, [asset])
    ).toBe("#202936");
    expect(shortCanvasColor(first, [asset])).toBeUndefined();
    expect(shortCanvasColor(project, [asset])).toBeUndefined();
  });

  it("never revives a stale measurement or accepts a different copy, asset, parent or owner", async () => {
    const { options, project, asset } = matchedShort();
    const copy = await duplicateSavedProject(options);
    const [clip] = copy.clips;
    const match = clip.canvasMatch!;
    expect(shortCanvasColor(copy, [asset])).toBe("#202936");
    for (const delta of [
      { projectId: "project-auto-short-" + "c".repeat(40) },
      { parentAssetId: "other" },
      { size: asset.size + 1 },
    ])
      expect(shortCanvas(copy, [{ ...asset, ...delta }])).toBeUndefined();
    expect(
      shortCanvas({ ...copy, id: "project-" + crypto.randomUUID() }, [asset])
    ).toBeUndefined();
    for (const delta of [
      { projectId: project.id },
      { sourceProjectId: undefined },
      { sourceProjectId: "project-auto-short-" + "c".repeat(40) },
    ]) {
      clip.canvasMatch = { ...match, ...delta };
      expect(shortCanvas(copy, [asset])).toBeUndefined();
    }
    project.clips[0].canvasMatch!.projectId = "stale";
    const stale = await duplicateSavedProject(options);
    expect(stale.clips[0].canvasMatch).toBeUndefined();
    expect(stale.revisions[0].clips[0].canvasMatch).toBeUndefined();
  });

  it("preserves the editable cut, captions, audio, controls and Library links, with one new independent revision", async () => {
    const { options, workspace, project } = fixture();
    const before = structuredClone(project);
    const copy = await duplicateSavedProject(options);
    expect(copy).toMatchObject({
      title: "Copy of Test",
      status: "editing",
      folderId: "work",
      frameRate: 25,
      playhead: 0,
      revisionIndex: 0,
      clips: before.clips,
      transcript: before.transcript,
      trackSettings: before.trackSettings,
      storyBeats: before.storyBeats,
      referenceStyleBrief: before.referenceStyleBrief,
      captionStyle: before.captionStyle,
      activeAssetId: "original",
      sourceSpeech: [
        {
          range: { start: 5, end: 9 },
          segments: before.sourceSpeech![0].segments,
        },
      ],
      proposedChanges: [],
      qualitySignals: [],
    });
    expect(copy.id).not.toBe(project.id);
    expect(copy.revisions).toHaveLength(1);
    expect(copy.revisions[0].id).not.toBe("old");
    expect(copy.revisions[0]).toMatchObject({
      clips: before.clips,
      transcript: before.transcript,
      trackSettings: before.trackSettings,
    });
    expect(JSON.stringify(copy)).not.toContain("original-only");
    expect(copy.editorChat).toBeUndefined();
    expect(copy.lastCommand).toBeUndefined();
    expect(options.getWorkspaceSnapshot().assets).toBe(workspace.assets);
    expect(options.getWorkspaceSnapshot().projects).toEqual([copy, project]);
    copy.clips[0].exposure = -1;
    copy.transcript[0].text = "Variant";
    copy.trackSettings![0].gain = 0;
    copy.sourceSpeech![0].segments[0].text = "Edited";
    expect(copy.revisions[0]).toMatchObject({
      clips: before.clips,
      transcript: before.transcript,
      trackSettings: before.trackSettings,
    });
    expect(project).toEqual(before);
  });

  it("picks up current source changes, keeps previous copies and assigns distinct names and IDs", async () => {
    const { project, options } = fixture();
    project.title = "Today";
    const a = await duplicateSavedProject(options);
    const b = await duplicateSavedProject(options);
    expect([a.title, b.title]).toEqual(["Copy of Today", "Copy of Today (2)"]);
    expect(a.id).not.toBe(b.id);
    expect(a.revisions[0].id).not.toBe(b.revisions[0].id);
    expect(options.getWorkspaceSnapshot().projects).toEqual([b, a, project]);
  });

  it("does not copy a vanished project, another account or brand, or a timeline with unavailable media", async () => {
    const { options, workspace } = fixture();
    await expect(
      duplicateSavedProject({ ...options, sourceId: "gone" })
    ).rejects.toThrow("no longer available");
    await expect(
      duplicateSavedProject({ ...options, owner: "different" })
    ).rejects.toThrow("account or brand");
    await expect(
      duplicateSavedProject({ ...options, brand: "different" })
    ).rejects.toThrow("account or brand");
    workspace.assets[0].status = "processing";
    await expect(duplicateSavedProject(options)).rejects.toThrow("Some media");
    workspace.assets = [];
    await expect(duplicateSavedProject(options)).rejects.toThrow("Some media");
    expect(options.getWorkspaceSnapshot().projects).toHaveLength(1);
  });

  it("rolls back only its own rejected copy and never opens an unacknowledged project", async () => {
    const { options, workspace, project } = fixture();
    await expect(
      duplicateSavedProject({
        ...options,
        updateWorkspace: async (apply, reject) => {
          const pending = apply(workspace);
          const later = { ...project, id: "another" };
          expect(
            reject({ ...pending, projects: [...pending.projects, later] })
              .projects
          ).toEqual([project, later]);
          throw new Error("offline");
        },
      })
    ).rejects.toThrow("offline");
    await expect(
      duplicateSavedProject({
        ...options,
        updateWorkspace: async apply => {
          await options.updateWorkspace(apply);
          return workspace;
        },
      })
    ).rejects.toThrow("Copy not confirmed");
  });

  it("does not open a saved project after changing workspace while the save is pending", async () => {
    const { options } = fixture();
    await expect(
      duplicateSavedProject({
        ...options,
        updateWorkspace: async apply => {
          const stored = await options.updateWorkspace(apply);
          vi.stubGlobal("sessionStorage", { getItem: () => "other" });
          return stored;
        },
      })
    ).rejects.toThrow("account or brand");
  });

  it("keeps owned media signatures and shared audio references on the Library assets only", async () => {
    const { workspace, project, options } = fixture();
    const [picture] = workspace.assets;
    picture.url = "/api/assets/original?signature=temporary";
    picture.provenance = {
      recordId: "asset-seal",
    } as typeof picture.provenance;
    const sound = {
      ...picture,
      id: "shared:cue",
      kind: "audio" as const,
      name: "Chime",
      contentType: "audio/wav",
      url: "/api/catalog/media/cue/media",
      provenance: undefined,
    };
    workspace.assets.push(sound);
    project.clips[1].assetId = sound.id;
    const copy = await duplicateSavedProject(options);
    const after = options.getWorkspaceSnapshot();
    expect(copy.clips.map(c => c.assetId)).toEqual([picture.id, sound.id]);
    expect(copy.revisions[0].clips[1].assetId).toBe(sound.id);
    expect(after.assets[0]).toBe(picture);
    expect(after.assets[1]).toBe(sound);
    expect(JSON.stringify(copy)).not.toMatch(/asset-seal|signature=|\/api\//);
  });

  it("loads the action, title placeholder and recovery messages in each supported interface language", async () => {
    for (const language of INTERFACE_LANGUAGE_CODES) {
      if (language === "en") continue;
      const ui = await loadUiLocale(language);
      for (const key of [
        "Duplicate project",
        "Copy of {{name}}",
        "Some media is unavailable. Check your Library before duplicating this project.",
        "Copy not confirmed. Check Projects before trying again.",
      ]) {
        expect(ui[key], language).toBeTruthy();
        expect(ui[key], language).not.toBe(key);
      }
      expect(ui["Copy of {{name}}"], language).toContain("{{name}}");
    }
  }, 30_000);
});
