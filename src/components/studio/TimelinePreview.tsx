import { shortCanvasColor } from "@/lib/short-canvas";
import { canPeekShot, useShotPeek } from "./useShotPeek";
import { Eye, Magnet } from "lucide-react";
import { useNativeTransitionPreviews } from "./useNativeTransitionPreviews";
import {
  observePreviewReadiness,
  type PreviewReadiness,
} from "@/lib/preview-buffering";
import { useUiText } from "@/lib/i18n/ui";
import type { AttachTimelineMedia, PreviewCueClock } from "@/lib/timeline-playback-clock";
import { colorGradeMatrix, colorToneTable } from "@/lib/color-grade";
import { normalizeClipColorLut } from "@contracts/color-lut";
import { LutPreview } from "./LutPreview";
import { visualFrame } from "@contracts/clip-visual";
import { graphicSelectionBounds } from "@contracts/graphic-selection";
import { CaptionLayer } from "./CaptionLayer";
import { projectDisplayCaptions } from "@contracts/speech-cut-boundaries";
import { compareTimelineLayers } from "@/lib/timeline-lanes";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  transformPreviewClip,
  mediaSelectionBounds,
  unionPreviewBounds,
  previewContains,
  snapPreviewMove,
  snapPreviewScale,
  type PreviewBounds,
  type PreviewTransform,
} from "@/lib/preview-transform";
import {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import { MotionGraphicLayer } from "./MotionGraphicLayer";
import type { Asset, EditProject, TimelineClip } from "@contracts/workspace";
import { audioMixAt, audioMixAutomation } from "@contracts/audio-mix";
import {
  effectiveTimelineClips,
  timelineTrackGain,
} from "@contracts/timeline-mixer";
import {
  createPreviewMediaTransport,
  isShortPreviewEffect,
  nativeGraphicRuns,
  nativeGraphicsAt,
  parkPreviewCue,
  previewCueInFlight,
  previewCueTiming,
  previewMediaAt,
  previewMediaRuns,
  previewSourceTime,
  schedulePreviewCue,
  silentPreviewLayer,
  previewEvaluationTime,
} from "@/lib/preview-media";

let previewAudioContext: AudioContext | undefined;

function MediaLayer({
  clip,
  asset,
  time,
  playing,
  active,
  seekVersion,
  trackGain = 1,
  waitingForMedia = false,
  attachMedia,
  singleClock = false,
  runEnd,
  cueClock,
  originalPicture = false,
  transitionRate,
  cueLeadSeconds,
  canvasColor,
}: {
  clip: TimelineClip;
  asset: Asset;
  time: number;
  playing: boolean;
  active: boolean;
  seekVersion: number;
  trackGain?: number;
  waitingForMedia?: boolean;
  attachMedia?: AttachTimelineMedia;
  singleClock?: boolean;
  runEnd: number;
  cueClock?: PreviewCueClock;
  originalPicture?: boolean;
  transitionRate?: number;
  cueLeadSeconds?: number;
  canvasColor?: string;
}) {
  const ref = useRef<HTMLMediaElement | null>(null);
  const pictureRef = useRef<HTMLVideoElement | HTMLImageElement | null>(null);
  const [lutReady, setLutReady] = useState(false);
  const colorLut = normalizeClipColorLut(clip.colorLut);
  const previousSeek = useRef(seekVersion);
  const attack = useRef<{ start: number; at: number; epoch: number } | undefined>(undefined);
  const primed = useRef<TimelineClip | undefined>(undefined);
  const parked = useRef<ReturnType<typeof parkPreviewCue>>(undefined);
  const transportRef = useRef<
    ReturnType<typeof createPreviewMediaTransport> | undefined
  >(undefined);
  const gainRef = useRef<
    | {
        source: MediaElementAudioSourceNode;
        gain: GainNode;
        gate: GainNode;
        pan: StereoPannerNode;
      }
    | undefined
  >(undefined);
  const gradeId = useId().replace(/:/g, "");
  useLayoutEffect(() => {
    const media = ref.current;
    if (media) transportRef.current = createPreviewMediaTransport(media);
    const nodes = gainRef.current;
    if (nodes && previewAudioContext) {
      nodes.source.connect(nodes.gain);
      nodes.gain.connect(nodes.pan);
      nodes.pan.connect(nodes.gate);
      nodes.gate.connect(previewAudioContext.destination);
    }
    return () => {
      transportRef.current?.dispose();
      transportRef.current = undefined;
      gainRef.current?.source.disconnect();
      gainRef.current?.gain.disconnect();
      gainRef.current?.pan.disconnect();
      gainRef.current?.gate.disconnect();
    };
  }, []);
  const elapsed = time - clip.start;
  const effect = !!cueClock && isShortPreviewEffect(clip, asset);
  useLayoutEffect(() => {
    const media = ref.current;
    if (!media) return;
    const forceSeek = previousSeek.current !== seekVersion;
    previousSeek.current = seekVersion;
    const ready = media.readyState >= 3 && !media.seeking;
    // At 30 Hz a first paint may already be past the loudest sample.
    // A real playback crossing can start its ready cue from the preloaded
    // head. A seek or a new placement must use the requested source time.
    const start = playing && !forceSeek && !waitingForMedia && effect && ready &&
      primed.current?.id === clip.id && primed.current.start === clip.start &&
      time >= clip.start && time - clip.start < 0.05;
    const prepare = effect && ready && !waitingForMedia &&
      cueLeadSeconds !== undefined && cueLeadSeconds > 0 && cueLeadSeconds <= 0.1;
    primed.current = prepare ? clip : undefined;
    const fired = prepare && !forceSeek && !media.paused &&
      previewCueInFlight(clip, attack.current, cueClock?.());
    if (!effect || forceSeek || waitingForMedia || (!playing && !fired) ||
        attack.current?.start !== clip.start)
      attack.current = undefined;
    const sync = (fire = false) => {
      const run = fire || playing;
      // A paused repaint can arrive after the audition gate closed.
      // Keep it closed until actual playback resumes.
      const pausedCue = effect && !run;
      const sample = start || fire ? clip.start : time;
      const sourceTime = previewSourceTime(clip, sample, playing ? undefined : transitionRate);
      if (run && !gainRef.current && typeof AudioContext !== "undefined") {
        try {
          previewAudioContext ??= new AudioContext();
          const pan = previewAudioContext.createStereoPanner();
          const gain = previewAudioContext.createGain();
          const gate = previewAudioContext.createGain();
          const source = previewAudioContext.createMediaElementSource(media);
          source.connect(gain);
          gain.connect(pan);
          pan.connect(gate);
          gate.connect(previewAudioContext.destination);
          gainRef.current = { source, gain, pan, gate };
        } catch {
          /* Keep native playback when Web Audio is unavailable. */
        }
      }
      if (gainRef.current && previewAudioContext) {
        media.volume = 1;
        const gain = gainRef.current.gain.gain;
        const now = previewAudioContext.currentTime;
        // The fades belong to the same audio sample clock as the attack.
        // Re-evaluating them at the next paint could restart the fade or
        // move a short, user-trimmed endpoint into the next transient.
        const current = run && effect ? cueClock?.() : undefined;
        if (current && !waitingForMedia && sample === clip.start && !attack.current)
          attack.current = { start: clip.start, at: now, epoch: current.epoch };
        const { position, remaining } = run && effect
          ? previewCueTiming(clip, time,
              attack.current ? now - attack.current.at : undefined, current)
          : { position: sample, remaining: Infinity };
        const mix = audioMixAt(clip, position, trackGain);
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(pausedCue ? 0 : mix.gain, now);
        gainRef.current.pan.pan.setValueAtTime(mix.pan, now);
        if (run)
          for (const point of audioMixAutomation(clip, position, trackGain).slice(
            1
          ))
            if (point.after <= remaining)
              gain.linearRampToValueAtTime(point.gain, now + point.after);
        // An explicitly shortened sound must stop at its real edge even
        // when the next animation frame arrives late.
        if (run && effect) {
          gain.setValueAtTime(0, now + remaining);
          // A stopped audition or an earlier source role can leave this
          // gate closed. Only actual playback can reopen it.
          gainRef.current.gate.gain.value = 1;
        }
        if (run) void previewAudioContext?.resume().catch(() => undefined);
      } else media.volume = Math.min(1, audioMixAt(clip, sample, trackGain).gain);
      media.muted = pausedCue || (!active && !fire) || !!clip.muted || waitingForMedia;
      // A companion picture can seek while this decoder is paused.
      // Keep its cursor until playback resumes or the user moves it.
      const held = parked.current;
      const keep = held && effect && active && !forceSeek &&
        sample === held.time && media.currentTime === held.position && media.paused && ready;
      if ((run && !waitingForMedia) || !keep) parked.current = undefined;
      transportRef.current?.sync(
        keep ? held.position : sourceTime,
        clip.speed ?? 1,
        run && !media.error,
        forceSeek,
        waitingForMedia,
        !!attachMedia && singleClock
      );
    };
    const load = () => sync(fired);
    load();
    media.addEventListener("loadedmetadata", load);
    const cancelCue = prepare && !fired && cueClock
      ? schedulePreviewCue(cueClock, clip, () => {
          if (media.paused && !media.seeking && media.readyState >= 3)
            sync(true);
        })
      : undefined;
    return () => {
      cancelCue?.();
      media.removeEventListener("loadedmetadata", load);
    };
  }, [
    clip,
    time,
    playing,
    active,
    seekVersion,
    trackGain,
    cueLeadSeconds,
    transitionRate,
    asset.url,
    effect,
    waitingForMedia,
    attachMedia,
    singleClock,
    cueClock,
  ]);
  useLayoutEffect(() => {
    if (!effect) return;
    const release = cueClock?.watchGate?.(() => gainRef.current?.gate, time => {
      const media = ref.current;
      if (media && gainRef.current) parked.current = parkPreviewCue(media, clip, asset, time);
    });
    return () => {
      parked.current = undefined;
      release?.();
    };
  }, [effect, cueClock, clip, asset, trackGain]);
  const clockIn = singleClock ? clip.inPoint : 0;
  useLayoutEffect(() => {
    if (playing && active && !effect && ref.current && attachMedia)
      return attachMedia(ref.current, clockIn, gainRef.current?.gate, {
        end: runEnd, shared: !singleClock,
      });
  }, [playing, active, effect, attachMedia, clockIn, runEnd, singleClock, seekVersion, asset.url]);
  const opacity = Math.min(
    1,
    clip.fadeIn ? elapsed / clip.fadeIn : 1,
    clip.fadeOut ? (clip.duration - elapsed) / clip.fadeOut : 1
  );
  const frame = visualFrame(clip, time);
  const crop = frame.visual.crop;
  const style = {
    objectFit: clip.fit ?? "contain",
    // Apply the same shot filter to the measured border and the picture.
    // Peeking at the ungraded original bypasses both together.
    backgroundColor: canvasColor,
    filter: originalPicture ? "none" : `url(#${gradeId})`,
  } as const;
  const transformStyle = {
    transform: originalPicture ? "none" : `translate(${frame.x}%, ${frame.y}%) rotate(${frame.rotation}deg) scale(${frame.scale * (frame.visual.flipX ? -1 : 1)},${frame.scale * (frame.visual.flipY ? -1 : 1)})`,
    opacity: Math.max(0, opacity) * frame.opacity,
  };
  const maskStyle = {
    clipPath:
      frame.visual.mask === "ellipse"
        ? "ellipse(50% 50% at 50% 50%)"
        : frame.visual.mask === "rounded"
          ? `inset(0 round ${frame.visual.radius}%)`
          : frame.visual.mask === "polygon"
            ? `polygon(evenodd, ${frame.visual.polygon.map(p => `${p.x}% ${p.y}%`).join(", ")})`
            : undefined,
  };
  const revealStyle = {
    clipPath: `inset(${frame.reveal.top}% ${frame.reveal.right}% ${frame.reveal.bottom}% ${frame.reveal.left}%)`,
  };
  const wrap = (media: React.ReactNode) => (
    <div
      className="absolute inset-0"
      style={{
        ...revealStyle,
        visibility: !active || clip.hidden ? "hidden" : undefined,
        mixBlendMode: frame.visual.blendMode,
      }}
    >
      <div className="absolute inset-0" style={transformStyle}>
        <div className="absolute inset-0" style={maskStyle}>
          <div
            className="absolute inset-0"
            style={{
              clipPath: `inset(${crop.top}% ${crop.right}% ${crop.bottom}% ${crop.left}%)`,
            }}
          >
            {media}
          </div>
        </div>
      </div>
    </div>
  );
  const grade = (
    <svg aria-hidden="true" className="pointer-events-none absolute h-0 w-0">
      <defs>
        <filter id={gradeId} colorInterpolationFilters="sRGB">
          <feColorMatrix
            type="matrix"
            values={colorGradeMatrix(clip).join(" ")}
          />
          <feComponentTransfer>
            <feFuncR
              type="table"
              tableValues={colorToneTable(clip).join(" ")}
            />
            <feFuncG
              type="table"
              tableValues={colorToneTable(clip).join(" ")}
            />
            <feFuncB
              type="table"
              tableValues={colorToneTable(clip).join(" ")}
            />
          </feComponentTransfer>
        </filter>
      </defs>
    </svg>
  );
  const lut =
    colorLut && colorLut.amount > 0 ? (
      <LutPreview
        key={colorLut.sha256}
        sourceRef={pictureRef}
        reference={colorLut}
        playing={playing}
        active={active}
        style={style}
        onReady={setLutReady}
      />
    ) : null;
  if (asset.kind === "audio" || clip.track === "audio")
    return (
      <audio
        data-preview-clip={clip.id}
        data-preview-state={active ? "active" : "preload"}
        crossOrigin="anonymous"
        ref={el => {
          ref.current = el;
        }}
        src={asset.url}
        muted={!active || !!clip.muted || (effect && !playing)}
        preload="auto"
      />
    );
  if (asset.kind === "image")
    return (
      <>
        {grade}
        {wrap(
          <>
            <img
              data-preview-asset={asset.id}
              data-preview-clip={clip.id}
              data-preview-state={active ? "active" : "preload"}
              src={asset.url}
              crossOrigin={colorLut ? "anonymous" : undefined}
              ref={element => {
                pictureRef.current = element;
              }}
              alt={asset.name}
              className="absolute inset-0 h-full w-full"
              style={{
                ...style,
                visibility: lut && lutReady ? "hidden" : undefined,
              }}
            />
            {lut}
          </>
        )}
      </>
    );
  return (
    <>
      {grade}
      {wrap(
        <>
          <video
            data-preview-asset={asset.id}
            data-preview-clip={clip.id}
            data-preview-state={active ? "active" : "preload"}
            crossOrigin="anonymous"
            ref={el => {
              ref.current = el;
              pictureRef.current = el;
            }}
            src={asset.url}
            muted={!active || !!clip.muted}
            playsInline
            preload="auto"
            aria-label={asset.name}
            className="absolute inset-0 h-full w-full"
            style={{
              ...style,
              visibility: lut && lutReady ? "hidden" : undefined,
            }}
          >
            <track kind="captions" />
          </video>
          {lut}
        </>
      )}
    </>
  );
}

export function TimelinePreview({
  project: sourceProject,
  captionDraft,
  assets: sourceAssets,
  time: requestedTime,
  playing,
  prepareNativeTransitions = true,
  poster = false,
  onPosterRetry,
  seekVersion = 0,
  zoom = 1,
  pan = { x: 0, y: 0 },
  selectedClipId,
  selectedClipIds,
  onTransformMany,
  onSelectClip,
  onTransform,
  onInspectClip,
  onClipAction,
  onBufferingChange,
  attachMedia,
  cueClock,
  onCanvasFit,
}: {
  project: EditProject;
  captionDraft?: EditProject["transcript"];
  assets: Asset[];
  time: number;
  playing: boolean;
  prepareNativeTransitions?: boolean;
  /** Static board image. Keep the editor’s paused transport and preroll independent. */
  poster?: boolean;
  onPosterRetry?(): void;
  onBufferingChange?(blocked: boolean): void;
  attachMedia?: AttachTimelineMedia;
  cueClock?: PreviewCueClock;
  onCanvasFit?(size: {
    width: number;
    height: number;
    stageHeight: number;
  }): void;
  seekVersion?: number;
  zoom?: number;
  pan?: { x: number; y: number };
  selectedClipId?: string | null;
  selectedClipIds?: string[];
  onSelectClip?(id: string, additive?: boolean): void;
  onTransformMany?(
    changes: { id: string; change: PreviewTransform }[]
  ): Promise<void>;
  onTransform?(id: string, change: PreviewTransform): Promise<void>;
  onInspectClip?(id: string): void;
  onClipAction?(
    id: string,
    action: "fit" | "fill" | "flip" | "rotate" | "reset"
  ): Promise<void>;
}) {
  const nativePreview = useNativeTransitionPreviews(
    sourceProject,
    sourceAssets,
    requestedTime,
    prepareNativeTransitions && poster ? "current" : prepareNativeTransitions
  );
  const { project, assets } = nativePreview;
  const time = previewEvaluationTime(
    requestedTime,
    project.duration,
    project.frameRate
  );
  const ui = useUiText();
  const canvasRef = useRef<HTMLDivElement>(null);
  const [readiness, setReadiness] = useState<PreviewReadiness>("loading");
  const nativeBlocked = useRef(nativePreview.blocked);
  const shownReadiness: PreviewReadiness = nativePreview.error
    ? "error"
    : nativePreview.blocked
      ? "loading"
      : readiness;
  const playbackIntent = useRef(playing);
  // Only expose committed playback state to the live media observer.
  useLayoutEffect(() => {
    nativeBlocked.current = nativePreview.blocked;
    playbackIntent.current = playing;
  }, [nativePreview.blocked, playing]);
  const readinessObserver = useRef<
    ReturnType<typeof observePreviewReadiness> | undefined
  >(undefined);
  useLayoutEffect(() => {
    if (!canvasRef.current) return;
    const observer = observePreviewReadiness(
      canvasRef.current,
      (state, paused) => {
        setReadiness(current => (current === state ? current : state));
        onBufferingChange?.(
          state !== "ready" ||
            nativeBlocked.current ||
            (playbackIntent.current && paused)
        );
      }
    );
    readinessObserver.current = observer;
    return () => {
      observer.dispose();
      readinessObserver.current = undefined;
    };
  }, [project.id, onBufferingChange]);
  // Run after the child transports cue newly active sources, including source jumps.
  useLayoutEffect(() => {
    readinessObserver.current?.refresh();
  });
  const stopGesture = useRef<(() => void) | undefined>(undefined);
  const [fit, setFit] = useState<{ width: number; height: number }>();
  const [moving, setMoving] =
    useState<{ id: string; base: TimelineClip; change: PreviewTransform }[]>();
  const [magnetic, setMagnetic] = useState(true);
  const [guides, setGuides] = useState<{ axis: "x" | "y"; at: number }[]>([]);
  const [dragError, setDragError] = useState("");
  const [mediaSizes, setMediaSizes] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const rememberMediaSize = (target: EventTarget) => {
    if (
      !(target instanceof HTMLVideoElement) &&
      !(target instanceof HTMLImageElement)
    )
      return;
    const id = target.dataset.previewAsset;
    const width =
      target instanceof HTMLVideoElement
        ? target.videoWidth
        : target.naturalWidth;
    const height =
      target instanceof HTMLVideoElement
        ? target.videoHeight
        : target.naturalHeight;
    if (id && width > 0 && height > 0)
      setMediaSizes(current =>
        current[id]?.width === width && current[id]?.height === height
          ? current
          : { ...current, [id]: { width, height } }
      );
  };
  const [aspectWidth, aspectHeight] = project.aspectRatio
    .split(":")
    .map(Number);
  const aspect = aspectWidth / aspectHeight;
  useLayoutEffect(() => {
    const parent = canvasRef.current?.parentElement;
    if (!parent) return;
    const observer = new ResizeObserver(entries => {
      const box = entries[0].contentRect;
      const width = Math.min(box.width, box.height * aspect);
      if (width > 0) {
        const height = width / aspect;
        setFit({ width, height });
        onCanvasFit?.({ width, height, stageHeight: parent.clientHeight });
      }
    });
    observer.observe(parent);
    return () => observer.disconnect();
  }, [aspect, onCanvasFit]);
  useEffect(() => () => stopGesture.current?.(), []);
  const captions = useMemo(
    () => projectDisplayCaptions(captionDraft ? { ...project, transcript: captionDraft } : project),
    [project, captionDraft]
  );
  const effectiveClips = useMemo(
    () => effectiveTimelineClips(project),
    [project]
  );
  const mediaRuns = useMemo(
    () => poster ? [] : previewMediaRuns(effectiveClips),
    [effectiveClips, poster]
  );
  // Muting one slice must not stop a continuous decoder between audible slices.
  const continuousRuns = useMemo(
    () => new Map(mediaRuns.filter(run => run.clips.length > 1).map(run => {
      const last = run.clips[run.clips.length - 1];
      return [run.key, last.start + last.duration] as const;
    })),
    [mediaRuns]
  );
  const graphicRuns = useMemo(
    () => poster ? [] : nativeGraphicRuns(effectiveClips),
    [effectiveClips, poster]
  );
  const active = effectiveClips
    .filter(
      c =>
        c.start <= time &&
        c.start + c.duration > time &&
        c.track !== "captions" &&
        !(c.graphic && c.hidden)
    )
    .sort(compareTimelineLayers);
  const order = new Map(effectiveClips.map((clip, index) => [clip.id, index]));
  const previewLayers = [
    ...previewMediaAt(mediaRuns, time),
    ...nativeGraphicsAt(graphicRuns, time),
    ...active
      .filter(clip => poster
        ? clip.graphic || (!clip.hidden && clip.track !== "audio")
        : clip.graphic && !clip.graphic.native
      )
      .map(clip => ({
        key: clip.id,
        clip,
        active: true,
      })),
  ].sort(
    (a, b) =>
      compareTimelineLayers(a.clip, b.clip) ||
      order.get(a.clip.id)! - order.get(b.clip.id)!
  );
  const selectionHeight = 1000 / aspect;
  const ids = selectedClipIds ?? (selectedClipId ? [selectedClipId] : []);
  const visible = active.filter(
    c => c.track !== "audio" && !c.hidden && !nativePreview.renderIds.has(c.id)
  );
  const selectedItems = visible.filter(c => ids.includes(c.id));
  const selected =
    selectedItems.find(c => c.id === selectedClipId) ?? selectedItems[0];
  const displayed = (clip: TimelineClip) => {
    const pending = moving?.find(m => m.id === clip.id);
    return pending ? transformPreviewClip(pending.base, pending.change) : clip;
  };
  const bounds = (clip: TimelineClip): PreviewBounds | undefined => {
    const asset = assets.find(a => a.id === clip.assetId);
    const size =
      asset &&
      (mediaSizes[asset.id] ??
        (asset.width && asset.height
          ? { width: asset.width, height: asset.height }
          : undefined));
    return clip.graphic
      ? graphicSelectionBounds(clip, time, 1000, selectionHeight)
      : mediaSelectionBounds(clip, time, 1000, selectionHeight, size);
  };
  const selection = unionPreviewBounds(
    selectedItems
      .map(c => bounds(displayed(c)))
      .filter((b): b is PreviewBounds => !!b)
  );
  const canTransform =
    !nativePreview.active &&
    selectedItems.length > 0 &&
    selectedItems.every(c => !c.locked);
  // Only the interactive editor has an unambiguous single-shot selection.
  // Never replace a media element, transport, overlay or timeline clip.
  const peekTarget =
    !playing && !moving && canTransform && onTransform && onSelectClip &&
    shownReadiness === "ready" && visible.length === 1 &&
    selected && selected.id === selectedClipId &&
    (ids.length === 1 || (ids.length === 2 && !!selected.linkId &&
      effectiveClips.some(c => c.track === "audio" && c.linkId === selected.linkId && ids.includes(c.id)))) &&
    canPeekShot(selected, assets.find(a => a.id === selected.assetId), time)
      ? JSON.stringify([project.id, selected.id, selected.assetId, selected.start,
          selected.inPoint, selected.speed, requestedTime, seekVersion])
      : null;
  const peek = useShotPeek(peekTarget);
  const canvasColor = shortCanvasColor(sourceProject, sourceAssets);
  function begin(event: PointerEvent, resize = false) {
    if (
      peek.active ||
      event.button !== 0 ||
      event.altKey ||
      !onSelectClip ||
      !onTransform ||
      playing ||
      nativePreview.active
    )
      return;
    const element = canvasRef.current!;
    const rect = element.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * 1000;
    const py = ((event.clientY - rect.top) / rect.height) * selectionHeight;
    const hit = [...visible].reverse().find(c => {
      const box = bounds(c);
      return box && previewContains(box, px, py);
    });
    const chosen = resize ? selected : hit;
    if (!chosen) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey && !resize) {
      onSelectClip(chosen.id, true);
      return;
    }
    const group = ids.includes(chosen.id) ? selectedItems : [chosen];
    if (!ids.includes(chosen.id)) onSelectClip(chosen.id, false);
    if (group.some(c => c.locked)) return;
    const groupBounds = unionPreviewBounds(
      group.map(bounds).filter((b): b is PreviewBounds => !!b)
    );
    if (!groupBounds) return;
    const others = visible
      .filter(c => !group.some(g => g.id === c.id))
      .map(bounds)
      .filter((b): b is PreviewBounds => !!b);
    setDragError("");
    stopGesture.current?.();
    const origin = { x: event.clientX, y: event.clientY };
    const center = {
      x: groupBounds.x + groupBounds.width / 2,
      y: groupBounds.y + groupBounds.height / 2,
    };
    const screenCenter = {
      x: rect.left + (center.x / 1000) * rect.width,
      y: rect.top + (center.y / selectionHeight) * rect.height,
    };
    const radius = Math.max(
      12,
      Math.hypot(origin.x - screenCenter.x, origin.y - screenCenter.y)
    );
    element.setPointerCapture(event.pointerId);
    let changes: {
      id: string;
      base: TimelineClip;
      change: PreviewTransform;
    }[] = [];
    const move = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== event.pointerId) return;
      let dx = ((e.clientX - origin.x) / rect.width) * 1000,
        dy = ((e.clientY - origin.y) / rect.height) * selectionHeight;
      let scale = 1;
      if (resize) {
        scale = Math.max(
          0.1,
          Math.min(
            4,
            Math.hypot(e.clientX - screenCenter.x, e.clientY - screenCenter.y) /
              radius
          )
        );
        if (magnetic)
          scale = snapPreviewScale(
            groupBounds,
            scale,
            others,
            1000,
            selectionHeight,
            (7 / rect.width) * 1000,
            (7 / rect.height) * selectionHeight
          );
        dx = 0;
        dy = 0;
      } else if (magnetic) {
        const snap = snapPreviewMove(
          groupBounds,
          dx,
          dy,
          others,
          1000,
          selectionHeight,
          (7 / rect.width) * 1000,
          (7 / rect.height) * selectionHeight
        );
        dx = snap.dx;
        dy = snap.dy;
        setGuides(snap.guides);
      }
      changes = group.map(base => {
        const b = bounds(base)!;
        return {
          id: base.id,
          base,
          change: {
            dx: (dx + (b.x + b.width / 2 - center.x) * (scale - 1)) / 10,
            dy:
              ((dy + (b.y + b.height / 2 - center.y) * (scale - 1)) /
                selectionHeight) *
              100,
            scale,
          },
        };
      });
      setMoving(changes);
    };
    const cleanup = () => {
      element.removeEventListener("pointermove", move);
      element.removeEventListener("pointerup", finish);
      element.removeEventListener("pointercancel", cancel);
      element.removeEventListener("lostpointercapture", cancel);
      if (element.hasPointerCapture(event.pointerId))
        element.releasePointerCapture(event.pointerId);
      stopGesture.current = undefined;
      setGuides([]);
    };
    const cancel = () => {
      cleanup();
      setMoving(undefined);
    };
    const finish = () => {
      cleanup();
      if (!changes.length) {
        setMoving(undefined);
        return;
      }
      const save = onTransformMany
        ? onTransformMany(changes)
        : onTransform!(changes[0].id, changes[0].change);
      void save
        .catch(() => setDragError(ui("Could not save the position.")))
        .finally(() => setMoving(undefined));
    };
    stopGesture.current = cancel;
    element.addEventListener("pointermove", move);
    element.addEventListener("pointerup", finish, { once: true });
    element.addEventListener("pointercancel", cancel, { once: true });
    element.addEventListener("lostpointercapture", cancel, { once: true });
  }
  const perform = (action: "fit" | "fill" | "flip" | "rotate" | "reset") => {
    if (selected && !selected.locked)
      void onClipAction?.(selected.id, action).catch(() =>
        setDragError(ui("Could not save the position."))
      );
  };
  return (
    <ContextMenu>
      {canTransform && !playing && onTransform && (
        <button
          type="button"
          aria-label={ui("Preview snapping")}
          aria-pressed={magnetic}
          title={ui("Snap to canvas, objects and spacing")}
          onClick={() => setMagnetic(v => !v)}
          className={`absolute left-2 top-2 z-40 flex h-8 w-8 items-center justify-center rounded-lg border text-[11px] font-medium shadow-sm transition-colors ${magnetic ? "border-primary/60 bg-primary/20 text-primary ring-1 ring-primary/15" : "border-border bg-background/90 text-muted-foreground"}`}
        >
          <Magnet size={15} aria-hidden="true" />
        </button>
      )}

      {peekTarget && (
        <button
          type="button"
          data-shot-peek=""
          aria-label={ui("Hold to see this shot without color or motion edits")}
          title={ui("Hold to see this shot without color or motion edits")}
          aria-pressed={peek.active}
          {...peek.handlers}
          className="absolute left-12 top-2 z-40 flex h-8 w-8 touch-none select-none items-center justify-center rounded-lg border border-border bg-background/90 text-muted-foreground shadow-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary aria-pressed:border-primary aria-pressed:bg-background aria-pressed:text-primary"
        >
          <Eye size={16} aria-hidden="true" />
        </button>
      )}

      <ContextMenuTrigger asChild disabled={!onSelectClip || peek.active}>
        <div
          ref={canvasRef}
          data-preview-canvas
          data-preview-readiness={shownReadiness}
          onLoadCapture={event => rememberMediaSize(event.target)}
          onLoadedMetadataCapture={event => rememberMediaSize(event.target)}
          className="relative mx-auto shrink-0 overflow-hidden bg-black"
          onPointerDown={event => begin(event)}
          onDragStart={event => event.preventDefault()}
          onDoubleClick={() => !peek.active && selected && onInspectClip?.(selected.id)}
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            backgroundColor: canvasColor,
            pointerEvents: onSelectClip ? "auto" : "none",
            aspectRatio: aspect,
            width: fit?.width ?? "100%",
            height: fit?.height,
            maxWidth: "100%",
            maxHeight: "100%",
            isolation: "isolate",
            touchAction: "none",
          }}
        >
          {previewLayers.map(({ key, clip: original, active: mediaActive }) => {
            const clip = displayed(original);
            if (clip.graphic)
              return (
                <MotionGraphicLayer
                  key={JSON.stringify([project.id, key])}
                  clip={clip}
                  time={mediaActive ? time : clip.start}
                  preparing={!mediaActive}
                />
              );
            const asset = assets.find(a => a.id === clip.assetId);
            if (!asset || (poster && asset.kind === "audio")) return null;
            const trackGain = timelineTrackGain(project, clip);
            const layerClock = sourceProject.clips.length > 1 && !continuousRuns.has(key)
              ? cueClock : undefined;
            const enabled = !layerClock || !silentPreviewLayer(clip, asset, trackGain);
            return (
              <MediaLayer
                key={`${project.id}:${key}:${asset.url}:${asset.kind}`}
                clip={clip}
                asset={asset}
                time={mediaActive && enabled ? time : clip.start}
                cueLeadSeconds={layerClock && !mediaActive && enabled && playing && !nativePreview.blocked
                  ? clip.start - time : undefined}
                playing={enabled && playing && mediaActive && !nativePreview.blocked}
                waitingForMedia={shownReadiness !== "ready"}
                cueClock={layerClock}
                attachMedia={mediaActive && (asset.kind === "video" || asset.kind === "audio")
                  ? attachMedia : undefined}
                runEnd={continuousRuns.get(key) ?? clip.start + clip.duration}
                singleClock={project.clips.length === 1 &&
                  sourceProject.clips.length === 1 && clip.start === 0 &&
                  clip.duration === project.duration && (clip.speed ?? 1) === 1}
                active={enabled && mediaActive}
                seekVersion={seekVersion}
                originalPicture={peek.active && mediaActive && clip.id === selectedClipId}
                canvasColor={clip.track === "video" ? canvasColor : undefined}
                transitionRate={nativePreview.renderIds.has(clip.id) ? (sourceProject.frameRate ?? 30) : undefined}
                trackGain={trackGain}
              />
            );
          })}
          {shownReadiness !== "ready" &&
            (playing ||
              shownReadiness === "error" ||
              nativePreview.blocked) && (
              <div
                role="status"
                className="absolute inset-0 z-40 flex items-center justify-center bg-black/20"
              >
                <div className="rounded-lg border border-white/10 bg-black/80 px-3 py-2 text-center text-xs text-white/90">
                  {nativePreview.error ||
                    (shownReadiness === "loading"
                      ? ui(
                          nativePreview.blocked
                            ? "Preparing transition…"
                            : "Loading preview…"
                        )
                      : ui("Preview couldn't load."))}
                  {shownReadiness === "error" && (
                    <button
                      type="button"
                      className="pointer-events-auto ml-2 text-primary underline"
                      onPointerDown={event => event.stopPropagation()}
                      onClick={() => {
                        if (nativePreview.error) nativePreview.retry();
                        if (poster) onPosterRetry?.();
                        canvasRef.current
                          ?.querySelectorAll<HTMLMediaElement>("video,audio")
                          .forEach(media => {
                            if (media.error) media.load();
                          });
                        canvasRef.current
                          ?.querySelectorAll<HTMLImageElement>("img")
                          .forEach(image => {
                            const source = image.getAttribute("src");
                            if (source && image.complete && !image.naturalWidth)
                              image.setAttribute("src", source);
                          });
                        readinessObserver.current?.refresh();
                      }}
                    >
                      {ui("Retry")}
                    </button>
                  )}
                </div>
              </div>
            )}
          {!active.length && (
            <p className="absolute inset-0 flex items-center justify-center p-8 text-center text-sm text-white/50">
              {project.clips.length
                ? ui("No media at this time")
                : ui("Add footage from your Library or upload it below")}
            </p>
          )}
          {/* Scope caption units here so media can lay out before the canvas is measured. */}
          {captions.length > 0 && (
            <div
              className="pointer-events-none absolute inset-0 z-20 [&_button]:pointer-events-auto"
              style={{ containerType: "inline-size" }}
            >
              <CaptionLayer
                segments={captions}
                presetId={project.captionStyle}
                appearance={project.captionAppearance}
                frameRate={project.frameRate}
                time={time}
              />
            </div>
          )}
          {selection && !playing && !peek.active && onTransform && canTransform && (
            <>
              {(selected?.graphic || selectedItems.length > 1) && (
                <svg
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-30 h-full w-full"
                  viewBox={`0 0 1000 ${selectionHeight}`}
                >
                  <rect
                    {...selection}
                    fill="none"
                    stroke="#d4d4d8"
                    strokeWidth={1}
                    strokeDasharray="4 3"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              )}
              {[
                [0, 0],
                [1, 0],
                [0, 1],
                [1, 1],
              ].map(([x, y]) => (
                <button
                  key={`${x}-${y}`}
                  type="button"
                  aria-label={ui("Resize selected item")}
                  className="absolute z-30 h-3 w-3 bg-transparent"
                  style={{
                    left: `clamp(6px, ${(selection.x + x * selection.width) / 10}%, calc(100% - 6px))`,
                    top: `clamp(6px, ${((selection.y + y * selection.height) / selectionHeight) * 100}%, calc(100% - 6px))`,
                    transform: "translate(-50%, -50%)",
                    borderTop: y === 0 ? "2px solid white" : undefined,
                    borderBottom: y === 1 ? "2px solid white" : undefined,
                    borderLeft: x === 0 ? "2px solid white" : undefined,
                    borderRight: x === 1 ? "2px solid white" : undefined,
                    filter: "drop-shadow(0 1px 1px black)",
                    cursor: x === y ? "nwse-resize" : "nesw-resize",
                  }}
                  onPointerDown={event => begin(event, true)}
                  onKeyDown={event => {
                    if (
                      ["ArrowUp", "ArrowDown"].includes(event.key) &&
                      selected
                    ) {
                      event.preventDefault();
                      event.stopPropagation();
                      void onTransform(selected.id, {
                        scale: event.key === "ArrowUp" ? 1.05 : 1 / 1.05,
                      }).catch(() =>
                        setDragError(ui("Could not save the position."))
                      );
                    }
                  }}
                />
              ))}
            </>
          )}
          {guides.length > 0 && (
            <svg
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 z-30 h-full w-full"
              viewBox={`0 0 1000 ${selectionHeight}`}
            >
              {guides.map((g, i) => (
                <line
                  key={i}
                  x1={g.axis === "x" ? g.at : 0}
                  x2={g.axis === "x" ? g.at : 1000}
                  y1={g.axis === "y" ? g.at : 0}
                  y2={g.axis === "y" ? g.at : selectionHeight}
                  stroke="#a78bfa"
                  strokeDasharray="4 3"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
          )}
          {dragError && (
            <p
              role="alert"
              className="absolute bottom-2 z-40 rounded bg-black/80 p-2 text-xs text-white"
            >
              {dragError}
            </p>
          )}
        </div>
      </ContextMenuTrigger>
      {onSelectClip && (
        <ContextMenuContent>
          <ContextMenuItem
            disabled={!selected}
            onSelect={() => selected && onInspectClip?.(selected.id)}
          >
            {ui("Edit selected item")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem
            disabled={!selected || selected.locked}
            onSelect={() => perform("rotate")}
          >
            {ui("Rotate 90°")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!selected || selected.locked || !!selected.graphic}
            onSelect={() => perform("flip")}
          >
            {ui("Flip horizontal")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!selected || selected.locked || !!selected.graphic}
            onSelect={() => perform("fit")}
          >
            {ui("Fit")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!selected || selected.locked || !!selected.graphic}
            onSelect={() => perform("fill")}
          >
            {ui("Fill")}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!selected || selected.locked}
            onSelect={() => perform("reset")}
          >
            {ui("Reset transform")}
          </ContextMenuItem>
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
}
