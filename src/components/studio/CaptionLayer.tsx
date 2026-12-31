import { sideCaptionLayout } from "@contracts/caption-side";
import { getCaptionPreset } from "@contracts/editor-presets";
import { captionRuns, captionMotion } from "@contracts/caption-runs";
import { captionMotionFrame } from "@contracts/caption-motion";
import type { TranscriptSegment } from "@contracts/workspace";
import { captionFrameTime, captionOnFrameGrid, captionTextCss } from "@/lib/caption-rendering";
import { useEffect, useMemo, useState } from "react";
import { captionTypeface } from "@/lib/caption-font";
import { captionReplySlots } from "@contracts/caption-replies";
import { loadEditorFont } from "@/lib/editor-fonts";
import { useUiText } from "@/lib/i18n/ui";
import { missingEditorFontCharacters } from "@contracts/editor-fonts";

export function CaptionLayer({
  segments,
  presetId,
  time: previewTime,
  appearance,
  frameRate = 30,
  sample = false,
}: {
  segments: readonly TranscriptSegment[];
  presetId?: string;
  time: number;
  frameRate?: number;
  appearance?: import("@contracts/editor-presets").CaptionAppearance;
  /** Center the style specimen independently of its position in the video. */
  sample?: boolean;
}) {
  const resolved = useMemo(() => captionTypeface(segments, presetId, appearance),
    [segments, presetId, appearance]);
  const p = useMemo(() => getCaptionPreset(presetId, resolved), [presetId, resolved]);
  const replies = useMemo(() => captionReplySlots(segments, p), [segments, p]);
  const ui = useUiText();
  const fontId = p.fontId ?? "";
  const [loaded, setLoaded] = useState("");
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void loadEditorFont(fontId)
      .then(() => {
        if (current) {
          setFailed("");
          setLoaded(fontId);
        }
      })
      .catch(() => {
        if (current) setFailed(fontId);
      });
    return () => {
      current = false;
    };
  }, [fontId, attempt]);
  const verticalAnchor = sample
    ? "center"
    : p.animation === "motion" &&
        p.motion?.verticalAnchor &&
        p.motion.verticalAnchor !== "auto"
      ? p.motion.verticalAnchor
      : p.position;
  const time = captionFrameTime(previewTime, frameRate);
  const active = segments.filter(
    s => captionFrameTime(s.start, frameRate) <= time &&
      captionFrameTime(s.end, frameRate) > time && s.text.trim()
  ).map(s => captionOnFrameGrid(s, frameRate));
  if (!active.length) return null;
  const reserved = !sample && replies.get(active[0].id);
  if (
    active.some(
      s =>
        missingEditorFontCharacters(
          fontId,
          p.uppercase ? s.text.toUpperCase() : s.text
        ).length
    )
  )
    return (
      <div
        role="alert"
        className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs"
      >
        {ui(
          "This font does not support all caption characters. Choose another font."
        )}
      </div>
    );
  if (fontId && loaded !== fontId)
    return (
      <div
        className="absolute inset-0 flex items-center justify-center text-xs"
        role="status"
      >
        {failed === fontId ? (
          <button
            type="button"
            className="rounded-lg border border-border px-3 py-2"
            onClick={() => {
              setFailed("");
              setAttempt(n => n + 1);
            }}
          >
            {ui("Retry font")}
          </button>
        ) : (
          ui("Loading font…")
        )}
      </div>
    );
  if (!sample && active.length === 1) {
    const layout = sideCaptionLayout(active[0], p, segments);
    if (layout)
      return (
        <span dir="auto" className="pointer-events-none absolute z-20"
          style={{
            ...captionTextCss(p),
            [layout.side]: `${layout.inset}%`,
            top: `${layout.center}%`,
            transform: "translateY(-50%)",
            textAlign: layout.side,
          }}
        >{layout.text}</span>
      );
  }
  return (
    <div
      className="pointer-events-none absolute inset-x-[8%] z-20 flex flex-col items-center text-center"
      style={{
        ...(verticalAnchor === "center"
          ? { top: "50%", transform: "translateY(-50%)" }
          : { [verticalAnchor]: `${p.margin}%` }),
        ...(reserved && { minHeight: `${reserved.height}cqw` }),
        ...(p.animation === "motion"
          ? {
              alignItems:
                p.motion?.anchor === "left"
                  ? "flex-start"
                  : p.motion?.anchor === "right"
                    ? "flex-end"
                    : "center",
              textAlign: p.motion?.anchor ?? "center",
            }
          : {}),
      }}
    >
      {active.map(segment => {
        const frame = captionMotionFrame(segment, p, time, frameRate);
        if (frame)
          return (
            <div
              key={segment.id}
              style={{
                position: "relative",
                width: "100%",
                height: `${frame.height}cqw`,
              }}
            >
              {frame.units.map((unit, i) => (
                <span
                  key={i}
                  dir={unit.direction}
                  style={{
                    ...captionTextCss(p),
                    position: "absolute",
                    left: `calc(${frame.anchor === "left" ? 0 : frame.anchor === "right" ? 100 : 50}% + ${unit.x}cqw)`,
                    top: `${unit.y}cqw`,
                    color: unit.color,
                    transform: `translateY(-50%) scale(${unit.scale})`,
                    transformOrigin: "left center",
                    opacity: unit.opacity,
                    filter: unit.blur ? `blur(${unit.blur}cqw)` : undefined,
                    textShadow: unit.glow
                      ? `0 0 ${unit.glow}cqw ${p.activeColor}`
                      : undefined,
                  }}
                >
                  {unit.text}
                </span>
              ))}
            </div>
          );
        const runs = captionRuns(segment, p, time);
        if (!runs.length) return null;
        const motion = captionMotion(segment, p, time, frameRate);
        return (
          <span
            key={segment.id}
            dir="auto"
            style={{
              ...captionTextCss(p),
              transform: `translateY(${motion.y}cqw) scale(${motion.scale})`,
              opacity: motion.opacity,
              transformOrigin:
                p.position === "top" ? "center top" : "center bottom",
            }}
          >
            {runs.map((run, i) => (
              <span
                key={i}
                style={{
                  ...(run.active ? { color: p.activeColor } : {}),
                  ...(run.hidden ? { visibility: "hidden" } : {}),
                }}
              >
                {run.text}
              </span>
            ))}
          </span>
        );
      })}
    </div>
  );
}
