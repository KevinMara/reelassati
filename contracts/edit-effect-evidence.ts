import type {
  Asset,
  EditOperation,
  EditProject,
  TimelineClip,
} from "./workspace";
import {
  editorAudioCatalog,
  catalogSoundPeakSeconds,
  hasMeasuredSoundPeak,
} from "./editor-audio-catalog";
import { fullSoundSpan } from "./picture-beats";
import { normalizeVisual, visualFrame } from "./clip-visual";
import { graphicFrameBoundary } from "./motion-graphics";
import {
  protectedSourceBounds,
  visibleGraphicAt,
} from "./automatic-graphic-protection";
import { sourcePointToCanvas } from "./source-canvas-point";
import { EditPlanValidationError } from "./edit-plan-validation";
import { effectiveTimelineClips } from "./timeline-mixer";
import { isPrimaryFootage } from "./timeline-layers";

// A progressive camera move is different from a single static crop. Only an
// affirmative operation label is an instruction; source observations are prose.
function labelledScaleDirection(op: EditOperation) {
  if (
    op.type !== "style" ||
    /\b(?:preserve|retain|existing|original|avoid|without|no|static|fixed)\b[^.;]{0,40}\b(?:push|pull|zoom)/i.test(
      op.label
    )
  )
    return 0;
  if (
    /\b(?:push[- ]in|(?:slow|gradual|animated|progressive) zoom[- ]in)\b/i.test(
      op.label
    )
  )
    return 1;
  if (
    /\b(?:pull[- ](?:out|back)|(?:slow|gradual|animated|progressive) zoom[- ]out)\b/i.test(
      op.label
    )
  )
    return -1;
  return 0;
}

function scaleDirection(op: EditOperation) {
  const move = op.type === "style" ? op.parameters?.scaleMove : undefined;
  return move ? Math.sign(move.to - move.from) : labelledScaleDirection(op);
}

function scaleEndpoints(op: EditOperation): [number, number] | undefined {
  if (op.parameters?.scaleMove)
    return [op.parameters.scaleMove.from, op.parameters.scaleMove.to];
  const match =
    /\b(\d+(?:\.\d+)?)\s*(?:→|->|to)\s*(\d+(?:\.\d+)?)\s*(?:x\s*)?(?:push[- ]in|pull[- ](?:out|back)|zoom[- ](?:in|out))\b/i.exec(
      op.reason
    );
  if (!match) return;
  const from = Number(match[1]),
    to = Number(match[2]);
  if (
    from >= 0.1 &&
    from <= 4 &&
    to >= 0.1 &&
    to <= 4 &&
    Math.sign(to - from) === scaleDirection(op)
  )
    return [from, to];
}

/** Before signing a new plan, compile an unambiguous, explicitly quantified
 * move. Preserve the target's pose and leave existing authored paths alone. */
export function compileDeclaredScaleMotion(
  op: EditOperation,
  clips: TimelineClip[],
  direction = ""
): EditOperation {
  if (!scaleDirection(op)) return op;
  if (
    /\b(?:no (?:zoom|camera motion|camera movement)|(?:do not|don't|never) zoom|keep (?:the |original )?framing (?:fixed|unchanged)|(?:color|grade|fades?) only|senza zoom|non zoomare|inquadratura fissa|solo dissolvenze)\b/i.test(
      direction
    )
  )
    throw new EditPlanValidationError(
      "reference_conflict",
      "The proposed camera move conflicts with the requested fixed framing.",
      undefined,
      "style"
    );
  if (op.targetClipIds.length !== 1) return op;
  const endpoints = scaleEndpoints(op),
    target = clips.find(clip => clip.id === op.targetClipIds[0]);
  const patch = op.parameters?.visual;
  if (
    !endpoints ||
    !target ||
    target.hidden ||
    target.locked ||
    !isPrimaryFootage(target) ||
    target.visual?.keyframes?.length ||
    patch?.keyframes?.length
  )
    return op;
  const pose = normalizeVisual({ ...target.visual, ...patch });
  if (
    Math.abs(pose.scale - endpoints[0]) > 0.00001 ||
    pose.entrance.kind === "zoom" ||
    pose.exit.kind === "zoom"
  )
    return op;
  const keys = endpoints.map((scale, at) => ({
    at,
    scale,
    x: pose.x,
    y: pose.y,
    rotation: pose.rotation,
    opacity: pose.opacity,
    easing: "linear" as const,
  }));
  return {
    ...op,
    parameters: { ...op.parameters, visual: { ...patch, keyframes: keys } },
  };
}

export function assertDeclaredScaleMotion(op: EditOperation, index: number) {
  const requested = op.parameters?.scaleMove;
  if (
    op.type === "style" &&
    requested &&
    (![requested.from, requested.to].every(
      n => Number.isFinite(n) && n >= 0.1 && n <= 4
    ) ||
      requested.from === requested.to)
  )
    throw new EditPlanValidationError(
      "missing_control",
      "The camera move needs two distinct supported scale values.",
      index,
      op.type
    );
  const direction = scaleDirection(op);
  if (!direction) return;
  const labelled = labelledScaleDirection(op);
  if (requested && labelled && labelled !== direction)
    throw new EditPlanValidationError("missing_control", "The camera move direction and scale values disagree.", index, op.type);
  const visual = normalizeVisual(op.parameters?.visual);
  const keys = visual.keyframes;
  const endpoints = scaleEndpoints(op);
  const advances = keys.some(
    (key, i) =>
      i > 0 &&
      key.at > keys[i - 1].at &&
      keys[i - 1].easing !== "hold" &&
      direction * (key.scale - keys[i - 1].scale) > 0.00001
  );
  if (
    endpoints
      ? advances &&
        Math.abs(keys[0].scale - endpoints[0]) < 0.0001 &&
        Math.abs(keys[keys.length - 1].scale - endpoints[1]) < 0.0001
      : advances ||
        (direction > 0 ? visual.entrance : visual.exit).kind === "zoom"
  )
    return;
  throw new EditPlanValidationError(
    "missing_control",
    "The proposed camera move needs changing scale keyframes in its stated direction and range.",
    index,
    op.type
  );
}

function legacyStationCue(op: EditOperation) {
  // Legacy plans described an authored station sequence in prose. The words
  // "station", "marker" or "check" alone also describe ordinary source events.
  return (
    /\b(?:rail entrance|(?:first|second|third) marker|station \d+)\b/i.test(
      op.label
    ) && /\b(?:rail|ellipse|marker)\b[^.;]{0,100}\bstation\b/i.test(op.reason)
  );
}

export function isGraphicLinkedSound(op: EditOperation) {
  return (
    op.type === "sound" &&
    Boolean(op.parameters?.syncGraphicLabel || legacyStationCue(op))
  );
}

const stations = [
  /\b(?:first station|station (?:one|1))\b/i,
  /\b(?:second station|station (?:two|2))\b/i,
  /\b(?:third station|station (?:three|3))\b/i,
];

function legacyStation(op: EditOperation) {
  if (/\b(?:second marker|station 2)\b/i.test(op.label)) return stations[1];
  if (/\b(?:third marker|station 3)\b/i.test(op.label)) return stations[2];
  return stations[0];
}

function visibleStationArrival(
  clips: TimelineClip[],
  at: number,
  station: RegExp,
  canvas: { width: number; height: number }
) {
  const landmarks = clips.flatMap(c => {
    if (c.graphic?.kind !== "ellipse" || !station.test(c.label)) return [];
    const pose = visibleGraphicAt(c, at, canvas);
    return pose ? [pose] : [];
  });
  if (!landmarks.length) return false;
  return clips.some(c => {
    const g = c.graphic;
    if (g?.kind !== "ellipse" || station.test(c.label) || !g.motion?.length)
      return false;
    const pose = visibleGraphicAt(c, at, canvas);
    if (
      !pose ||
      !landmarks.some(p => Math.hypot(pose.x - p.x, pose.y - p.y) <= 5)
    )
      return false;
    const clock = c.inPoint + (at - c.start) * (c.speed ?? 1);
    const span = Math.max(1 / 30, (c.graphicDuration ?? c.outPoint) - 1 / 30);
    // The marker must reach this stop or become visible here at the cue.
    // A stationary ellipse elsewhere or a rail bearing the right label is insufficient.
    return g.motion.some(
      (key, i, keys) =>
        i > 0 &&
        Math.abs(clock - key.at * span) <= 0.1 * (c.speed ?? 1) &&
        Math.hypot(key.x - pose.x, key.y - pose.y) <= 2 &&
        (keys[i - 1].x !== key.x ||
          keys[i - 1].y !== key.y ||
          ((keys[i - 1].opacity ?? 1) <= 0.001 && (key.opacity ?? 1) > 0.001))
    );
  });
}

function recordedGraphicEvent(
  clip: TimelineClip,
  at: number,
  event: RegExp | MarkerBeat,
  draft: EditProject,
  assets: Asset[],
  canvas: { width: number; height: number }
) {
  const info = draft.sourceReviews?.find(r => r.assetId === clip.assetId);
  const asset = assets.find(a => a.id === clip.assetId);
  if (!info || !asset?.width || !asset.height) return false;
  const size = { width: asset.width, height: asset.height };
  const frame = visualFrame(clip, at);
  if (frame.visual.mask !== "none") return false;
  const whole = { x: 0, y: 0, width: 1, height: 1 };
  if (!protectedSourceBounds(clip, at, whole, size, canvas)) return false;
  const clock = clip.inPoint + (at - clip.start) * (clip.speed ?? 1);
  const active = (r: { start: number; end: number }) =>
    r.start <= clock && clock < r.end;
  const observed = (text: string) =>
    text.split(/[.;!?]/u).some(sentence => {
      if (!(event instanceof RegExp)) {
        const marker = markerDescription(sentence);
        return marker?.kind === event.kind && marker.action === event.action;
      }
      return event.test(sentence) &&
        /\b(?:marker|rail|ellipse)\b/i.test(sentence) &&
        /\b(?:reach(?:es|ed)?|arriv(?:es?|ed|al)|settle[sd]?|enter(?:s|ed)?|align(?:s|ed)?)\b/i.test(sentence) &&
        !/\b(?:no|not|never|without|unseen|absent)\b/i.test(sentence);
    });
  // Untagged source observations can locate an event only when its whole
  // frame survives the edit. Tagged observations can use their retained region.
  const ratio = (clip.fit === "cover" ? Math.max : Math.min)(
    canvas.width / size.width,
    canvas.height / size.height
  );
  const fullyShown = (r: typeof whole) => {
    const crop = frame.visual.crop;
    return [r.x, r.x + r.width].every(x =>
      [r.y, r.y + r.height].every(y => {
        const preX =
          50 + (((x - 0.5) * size.width * ratio) / canvas.width) * 100;
        const preY =
          50 + (((y - 0.5) * size.height * ratio) / canvas.height) * 100;
        const p = sourcePointToCanvas(clip, at, { x, y }, size, canvas);
        return (
          preX >= crop.left - 1e-6 &&
          preX <= 100 - crop.right + 1e-6 &&
          preY >= crop.top - 1e-6 &&
          preY <= 100 - crop.bottom + 1e-6 &&
          p.x >= frame.reveal.left - 1e-6 &&
          p.x <= 100 - frame.reveal.right + 1e-6 &&
          p.y >= frame.reveal.top - 1e-6 &&
          p.y <= 100 - frame.reveal.bottom + 1e-6
        );
      })
    );
  };
  if (
    info.observations?.some(
      row => active(row) && (event instanceof RegExp || (row.confidence ?? 0) >= 0.7) && observed(row.visualEvidence)
    ) &&
    fullyShown(whole)
  )
    return true;
  // Screen text can name a station. It cannot establish movement by itself.
  if (!(event instanceof RegExp)) return false;
  return (
    info.visualProtection?.observedText.some(row => {
      if (!active(row) || !observed(row.text)) return false;
      const region = row.regionId
        ? info.visualProtection?.regions.find(
            r => r.id === row.regionId && active(r)
          )
        : undefined;
      return row.regionId
        ? Boolean(region && fullyShown(region.rect))
        : fullyShown(whole);
    }) ?? false
  );
}

/** A fresh animated graphic can start transparent. Only its first 30 Hz
 * entrance tick can support a sound at that boundary, never a later reveal. */
function visibleNamedEntrance(
  clip: TimelineClip,
  cue: TimelineClip,
  at: number,
  draft: EditProject,
  canvas: { width: number; height: number }
) {
  const tick = clip.start + 1 / 30;
  if (clip.inPoint !== 0 || clip.graphic?.native || at > tick) return false;
  // ASS now switches between output frames. Match the renderer's half-open
  // frame bounds, including any earlier sound or retained source edge.
  const fps = draft.frameRate ?? 30;
  const first = graphicFrameBoundary(tick, fps);
  const end = Math.min(
    draft.duration,
    clip.start + clip.duration,
    clip.start + Math.min(clip.outPoint, clip.graphicDuration ?? clip.outPoint) / (clip.speed ?? 1),
    cue.start + cue.duration,
    cue.start + (cue.outPoint - cue.inPoint) / (cue.speed ?? 1)
  );
  if (!(first < graphicFrameBoundary(end, fps))) return false;
  const frame = first / fps;
  // Probe just inside the state to avoid rounding e.g. (3.2 + 1/30) - 3.2
  // back down to the transparent frame. Never sample beyond a retained edge.
  const painted = (time: number) => {
    const pose = visibleGraphicAt(clip, time + Math.min(1e-6, (end - time) / 2), canvas);
    return pose && Math.round((1 - pose.opacity) * 255) < 255;
  };
  return painted(tick) && painted(frame);
}

export interface AutonomousSoundOmission {
  operationId: string;
  label: string;
  reason: string;
  duplicate?: true;
  missingGraphic?: true;
  missingGraphicAction?: true;
  graphicDependency?: { label: string; at: number; alignment: "start" | "peak" };
}

type MarkerAction = "entrance" | "travel" | "arrival";
type MarkerBeat = {
  kind: "line" | "ellipse";
  action: MarkerAction;
  peak: number;
  companion?: string;
};

const designMarker =
  /\b(?:saved (?:design|style)|motion graphic|graphic overlay|stile salvato|grafica animata)\b/iu;

function markerDescription(reason: string): Pick<MarkerBeat, "kind" | "action"> | undefined {
  const text = reason.normalize("NFKC").toLowerCase();
  if (
    /\b(?:no|not|never|avoid|without|original|source|recorded|recording|footage|independent|missing|absent|unseen|unrelated|[a-z]+n['’]t|non|senza|originale|ripresa|registrazione)\b/u.test(
      text
    )
  )
    return;
  const match =
    /\b(rail|progress bar|dot|marker|indicator|ellipse|barra|pallino|indicatore)(?:['’]s| si)? (appearance|appears|enters|compare|entra|moves|advances|travels|avanza|sposta|arrives|settles|reaches (?:its |the )?(?:final )?(?:stop|station|end)|arriva|raggiunge (?:la |il )?(?:fine|traguardo|tappa))\b/u.exec(
      text
    );
  if (!match) return;
  return {
    kind: /^(?:rail|progress bar|barra)$/u.test(match[1])
      ? "line"
      : "ellipse",
    action: /^(?:appearance|appears|enters|compare|entra)$/u.test(match[2])
      ? "entrance"
      : /^(?:moves|advances|travels|avanza|sposta)$/u.test(match[2])
        ? "travel"
        : "arrival",
  };
}

// Older Style proposals can describe a sequence of sounds attached to an
// indicator without providing syncGraphicLabel. A single word like "marker"
// can also be part of the filmed subject. Require a repeated short effect,
// positive action claims and an explicit connection to the graphic design.
function markerBeats(operations: EditOperation[]) {
  const groups = new Map<string, { op: EditOperation; beat: MarkerBeat }[]>();
  for (const op of operations) {
    const p = op.parameters;
    if (
      op.type !== "sound" ||
      op.status !== "proposed" ||
      op.targetClipIds.length !== 1 ||
      !p?.assetId?.startsWith("catalog:") ||
      p.styleSource ||
      p.sourceIn ||
      p.speed ||
      p.syncGraphicSourceTime != null ||
      p.answerCue ||
      p.replacementCue ||
      isGraphicLinkedSound(op)
    )
      continue;
    const action = markerDescription(op.reason);
    if (!action) continue;
    const sound = editorAudioCatalog.find(s => "catalog:" + s.id === p.assetId);
    if (
      !sound ||
      sound.type !== "sfx" ||
      !hasMeasuredSoundPeak(sound) ||
      sound.duration > 0.35 ||
      !fullSoundSpan(op.end - op.start, sound.duration)
    )
      continue;
    const beat: MarkerBeat = {
      ...action,
      peak: catalogSoundPeakSeconds(sound),
    };
    const key = JSON.stringify([op.targetClipIds[0], p.assetId]);
    const group = groups.get(key) ?? [];
    group.push({ op, beat });
    groups.set(key, group);
  }
  const beats = new Map<string, MarkerBeat>();
  for (const group of groups.values()) {
    if (!group.some(({ op }) => designMarker.test(op.reason))) continue;
    // Duplicate operations at the same instant are not a sequence.
    if (
      !group.some(
        ({ op }) => op.end <= group[0].op.start || op.start >= group[0].op.end
      )
    )
      continue;
    // A withdrawn rail need not silence the whole entrance. A unique
    // animated indicator from that same design may enter on its own.
    const moving = operations.filter(op =>
      op.type === "graphic" && op.status === "proposed" &&
      op.targetClipIds.length === 1 && op.targetClipIds[0] === group[0].op.targetClipIds[0] &&
      op.parameters?.graphicMode !== "update" && op.parameters?.graphic?.motion?.length &&
      (op.parameters.styleSource || designMarker.test(op.reason)) &&
      group.some(({ beat }) => beat.action !== "entrance" && beat.kind === op.parameters?.graphic?.kind)
    );
    for (const { op, beat } of group) {
      if (beat.action === "entrance" && moving.length === 1) beat.companion = moving[0].id;
      beats.set(op.id, beat);
    }
  }
  return beats;
}

function visibleMarkerAction(
  clip: TimelineClip,
  cue: TimelineClip,
  beat: MarkerBeat,
  fps: number,
  canvas: { width: number; height: number }
) {
  const g = clip.graphic;
  if (!g || g.native || (g.kind !== beat.kind && clip.id !== beat.companion)) return false;
  const at = cue.start + beat.peak;
  // Match the existing station tolerance, bounded by the actual sound.
  const from = Math.max(cue.start, at - 0.1);
  const until = Math.min(cue.start + cue.duration, at + 0.1);
  const first = graphicFrameBoundary(from, fps);
  const end = graphicFrameBoundary(until, fps);
  const visible = (frame: number) =>
    visibleGraphicAt(clip, frame / fps + 1e-7, canvas);
  if (beat.action === "entrance") {
    if (
      clip.start < from - 1 / fps ||
      clip.start >= until ||
      clip.inPoint !== 0
    )
      return false;
    for (let frame = first; frame < end; frame++)
      if (visible(frame)) return true;
    return false;
  }
  if (!g.motion?.length) return false;
  if (beat.action === "travel") {
    let previous: ReturnType<typeof visibleGraphicAt>;
    for (let frame = first; frame < end; frame++) {
      const pose = visible(frame);
      if (
        previous &&
        pose &&
        Math.hypot(
          (pose.x - previous.x) * canvas.width,
          (pose.y - previous.y) * canvas.height
        ) >= 100
      )
        return true;
      if (!previous || !pose) previous = pose;
    }
    return false;
  }
  const span = Math.max(
    1 / 30,
    (clip.graphicDuration ?? clip.outPoint) - 1 / 30
  );
  return g.motion.some((key, i, points) => {
    const prior = points[i - 1],
      next = points[i + 1];
    if (
      !prior ||
      (prior.x === key.x && prior.y === key.y) ||
      (next && (next.x !== key.x || next.y !== key.y))
    )
      return false;
    const landing =
      clip.start + (key.at * span - clip.inPoint) / (clip.speed ?? 1);
    const frame = graphicFrameBoundary(landing, fps);
    if (frame < first || frame >= end) return false;
    const pose = visible(frame);
    return pose && Math.hypot(pose.x - key.x, pose.y - key.y) <= 2;
  });
}

export function ungroundedGraphicSounds(
  draft: EditProject,
  operations: EditOperation[],
  assets: Asset[],
  checkMarkerBeats = false
) {
  const markers = checkMarkerBeats ? markerBeats(operations) : undefined;
  const cues = operations.filter(op => isGraphicLinkedSound(op) || markers?.has(op.id));
  if (!cues.length) return [];
  const visible = effectiveTimelineClips(draft).filter(c => !c.hidden);
  const key = (s: string) => s.trim().normalize("NFKC").toLowerCase();
  const canvas = {
    width: 1000,
    height:
      draft.aspectRatio === "16:9"
        ? 562.5
        : draft.aspectRatio === "1:1"
          ? 1000
          : 16000 / 9,
  };
  return cues.flatMap<AutonomousSoundOmission>(op => {
    const cue = draft.clips.find(c => c.id === op.id && c.track === "audio");
    if (!cue) return [];
    const beat = markers?.get(op.id);
    if (beat) {
      if (visible.some(c => visibleMarkerAction(c, cue, beat, draft.frameRate ?? 30, canvas)))
        return [];
      const at = cue.start + beat.peak;
      const pictures = visible.filter(c =>
        c.assetId && c.track !== "audio" && !c.graphic && c.track !== "captions" &&
        c.start <= at && c.start + c.duration > at
      );
      if (pictures.length === 1 && op.targetClipIds.includes(pictures[0].id) &&
          isPrimaryFootage(pictures[0]) &&
          recordedGraphicEvent(pictures[0], at, beat, draft, assets, canvas)) return [];
      return [{
        operationId: op.id,
        label: op.label,
        reason: "The planned graphic action is missing at this sound cue.",
        missingGraphic: true as const,
        missingGraphicAction: true as const,
      }];
    }
    const named = op.parameters?.syncGraphicLabel;
    const sourceTime = named ? op.parameters?.syncGraphicSourceTime : undefined;
    const at = sourceTime === undefined ? cue.start :
      Math.round((cue.start + (sourceTime - cue.inPoint) / (cue.speed ?? 1)) * 1e6) / 1e6,
      station = legacyStation(op);
    const active = visible.filter(
      c => c.start <= at && c.start + c.duration > at
    );
    const graphics = active.filter(c => c.graphic);
    const pictures = active.filter(
      c =>
        c.assetId && c.track !== "audio" && !c.graphic && c.track !== "captions"
    );
    const hasEvent = at >= cue.start && at < cue.start + cue.duration && (named
      ? graphics.some(
          c =>
            (key(c.label) === key(named) ||
              key(c.graphic!.text) === key(named)) &&
            (visibleGraphicAt(c, at, canvas) ||
              visibleNamedEntrance(c, cue, at, draft, canvas))
        )
      : visibleStationArrival(graphics, at, station, canvas) ||
        (pictures.length === 1 &&
          isPrimaryFootage(pictures[0]) &&
          recordedGraphicEvent(
            pictures[0],
            at,
            station,
            draft,
            assets,
            canvas
          )));
    return hasEvent
      ? []
      : [
          {
            operationId: op.id,
            label: op.label,
            reason:
              "The graphic this sound follows is missing at the cue time.",
            missingGraphic: true as const,
            ...(named && Number.isFinite(at) ? { graphicDependency: { label: named, at,
              alignment: sourceTime === undefined ? "start" as const : "peak" as const } } : {}),
          },
        ];
  });
}
