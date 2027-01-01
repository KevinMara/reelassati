import { shortCanvasColor } from "./short-canvas";
import { measuredAacFile } from "./render-aac";
import { normalizeVisual } from "@contracts/clip-visual";
import { colorGradeFilter, matrixColorLookup } from "./color-grade";
import { visualLayerSourceFilter } from "./visual-layer-rendering";
import {
  colorLutFilename,
  prepareColorLutExport,
  projectColorLuts,
} from "./color-lut";
import type { CubeLut } from "@contracts/color-lut";
import { visualCompositeFilters } from "./visual-rendering";
import { captionAssStyle, captionAssEvents } from "./caption-rendering";
import { captionTypeface } from "./caption-font";
import { projectDisplayCaptions } from "@contracts/speech-cut-boundaries";
import { compareTimelineLayers } from "@/lib/timeline-lanes";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { normalizeGraphic } from "@contracts/motion-graphics";
import { nativeGraphicClock } from "./native-graphic-clock";
import { graphicAssEvents } from "./graphic-ass";
import { audioMixFilter } from "@contracts/audio-mix";
import { gradeAudioSpans } from "./render-grade-audio";
import { timelineTrackGain } from "@contracts/timeline-mixer";
import {
  exportDimensions,
  exportFileType,
  resolveExportSettings,
  type ExportResolution,
  type ExportSettings,
} from "@contracts/export-settings";
import { effectiveTimelineClips } from "@contracts/timeline-mixer";
import { replacementExportClips } from "@contracts/replacement-cues";
import { sourceClockArguments, type RenderSourceMetadata } from "./render-source-probe";

const number = (n: number) => Number(n.toFixed(4));
// FFmpeg parses atrim clock positions in microseconds. Four decimals can
// discard two samples at 48 kHz on a frame-aligned source trim.
const audioTime = (seconds: number) => Number(seconds.toFixed(6));

export type RenderedNativeGraphic = Asset & {
  joinedClipIds?: readonly string[];
};

function orderedGraphicLayers(project: EditProject, clips: TimelineClip[]) {
  return clips
    .filter(c => c.graphic && !c.hidden && c.start < project.duration)
    .sort(compareTimelineLayers);
}

/**
 * Adjacent, frame-aligned graphics can share one transparent video input.
 * The run stops at any intervening layer, overlap, gap or fractional cut.
 */
export function adjacentNativeGraphicRuns(project: EditProject, fps: number) {
  const align = (time: number) => Math.abs(time * fps - Math.round(time * fps)) < 1e-6;
  const runs: TimelineClip[][] = [];
  let run: TimelineClip[] = [];
  for (const clip of orderedGraphicLayers(project, effectiveTimelineClips(project))) {
    const end = clip.start + clip.duration;
    if (!clip.graphic?.native || end > project.duration || !align(clip.start) ||
      !align(end) || Math.ceil(clip.duration * fps) !== Math.round(clip.duration * fps)) {
      run = [];
      continue;
    }
    const previous = run.at(-1);
    if (!previous || Math.abs(previous.start + previous.duration - clip.start) >= 1e-6) {
      run = [];
      runs.push(run);
    }
    run.push(clip);
  }
  return runs.filter(clips => clips.length > 1);
}

/** Pure, deterministic FFmpeg plan, also exercised against native FFmpeg. */
export function buildRenderPlan(
  project: EditProject,
  assets: Asset[],
  audioIds: Set<string>,
  options:
    | ExportResolution
    | (Partial<ExportSettings> & {
        videoOnly?: boolean;
        useGradeLookups?: boolean;
      }) = 720,
  sourceMetadata: ReadonlyMap<string, RenderSourceMetadata> = new Map(),
  colorLuts: ReadonlyMap<string, CubeLut> = new Map(),
  nativeGraphics: ReadonlyMap<string, RenderedNativeGraphic> = new Map(),
  prepareOnly = false
) {
  const gradeLuts = new Map<string, CubeLut>();
  const registerMatrix =
    typeof options === "object" && options.useGradeLookups
      ? (matrix: number[]) => {
          const { file, lut } = matrixColorLookup(matrix);
          gradeLuts.set(file, lut);
          return file;
        }
      : undefined;
  const luts = projectColorLuts(project).map(reference => {
    const lut = colorLuts.get(reference.sha256);
    if (!lut)
      throw new Error(
        "A color look has not loaded. Resolve it before exporting."
      );
    return {
      reference,
      lut: prepareColorLutExport(reference, lut),
      file: colorLutFilename(reference),
    };
  });
  const { resolution, frameRate, format } = resolveExportSettings(
    options,
    project.frameRate
  );
  const fileType = exportFileType(format);
  const effectiveClips = replacementExportClips(project, effectiveTimelineClips(project), assets, frameRate);
  const mediaClips = effectiveClips
    .filter(c => c.track !== "captions" && !c.graphic)
    .sort(compareTimelineLayers);
  if (!mediaClips.length && !project.clips.some(c => c.graphic))
    throw new Error("Add media to your timeline first.");
  const duration = project.duration;
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Choose a positive video duration.");
  for (const clip of project.clips.filter(c => c.graphic)) {
    if (
      !normalizeGraphic(clip.graphic) ||
      ![clip.start, clip.duration].every(Number.isFinite) ||
      clip.start < 0 ||
      clip.duration <= 0
    )
      throw new Error(
        "A graphic has invalid settings or timing. Review it before exporting."
      );
  }
  const sources = new Map(assets.map(a => [a.id, a]));
  const used = [...new Set(mediaClips.map(c => c.assetId))].map(id =>
    sources.get(id || "")
  );
  if (
    used.some(
      a =>
        !a ||
        a.status !== "ready" ||
        !["video", "audio", "image", "export"].includes(a.kind)
    )
  )
    throw new Error(
      "Some timeline media is missing or still processing. Replace it before exporting."
    );
  const inputs = used as Asset[];
  const { width, height } = exportDimensions(project.aspectRatio, resolution);
  const args: string[] = ["-y", "-filter_complex_threads", "1"];
  const includeAudio = typeof options === "number" || !options.videoOnly;
  const swatch = shortCanvasColor(project, assets);
  // The shipped overlay defaults to untagged 601 YUV even for tagged 709
  // input. Keep the treated pixels, alpha and subtitles in RGB until one
  // explicit conversion. Video-only stock slices must all retain one policy.
  const pictures = mediaClips.filter(
    c => !c.hidden && c.track !== "audio" && sources.get(c.assetId!)?.kind !== "audio"
  );
  const bt709 =
    format === "mp4" &&
    includeAudio &&
    !swatch &&
    // Ordinary graphics share the subtitles pass. A short title must not
    // change the color conversion of the footage before or after it.
    !effectiveClips.some(c => c.graphic?.native) &&
    pictures.length > 0 &&
    pictures.every(c => {
      const asset = sources.get(c.assetId!)!;
      const metadata = sourceMetadata.get(asset.id);
      // Verified HLG layers become SDR RGB before entering this pass.
      return (
        c.track === "video" &&
        asset.kind === "video" &&
        !asset.catalog?.alpha &&
        normalizeVisual(c.visual).blendMode === "normal" &&
        (metadata?.bt709Sdr === true || metadata?.hlgBt2020 === true)
      );
    });
  const baseColor = swatch ? "0x" + swatch.slice(1) : "black";
  const filters = [
    `color=c=${baseColor}:s=${width}x${height}:r=${frameRate}:d=${number(duration)}[base]`,
  ];
  const audioFilters = new Set<string>();
  const addAudioFilter = (filter: string) => {
    filters.push(filter);
    audioFilters.add(filter);
  };
  if (includeAudio)
    addAudioFilter(
      `anullsrc=r=48000:cl=stereo,atrim=end_sample=${Math.round(duration * 48000)}[silence]`
    );
  // The preparation pass can request two bounded seeks. Authorization
  // comes only from the actual mounted file during this export.
  const seekRequest =
    includeAudio && format === "mp4" && frameRate === 30 && resolution === 720 &&
    inputs.length === 1 && inputs[0].kind === "video" && !inputs[0].catalog &&
    effectiveClips.length === 2 && mediaClips.length === 2 && !swatch &&
    mediaClips[0].start + mediaClips[0].duration <= mediaClips[1].start &&
    mediaClips[0].inPoint + mediaClips[0].duration <= mediaClips[1].inPoint &&
    mediaClips.every(c => {
      const v = normalizeVisual(c.visual);
      return c.track === "video" && (c.lane ?? 1) === 1 &&
        !c.hidden && !c.muted && (c.volume ?? 1) > 0 && (c.speed ?? 1) === 1 &&
        c.inPoint >= 15 && !c.shotTransition && !c.transitionHandle &&
        !c.fadeIn && !c.fadeOut && !c.colorLut && colorGradeFilter(c) === "null" &&
        v.rotation === 0 && v.opacity === 1 && v.blendMode === "normal" &&
        v.mask === "none" && !v.keyframes.length &&
        v.entrance.kind === "none" && v.exit.kind === "none";
    })
      ? mediaClips.map(c => Math.floor(c.inPoint) - 1)
      : undefined;
  const source = seekRequest && sourceMetadata.get(inputs[0].id);
  const proof = source?.webmVideoSeeks;
  const seekVideo = seekRequest && proof && source?.webmOpusPreroll &&
    !source.terminalVideo && audioIds.has(inputs[0].id) &&
    seekRequest.every((t, i) => t === proof.times[i] &&
      mediaClips[i].inPoint + mediaClips[i].duration < proof.end);
  let visual = "base";
  const audio = ["silence"];
  const sound = gradeAudioSpans(project, mediaClips);
  const browserPictures: string[] = [];
  mediaClips.forEach((clip, index) => {
    const asset = sources.get(clip.assetId!)!;
    const speed = clip.speed ?? 1;
    const volume =
      (clip.volume ?? 1) > 2 ? (clip.volume ?? 100) / 100 : (clip.volume ?? 1);
    if (
      ![clip.start, clip.duration, clip.inPoint, speed, volume].every(
        Number.isFinite
      ) ||
      clip.start < 0 ||
      clip.duration <= 0 ||
      clip.inPoint < 0 ||
      speed < 0.25 ||
      speed > 4 ||
      volume < 0 ||
      volume > 2
    )
      throw new Error(
        "A clip has invalid timing, speed, or volume. Review the timeline."
      );
    if (asset.kind === "image")
      args.push("-loop", "1", "-framerate", String(frameRate));
    // The shipped default VP9 decoder drops WebM alpha. The libvpx decoder
    // preserves the validated catalog overlay's transparent pixels.
    if (asset.catalog?.alpha === true) args.push("-c:v", "libvpx-vp9");
    // Keep decoded priming samples on their source clock. The shipped AAC
    // decoder otherwise double-applies some MP4 edit-list skip samples.
    // The explicit timestamp trim below removes negative priming safely.
    const metadata = sourceMetadata.get(asset.id);
    // Let Opus discard its own verified leading samples and end padding.
    if (audioIds.has(asset.id) && !metadata?.webmOpusPreroll)
      args.push("-flags2:a", "+skip_manual");
    args.push(...sourceClockArguments(metadata));
    args.push("-i", `input-${inputs.indexOf(asset)}`);
    if (!clip.hidden && clip.track !== "audio" && asset.kind !== "audio") {
      // Each visible AV1 cut needs its own cursor. Keep the original input
      // index and its own clock for the sound mix, including the AAC trial.
      let stream = seekVideo ? index + mediaClips.length : index;
      if (metadata?.av1Picture) {
        stream = mediaClips.length + browserPictures.length;
        browserPictures.push(metadata.av1Picture);
      }
      filters.push(
        `[${stream}:v]${visualLayerSourceFilter(clip, { width, height, frameRate }, { scope: index, still: asset.kind === "image", metadata, bt709, colorLuts, registerMatrix, canvasColor: swatch })}[v${index}]`
      );
      filters.push(
        ...visualCompositeFilters(
          clip,
          visual,
          `v${index}`,
          `layer${index}`,
          frameRate,
          bt709
        )
      );
      visual = `layer${index}`;
    }
    const span = sound[index];
    if (span && includeAudio && audioIds.has(asset.id) && !span.muted && volume > 0) {
      const start = audioTime(span.inPoint);
      const end = audioTime(span.inPoint + span.duration * speed);
      const trim = `start=${start}:end=${end}`;
      const resample = "aresample=48000:async=1:first_pts=0";
      // Place each clip once on the output sample clock. An integer
      // millisecond delay shifts the two fractional 30 fps phases by 16 samples.
      const delay = Math.round(span.start * 48000);
      // Resampling and atempo can both emit extra samples. Bound the
      // finished span to its own two timeline edges, never a neighbor's
      // start. Deliberate overlaps stay audible up to their actual ends.
      const limit = `atrim=end_sample=${Math.round((span.start + span.duration) * 48000) - delay},`;
      // The 312-sample Opus pre-skip puts packet starts on half milliseconds.
      // Restore that sample phase (648 samples at 13.5 ms, reported at 14 ms)
      // before enforcing real gaps. Both thresholds must be below one tick
      // (1 ms), or a lost gap can pull excluded speech into a partial clip.
      // For a verified zero start, enforce the source endpoint *before*
      // resampling. Otherwise a collapsed gap can pull later words into a cut.
      const fromZero = metadata?.webmOpusPreroll && span.inPoint === 0 && speed === 1 &&
        (metadata.webmOpusClockThrough ?? 0) >= end;
      const clock = "asettb=1/48000,asetpts='PTS-mod(N,48)',";
      const align = `${resample}:min_hard_comp=0.0005:min_comp=0.0005`;
      const beforeTrim = fromZero ? clock :
        metadata?.webmOpusPreroll && span.inPoint > 0 ? `${clock}${align},` : "";
      const afterTrim = fromZero ? align : resample;
      const tempo =
        speed < 0.5
          ? `atempo=0.5,atempo=${speed / 0.5}`
          : speed > 2
            ? `atempo=2,atempo=${speed / 2}`
            : speed === 1
              ? ""
              : `atempo=${speed}`;
      addAudioFilter(
        `[${index}:a]${beforeTrim}atrim=${trim},asetpts=PTS-round(${start}/TB),${afterTrim},${tempo ? `${tempo},` : ""}${limit}${audioMixFilter(span, timelineTrackGain(project, span))},adelay=${delay}S:all=1[a${index}]`
      );
      audio.push(`a${index}`);
    }
  });
  // Preserve the original media indexes without adding picture-only seeks
  // or rendered title inputs to the audio pass.
  const audioInputs = !prepareOnly && format === "mp4" && audio.length > 1 ? args.slice() : undefined;
  for (const path of browserPictures) args.push("-an", "-i", path);
  // Leave the original Opus inputs and their sample clocks intact.
  // Seek video alone. Undo FFmpeg's seek rebasing and the verified 7 ms
  // container shift before the existing 12 MHz sampling filter.
  if (seekVideo) {
    for (const second of seekRequest) {
      args.push(
        "-ss", String(second), "-noaccurate_seek",
        "-itsoffset", (second - 0.007).toFixed(3), "-an", "-i", "input-0"
      );
    }
  }
  const display = projectDisplayCaptions(project);
  const appearance = captionTypeface(display, project.captionStyle, project.captionAppearance);
  const captions = display.filter(
    s => s.text.trim() && s.end > s.start && s.start < duration
  );
  const graphics = graphicAssEvents(effectiveClips, width, height, duration, frameRate);
  const orderedGraphics = orderedGraphicLayers(project, effectiveClips);
  const hasNative = orderedGraphics.some(c => c.graphic?.native);
  const assFiles: Array<{ filename: string; data: string }> = [];
  const ass =
    `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Default,DejaVu Sans,${Math.round(width / 22)},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,2,1,2,40,40,${Math.round(height * 0.14)},1\nStyle: Callout,DejaVu Sans,${Math.round(width / 22)},&H00FFFFFF,&H00FFFFFF,&H006F5AD8,&H006F5AD8,-1,0,0,0,100,100,0,0,3,8,0,5,0,0,0,1\n${captionAssStyle(project.captionStyle, width, height, appearance)}\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n` +
    captionAssEvents(
      captions,
      project.captionStyle,
      duration,
      appearance,
      { width, height, frameRate }
    ) +
    "\n" +
    graphics;
  // The shipped subtitles filter finds every Devanagari glyph but leaves
  // conjuncts and pre-base vowels in character order. Shape these tracks
  // through libass explicitly, including independent non-native overlays.
  const subtitleFilter = (file: string, events: string) =>
    /\p{Script=Devanagari}/u.test(events)
      ? `ass=${file}:fontsdir=.:shaping=complex`
      : `subtitles=${file}:fontsdir=.`;
  let finalAss = ass;
  if (hasNative) {
    const header = ass.slice(
      0,
      ass.indexOf(
        "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n"
      ) +
        "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n"
          .length
    );
    finalAss =
      header +
      captionAssEvents(
        captions,
        project.captionStyle,
        duration,
        appearance,
        { width, height, frameRate }
      );
    let nativeIndex = 0;
    const joined = new Set<string>();
    for (const [index, clip] of orderedGraphics.entries()) {
      const label = `graphiclayer${index}`;
      if (clip.graphic!.native) {
        if (joined.has(clip.id)) continue;
        const asset = nativeGraphics.get(clip.id);
        if (!asset) {
          if (prepareOnly) continue;
          throw new Error(
            "An animated title has not rendered. Try exporting again."
          );
        }
        if (!inputs.includes(asset)) inputs.push(asset);
        args.push("-i", `input-${inputs.indexOf(asset)}`);
        const stream = mediaClips.length + browserPictures.length + nativeIndex++;
        const graphicDuration = asset.joinedClipIds?.length
          ? asset.duration ?? clip.duration
          : clip.duration;
        asset.joinedClipIds?.forEach(id => joined.add(id));
        // Each lossless frame was sampled at its absolute canvas timestamp.
        // Recreate that integer clock after concatenating the MOV batches.
        const { first, end, frames } = nativeGraphicClock(clip.start, graphicDuration, frameRate);
        filters.push(
          `[${stream}:v]trim=end_frame=${frames},settb=1/${frameRate},setpts=N+${first},format=rgba[nativegraphic${index}]`
        );
        filters.push(
          `[${visual}][nativegraphic${index}]overlay=eof_action=pass:repeatlast=0:enable='gte(round(t*${frameRate}),${first})*lt(round(t*${frameRate}),${end})'[${label}]`
        );
      } else {
        const events = graphicAssEvents([clip], width, height, duration, frameRate);
        if (!events) continue;
        const filename = `graphic-${index}.ass`;
        assFiles.push({ filename, data: header + events });
        filters.push(`[${visual}]${subtitleFilter(filename, events)}[${label}]`);
      }
      visual = label;
    }
  }
  if (captions.length || (!hasNative && graphics)) {
    filters.push(`[${visual}]${subtitleFilter("captions.ass", finalAss)}[video]`);
    visual = "video";
  }
  if (bt709) {
    // Older cores need output flags. Newer FFmpeg builds can take primaries
    // and transfer from the filtered frames even when those flags are set.
    filters.push(
      `[${visual}]format=rgba,scale=in_range=full:out_range=tv:out_color_matrix=bt709,` +
        "format=yuv420p,setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709[encoded]"
    );
    visual = "encoded";
  }
  // A graph driven entirely by generated canvas and silence can hand
  // libvorbis 1,024 samples in one call. The shipped encoder accepts 64.
  // Never pad the endpoint or change the block size of a real soundtrack.
  const silenceBlocks = format === "webm" && !pictures.length && audio.length === 1
    ? ",asetnsamples=n=64:p=0" : "";
  const mix = (ceiling: number) =>
    `${audio.map(a => `[${a}]`).join("")}amix=inputs=${audio.length}:normalize=0:duration=longest,alimiter=limit=${ceiling}:level=0:latency=1,atrim=end_sample=${Math.round(duration * 48000)}${silenceBlocks}[audio]`;
  // Encode the normal mix separately for measurement. If the check fails
  // or AAC reconstructs a peak at full scale, leave room for that transient.
  const normalMix = audioInputs && [...audioFilters, mix(.95)].join(";");
  if (includeAudio) addAudioFilter(mix(format === "mp4" ? .6 : .95));
  const videoRate =
    resolution === 720
      ? 6_000_000
      : resolution === 1080
        ? 12_000_000
        : 40_000_000;
  // The shipped Opus encoder crashes on non-silent stereo; Vorbis fully decodes.
  const audioCodec = includeAudio
    ? ["-c:a", format === "mp4" ? "aac" : "libvorbis", "-b:a", "128k"]
    : [];
  const timing = [
    "-t",
    String(includeAudio ? audioTime(duration) : number(duration)),
    // The MP4 movie clock otherwise rounds the AAC edit list to milliseconds.
    ...(format === "mp4" && includeAudio ? ["-movie_timescale", "48000"] : []),
    ...(format === "mp4" ? ["-movflags", "+faststart"] : ["-f", "webm"]),
  ];
  const movie = (reuse: boolean) => [
    ...args,
    ...(reuse ? ["-i", measuredAacFile] : []),
    "-filter_complex",
    (reuse ? filters.filter(f => !audioFilters.has(f)) : filters).join(";"),
    "-map",
    `[${visual}]`,
    ...(includeAudio ? ["-map", reuse ? `${args.filter(a => a === "-i").length}:a:0` : "[audio]"] : ["-an"]),
    "-r",
    String(frameRate),
    ...(format === "mp4"
      ? [
          "-c:v",
          "libx264",
          "-preset",
          "ultrafast",
          "-crf",
          "20",
          "-maxrate",
          String(videoRate),
          "-bufsize",
          String(videoRate * 2),
        ]
      : // VP8 is verified in the shipped single-thread WASM core. Its VP9 encoder crashes.
        [
          "-c:v",
          "libvpx",
          "-threads",
          "1",
          "-deadline",
          "realtime",
          "-cpu-used",
          // A negative VP8 speed fixes the search effort. With adaptive
          // realtime effort a retry could change pictures under CPU load.
          "-6",
          "-b:v",
          String(videoRate),
        ]),
    "-pix_fmt",
    "yuv420p",
    ...(bt709
      ? [
          "-colorspace", "bt709", "-color_range", "tv",
          "-color_primaries", "bt709", "-color_trc", "bt709",
        ]
      : []),
    ...(reuse ? ["-c:a", "copy"] : audioCodec),
    ...timing,
    fileType.filename,
  ];
  return {
    args: movie(false),
    aacTrial: audioInputs && normalMix ? {
      encode: [...audioInputs, "-filter_complex", normalMix, "-map", "[audio]", ...audioCodec, ...timing, measuredAacFile],
      reuse: movie(true),
    } : undefined,
    inputs,
    luts,
    gradeLuts,
    seekRequest,
    ass: finalAss,
    assFiles,
    duration,
    width,
    height,
    resolution,
    frameRate,
    format,
    ...fileType,
  };
}
