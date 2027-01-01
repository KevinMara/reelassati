import { delegatesEditChoices } from "@contracts/automatic-direction";
import { normalizeVisual } from "@contracts/clip-visual";
import { isNumericGrade } from "@contracts/grade-only";
import { plainPicture } from "@contracts/title-surface";
import type {
  Asset,
  EditOperation,
  EditProject,
  TimelineClip,
  WorkspaceDocument,
} from "@contracts/workspace";

type Sample = {
  time: number;
  image?: Pick<ImageData, "data" | "width" | "height">;
};

/** Cheap veto using the existing light samples. A centered, full-height
 * rectangle is a reason to check the original, never authority to crop it. */
export function possiblePillarbox(samples: Sample[], duration: number) {
  return (
    samples.length === 12 &&
    samples.every(({ image, time }, index) => {
      if (!image || !(Math.abs(time - (duration * (index + 0.5)) / 12) < 0.12))
        return false;
      const { width, height, data } = image;
      if (
        width > 240 ||
        width < 120 ||
        height < 60 ||
        width < height * 1.3 ||
        data.length !== width * height * 4
      )
        return false;
      const lit = new Uint16Array(width);
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) return false;
        if (Math.max(data[i], data[i + 1], data[i + 2]) > 20)
          lit[(i / 4) % width]++;
      }
      const edge = (n: number) => n > 0.65 * height;
      const left = lit.findIndex(edge);
      const right = lit.slice().reverse().findIndex(edge);
      const span = width - left - right;
      if (
        Math.min(left, right) <= width * 0.17 ||
        Math.abs(left - right) >= 0.04 * width ||
        span <= 0.35 * height ||
        span >= height ||
        lit.slice(left, width - right).filter(edge).length <= 0.65 * span ||
        lit.some(
          (count, x) =>
            (x < left - 3 || x >= width - right + 3) && count > 0.05 * height
        )
      )
        return false;
      // Reject a flat swatch, including its JPEG ringing at the two edges.
      let detail = 0;
      for (let y = 0; y < height; y++) {
        for (let x = left + 3; x < width - right - 3; x++) {
          const i = (y * width + x) * 4 + 1;
          if (
            Math.abs(data[i] - data[i - 4]) > 32 ||
            (y && Math.abs(data[i] - data[i - 4 * width]) > 32)
          )
            detail++;
        }
      }
      return detail > 0.01 * span * height;
    })
  );
}

function sourceKey(a: Asset) {
  return JSON.stringify([
    a.id,
    a.createdAt,
    a.size,
    a.kind,
    a.contentType,
    a.duration,
    a.width,
    a.height,
    a.status,
    a.provenance?.recordId,
    a.parentAssetId,
    !!(a.timelineExport || a.stock || a.catalog),
  ]);
}

function untouched(clip: TimelineClip) {
  return (
    clip.inPoint === 0 &&
    !clip.locked &&
    !clip.hidden &&
    !clip.graphic &&
    !clip.fit &&
    !clip.visual &&
    !clip.groupId &&
    !clip.linkId &&
    !clip.canvasMatch &&
    !clip.shotTransition &&
    !clip.transitionHandle &&
    clip.visualStart == null &&
    clip.visualDuration == null &&
    !clip.fadeIn &&
    !clip.fadeOut &&
    !clip.graphicCue &&
    !clip.replacementLink &&
    !clip.answerPictureId &&
    (clip.lane ?? 1) === 1
  );
}

function eligible(project: EditProject, assets: Asset[], direction: string) {
  const clip = plainPicture(project);
  if (
    !clip ||
    !delegatesEditChoices(direction) ||
    project.aspectRatio !== "9:16" ||
    project.template !== "blank" ||
    project.clips.length !== 1 ||
    project.transcript.length ||
    project.lastCommand ||
    project.proposedChanges.length ||
    project.trackSettings?.length ||
    project.storyBeats?.length ||
    project.analyzerOptimization ||
    project.undoneAutoEditKeys?.length ||
    (project.revisionIndex !== undefined &&
      project.revisionIndex < project.revisions.length - 1) ||
    project.revisions.some(r =>
      r.clips.some(c => c.id !== clip.id || !untouched(c))
    ) ||
    !untouched(clip)
  )
    return;
  const matches = assets.filter(a => a.id === clip.assetId);
  const a = matches[0];
  if (
    matches.length !== 1 ||
    a.status !== "ready" ||
    a.kind !== "video" ||
    a.catalog ||
    a.stock ||
    a.timelineExport ||
    a.parentAssetId ||
    !["video/webm", "video/mp4"].includes(a.contentType) ||
    !Number.isSafeInteger(a.size) ||
    a.size < 1 ||
    a.size > 24 * 1024 * 1024 ||
    !a.width ||
    !a.height ||
    !Number.isSafeInteger(a.width) ||
    !Number.isSafeInteger(a.height) ||
    a.width % 2 ||
    a.height % 2 ||
    a.width > 1920 ||
    a.height < 240 ||
    a.height > 1080 ||
    a.width < a.height * 1.3 ||
    a.duration !== project.duration ||
    (a.duration > 16 &&
      (a.duration > 120 ||
        a.contentType !== "video/webm" ||
        a.width % 8 !== 0 ||
        a.width * a.height > 1280 * 720)) ||
    clip.outPoint !== a.duration
  )
    return;
  return { asset: a, clip };
}

function compatible(
  changes: EditOperation[],
  clipId: string,
  duration: number
) {
  return changes.every(op => {
    const p = op.parameters;
    if (!p || op.status !== "proposed" || op.reviewedAt) return false;
    const audio = Object.keys(p).every(k =>
      [
        "assetId",
        "sourceIn",
        "volume",
        "fadeIn",
        "fadeOut",
        "scoreClock",
      ].includes(k)
    );
    if (op.type === "sound") return audio && !!p.assetId;
    return (
      ((op.type === "audio" && audio) ||
        (op.type === "style" && isNumericGrade(p))) &&
      op.targetClipIds.length === 1 &&
      op.targetClipIds[0] === clipId &&
      op.start === 0 &&
      op.end === duration
    );
  });
}

/** One scale for the widest picture, leaving 4% clearance per side on the
 * phone. Keep top and bottom as well, even with a very narrow insert. */
export function pillarboxScale(width: number, height: number, columns: number) {
  const active = width - 2 * columns;
  if (
    !Number.isSafeInteger(columns) ||
    !(active >= height * 0.35 && active <= height)
  )
    return;
  const scale =
    Math.floor(92 * Math.min(width / active, ((width / height) * 16) / 9)) /
    100;
  if (scale >= 1.4 && scale <= 4) return scale;
}

export type PillarboxFit = {
  source: string;
  clipId: string;
  projectId: string;
  origin: string;
  columns: number;
  frames: number;
};

export async function measurePillarbox(
  project: EditProject,
  assets: Asset[],
  direction: string,
  changes: EditOperation[],
  origin: string,
  signal: AbortSignal,
  inspect = async (asset: Asset, signal: AbortSignal) =>
    (await import("./pillarbox-scan")).inspectPillarbox(asset, signal)
): Promise<PillarboxFit | undefined> {
  signal.throwIfAborted();
  const match = eligible(project, assets, direction);
  if (!match || !compatible(changes, match.clip.id, project.duration)) return;
  const { asset, clip } = match;
  const source = sourceKey(asset);
  try {
    const proof = await inspect(asset, signal);
    signal.throwIfAborted();
    if (
      proof &&
      Number.isSafeInteger(proof.frames) &&
      proof.frames >= 24 &&
      pillarboxScale(asset.width!, asset.height!, proof.columns)
    )
      return {
        ...proof,
        source,
        clipId: clip.id,
        projectId: project.id,
        origin,
      };
  } catch {
    signal.throwIfAborted();
  }
}

function protectedPicture(project: EditProject, asset: Asset, scale: number) {
  const edge = 0.5 - 0.5 / scale;
  return project.sourceReviews?.some(r => {
    const evidence = r.visualProtection;
    if (r.assetId !== asset.id || !evidence) return false;
    return (
      !Array.isArray(evidence.regions) ||
      evidence.regions.some(region => {
        const rect = region?.rect;
        return (
          !rect ||
          !(rect.x >= edge && rect.width > 0 && rect.x + rect.width <= 1 - edge)
        );
      })
    );
  });
}

/** Chat is deliberately excluded from the price key. A cached estimate can
 * supply geometry only to its immediately following, matching Build. */
export function pillarboxRequestCurrent(
  fit: PillarboxFit,
  workspace: Pick<WorkspaceDocument, "assets" | "projects">,
  messageId: string,
  direction: string
) {
  const project = workspace.projects.find(p => p.id === fit.projectId);
  const assets = workspace.assets.filter(
    a => a.id === project?.clips.find(c => c.id === fit.clipId)?.assetId
  );
  if (
    !project ||
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    project.analyzerOptimization ||
    project.aspectRatio !== "9:16" ||
    assets.length !== 1 ||
    sourceKey(assets[0]) !== fit.source
  )
    return false;
  const scale = pillarboxScale(
    assets[0].width!,
    assets[0].height!,
    fit.columns
  );
  if (!scale || protectedPicture(project, assets[0], scale)) return false;
  const messages = project.editorChat?.messages ?? [];
  const users = messages.filter(m => m.role === "user");
  const expected =
    fit.origin === messageId ? [messageId] : [fit.origin, messageId];
  return (
    delegatesEditChoices(direction) &&
    expected.every((id, i) => {
      const input = users[users.length - expected.length + i];
      const reply = messages.find(m => m.role === "assistant" && m.id === id);
      return (
        input?.id === id + "-input" &&
        input.inputDetails?.[0]?.label === "Auto-edit direction" &&
        input.inputDetails[0].value === direction.trim() &&
        reply?.activity?.kind === "auto-edit" &&
        reply.status === (id === messageId ? "running" : "ready")
      );
    })
  );
}

/** Final local presentation step. Keep the approved planner operations,
 * source timing, overlays and authored poses untouched. */
export function fitPillarbox(
  project: EditProject,
  assets: Asset[],
  fit: PillarboxFit,
  changes: EditOperation[]
): EditProject {
  const picture = project.clips.filter(c => c.track !== "audio");
  const c = picture[0];
  const sources = assets.filter(a => a.id === c?.assetId);
  const asset = sources[0];
  if (
    sources.length !== 1 ||
    !asset.width ||
    !asset.height ||
    fit.source !== sourceKey(asset) ||
    fit.projectId !== project.id ||
    project.aspectRatio !== "9:16" ||
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    project.transcript.length ||
    picture.length !== 1 ||
    c.id !== fit.clipId ||
    c.track !== "video" ||
    !untouched(c) ||
    c.start !== 0 ||
    c.duration !== asset.duration ||
    c.outPoint !== asset.duration ||
    project.duration !== c.duration ||
    (c.speed ?? 1) !== 1 ||
    !compatible(changes, c.id, c.duration)
  )
    return project;
  const scale = pillarboxScale(asset.width, asset.height, fit.columns);
  if (!scale || protectedPicture(project, asset, scale)) return project;
  return {
    ...project,
    clips: project.clips.map(clip =>
      clip === c ? { ...clip, visual: normalizeVisual({ scale }) } : clip
    ),
  };
}
