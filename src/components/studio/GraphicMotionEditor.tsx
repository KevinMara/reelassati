import { useUiText } from "@/lib/i18n/ui";
import { CompactSelect } from "@/components/ui/compact-select";
import {
  insertedGraphicKey,
  type GraphicPreviewClock,
} from "@/lib/graphic-preview";
import {
  graphicEasingProgress,
  type GraphicEasing,
  normalizeGraphic,
  type MotionGraphic,
  type GraphicKeyframe,
  MOTION_CHOREOGRAPHIES,
  choreographGraphic,
} from "@contracts/motion-graphics";

export function GraphicMotionEditor({
  graphic,
  clock,
  position,
  onPosition,
  onSourceChange,
  onChange,
}: {
  graphic: MotionGraphic;
  clock: GraphicPreviewClock;
  position: number;
  onPosition: (value: number) => void;
  onSourceChange?: (enabled: boolean) => void;
  onChange: (graphic: MotionGraphic) => void;
}) {
  const ui = useUiText();
  const points = graphic.motion ?? [];
  const at = clock.sourcePosition(position);
  const selected = points.find(p => Math.abs(p.at - at) < 0.00001);
  const next = selected && points.find(point => point.at > selected.at);
  const curve = Array.from({ length: 33 }, (_, index) => {
    const progress = index / 32;
    return `${index ? "L" : "M"}${progress * 72},${28 - graphicEasingProgress(progress, selected?.easing) * 24}`;
  }).join(" ");
  function save(points: GraphicKeyframe[]) {
    onChange(normalizeGraphic({ ...graphic, motion: points })!);
  }
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-medium">{ui("Motion path")}</legend>
      <div className="grid grid-cols-2 gap-2">
        {MOTION_CHOREOGRAPHIES.map(p => (
          <button
            key={p.id}
            type="button"
            onClick={() => {
              onChange(choreographGraphic(graphic, p.id));
              onPosition(clock.localPosition(0.18));
            }}
            className="rounded-lg border border-border px-2 py-2 text-left text-xs hover:border-primary/60"
          >
            {ui(p.name)}
          </button>
        ))}
      </div>
      {onSourceChange && (
        <label className="flex items-center gap-2 text-xs">
          <input
            type="checkbox"
            checked={!clock.clipped}
            onChange={event => onSourceChange(event.target.checked)}
          />
          {ui("Source time")}
        </label>
      )}
      <label className="block text-xs">
        {ui("Preview ·")} {(position * clock.span).toFixed(2)}s
        <input
          aria-label={ui("Graphic preview time")}
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={position}
          onChange={e => onPosition(Number(e.target.value))}
          className="block w-full accent-primary"
        />
      </label>
      <p className="text-xs text-foreground/70">
        {ui(
          "Choose a time, add a keyframe, then set its position, scale and rotation. The graphic moves between your keyframes."
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {points
          .filter(point => clock.includes(point.at))
          .map(point => (
            <button
              key={point.at}
              type="button"
              aria-pressed={selected === point}
              onClick={() => onPosition(clock.localPosition(point.at))}
              className={`rounded border px-2 py-1 text-xs ${selected === point ? "border-primary bg-primary/10" : "border-border"}`}
            >
              {clock.localTime(point.at).toFixed(2)}s
            </button>
          ))}
      </div>
      <button
        type="button"
        disabled={Boolean(selected) || points.length >= 120}
        className="rounded border border-primary/30 px-2 py-1 text-xs text-primary disabled:opacity-40"
        onClick={() => {
          const point = insertedGraphicKey(graphic, clock, position);
          // Preserve the initial pose when the first keyframe is inserted later in the clip.
          save(
            !points.length && point.at > 0
              ? [
                  {
                    at: 0,
                    x: graphic.x,
                    y: graphic.y,
                    scale: 1,
                    rotation: graphic.rotation ?? 0,
                  },
                  point,
                ]
              : [...points, point]
          );
        }}
      >
        {ui("Add keyframe here")}
      </button>
      {selected && (
        <>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["x", ui("Horizontal %"), 0, 100],
                ["y", ui("Vertical %"), 0, 100],
                ["scale", ui("Scale"), 0.1, 4],
                ["rotation", ui("Rotation °"), -720, 720],
                ["opacity", ui("Opacity"), 0, 1],
              ] as const
            ).map(([key, label, min, max]) => (
              <label key={key} className="text-xs">
                {label}
                <input
                  aria-label={ui("Keyframe {{label}}", { label })}
                  type="number"
                  min={min}
                  max={max}
                  step="any"
                  value={selected[key] ?? 1}
                  className="mt-1 w-full rounded border border-border bg-background p-2"
                  onChange={e =>
                    save(
                      points.map(p =>
                        p === selected
                          ? { ...p, [key]: Number(e.target.value) }
                          : p
                      )
                    )
                  }
                />
              </label>
            ))}
          </div>
          {next && (
            <div className="space-y-2 rounded-lg bg-foreground/[0.03] p-2.5">
              <div className="block text-xs">
                {ui("Motion to next keyframe")}
                <CompactSelect
                  aria-label={ui("Keyframe easing")}
                  value={selected.easing ?? "linear"}
                  onValueChange={value =>
                    save(
                      points.map(point =>
                        point === selected
                          ? { ...point, easing: value as GraphicEasing }
                          : point
                      )
                    )
                  }
                  options={[
                    { value: "linear", label: ui("Steady speed") },
                    { value: "ease-in", label: ui("Start slowly") },
                    { value: "ease-out", label: ui("Land softly") },
                    {
                      value: "ease-in-out",
                      label: ui("Smooth start and finish"),
                    },
                    { value: "hold", label: ui("Hold, then jump") },
                  ]}
                />
              </div>
              <div className="flex items-center gap-3 text-[11px] text-foreground/60">
                <svg
                  viewBox="0 0 76 32"
                  className="h-8 w-[76px] shrink-0 text-primary"
                  aria-hidden="true"
                >
                  <path
                    d="M0 28 H72 M0 28 V4"
                    fill="none"
                    stroke="currentColor"
                    opacity="0.2"
                  />
                  <path
                    d={curve}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                </svg>
                <span>
                  {ui("Applies until")}{" "}
                  {Math.min(clock.span, clock.localTime(next.at)).toFixed(2)}
                  {ui("s. Scrub the preview to see the motion.")}
                </span>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => save(points.filter(p => p !== selected))}
            className="text-xs text-destructive"
          >
            {ui("Remove selected keyframe")}
          </button>
        </>
      )}
      {points.length > 0 && (
        <button
          type="button"
          onClick={() => save([])}
          className="ml-3 text-xs text-foreground/70"
        >
          {ui("Clear motion path")}
        </button>
      )}
    </fieldset>
  );
}
