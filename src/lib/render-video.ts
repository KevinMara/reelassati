import { exportName } from "./export-name";
import { renderEngineBytes } from "./render-engine-bytes";
import { FFmpeg, FFFSType } from "@ffmpeg/ffmpeg";
import { withFfmpegLease } from "./ffmpeg-lease";
import { beginNativeGraphicExport } from "./native-graphic-activity";
import type { Asset, EditProject } from "@contracts/workspace";
import { analyzerMediaDigest } from "./analyzer-media";
import { loadRenderSource } from "./render-source-asset";
import {
  adjacentNativeGraphicRuns,
  buildRenderPlan,
  type RenderedNativeGraphic,
} from "./render-plan";
import {
  joinStockSectionsArgs,
  stockRenderSections,
} from "./render-stock-sections";
import { fetchEditorFont, renderFontIds } from "./editor-fonts";
import { nativeTransitionRecipes } from "@contracts/native-transitions";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { materializeNativeTransition } from "@contracts/native-transition-materialize";
import { probeExportMetadata } from "./export-probe";
import { decodedExportMatches, exportAudioCheckFilter, exportAudioPeak } from "./export-audio-check";
import { renderWithMeasuredAac } from "./render-aac";
import {
  probeRenderSource,
  type RenderSourceMetadata,
} from "./render-source-probe";
import type {
  ExportResolution,
  ExportFrameRate,
  ExportFormat,
} from "@contracts/export-settings";
import { hlgDisplayInstaller } from "./render-hlg";
import { verifyExportContainer } from "./export-verification";
import { loadColorLut, projectColorLuts } from "./color-lut";
import {
  serializeCubeLut,
  type ClipColorLut,
  type CubeLut,
} from "@contracts/color-lut";

class EncodedMovieFailure extends Error {}

export function renderVideo(
  project: EditProject,
  assets: Asset[],
  options: Parameters<typeof renderVideoWithLease>[2]
) {
  return withFfmpegLease(options.signal, async () => {
    const release = beginNativeGraphicExport();
    try {
      return await renderVideoWithLease(project, assets, options);
    } catch (cause) {
      // Only a completed but invalid local encode can trigger a rebuild.
      // Never replay an upload, AI action, input authorization or user edit.
      options.signal.throwIfAborted();
      if (!(cause instanceof EncodedMovieFailure) || options.nativePreviewOnly) throw cause;
      await options.beforeRebuild?.();
      options.signal.throwIfAborted();
      const clean = await renderVideoWithLease(project, assets, {
        ...options,
        onProgress: (progress, stage) =>
          options.onProgress(progress, "Rebuilding export · " + stage),
      }, true);
      return {...clean, rebuilt:true as const};
    } finally {
      release();
    }
  });
}

async function renderVideoWithLease(
  project: EditProject,
  assets: Asset[],
  options: {
    resolution: ExportResolution;
    frameRate?: ExportFrameRate;
    format?: ExportFormat;
    signal: AbortSignal;
    onProgress: (percent: number, stage: string) => void;
    beforeRebuild?: () => Promise<void>;
    /** Internal silent transition preview; uses the same native export path. */
    nativePreviewOnly?: string;
    /** Measure only the selected source on an eligible Library export. */
    analyzerSourceId?: string;
    loadAsset?: (id: string, signal: AbortSignal) => Promise<Uint8Array>;
    loadLut?: (
      reference: ClipColorLut,
      signal: AbortSignal
    ) => Promise<CubeLut>;
  },
  rebuilding = false
): Promise<{
  file: File;
  width: number;
  height: number;
  duration: number;
  frameRate: ExportFrameRate;
  format: ExportFormat;
  audioPeakDbfs?: number;
  analyzerSourceSha256?: string;
  rebuilt?: true;
}> {
  // Encoder clocks can repeat or restart. Keep the highest value per export
  // but still announce stage changes, including two assets at the same value.
  let percent = 0;
  let reporting = true;
  let verifying = false;
  const report = (next: number, stage: string) => {
    if (!reporting || options.signal.aborted) return;
    if (Number.isFinite(next)) percent = Math.max(percent, Math.min(95, next));
    options.onProgress(percent, stage);
  };
  let ffmpeg = new FFmpeg();
  const cancel = () => ffmpeg.terminate();
  const loadEngine = async (url: string) => {
    options.signal.throwIfAborted();
    const timeout = setTimeout(cancel, 60_000);
    try {
      await ffmpeg.load({
        classWorkerURL: new URL("/vendor/render/worker.js", location.origin)
          .href,
        coreURL: new URL("/vendor/render/core.js", location.origin).href,
        wasmURL: url,
      });
    } finally {
      clearTimeout(timeout);
    }
  };
  options.signal.throwIfAborted();
  options.signal.addEventListener("abort", cancel, { once: true });
  let wasmUrl: string | undefined;
  try {
    const colorLuts = new Map<string, CubeLut>();
    for (const reference of projectColorLuts(project)) {
      if (colorLuts.has(reference.sha256)) continue;
      report(0, "Loading color looks");
      colorLuts.set(
        reference.sha256,
        await (options.loadLut ?? loadColorLut)(reference, options.signal)
      );
    }
    const firstPlan = buildRenderPlan(
      project,
      assets,
      new Set(),
      {
        resolution: options.resolution,
        frameRate: options.frameRate,
        format: options.format,
      },
      new Map(),
      colorLuts,
      new Map(),
      true
    );
    report(0, "Preparing export");
    report(1, "Unpacking export engine");
    const wasm = await renderEngineBytes(options.signal);
    options.signal.throwIfAborted();
    wasmUrl = URL.createObjectURL(
      new Blob([wasm], { type: "application/wasm" })
    );
    report(2, "Starting export engine");
    await loadEngine(wasmUrl);
    report(3, "Loading caption styles");
    const font = await fetch("/fonts/DejaVuSans.ttf", {
      signal: options.signal,
    });
    if (!font.ok) throw new Error("Caption font could not load. Try again.");
    await ffmpeg.writeFile(
      "DejaVuSans.ttf",
      new Uint8Array(await font.arrayBuffer())
    );
    for (const id of renderFontIds(project)) {
      options.signal.throwIfAborted();
      const bytes = await fetchEditorFont(id, options.signal);
      await ffmpeg.writeFile(`${id}.ttf`, bytes);
    }
    let analyzerSourceSha256: string | undefined;
    const sourceBlobs: Array<{ name: string; data: Blob }> = [];
    const audioIds = new Set<string>();
    const sourceMetadata = new Map<string, RenderSourceMetadata>();
    const installHlgDisplay = hlgDisplayInstaller(ffmpeg);
    for (const [i, asset] of firstPlan.inputs.entries()) {
      options.signal.throwIfAborted();
      report(
        3 + Math.round((i / firstPlan.inputs.length) * 12),
        `Loading ${asset.name}`
      );
      const data = options.loadAsset
        ? new Blob([
            new Uint8Array(await options.loadAsset(asset.id, options.signal))
              .buffer,
          ])
        : await loadRenderSource(asset, options.signal);
      if (asset.id === options.analyzerSourceId)
        analyzerSourceSha256 = await analyzerMediaDigest(data, options.signal);
      sourceBlobs.push({ name: `input-${i}`, data });
    }
    if (sourceBlobs.length) {
      await ffmpeg.createDir("/sources");
      await ffmpeg.mount(FFFSType.WORKERFS, { blobs: sourceBlobs }, "/sources");
    }
    const effectiveClips = effectiveTimelineClips(project);
    const audioFromZero = new Set(effectiveClips.filter(c => !c.muted && (c.volume ?? 1) > 0 &&
      c.inPoint === 0 && (c.speed ?? 1) === 1).map(c => c.assetId));
    for (const [i, asset] of firstPlan.inputs.entries()) {
      options.signal.throwIfAborted();
      const metadata = await probeRenderSource(
        ffmpeg, `/sources/input-${i}`, firstPlan.seekRequest, audioFromZero.has(asset.id),
        asset.kind === "video" ? {
          clips: effectiveClips.filter(c => c.assetId === asset.id && c.track !== "audio" &&
            c.track !== "captions" && !c.graphic && !c.hidden),
          frameRate: firstPlan.frameRate,
        } : undefined
      );
      options.signal.throwIfAborted();
      // A catalog alpha override selects a different decoder. Never
      // flatten it through the opaque RGB conversion.
      if (asset.catalog?.alpha) delete metadata.hlgBt2020;
      sourceMetadata.set(asset.id, metadata);
      if (metadata.hlgBt2020 && effectiveClips.some(c =>
        c.assetId === asset.id && c.track !== "audio" && c.track !== "captions" &&
        !c.graphic && !c.hidden
      )) await installHlgDisplay();
      if (metadata.hasAudio) audioIds.add(asset.id);
    }
    const av1 = firstPlan.inputs.map((asset, index) => ({ asset, index }))
      .filter(({ asset }) => asset.kind !== "audio" && sourceMetadata.get(asset.id)?.av1 !== undefined &&
        effectiveClips.some(c => c.assetId === asset.id && c.track !== "audio" &&
          c.track !== "captions" && !c.graphic && !c.hidden));
    if (av1.length) {
      const { prepareAv1Picture } = await import("./render-av1");
      const budget = { pixels: 0, bytes: 0 };
      for (const [i, { asset, index }] of av1.entries()) {
        const prepared = await prepareAv1Picture(
          ffmpeg, index, sourceMetadata.get(asset.id)!, options.signal, budget,
          fraction => report(15 + Math.floor(20 * (i + fraction) / av1.length), "Preparing AV1 video")
        );
        sourceMetadata.set(asset.id, prepared);
      }
    }
    for (const look of firstPlan.luts)
      await ffmpeg.writeFile(look.file, serializeCubeLut(look.lut));
    let renderProject = project,
      renderAssets = assets;
    const filenames = new Map(
      firstPlan.inputs.map((asset, i) => [asset.id, `/sources/input-${i}`])
    );
    const nativeRecipes = nativeTransitionRecipes(project);
    const nativeClips = effectiveClips
      .filter(c => c.graphic?.native && !c.hidden && c.start < project.duration)
      .map(c => ({
        ...c,
        graphicDuration: c.graphicDuration ?? c.outPoint ?? c.duration,
        duration: Math.min(c.duration, project.duration - c.start),
      }));
    const preparationCount = nativeRecipes.length + nativeClips.length;
    const renderingStart = nativeRecipes.length || nativeClips.length || av1.length ? 35 : 15;
    if (
      options.nativePreviewOnly &&
      !nativeRecipes.some(recipe => recipe.key === options.nativePreviewOnly)
    )
      throw new Error(
        "The native transition changed before its preview was rendered"
      );
    for (const [index, recipe] of nativeRecipes.entries()) {
      if (options.nativePreviewOnly && recipe.key !== options.nativePreviewOnly)
        continue;
      options.signal.throwIfAborted();
      report(
        15 + Math.round((index / preparationCount) * 20),
        "Preparing transition"
      );
      const { renderNativeTransition } =
        await import("./render-native-transition");
      const rendered = await renderNativeTransition(ffmpeg, recipe, {
        assets,
        filenames,
        sourceMetadata,
        colorLuts,
        width: firstPlan.width,
        height: firstPlan.height,
        frameRate: firstPlan.frameRate,
        prefix: `native-${index}`,
        signal: options.signal,
        onProgress: (frame, total) =>
          report(
            15 + Math.round(((index + frame / total) / preparationCount) * 20),
            "Rendering shot transition"
          ),
      });
      if (options.nativePreviewOnly) {
        const code = await ffmpeg.exec([
          "-v",
          "error",
          "-y",
          "-i",
          rendered.filename,
          "-an",
          "-vf",
          `settb=1/${rendered.fps},setpts=N`,
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "18",
          "-pix_fmt",
          "yuv420p",
          "-movflags",
          "+faststart",
          "native-preview.mp4",
        ]);
        options.signal.throwIfAborted();
        if (code !== 0)
          throw new Error("The shot transition preview could not be encoded");
        const verified = await probeExportMetadata(ffmpeg, {
          filename: "native-preview.mp4",
          width: rendered.width,
          height: rendered.height,
          duration: rendered.duration,
          frameRate: firstPlan.frameRate,
          format: "mp4",
        });
        const bytes = await ffmpeg.readFile("native-preview.mp4");
        if (typeof bytes === "string")
          throw new Error("The shot transition preview is empty");
        verifyExportContainer(bytes, "mp4");
        return {
          file: new File(
            [new Uint8Array(bytes).buffer],
            "shot-transition.mp4",
            { type: "video/mp4" }
          ),
          ...verified,
          frameRate: firstPlan.frameRate,
          format: "mp4" as const,
        };
      }
      const materialized = materializeNativeTransition(renderProject, recipe, {
        ...rendered,
        url: "",
      });
      renderProject = materialized.project;
      renderAssets = [...renderAssets, materialized.asset];
      filenames.set(materialized.asset.id, rendered.filename);
      sourceMetadata.set(materialized.asset.id, {
        hasAudio: false,
        nativeTransition: { clipId: recipe.key, frames: rendered.frames, frameRate: rendered.fps },
      });
    }
    const nativeGraphics = new Map<string, RenderedNativeGraphic>();
    for (const [index, clip] of nativeClips.entries()) {
      const { renderNativeGraphic } = await import("./render-native-graphic");
      const rendered = await renderNativeGraphic(ffmpeg, clip, {
        width: firstPlan.width,
        height: firstPlan.height,
        frameRate: firstPlan.frameRate,
        prefix: `title-${index}`,
        signal: options.signal,
        loadPhoto: async (id, signal) => {
          const photo = assets.find(
            a => a.id === id && a.kind === "image" && a.status === "ready"
          );
          if (!photo)
            throw Error(
              "Choose an available Library photo before exporting this graphic."
            );
          if (options.loadAsset)
            return new Blob(
              [new Uint8Array(await options.loadAsset(id, signal)).buffer],
              { type: photo.contentType }
            );
          return loadRenderSource(photo, signal);
        },
        onProgress: (frame, total) =>
          report(
            15 +
              Math.round(
                ((nativeRecipes.length + index + frame / total) /
                  preparationCount) *
                  20
              ),
            "Rendering editable animation"
          ),
      });
      const asset: Asset = {
        id: `native-graphic-${clip.id}`,
        name: clip.label,
        kind: "video",
        status: "ready",
        url: "",
        contentType: "video/quicktime",
        width: firstPlan.width,
        height: firstPlan.height,
        duration: rendered.duration,
        size: 0,
        createdAt: "",
      };
      nativeGraphics.set(clip.id, asset);
      filenames.set(asset.id, rendered.filename);
    }
    const nativeRuns = adjacentNativeGraphicRuns(renderProject, firstPlan.frameRate);
    for (const [index, run] of nativeRuns.entries()) {
      options.signal.throwIfAborted();
      const inputs = run.map(clip => {
        const asset = nativeGraphics.get(clip.id);
        const filename = asset && filenames.get(asset.id);
        if (!asset || !filename) throw new Error("An animated title did not render.");
        return { asset, filename };
      });
      const list = `title-run-${index}.txt`;
      const filename = `title-run-${index}.mov`;
      await ffmpeg.writeFile(
        list,
        inputs.map(({ filename }) => `file '${filename}'`).join("\n") + "\n"
      );
      const code = await ffmpeg.exec([
        "-v", "error", "-y", "-f", "concat", "-safe", "1",
        "-i", list, "-map", "0:v:0", "-c", "copy", filename,
      ]);
      options.signal.throwIfAborted();
      if (code !== 0) throw new Error("The adjacent animated titles could not be joined.");
      const first = inputs[0].asset;
      const last = run[run.length - 1];
      nativeGraphics.set(run[0].id, {
        ...first,
        duration: last.start + last.duration - run[0].start,
        joinedClipIds: run.slice(1).map(clip => clip.id),
      });
      filenames.set(first.id, filename);
      await ffmpeg.deleteFile(list);
      for (const input of inputs) await ffmpeg.deleteFile(input.filename);
    }
    const plan = buildRenderPlan(
      renderProject,
      renderAssets,
      audioIds,
      {
        useGradeLookups: true,
        resolution: options.resolution,
        frameRate: options.frameRate,
        format: options.format,
      },
      sourceMetadata,
      colorLuts,
      nativeGraphics
    );
    for (const [file, lut] of plan.gradeLuts)
      await ffmpeg.writeFile(file, serializeCubeLut(lut));
    await ffmpeg.writeFile("captions.ass", plan.ass);
    for (const file of plan.assFiles)
      await ffmpeg.writeFile(file.filename, file.data);
    const renderProgress = ({ time }: { time: number }) => {
      // Before the first output packet the WASM clock can be the 64-bit
      // no-timestamp sentinel. Clamping it would report 95% for the whole film.
      if (!Number.isSafeInteger(time) || time < 0) return;
      report(
        Math.max(
          renderingStart,
          Math.min(
            95,
            renderingStart +
              Math.round(
                (time / 1_000_000 / plan.duration) * (95 - renderingStart)
              )
          )
        ),
        "Rendering your video"
      );
    };
    const mountedArgs = (part: typeof plan, args = part.args) =>
      args.map(arg => {
        const match = /^input-(\d+)$/.exec(arg);
        if (!match) return arg;
        const filename = filenames.get(part.inputs[Number(match[1])].id);
        if (!filename) throw new Error("An export source is not mounted");
        return filename;
      });
    const sections =
      plan.format === "mp4"
        ? stockRenderSections(renderProject, plan.frameRate)
        : [];
    let code = 0;
    if (sections.length) {
      const parts: string[] = [];
      let renderedSeconds = 0;
      for (const [index, section] of sections.entries()) {
        options.signal.throwIfAborted();
        const partial = buildRenderPlan(
          section,
          renderAssets,
          audioIds,
          { ...plan, videoOnly: true, useGradeLookups: true },
          sourceMetadata,
          colorLuts
        );
        const args = mountedArgs(partial);
        const filename = `section-${index}.mp4`;
        args[args.length - 1] = filename;
        code = await ffmpeg.exec(args);
        if (code !== 0) break;
        parts.push(
          `file '${filename}'\nduration ${section.duration.toFixed(9)}`
        );
        renderedSeconds += section.duration;
        report(
          renderingStart +
            Math.round(
              ((95 - renderingStart) * renderedSeconds) / plan.duration
            ),
          "Rendering your video"
        );
      }
      if (code === 0) {
        await ffmpeg.writeFile("sections.txt", parts.join("\n"));
        code = await ffmpeg.exec(
          joinStockSectionsArgs(plan.duration, plan.filename)
        );
      }
    } else {
      report(renderingStart, "Rendering your video");
      code = await renderWithMeasuredAac(
        ffmpeg,
        options.signal,
        !rebuilding && plan.aacTrial ? mountedArgs(plan, plan.aacTrial.encode) : undefined,
        async reuse => {
          ffmpeg.on("progress", renderProgress);
          try {
            return await ffmpeg.exec(mountedArgs(plan, reuse ? plan.aacTrial?.reuse : plan.args));
          } finally {
            ffmpeg.off("progress", renderProgress);
          }
        }
      );
    }
    options.signal.throwIfAborted();
    if (code !== 0)
      throw new Error(
        "The video could not be rendered. Try 720p, a shorter timeline, or replace an unsupported source file."
      );
    // Queued encoder events must not replace the verification messages.
    reporting = false;
    options.onProgress(96, "Checking duration, picture, frame rate and format");
    verifying = true;
    if (nativeRuns.length) {
      // Discard the encoder's accumulated state before probing a packed title
      // export. The fresh worker receives only the completed, unchanged file.
      const readTimeout = setTimeout(cancel, 60_000);
      let encoded: Uint8Array | string;
      try {
        encoded = await ffmpeg.readFile(plan.filename);
      } finally {
        clearTimeout(readTimeout);
      }
      if (typeof encoded === "string" || !encoded.byteLength)
        throw new Error("The export was empty. Your project is still saved.");
      ffmpeg.terminate();
      ffmpeg = new FFmpeg();
      await loadEngine(wasmUrl);
      await ffmpeg.writeFile(plan.filename, encoded, { signal: options.signal });
    }
    const probeTimeout = setTimeout(cancel, 60_000);
    const verified = await probeExportMetadata(ffmpeg, {...plan,requireMix:!options.nativePreviewOnly}).finally(() =>
      clearTimeout(probeTimeout)
    );
    options.signal.throwIfAborted();
    options.onProgress(98, "Checking video and audio playback");
    const playbackStats: string[] = [];
    const collectPlaybackStats = ({ message }: { message: string }) => {
      if (message.startsWith("[Parsed_astats_") || message.startsWith("frame="))
        playbackStats.push(message);
    };
    ffmpeg.on("log", collectPlaybackStats);
    let decodeCode: number;
    try {
      decodeCode = await ffmpeg.exec([
        "-v",
        "info",
        "-nostats",
        "-xerror",
        "-i",
        plan.filename,
        "-map",
        "0:v:0",
        "-map",
        "0:a?",
        "-af",
        exportAudioCheckFilter,
        "-f",
        "null",
        "-",
      ]);
    } finally {
      ffmpeg.off("log", collectPlaybackStats);
    }
    options.signal.throwIfAborted();
    if (decodeCode !== 0 || (!options.nativePreviewOnly && !decodedExportMatches(playbackStats, plan)))
      throw new Error(
        "The exported file has a playback error. Your project is saved; please retry export."
      );
    const result = await ffmpeg.readFile(plan.filename);
    options.signal.throwIfAborted();
    if (typeof result === "string" || result.byteLength === 0)
      throw new Error("The export was empty. Your project is still saved.");
    verifyExportContainer(result, plan.format);
    return {
      file: new File(
        [new Uint8Array(result).buffer],
        exportName(project.title, plan.format),
        {
          type: plan.mimeType,
        }
      ),
      ...verified,
      frameRate: plan.frameRate,
      format: plan.format,
      audioPeakDbfs: exportAudioPeak(playbackStats),
      ...(analyzerSourceSha256 ? { analyzerSourceSha256 } : {}),
    };
  } catch (cause) {
    if (verifying && !rebuilding && cause instanceof Error && cause.name !== "AbortError")
      throw new EncodedMovieFailure(cause.message, {cause});
    throw cause;
  } finally {
    reporting = false;
    options.signal.removeEventListener("abort", cancel);
    ffmpeg.terminate();
    if (wasmUrl) URL.revokeObjectURL(wasmUrl);
  }
}
