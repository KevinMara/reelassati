import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  Asset,
  EditProject,
  WorkspaceDocument,
} from "@contracts/workspace";
import { gradeOnlyTargets } from "@contracts/grade-only";
import { createClippingProject } from "./clipping-project";
import { shortCanvasColor } from "./short-canvas";
import { sampleShortCanvas } from "./short-canvas-sampling";
import { isEditableShort, prepareShortAutoEdit } from "./clipping-auto-edit";
import { platformApi, verifyUploadRequestScope } from "./platform-api";
import { encodeShortMedia } from "./clipping-media";
import { resolveVideoMetadata } from "./media-metadata";
import { planningCues } from "@contracts/planning-speech";
import { buildEditorialSpeechEvidence } from "@contracts/editorial-evidence";

vi.mock("./workspace-scope", () => ({ selectedBrand: () => "default" }));
vi.mock("./platform-api", () => ({
  captureUploadRequestScope: async () => ({
    ownerId: "own",
    ownerEmail: "owner@test.invalid",
    brandId: "default",
  }),
  verifyUploadRequestScope: vi.fn(),
  platformApi: {
    workspace: vi.fn(),
    uploadAsset: vi.fn(),
    downloadAssetBlob: vi.fn(),
  },
}));
vi.mock("./clipping-media", () => ({ encodeShortMedia: vi.fn() }));
vi.mock("./media-metadata", () => ({ resolveVideoMetadata: vi.fn() }));

const source: Asset = {
  id: "original",
  kind: "video",
  name: "Long interview",
  size: 520000,
  duration: 4010,
  width: 1920,
  height: 1080,
  contentType: "video/mp4",
  status: "ready",
  url: "/original",
  createdAt: "",
};
const shortId = "project-short-" + "a".repeat(32);
const make = () =>
  createClippingProject({
    asset: source,
    projectId: shortId,
    title: "Two answers",
    start: 3600,
    end: 3610,
    sourceSpeech: {
      assetId: source.id,
      segments: [
        { id: "outside", start: 8, end: 9, text: "Before" },
        {
          id: "in",
          start: 3601,
          end: 3603,
          text: "Keep this.",
          words: [
            { text: "Keep", start: 3601, end: 3602 },
            { text: "this.", start: 3602, end: 3603 },
          ],
        },
      ],
      provenance: { recordId: "original-only" } as never,
    },
  });
const file = new Blob(["bounded video"], { type: "video/mp4" });
const uploaded = {
  ...source,
  id: "bounded",
  size: file.size,
  duration: undefined,
  url: "/bounded",
};

function harness(initial = make()) {
  let local = {
    revision: 1,
    profile: { email: "owner@test.invalid" },
    projects: [initial],
    assets: [source],
  } as WorkspaceDocument;
  let server = structuredClone(local);
  vi.mocked(platformApi.workspace).mockImplementation(
    async () => ({ workspace: server, capabilities: {} }) as never
  );
  vi.mocked(platformApi.uploadAsset).mockImplementation(async input => {
    const asset = { ...uploaded, name: input.name };
    server = { ...server, assets: [...server.assets, asset] };
    return asset;
  });
  vi.mocked(platformApi.downloadAssetBlob).mockResolvedValue(file);
  vi.mocked(encodeShortMedia).mockResolvedValue({
    blob: file,
    width: 1920,
    height: 1080,
    duration: 10,
  });
  const updateWorkspace = vi.fn(
    async (apply: (state: WorkspaceDocument) => WorkspaceDocument) => {
      local = apply(local);
      server = structuredClone(local);
      return local;
    }
  );
  const run = (signal = new AbortController().signal) =>
    prepareShortAutoEdit({
      short: initial,
      getWorkspaceSnapshot: () => local,
      updateWorkspace,
      signal,
    });
  return {
    run,
    updateWorkspace,
    local: () => local,
    server: () => server,
    change: (project: EditProject) => {
      local = { ...local, projects: [project, ...local.projects.slice(1)] };
    },
  };
}

beforeEach(() => vi.resetAllMocks());

describe("optional bounded Auto-edit", () => {
  it.each([
    [15.78, 41.76, 25.98],
    [19.3, 78.65, 59.35],
    [3600.001, 3601.003, 1.002],
  ])("keeps the exact selected interval %s–%s across both short clocks", async (start, end, duration) => {
    const speech = {
      assetId: source.id,
      segments: [
        { id: "cue", start, end, text: "Yes.", words: [{ text: "Yes.", start, end }] },
      ],
    };
    const short = createClippingProject({
      asset: source, projectId: shortId, title: "Yes", start, end, sourceSpeech: speech,
    });
    const app = harness(short);
    vi.mocked(encodeShortMedia).mockResolvedValue({ blob: file, width: 1920, height: 1080, duration });
    const prepared = await app.run();
    for (const project of [short, prepared]) {
      const clip = project.clips[0];
      expect(project.duration).toBe(duration);
      expect(clip.duration).toBe(duration);
      expect(project.transcript[0]).toMatchObject({
        start: 0, end: duration, words: [{ start: 0, end: duration }],
      });
      expect(gradeOnlyTargets(project, {start: 0, end: duration})).toEqual([clip.id]);
      expect(() => gradeOnlyTargets(project, {start: 0, end: duration + 0.001})).toThrow();
    }
    expect(short.clips[0]).toMatchObject({ inPoint: start, outPoint: end });
    expect(short.sourceSpeech?.[0]).toEqual(speech);
    expect(prepared.clips[0]).toMatchObject({ inPoint: 0, outPoint: duration });
    expect(prepared.sourceSpeech?.[0].segments[0]).toMatchObject({ start: 0, end: duration });
  });

  it("preserves sub-millisecond source and word clocks on a bounded copy", async () => {
    const start = 10.00123, end = 20.99997, at = 11.00001;
    const short = createClippingProject({
      asset: source, projectId: shortId, title: "Keep it exact", start, end,
      sourceSpeech: {
        assetId: source.id,
        segments: [{ id: "cue", start: at, end, text: "Yes.", words: [{ text: "Yes.", start: at, end }] }],
      },
    });
    const app = harness(short);
    const prepared = await app.run();
    for (const project of [short, prepared]) {
      expect(project.duration).toBe(end - start);
      expect(project.transcript[0].words?.[0]).toMatchObject({ start: at - start, end: end - start });
    }
    expect(prepared.clips[0].outPoint).toBe(end - start);
    expect(prepared.sourceSpeech?.[0].segments[0].start).toBe(at - start);
  });

  it("restores only the warning for an older bounded copy with an exact unreviewed source", async () => {
    const parent = make();
    parent.id = "saved-full";
    const own = parent.sourceSpeech![0];
    own.segments = [{id: "spoken", start: 11, end: 13, text: "Bonjour.",
      words: [{text: "Bonjour.", start: 11, end: 13}]}];
    own.provenance = {
      operation: "transcription", origin: "ai-assisted", provider: "Local browser",
      model: "onnx-community/whisper-base_timestamped", recordId: "test-local",
      marking: {status: "verified"},
    } as never;
    own.localRecognition = { language: "mul", revision: "speech-passages-v1" };
    const short = createClippingProject({
      asset: source, projectId: shortId, title: "Keep my title", start: 10, end: 20,
      sourceSpeech: own, keepFullSourceSpeech: false,
    });
    delete short.sourceSpeech![0].multilingualReview;
    const before = structuredClone(short);
    const app = harness(short);
    app.local().projects.push(parent);
    app.server().projects.push(structuredClone(parent));
    const first = await app.run();
    const second = await app.run();
    expect(first.id).toBe(second.id);
    expect(encodeShortMedia).toHaveBeenCalledOnce();
    expect(short).toEqual(before);
    expect(first.sourceSpeech![0]).toEqual({
      assetId: "bounded", segments: expect.any(Array), multilingualReview: true,
    });
  });
  it.each([true, false])("preserves only the review caution on the new media (full take %s)", async full => {
    for (const status of ["not-reviewed", "approved"]) {
      const short = createClippingProject({
        asset: source, projectId: shortId, title: "Mixed", start: 3600, end: 3610,
        keepFullSourceSpeech: full,
        sourceSpeech: {
          ...make().sourceSpeech![0],
          localRecognition: { language: "mul", revision: "speech-passages-v1" },
          provenance: {
            operation: "transcription", origin: "ai-assisted", provider: "Local browser",
            model: "onnx-community/whisper-base_timestamped", recordId: "original-only",
            marking: {status: "verified"}, humanReview: {status},
          } as never,
        },
      });
      const original = structuredClone(short);
      const next = await harness(short).run();
      expect(short).toEqual(original);
      const caution = status === "not-reviewed";
      for (const project of [short, next]) {
        const rows = buildEditorialSpeechEvidence(project);
        expect(planningCues(project, rows, true).reviewClips).toEqual(caution ? ["clip-" + shortId] : []);
        expect(planningCues(project, rows, false).reviewClips).toEqual([]);
      }
      const bounded = next.sourceSpeech![0];
      expect(bounded).toEqual({assetId: "bounded", segments: expect.any(Array),
        ...(caution && { multilingualReview: true })});
      expect(bounded.segments).toMatchObject([{ start: 1, end: 3, text: "Keep this." }]);
    }
  });
  it.each(["local", "remote", "report"])("refuses a clipped copy after a %s rejection before encoding", async where => {
    const original = make();
    const short = createClippingProject({
      asset: source, projectId: shortId, title: original.title, start: 3600, end: 3610,
      sourceSpeech: original.sourceSpeech![0], keepFullSourceSpeech: false,
    });
    const app = harness(short);
    original.id = "parent";
    original.sourceSpeech![0].provenance = {
      recordId: "original-only", humanReview: { status: "rejected" },
    } as never;
    expect(short.sourceSpeech![0].parentSpeechRecordId).toBe("original-only");
    expect(short.sourceSpeech![0].provenance).toBeUndefined();
    if (where === "report")
      app.local().analyzerReports = [{ assetId: source.id, sourceSpeech: original.sourceSpeech![0] }] as never;
    else (where === "local" ? app.local() : app.server()).projects.push(original);
    await expect(app.run()).rejects.toThrow("short changed");
    expect(encodeShortMedia).not.toHaveBeenCalled();
    expect(platformApi.uploadAsset).not.toHaveBeenCalled();
    expect(app.updateWorkspace).not.toHaveBeenCalled();
  });

  it("keeps a different recording even when its receipt identifier is the same", async () => {
    const other = make();
    other.id = "unrelated-recording";
    other.sourceSpeech![0].assetId = "other-asset";
    other.sourceSpeech![0].provenance = {
      recordId: "original-only", humanReview: { status: "rejected" },
    } as never;
    const app = harness();
    app.local().projects.push(other);
    const copy = await app.run();
    expect(copy.sourceSpeech![0].segments[0].text).toBe("Keep this.");
    expect(copy.sourceSpeech![0].provenance).toBeUndefined();
  });

  it("uses the short's own scoped transcript without transferring its original range or provenance", async () => {
    const short = make();
    const own = short.sourceSpeech![0];
    own.range = { start: 3600, end: 3610 };
    own.segments = [
      { id: "custom", start: 3602, end: 3603, text: "Custom title" },
    ];
    const app = harness(short);
    app.local().projects.push({ ...make(), id: "different-transcript" });
    const target = await app.run();
    expect(target.sourceSpeech).toEqual([
      {
        assetId: uploaded.id,
        segments: [{ id: "custom", start: 2, end: 3, text: "Custom title" }],
      },
    ]);
    expect(short.sourceSpeech![0].range).toEqual({ start: 3600, end: 3610 });
  });

  it("borrows matching full source words when an original short was expanded beyond its scoped record", async () => {
    const short = make();
    const full = make();
    full.id = "full-record";
    full.sourceSpeech![0].segments.push({
      id: "later",
      start: 3611,
      end: 3612,
      text: "Next point",
    });
    short.sourceSpeech![0].range = { start: 3600, end: 3610 };
    short.sourceSpeech![0].segments = short.sourceSpeech![0].segments.slice(1);
    short.clips[0].outPoint = 3613;
    short.clips[0].duration = short.duration = 13;
    const app = harness(short);
    const wrong = structuredClone(full);
    wrong.id = "unrelated-words";
    wrong.sourceSpeech![0].segments[1].text = "Different source transcription";
    app.local().projects.push(wrong, full);
    vi.mocked(encodeShortMedia).mockResolvedValue({
      blob: file,
      width: 1920,
      height: 1080,
      duration: 13,
    });
    const target = await app.run();
    expect(target.sourceSpeech![0].segments.map(x => x.text)).toEqual([
      "Keep this.",
      "Next point",
    ]);
    expect(target.sourceSpeech![0].range).toBeUndefined();
  });
  it("uses only the selected ten seconds of an hour-long original and drops old provenance", async () => {
    const short = make();
    short.clips[0].volume = 0.6;
    short.transcript[0].text = "My editor caption";
    short.sourceReviews = [{ assetId: source.id }] as never;
    short.transcriptProvenance = { recordId: "original-projection" } as never;
    const existing = structuredClone(short);
    const app = harness(short);
    const version = await app.run();
    expect(encodeShortMedia).toHaveBeenCalledWith(
      source,
      3600,
      3610,
      expect.any(AbortSignal),
      expect.objectContaining({ ownerId: "own" })
    );
    expect(isEditableShort(short)).toBe(true);
    expect(isEditableShort(version)).toBe(false);
    expect(version.clips[0]).toMatchObject({
      assetId: uploaded.id,
      inPoint: 0,
      outPoint: 10,
      start: 0,
      volume: 0.6,
    });
    expect(version.sourceSpeech).toEqual([
      {
        assetId: uploaded.id,
        segments: [
          {
            id: "in",
            start: 1,
            end: 3,
            text: "Keep this.",
            words: [
              { text: "Keep", start: 1, end: 2 },
              { text: "this.", start: 2, end: 3 },
            ],
          },
        ],
      },
    ]);
    expect(version.transcript).toEqual(short.transcript);
    expect(version.transcriptProvenance).toBeUndefined();
    expect(version.sourceReviews).toEqual([]);
    expect(app.local().projects.find(p => p.id === short.id)).toEqual(existing);
    expect(app.local().assets.find(a => a.id === uploaded.id)).toMatchObject({
      duration: 10,
      parentAssetId: source.id,
      projectId: version.id,
    });
    const reopened = await app.run();
    expect(reopened).toEqual(version);
    expect(platformApi.uploadAsset).toHaveBeenCalledTimes(1);
    expect(encodeShortMedia).toHaveBeenCalledTimes(1);
  });

  it("uses the current original edits and preserves prior saved Auto-edit versions", async () => {
    const app = harness();
    const first = await app.run();
    const original = make();
    original.title = "New direction";
    app.change(original);
    // Keep the first prepared version in the normal project list.
    app.local().projects.push(first);
    const second = await app.run();
    expect(second.id).not.toBe(first.id);
    expect(second.title).toContain(original.title);
    expect(app.local().projects).toContain(first);
  });

  it("does not apply an obsolete range if the original changed during encoding", async () => {
    const app = harness();
    vi.mocked(encodeShortMedia).mockImplementationOnce(async () => {
      const changed = make();
      changed.clips[0].outPoint = 3608;
      app.change(changed);
      return { blob: file, width: 1920, height: 1080, duration: 10 };
    });
    await expect(app.run()).rejects.toThrow("short changed");
    expect(platformApi.uploadAsset).not.toHaveBeenCalled();
    expect(app.updateWorkspace).not.toHaveBeenCalled();
  });

  it("reconciles an uploaded file before retrying an interrupted project save", async () => {
    const app = harness();
    app.updateWorkspace.mockRejectedValueOnce(new Error("offline"));
    await expect(app.run()).rejects.toThrow("offline");
    const version = await app.run();
    expect(version.clips[0].assetId).toBe(uploaded.id);
    expect(platformApi.downloadAssetBlob).toHaveBeenCalledTimes(1);
    expect(platformApi.uploadAsset).toHaveBeenCalledTimes(1);
    expect(app.local().projects).toHaveLength(2);
  });

  it("reconciles a successful optimistic file save without repurchasing or re-encoding", async () => {
    const app = harness();
    expect((await Promise.all([app.run(), app.run()])).map(p => p.id)).toEqual([
      expect.any(String),
      expect.any(String),
    ]);
    expect(platformApi.uploadAsset).toHaveBeenCalledTimes(1);
    expect(app.local().projects).toHaveLength(2);
  });

  it("does not upload after cancellation or an account change", async () => {
    const app = harness();
    const job = new AbortController();
    job.abort();
    await expect(app.run(job.signal)).rejects.toThrow();
    vi.mocked(verifyUploadRequestScope).mockRejectedValueOnce(
      new Error("account changed")
    );
    await expect(app.run()).rejects.toThrow("account changed");
    expect(platformApi.uploadAsset).not.toHaveBeenCalled();
    expect(app.updateWorkspace).not.toHaveBeenCalled();
  });
});

describe("a short edited in another tab", () => {
  it.each(["words", "range", "removed", "unrelated"])(
    "stops before encoding a workspace already behind a %s change",
    async change => {
      const app = harness();
      const saved = app.server();
      saved.revision++;
      if (change === "words") saved.projects[0].transcript[0].text = "Correction";
      if (change === "range") saved.projects[0].clips[0].inPoint++;
      if (change === "removed") saved.projects = [];
      const message = change === "unrelated" ? "newer workspace" :
        change === "removed" ? "no longer available" : "short changed";
      await expect(app.run()).rejects.toThrow(message);
      expect(encodeShortMedia).not.toHaveBeenCalled();
      expect(platformApi.uploadAsset).not.toHaveBeenCalled();
      expect(app.updateWorkspace).not.toHaveBeenCalled();
    }
  );

  it.each(["transcript", "source words", "rejection", "remote asset", "local asset", "profile"])(
    "catches a %s change while encoding, before sending any bytes",
    async change => {
      const app = harness();
      vi.mocked(encodeShortMedia).mockImplementationOnce(async () => {
        const saved = app.server();
        const current = saved.projects[0];
        if (change === "transcript") current.transcript[0].text = "Correction";
        if (change === "source words")
          current.sourceSpeech![0].segments[1].words![0].text = "Different";
        if (change === "rejection")
          current.sourceSpeech![0].provenance!.humanReview = { status: "rejected" } as never;
        if (change === "remote asset") saved.assets[0].createdAt = "replacement";
        if (change === "local asset") app.local().assets = [{ ...source, size: 77 }];
        if (change === "profile") saved.revision++;
        return { blob: file, width: 1920, height: 1080, duration: 10 };
      });
      await expect(app.run()).rejects.toThrow(
        change === "profile" ? "newer workspace" : "short changed"
      );
      expect(platformApi.uploadAsset).not.toHaveBeenCalled();
      expect(app.updateWorkspace).not.toHaveBeenCalled();
    }
  );

  it("allows local edits acknowledged during encoding and fresh signed links", async () => {
    const app = harness();
    app.local().projects[0].clips[0].volume = 0.62;
    vi.mocked(encodeShortMedia).mockImplementationOnce(async () => {
      app.server().assets[0].url = "/renewed";
      app.server().projects = structuredClone(app.local().projects);
      app.server().revision = app.local().revision = 2;
      return { blob: file, width: 1920, height: 1080, duration: 10 };
    });
    const version = await app.run();
    expect(version.clips[0].volume).toBe(0.62);
    expect(platformApi.workspace).toHaveBeenCalledTimes(2);
    const [first, second] = vi.mocked(platformApi.workspace).mock.invocationCallOrder;
    const encode = vi.mocked(encodeShortMedia).mock.invocationCallOrder[0];
    const upload = vi.mocked(platformApi.uploadAsset).mock.invocationCallOrder[0];
    expect(first).toBeLessThan(encode);
    expect(encode).toBeLessThan(second);
    expect(second).toBeLessThan(upload);
    expect(upload).toBeLessThan(app.updateWorkspace.mock.invocationCallOrder[0]);
  });

  it("keeps an export-kind source usable after measuring missing metadata", async () => {
    const app = harness();
    const item = { ...source, kind: "export" as const, duration: undefined };
    app.local().assets = [item];
    app.server().assets = [{ ...item }];
    vi.mocked(resolveVideoMetadata).mockResolvedValueOnce(source);
    expect((await app.run()).clips[0].assetId).toBe(uploaded.id);
    expect(platformApi.uploadAsset).toHaveBeenCalledOnce();
  });

  it("recovers a failed optimistic save against its original uploaded file", async () => {
    const app = harness();
    app.updateWorkspace.mockImplementationOnce(async apply => {
      Object.assign(app.local(), apply(app.local()));
      throw new Error("offline");
    });
    await expect(app.run()).rejects.toThrow("offline");
    const prepared = await app.run();
    expect(prepared.clips[0].assetId).toBe(uploaded.id);
    expect(encodeShortMedia).toHaveBeenCalledOnce();
    expect(platformApi.uploadAsset).toHaveBeenCalledOnce();
    expect(app.server().projects).toHaveLength(2);
  });

  it("reopens a confirmed identical version after a lost response without writing again", async () => {
    const app = harness();
    const prepared = await app.run();
    app.server().revision++;
    app.server().assets.forEach(a => { a.url += "?renewed"; });
    expect(await app.run()).toEqual(prepared);
    expect(app.updateWorkspace).toHaveBeenCalledOnce();
    expect(encodeShortMedia).toHaveBeenCalledOnce();
    expect(platformApi.uploadAsset).toHaveBeenCalledOnce();
  });

  it("keeps a legacy prepared edit without Library associations by its original clip", async () => {
    const app = harness();
    const prepared = await app.run();
    for (const workspace of [app.local(), app.server()]) {
      const file = workspace.assets.find(a => a.id === uploaded.id)!;
      delete file.projectId;
      delete file.parentAssetId;
    }
    expect(await app.run()).toEqual(prepared);
    expect(encodeShortMedia).toHaveBeenCalledOnce();
  });

  it("stops a second tab which prepared the same copy while the first was encoding", async () => {
    const app = harness();
    const initial = structuredClone(app.local());
    await app.run();
    const prepared = structuredClone(app.server());
    Object.assign(app.local(), initial);
    Object.assign(app.server(), structuredClone(initial));
    vi.mocked(encodeShortMedia).mockImplementationOnce(async () => {
      Object.assign(app.server(), prepared);
      app.server().revision++;
      return { blob: file, width: 1920, height: 1080, duration: 10 };
    });
    await expect(app.run()).rejects.toThrow("prepared in another tab");
    expect(platformApi.uploadAsset).toHaveBeenCalledOnce();
    expect(app.updateWorkspace).toHaveBeenCalledOnce();
  });

  it.each(["file", "version"])(
    "does not open a stale prepared %s or overwrite the new copy",
    async changed => {
      const app = harness();
      const prior = await app.run();
      if (changed === "file")
        app.server().assets.find(a => a.id === uploaded.id)!.size++;
      else app.server().projects.find(p => p.id === prior.id)!.title = "Renamed";
      await expect(app.run()).rejects.toThrow(
        changed === "file" ? "short changed" : "another tab"
      );
      expect(platformApi.uploadAsset).toHaveBeenCalledOnce();
      expect(encodeShortMedia).toHaveBeenCalledOnce();
      expect(app.updateWorkspace).toHaveBeenCalledOnce();
    }
  );
});

describe("local canvas evidence without a second transfer", () => {
  const localFile = new File(["my upload"], "input.mp4", { type: "video/mp4" });
  const a = { ...source, createdAt: "source", size: localFile.size };
  const upload = { id: a.id, createdAt: a.createdAt, file: localFile };
  let delay = 0;
  let loads = 0;

  beforeEach(() => {
    delay = loads = 0;
    const pixels = new Uint8ClampedArray(320 * 180 * 4);
    for (let i=0; i<pixels.length; i+=4) pixels.set([34,39,50,255],i);
    pixels.fill(255,320*40*4+200,320*40*4+800);
    class Video extends EventTarget {
      videoWidth=1920;
      videoHeight=1080;
      duration=10;
      t=0;
      set src(url:string) {
        expect(url).toBe("blob:current");
        loads++;
        this.dispatchEvent(new Event("loadedmetadata"));
      }
      set currentTime(t:number) {
        this.t=t;
        this.dispatchEvent(new Event("seeked"));
      }
      removeAttribute() {}
      load() {}
    }
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:current");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.stubGlobal("document", {createElement: (tag:string) => tag === "video"
      ? new Video() : {getContext:()=>({drawImage(){},getImageData:()=>({
        data:pixels,width:320,height:180,
      })})}});
    vi.stubGlobal("VideoFrame", class {
      timestamp:number;
      constructor(v:Video){this.timestamp=(v.t+delay)*1e6;}
      close(){}
    });
    vi.stubGlobal("fetch",vi.fn());
  });
  afterEach(() => {vi.restoreAllMocks();vi.unstubAllGlobals();});

  it("uses only the selected local file even before the signed player is ready", async () => {
    const signal = new AbortController().signal;
    const local = {...a,duration:10};
    const run = (item:typeof upload) => sampleShortCanvas(local,null,[],shortId,0,10,signal,item);
    expect(await run({...upload,id:"other"})).toBeUndefined();
    expect(await run({...upload,createdAt:"another"})).toBeUndefined();
    expect(await run({...upload,file:new File([],"wrong.mp4")})).toBeUndefined();
    expect(loads).toBe(0);
    expect((await run(upload))?.color).toBe("#222732");
    delay=1;
    expect(await run(upload)).toBeUndefined();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("measures the encoded short on its own clock and preserves subtitle ownership", async () => {
    const app = harness();
    vi.mocked(platformApi.uploadAsset).mockResolvedValueOnce({...uploaded,createdAt:"fresh"});
    const p = await app.run();
    const [picture]=p.clips;
    const assets=app.local().assets;
    expect(picture.id).toBe(p.transcript[0].sourceClipId);
    expect(shortCanvasColor(p,assets)).toBe("#222732");
    expect(shortCanvasColor({...p,clips:[{...picture,id:"elsewhere"}]},assets)).toBeUndefined();
    expect(shortCanvasColor(p,assets.map(x=>({...x,parentAssetId:"elsewhere"})))).toBeUndefined();
    expect(await app.run()).toEqual(p);
    expect(loads).toBe(1);
    expect(platformApi.downloadAssetBlob).not.toHaveBeenCalled();
    expect(platformApi.uploadAsset).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never revives a black choice on the new version", async () => {
    const original=make();
    original.clips[0].canvasMatch={source:"old",projectId:original.id,
      from:3600,to:3610,enabled:false,color:"#222732"};
    const app=harness(original);
    vi.mocked(platformApi.uploadAsset).mockResolvedValueOnce({...uploaded,createdAt:"fresh"});
    const result=await app.run();
    expect(result.clips[0].canvasMatch).toBeUndefined();
    expect(original.clips[0].canvasMatch.enabled).toBe(false);
    expect(loads).toBe(0);
  });
});
