import { titleSwatches } from "./saved-title-brand";
import type { BrandKit, EditProject, TimelineClip } from "./workspace";
import { gradeAudioSplits, normalizeGradeAudioSplits } from "./grade-audio-splits";
import type { EditStyleScope } from "./edit-style-scope";
import { nativeGraphicTemplate } from "./native-graphics";
import { exportFrameRates, type ExportFrameRate } from "./export-settings";
import { effectiveTimelineClips } from "./timeline-mixer";
import { EditPlanValidationError } from "./edit-plan-validation";

/** Immutable native edit archive. Asset IDs refer to the owner's Library, never URLs. */
export type EditTemplateBlueprint = Pick<
  EditProject,
  | "aspectRatio"
  | "frameRate"
  | "duration"
  | "clips"
  | "transcript"
  | "captionStyle"
  | "captionAppearance"
  | "trackSettings"
  | "storyBeats"
  | "gradeAudioSplits"
> & { version: 1 };

export function projectFromEditBlueprint(
  blueprint: EditTemplateBlueprint,
  id: string,
  title: string
): EditProject {
  return {
    ...blueprint,
    id,
    title,
    template: "blank",
    status: "editing",
    platform: "instagram",
    playhead: 0,
    createdAt: "",
    updatedAt: "",
    proposedChanges: [],
    qualitySignals: [],
    revisions: [],
  };
}
const fields = [
  "aspectRatio",
  "frameRate",
  "duration",
  "clips",
  "transcript",
  "captionStyle",
  "captionAppearance",
  "trackSettings",
  "storyBeats",
] as const;
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};

export function captureEditBlueprint(
  project: EditProject
): EditTemplateBlueprint {
  const blueprint = normalizeEditBlueprint({
    version: 1,
    ...Object.fromEntries(fields.map(k => [k, project[k]])),
    gradeAudioSplits: gradeAudioSplits(project),
  });
  if (!blueprint) throw new Error("This edit cannot be saved as a template.");
  return blueprint;
}
export function normalizeEditBlueprint(
  value: unknown
): EditTemplateBlueprint | undefined {
  const row = object(value);
  if (
    row.version !== 1 ||
    !["9:16", "1:1", "16:9"].includes(String(row.aspectRatio)) ||
    (row.frameRate !== undefined &&
      !exportFrameRates.includes(row.frameRate as ExportFrameRate)) ||
    (row.captionStyle !== undefined && typeof row.captionStyle !== "string") ||
    typeof row.duration !== "number" ||
    !Number.isFinite(row.duration) ||
    row.duration <= 0 ||
    !Array.isArray(row.clips) ||
    row.clips.length > 5000 ||
    !Array.isArray(row.transcript)
  )
    return;
  if (
    !row.clips.every(c => {
      const clip = object(c);
      return (
        typeof clip.id === "string" &&
        ["video", "audio", "overlay", "captions"].includes(
          String(clip.track)
        ) &&
        [clip.start, clip.duration, clip.inPoint, clip.outPoint].every(
          n => typeof n === "number" && Number.isFinite(n) && n >= 0
        )
      );
    })
  )
    return;
  try {
    let nodes = 0;
    const safe = (v: unknown, depth = 0): boolean => {
      if (++nodes > 150000 || depth > 24) return false;
      if (
        v === null ||
        v === undefined ||
        typeof v === "boolean" ||
        typeof v === "string"
      )
        return true;
      if (typeof v === "number") return Number.isFinite(v);
      if (Array.isArray(v)) return v.every(item => safe(item, depth + 1));
      if (typeof v !== "object") return false;
      return Object.entries(v).every(
        ([k, item]) =>
          !["__proto__", "constructor", "prototype"].includes(k) &&
          safe(item, depth + 1)
      );
    };
    const splits = normalizeGradeAudioSplits(row.gradeAudioSplits, row.clips);
    const picked = {
      version: 1,
      ...Object.fromEntries(
        fields.filter(k => row[k] !== undefined).map(k => [k, row[k]])
      ),
      ...(splits.length ? { gradeAudioSplits: splits } : {}),
    };
    if (!safe(picked)) return;
    const json = JSON.stringify(picked);
    if (json.length > 2_000_000) return;
    return JSON.parse(json) as EditTemplateBlueprint;
  } catch {
    return;
  }
}
const lookKeys = [
  "fit",
  "fadeIn",
  "fadeOut",
  "exposure",
  "temperature",
  "tint",
  "highlights",
  "shadows",
  "whites",
  "blacks",
  "brightness",
  "contrast",
  "saturation",
] as const;
const contentKeys = ["text", "secondaryText", "from", "to", "prefix", "suffix"];
function graphicDesign(clip: TimelineClip) {
  const design = Object.fromEntries(
    Object.entries(clip.graphic ?? {}).filter(
      ([key]) => !contentKeys.includes(key)
    )
  );
  const settings = clip.graphic?.native;
  if (settings) {
    const controls = nativeGraphicTemplate(settings.id)?.controls ?? [];
    const values = Object.fromEntries(Object.entries(settings.values).filter(([key]) =>
      controls.some(c => c.key === key && c.type !== "text" && !c.displayedValue)
    ));
    design.native = { id: settings.id, enter: settings.enter, exit: settings.exit, values };
  }
  return design;
}
/** Legacy clip fades also attenuate the recording. Keep the same linear
 * transition on the picture alone, without replacing an authored effect. */
export function pictureFadeTransitions(
  visual: Partial<NonNullable<TimelineClip["visual"]>> | undefined,
  fadeIn: unknown,
  fadeOut: unknown
) {
  const effects = { ...visual };
  for (const [edge, seconds] of [["entrance", fadeIn], ["exit", fadeOut]] as const) {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) continue;
    if (effects[edge] && effects[edge].kind !== "none") continue;
    effects[edge] = { kind: "dissolve", duration: seconds };
  }
  return Object.keys(effects).length ? effects : visual;
}

/** A saved design reuses transition treatment, never its old media clock. */
function visualDesign(clip: TimelineClip, scope?: EditStyleScope) {
  const pictureOnly = scope?.transitions && scope.preserveAudio && !clip.graphic;
  if (!clip.visual) return pictureOnly
    ? pictureFadeTransitions(undefined, clip.fadeIn, clip.fadeOut)
    : undefined;
  const design: Partial<NonNullable<TimelineClip["visual"]>> = structuredClone(clip.visual);
  if (scope) {
    if (!scope.framing) {
      for (const key of Object.keys(design) as (keyof typeof design)[])
        if (key !== "keyframes" && key !== "entrance" && key !== "exit") delete design[key];
    }
    if (!scope.motion) delete design.keyframes;
    if (!scope.transitions) {
      delete design.entrance;
      delete design.exit;
    }
    if (!Object.keys(design).length) return;
  }
  for (const effect of [design.entrance, design.exit]) {
    if (!effect) continue;
    delete effect.at;
    delete effect.sourceDuration;
  }
  return pictureOnly ? pictureFadeTransitions(design, clip.fadeIn, clip.fadeOut) : design;
}
/** Keep the original layer numbers even when a graphic is absent from the
 * rendered example. Hidden video can still carry audio, so this check applies
 * only to graphic layers. The editable archive remains complete. */
export function savedDesignLayers(blueprint: Omit<EditTemplateBlueprint, "version">, scope?: EditStyleScope) {
  const settings = blueprint.trackSettings;
  const clips = Array.isArray(settings) && settings.some(row => row?.soloPicture)
    ? effectiveTimelineClips({
        ...projectFromEditBlueprint({ ...blueprint, version: 1 }, "", ""),
        trackSettings: settings.filter(Boolean),
      })
    : blueprint.clips;
  return clips.map(clip => {
    if (clip.graphic && (clip.hidden || clip.start >= blueprint.duration || clip.duration <= 0)) return;
    if (!scope) return clip;
    if (clip.graphic) return scope.graphics ? clip : undefined;
    if (clip.track === "captions") return;
    if (clip.track === "audio") return scope.sound ? clip : undefined;
    return scope.framing || scope.motion || scope.transitions || scope.color || scope.sound || scope.pacing
      ? clip : undefined;
  });
}

function selectedLook(clip: TimelineClip, scope?: EditStyleScope) {
  const grade = scope?.editedGrade && !clip.graphic && clip.track === "video" ? scope.editedGrade : undefined;
  const values = Object.fromEntries(lookKeys
    .filter(k => clip[k] !== undefined && (!scope ||
      (k === "fit" ? scope.framing : k === "fadeIn" || k === "fadeOut" ? scope.transitions && (!scope.preserveAudio || !!clip.graphic) : scope.color && !grade)))
    .map(k => [k, clip[k]]));
  if (grade) Object.assign(values, grade);
  if (scope?.preserveExposure) delete values.exposure;
  return values;
}

/** Only design data enters the model. Source dialogue, facts, names and asset identifiers stay in the archive. */
export function blueprintDesign(blueprint: EditTemplateBlueprint, scope?: EditStyleScope) {
  return {
    aspectRatio: !scope || scope.framing ? blueprint.aspectRatio : undefined,
    frameRate: !scope || scope.pacing ? blueprint.frameRate : undefined,
    duration: !scope || scope.pacing ? blueprint.duration : undefined,
    // A transfer uses the edited profile's one caption treatment. The private
    // archive may still contain an older version or an unused default preset.
    captionStyle: scope ? undefined : blueprint.captionStyle,
    captionAppearance: scope ? undefined : blueprint.captionAppearance,
    trackSettings: !scope || scope.sound ? blueprint.trackSettings : undefined,
    layers: savedDesignLayers(blueprint, scope).flatMap((clip, i) => !clip ? [] : [{
      templateClipId: `layer-${i}`,
      track: clip.track,
      lane: clip.lane,
      start: !scope || scope.pacing || clip.graphic ? clip.start : undefined,
      duration: !scope || scope.pacing || clip.graphic ? clip.duration : undefined,
      speed: !scope || scope.pacing ? clip.speed : undefined,
      visual: visualDesign(clip, scope),
      graphicDuration: clip.graphic ? clip.graphicDuration : undefined,
      ...(clip.graphic ? { graphic: graphicDesign(clip) } : {}),
      ...(clip.graphic?.native ? { nativeTextFields: nativeGraphicTemplate(clip.graphic.native.id)?.controls
        .filter(c => c.type === "text" && !c.linkedCopy)
        .map(c => ({ key: c.key, slot: c.textSlot ?? 0, label: c.displayLabel ?? c.label })) } : {}),
      audioMix: !scope || scope.sound ? clip.audioMix : undefined,
      volume: !scope || scope.sound ? clip.volume : undefined,
      ...selectedLook(clip, scope),
    }]),
  };
}
/** Resolve the model's layer reference before normal operation validation. No source words/assets are copied. */
export function resolveBlueprintOperations(
  changes: unknown,
  blueprint?: EditTemplateBlueprint,
  operationOffset = 0,
  scope?: EditStyleScope,
  titlePalette?: Pick<BrandKit, "primaryColor" | "accentColor">
): unknown {
  if (!blueprint || !Array.isArray(changes)) return changes;
  const layers = savedDesignLayers(blueprint, scope);
  return changes.map((value, index) => {
    const op = object(value),
      params = object(op.parameters);
    const match = /^layer-(\d+)$/.exec(String(params.templateClipId));
    const clip = match ? layers[Number(match[1])] : undefined;
    if (!clip && match && blueprint.clips[Number(match[1])])
      throw new EditPlanValidationError(
        "reference_unavailable",
        "The selected layer is hidden or outside the saved style selection.",
        operationOffset + index
      );
    if (!clip) return value;
    if (op.type === "graphic" && clip.graphic) {
      const content = object(params.graphic);
      const design = graphicDesign(clip);
      if (titlePalette && params.graphicMode === "create")
        Object.assign(design, titleSwatches(clip, content, titlePalette));
      if (clip.graphic.native) {
        const template = nativeGraphicTemplate(clip.graphic.native.id);
        const supplied = object(content.native);
        const values = Object.fromEntries(Object.entries(object(supplied.values)).filter(([key]) =>
          template?.controls.some(c => c.key === key && (c.type === "text" || c.displayedValue))
        ));
        const settings = object(design.native);
        design.native = {
          ...settings,
          values: { ...object(settings.values), ...values },
          ...(template?.portrait && supplied.photoAssetId ? { photoAssetId: supplied.photoAssetId } : {}),
        };
      }
      return {
        ...op,
        parameters: {
          ...params,
          graphic: {
            ...design,
            ...Object.fromEntries(
              contentKeys
                .filter(k => content[k] !== undefined)
                .map(k => [k, content[k]])
            ),
          },
        },
      };
    }
    if (op.type === "style" && !clip.graphic) {
      const framing = !scope || scope.framing ? object(params.visual) : {};
      const visual = visualDesign(clip, scope);
      const controls = { ...params };
      if (scope) {
        // A layer link cannot bring a second preset or disabled categories with it.
        delete controls.presetId;
        if (scope.preserveExposure) delete controls.exposure;
        if (!scope.motion) delete controls.scaleMove;
        if (!scope.framing) delete controls.fit;
        if (!scope.transitions) {
          delete controls.fadeIn;
          delete controls.fadeOut;
        }
        if (!scope.color) {
          delete controls.colorLut;
          for (const key of lookKeys)
            if (key !== "fadeIn" && key !== "fadeOut" && key !== "fit") delete controls[key];
        }
        if (!scope.framing || !scope.transitions || !scope.motion) delete controls.visual;
      }
      return {
        ...op,
        parameters: {
          ...controls,
          ...selectedLook(clip, scope),
          ...(visual
            ? {
                visual: {
                  ...visual,
                  ...Object.fromEntries(
                    ["x", "y", "scale", "crop"]
                      .filter(k => framing[k] !== undefined)
                      .map(k => [k, framing[k]])
                  ),
                },
              }
            : {}),
        },
      };
    }
    return value;
  });
}
