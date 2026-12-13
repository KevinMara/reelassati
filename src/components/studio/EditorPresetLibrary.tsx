import { usePreviewMotion } from "@/hooks/usePreviewMotion";
import { PersonalPresetLibrary } from "./PersonalPresetLibrary";
import { useUiText } from "@/lib/i18n/ui";
import { useEffect, useState } from "react";
import { Check, Search, Type } from "lucide-react";
import {
  CAPTION_PRESETS,
  GRAPHIC_PRESETS,
  CLIP_LOOK_PRESETS,
  FADE_PRESETS,
  type GraphicPreset,
  type ClipLookPreset,
  type CaptionAppearance,
} from "@contracts/editor-presets";
import type { TimelineClip } from "@contracts/workspace";
import { CaptionStylePreview } from "./CaptionStylePreview";
import { MotionGraphicLayer } from "./MotionGraphicLayer";
import { PresetPreview } from "./PresetPreview";

export interface EditorPresetLibraryProps {
  mode: "captions" | "graphics" | "looks";
  selectedCaptionId?: string;
  onCaptionPreset?: (presetId: string, appearance?: CaptionAppearance) => void;
  onGraphicPreset?: (preset: GraphicPreset) => void;
  onClipLook?: (preset: ClipLookPreset) => void;
  onFadePreset?: (settings: { fadeIn: number; fadeOut: number }) => void;
  disabled?: boolean;
}

/** Everything offered here has an existing editable representation and export path. */
export function EditorPresetLibrary({
  mode,
  selectedCaptionId,
  onCaptionPreset,
  onGraphicPreset,
  onClipLook,
  onFadePreset,
  disabled = false,
}: EditorPresetLibraryProps) {
  const ui = useUiText();
  const [query, setQuery] = useState("");
  const [hoveredCaption, setHoveredCaption] = useState<string>();
  const match = (p: { name: string; description: string }) =>
    `${ui(p.name)} ${ui(p.description)} ${p.name} ${p.description}`
      .toLowerCase()
      .includes(query.toLowerCase());
  const heading = ui(
    mode === "captions"
      ? "Caption styles"
      : mode === "graphics"
        ? "Motion graphics"
        : "Looks & fades"
  );
  return (
    <section className="space-y-3" aria-label={heading}>
      <PersonalPresetLibrary
        mode={mode}
        disabled={disabled}
        onApply={style => {
          if (style.type === "captions")
            onCaptionPreset?.(style.captionStyle, style.captionAppearance);
          else if (style.type === "graphic")
            onGraphicPreset?.({
              id: style.id,
              name: style.name,
              description: "",
              graphic: style.graphic,
              duration: style.graphicDuration,
            });
          else
            onClipLook?.({
              id: style.id,
              name: style.name,
              description: "",
              settings: style.settings,
            });
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{heading}</h3>
        <span className="text-[11px] text-muted-foreground">
          {ui("Free · editable")}
        </span>
      </div>
      <label className="relative block">
        <Search
          aria-hidden="true"
          size={14}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
        />
        <input
          className="h-9 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-xs"
          aria-label={ui("Search {{category}}", { category: heading })}
          placeholder={ui("Search presets…")}
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        {mode === "captions" &&
          CAPTION_PRESETS.filter(match).map(p => (
            <button
              key={p.id}
              type="button"
              disabled={disabled}
              aria-pressed={(selectedCaptionId ?? "classic") === p.id}
              onClick={() => onCaptionPreset?.(p.id)}
              title={ui(p.description)}
              className="group relative min-w-0 rounded-xl border border-border p-2 text-left transition hover:border-primary/60 aria-pressed:border-primary aria-pressed:bg-primary/5 disabled:opacity-50"
            >
              <div
                onMouseEnter={() => setHoveredCaption(p.id)}
                onMouseLeave={() => setHoveredCaption(undefined)}
                onFocus={() => setHoveredCaption(p.id)}
                onBlur={() => setHoveredCaption(undefined)}
              >
                <CaptionStylePreview
                  presetId={p.id}
                  compact
                  animate={hoveredCaption === p.id}
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-1">
                <span className="truncate text-xs font-medium">
                  {ui(p.name)}
                </span>
                {(selectedCaptionId ?? "classic") === p.id && (
                  <Check
                    aria-label={ui("Selected")}
                    size={13}
                    className="shrink-0 text-primary"
                  />
                )}
              </div>
            </button>
          ))}
        {mode === "graphics" &&
          GRAPHIC_PRESETS.filter(match).map(p => (
            <GraphicCard
              key={p.id}
              preset={p}
              disabled={disabled}
              onSelect={() => onGraphicPreset?.(p)}
            />
          ))}
        {mode === "looks" &&
          CLIP_LOOK_PRESETS.filter(match).map(p => (
            <article
              key={p.id}
              className="min-w-0 rounded-lg border border-border p-1.5 transition hover:border-primary/40"
            >
              <PresetPreview name={p.name} look={p.settings} />
              <button
                type="button"
                disabled={disabled}
                title={ui(p.description)}
                onClick={() => onClipLook?.(p)}
                className="mt-1 flex w-full items-center justify-between gap-1 rounded px-1 py-1.5 text-left text-[11px] font-medium hover:bg-primary/10 disabled:opacity-40"
              >
                <span className="truncate">{ui(p.name)}</span>
                <span aria-hidden="true" className="text-primary">
                  +
                </span>
              </button>
            </article>
          ))}
      </div>
      {mode === "looks" && (
        <div className="space-y-2">
          <h4 className="text-xs font-medium text-muted-foreground">
            {ui("Clip entrance & exit")}
          </h4>
          <div className="grid grid-cols-2 gap-2">
            {FADE_PRESETS.filter(match).map(p => (
              <article
                key={p.id}
                className="min-w-0 rounded-lg border border-border p-1.5"
              >
                <PresetPreview name={p.name} fade={p} />
                <button
                  key={p.id}
                  type="button"
                  disabled={disabled}
                  title={ui(p.description)}
                  onClick={() =>
                    onFadePreset?.({ fadeIn: p.fadeIn, fadeOut: p.fadeOut })
                  }
                  className="mt-1 w-full rounded px-1 py-1.5 text-left text-[11px] transition hover:bg-primary/10 disabled:opacity-40"
                >
                  {ui(p.name)}
                </button>
              </article>
            ))}
          </div>
        </div>
      )}
      {mode === "captions" && (
        <p className="flex gap-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <Type size={13} className="mt-0.5 shrink-0" />
          {ui(
            "Styles apply to the editable captions below. Captions already inside a source video remain part of that video."
          )}
        </p>
      )}
      {mode === "graphics" && (
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          {ui(
            "Choose a preset, then edit its text, colors, timing and motion."
          )}
        </p>
      )}
      {mode === "looks" && disabled && (
        <p className="text-[11px] text-muted-foreground">
          {ui("Select a video or image on the timeline to apply a look.")}
        </p>
      )}
    </section>
  );
}

function GraphicCard({
  preset,
  onSelect,
  disabled,
}: {
  preset: GraphicPreset;
  onSelect: () => void;
  disabled: boolean;
}) {
  const ui = useUiText();
  const [hovered, setHovered] = useState(false);
  const allowMotion = usePreviewMotion();
  const [previewTime, setPreviewTime] = useState(0.8);
  useEffect(() => {
    if (!hovered || !allowMotion) return;
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      setPreviewTime(((now - start) / 1000) % preset.duration);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [hovered, preset.duration, allowMotion]);
  const clip = {
    id: preset.id,
    start: 0,
    duration: preset.duration,
    inPoint: 0,
    outPoint: preset.duration,
    graphic: preset.graphic,
  } as TimelineClip;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      title={ui(preset.description)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className="min-w-0 rounded-xl border border-border p-2 text-left transition hover:border-primary/60 disabled:opacity-50"
    >
      <div
        className="relative aspect-[1.8] overflow-hidden rounded-md bg-[#252A32]"
        style={{ containerType: "inline-size" }}
      >
        {preset.graphic.native && !hovered ? (
          <img
            src={`/native-graphics/${preset.graphic.native.id}.png`}
            alt={ui(preset.name)}
            loading="lazy"
            className="h-full w-full object-contain"
          />
        ) : (
          <MotionGraphicLayer
            clip={clip}
            time={hovered && allowMotion ? previewTime : Math.min(0.8, preset.duration / 2)}
          />
        )}
      </div>
      <div className="mt-2 truncate text-xs font-medium">{ui(preset.name)}</div>
    </button>
  );
}
