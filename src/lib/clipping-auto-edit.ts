import type {
  Asset,
  EditProject,
  TimelineClip,
  WorkspaceDocument,
} from "@contracts/workspace";
import { needsMultilingualReview, shortCaptions, shortOffset } from "./clipping-project";
import { sampleOwnedCanvas } from "./short-canvas-sampling";
import { shortCanvas } from "./short-canvas";
import { encodeShortMedia } from "./clipping-media";
import { reportSpeechRows, savedSourceSpeech, sourceSpeechEligibility, withBoundedReview } from "@contracts/source-speech";
import {
  captureUploadRequestScope,
  platformApi,
  verifyUploadRequestScope,
  type UploadRequestScope,
} from "./platform-api";
import { selectedBrand } from "./workspace-scope";
import { resolveVideoMetadata } from "./media-metadata";

type Options = {
  short: EditProject;
  getWorkspaceSnapshot: () => WorkspaceDocument;
  updateWorkspace: (
    update: (current: WorkspaceDocument) => WorkspaceDocument
  ) => Promise<WorkspaceDocument>;
  signal: AbortSignal;
};

export const isEditableShort = (project: Pick<EditProject, "id">) =>
  /^project-short-[0-9a-f]{32}$/.test(project.id);

function originalAssetId(short: EditProject, originalId = short.id) {
  const clipId = `clip-${originalId}`;
  const original =
    short.clips.find(clip => clip.id === clipId) ??
    short.revisions
      .flatMap(revision => revision.clips)
      .find(clip => clip.id === clipId);
  return original?.assetId;
}

async function sourceRange(
  short: EditProject,
  assets: Asset[],
  signal: AbortSignal
) {
  const found = assets.find(item => item.id === originalAssetId(short));
  if (!found || found.status !== "ready")
    throw new Error("The original short source is no longer available.");
  const originalFile = { ...found };
  const asset = found.duration
    ? found
    : await resolveVideoMetadata({ ...found, kind: "video" }, signal);
  const clips = short.clips.filter(clip => clip.assetId === asset.id);
  if (!clips.length)
    throw new Error("The original short source is no longer available.");
  const start = Math.min(...clips.map(clip => clip.inPoint));
  const end = Math.max(...clips.map(clip => clip.outPoint));
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end <= start ||
    !asset.duration ||
    end > asset.duration + 0.000001
  ) {
    throw new Error("Choose times within the source video.");
  }
  if (end - start > 30 * 60)
    throw new Error("Choose a short of 30 minutes or less for Auto-edit.");
  return { asset, originalFile, start, end };
}

// Project metadata, navigation, billing receipts and server-rehydrated evidence
// must not generate a second version for a saved edit the user never changed.
function editSignature(short: EditProject) {
  return JSON.stringify(
    [
      short.id,
      short.title,
      short.clips,
      short.transcript,
      short.duration,
      short.aspectRatio,
      short.frameRate,
      short.trackSettings,
      short.captionStyle,
      short.captionAppearance,
      short.storyBeats,
      short.referenceStyleBrief,
      short.editStyleTemplate,
      short.sourceSpeech?.map(record => ({
        assetId: record.assetId,
        ...(needsMultilingualReview(record) && { multilingualReview: true }),
        segments: record.segments.filter(segment =>
          short.clips.some(
            clip =>
              clip.assetId === record.assetId &&
              clip.inPoint < segment.end &&
              segment.start < clip.outPoint
          )
        ),
      })),
    ],
    (_key, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map(key => [key, value[key]])
          )
        : value
  );
}

async function digest(bytes: ArrayBuffer) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    byte => byte.toString(16).padStart(2, "0")
  ).join("");
}

function boundedVersion(
  short: EditProject,
  versionId: string,
  originalId: string,
  asset: Asset,
  start: number,
  end: number
) {
  const copy = structuredClone(short);
  const span: TimelineClip = {
    ...short.clips.find(clip => clip.assetId === originalId)!,
    start: 0,
    inPoint: start,
    outPoint: end,
    duration: shortOffset(end, start),
    speed: 1,
  };
  const clips = copy.clips.map(clip =>
    clip.assetId !== originalId
      ? clip
      : {
          ...clip,
          assetId: asset.id,
          canvasMatch: undefined,
          inPoint: shortOffset(clip.inPoint, start),
          outPoint: shortOffset(clip.outPoint, start),
        }
  );
  const sourceSpeech = copy.sourceSpeech?.map(record => {
    if (record.assetId !== originalId) return record;
    const segments = shortCaptions(record, span).map(segment => {
      const words = { ...segment };
      delete words.sourceClipId;
      return words;
    });
    return {
      assetId: asset.id, segments,
      ...(needsMultilingualReview(record) && { multilingualReview: true as const }),
    };
  });
  const now = new Date().toISOString();
  return {
    ...copy,
    id: versionId,
    title: `${short.title} · Auto-edit`,
    status: "editing" as const,
    createdAt: now,
    updatedAt: now,
    playhead: 0,
    clips,
    sourceSpeech,
    activeAssetId:
      copy.activeAssetId === originalId ? asset.id : copy.activeAssetId,
    sourceReviews: copy.sourceReviews?.filter(
      review => review.assetId !== originalId
    ),
    editorChat: undefined,
    analyzerOptimization: undefined,
    transcriptProvenance: undefined,
    proposedChanges: [],
    qualitySignals: [],
    revisions: [],
    revisionIndex: undefined,
    lastCommand: undefined,
  };
}

function checkSpeech(short: EditProject, assetId: string, workspace: WorkspaceDocument) {
  const eligible = sourceSpeechEligibility(short, assetId, workspace.projects,
    (workspace.analyzerReports ?? []).flatMap(report =>
      report.assetId === assetId && report.sourceSpeech ? [report.sourceSpeech] : []
    )
  );
  // A bounded short loses the original's provenance at encoding. Enforce
  // rejection here, including when another tab reviewed a copied receipt.
  if (short.sourceSpeech?.some(row => row.assetId === assetId && !eligible(row)))
    throw new Error("The short changed during preparation. Open its latest version and try again.");
  return eligible;
}

function currentShort(
  workspace: WorkspaceDocument,
  id: string,
  scope: UploadRequestScope
) {
  if (
    workspace.profile.email.toLowerCase() !== scope.ownerEmail ||
    selectedBrand(scope.ownerEmail) !== scope.brandId
  ) {
    throw new Error(
      "Your account or brand changed. Reopen the intended workspace."
    );
  }
  const short = workspace.projects.find(item => item.id === id);
  if (!short || !isEditableShort(short))
    throw new Error("The original short source is no longer available.");
  const assetId = originalAssetId(short);
  if (!assetId) return short;
  const eligible = checkSpeech(short, assetId, workspace);
  const own = short.sourceSpeech?.find(record => record.assetId === assetId);
  const bounds = own?.range;
  if (
    own &&
    (!bounds ||
      short.clips
        .filter(clip => clip.assetId === assetId)
        .every(
          clip => bounds.start <= clip.inPoint && bounds.end >= clip.outPoint
        ))
  ) {
    const projected = withBoundedReview(own, workspace.projects, reportSpeechRows(workspace.analyzerReports));
    return projected === own ? short : {
      ...short, sourceSpeech: short.sourceSpeech?.map(row => row === own ? projected : row),
    };
  }
  const others =
    short.sourceSpeech?.filter(record => record.assetId !== assetId) ?? [];
  const withoutPartial = { ...short, sourceSpeech: others };
  // An expanded short may borrow the same full transcript. Different custom
  // transcripts can refer to the same asset, so match the known original lines.
  const compatible = workspace.projects.filter(project =>
    project.sourceSpeech?.some(record => record.assetId === assetId)
  ).map(project => ({
    ...project,
    sourceSpeech: project.sourceSpeech?.filter(record =>
      record.assetId === assetId && eligible(record) &&
      (!own || own.segments.every(segment =>
        record.segments.some(full => full.start === segment.start &&
          full.end === segment.end && full.text === segment.text)
      ))
    ),
  }));
  const shared = savedSourceSpeech(withoutPartial, assetId, compatible);
  return shared
    ? { ...short, sourceSpeech: [...others, shared] }
    : withoutPartial;
}

const shortChanged = () => new Error(
  "The short changed during preparation. Open its latest version and try again."
);

// Library display fields and signed media URLs can change without replacing
// the source. Never bind a prepared range to another file under the same ID.
function sameFile(assets: Asset[], expected: Asset) {
  const matches = assets.filter(item => item.id === expected.id);
  const actual = matches[0];
  return matches.length === 1 && actual.status === "ready" &&
    actual.kind === expected.kind && actual.size === expected.size &&
    actual.contentType === expected.contentType && actual.createdAt === expected.createdAt &&
    (!actual.width || !expected.width || actual.width === expected.width) &&
    (!actual.height || !expected.height || actual.height === expected.height) &&
    (!actual.duration || !expected.duration ||
      Math.abs(actual.duration - expected.duration) <= 0.002);
}

const preparing = new Map<string, Promise<EditProject>>();

export async function prepareShortAutoEdit({
  short,
  getWorkspaceSnapshot,
  updateWorkspace,
  signal,
}: Options): Promise<EditProject> {
  const scope = await captureUploadRequestScope();
  signal.throwIfAborted();
  const snapshot = getWorkspaceSnapshot();
  const original = currentShort(snapshot, short.id, scope);
  const signature = editSignature(original);
  const key = await digest(new TextEncoder().encode(signature).buffer);
  const versionId = `project-auto-short-${key.slice(0, 40)}`;
  const { asset, originalFile, start, end } = await sourceRange(
    original,
    snapshot.assets,
    signal
  );
  function checkLocal(local: WorkspaceDocument) {
    signal.throwIfAborted();
    if (
      editSignature(currentShort(local, short.id, scope)) !== signature ||
      !sameFile(local.assets, originalFile)
    ) throw shortChanged();
  }

  let firstSavedEdit: string | undefined;
  async function checkWorkspace() {
    signal.throwIfAborted();
    await verifyUploadRequestScope(scope);
    const server = (await platformApi.workspace(scope)).workspace;
    const local = getWorkspaceSnapshot();
    checkLocal(local);
    const remote = currentShort(server, short.id, scope);
    checkSpeech(original, asset.id, server);
    if (!sameFile(server.assets, originalFile)) throw shortChanged();

    // The user can intentionally prepare a local edit not yet acknowledged
    // on this revision. A different edit arriving while encoding is unsafe.
    const remoteEdit = editSignature(remote);
    if (
      remoteEdit !== signature &&
      (server.revision > local.revision ||
        (firstSavedEdit !== undefined && firstSavedEdit !== remoteEdit))
    ) throw shortChanged();
    firstSavedEdit = remoteEdit;
    const localVersion = local.projects.find(item => item.id === versionId);
    const saved = server.projects.find(item => item.id === versionId);
    if (saved && (!localVersion || editSignature(saved) !== editSignature(localVersion)))
      throw new Error(
        "This short was prepared in another tab. Reload the workspace to open it."
      );
    // An upload is independent of the optimistic project save. Don't leave
    // an extra Library file when the workspace write would already conflict.
    // When just the acknowledgement was lost, opening the matching version
    // and its verified file is read-only and needs no retry of the upload.
    if (!saved && server.revision > local.revision)
      throw new Error("A newer workspace copy exists.");
    if (localVersion) {
      const preparedId = originalAssetId(localVersion, short.id);
      const file = local.assets.find(item =>
        preparedId ? item.id === preparedId :
          item.projectId === versionId && item.parentAssetId === asset.id
      );
      // Don't open a broken copy or overwrite a prepared edit whose file
      // disappeared. A failed optimistic save is recoverable only on the
      // same already uploaded recording.
      if (!file || !sameFile(server.assets, file)) throw shortChanged();
    }
    return { server, localVersion, saved };
  }

  const prepare = async () => {
    const { localVersion, saved } = await checkWorkspace();
    if (saved && localVersion) return localVersion;
    // The workspace provider applies changes optimistically. If its remote save
    // failed, retry the same uploaded file and current version before encoding.
    if (localVersion) {
      const restored = await updateWorkspace(current => {
        checkLocal(current);
        return current;
      });
      const version = restored.projects.find(item => item.id === versionId);
      if (!version) throw shortChanged();
      return version;
    }
    checkLocal(getWorkspaceSnapshot());
    const media = await encodeShortMedia(asset, start, end, signal, scope);
    checkLocal(getWorkspaceSnapshot());
    const hash = await digest(await media.blob.arrayBuffer());
    const name = `Auto-edit · ${key.slice(0, 16)}-${hash}.mp4`;
    // Encoding can outlast an edit or deletion in a different tab.
    const latest = await checkWorkspace();
    if (latest.localVersion) {
      if (!latest.saved) throw shortChanged();
      return latest.localVersion;
    }
    // A previous upload can survive an interrupted save. Only reuse the owned
    // file after checking its actual content against the newly encoded source.
    const prior = latest.server.assets.find(
      item =>
        item.name === name &&
        item.status === "ready" &&
        item.size === media.blob.size
    );
    let uploaded: Asset | undefined;
    if (prior) {
      const candidate = await platformApi.downloadAssetBlob(prior.id, signal, {
        scope,
      });
      if ((await digest(await candidate.arrayBuffer())) === hash)
        uploaded = prior;
    }
    checkLocal(getWorkspaceSnapshot());
    const file = new File([media.blob], name, { type: "video/mp4" });
    uploaded ??= await platformApi.uploadAsset(
      file,
      "video",
      undefined,
      undefined,
      { scope, signal }
    );
    const derivative: Asset = {
      ...uploaded,
      name: `${original.title} · Auto-edit.mp4`,
      width: media.width,
      height: media.height,
      duration: media.duration,
      parentAssetId: asset.id,
      projectId: versionId,
    };
    const version = boundedVersion(
      original,
      versionId,
      asset.id,
      derivative,
      start,
      end
    );
    signal.throwIfAborted();
    // Only the newly encoded, untouched source range is eligible. Keep the
    // old clip ID because captions refer to it. Never migrate the old swatch.
    const [picture] = version.clips;
    if (version.clips.length === 1 && picture.id === "clip-" + original.id &&
        picture.track === "video" && picture.fit === "contain" && !picture.locked &&
        !picture.hidden && !picture.visual && version.aspectRatio === "9:16" &&
        version.transcript.length && !original.revisions.length && !original.editStyleTemplate &&
        (!original.clips[0].canvasMatch || shortCanvas(original,[asset])?.enabled)) {
      const match = await sampleOwnedCanvas(derivative,media.blob,[],versionId,0,picture.outPoint,signal);
      if (match) {
        picture.canvasMatch = { ...match, prepared: { clipId: picture.id, parentId: asset.id } };
        if (!shortCanvas(version,[derivative])) delete picture.canvasMatch;
      }
      signal.throwIfAborted();
    }
    await verifyUploadRequestScope(scope);
    const reconciled = await updateWorkspace(current => {
      checkLocal(current);
      return {
        ...current,
        assets: [
          derivative,
          ...current.assets.filter(item => item.id !== derivative.id),
        ],
        projects: [
          version,
          ...current.projects.filter(item => item.id !== versionId),
        ],
      };
    });
    const stored = reconciled.projects.find(item => item.id === versionId);
    if (!stored)
      throw new Error("The original short source is no longer available.");
    return stored;
  };
  const lock = `reel-short-${scope.ownerId}-${scope.brandId}-${versionId}`;
  if (typeof navigator !== "undefined" && navigator.locks)
    return navigator.locks.request(lock, { signal }, prepare);
  const pending = preparing.get(lock);
  if (pending) {
    const prepared = await pending;
    signal.throwIfAborted();
    await verifyUploadRequestScope(scope);
    checkLocal(getWorkspaceSnapshot());
    return prepared;
  }
  const task = prepare().finally(() => preparing.delete(lock));
  preparing.set(lock, task);
  return task;
}
