import { useEffect, useRef, useState } from "react";
import { NativeGraphicLayer } from "./NativeGraphicLayer";
import { editorFontCssFamily } from "@contracts/editor-fonts";
import { loadEditorFont } from "@/lib/editor-fonts";
import { useUiText } from "@/lib/i18n/ui";
import { graphicShapes, graphicCardLayout } from "@contracts/graphic-layout";
import { graphicFrame, normalizeGraphic } from "@contracts/motion-graphics";
import type { TimelineClip } from "@contracts/workspace";
import {
  isSpatialGraphic,
  spatialGraphicFrame,
  spatialSvgPath,
} from "@contracts/spatial-graphics";
export function MotionGraphicLayer({
  clip,
  time,
  preparing,
}: {
  clip: TimelineClip;
  time: number;
  preparing?: boolean;
}) {
  const ui = useUiText();
  const g = normalizeGraphic(clip.graphic);
  const fontId = g?.fontId;
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!fontId) return;
    let active = true;
    void loadEditorFont(fontId).then(
      () => {
        if (active) {
          setLoaded(fontId);
          setFailed(undefined);
        }
      },
      () => {
        if (active) setFailed(fontId);
      }
    );
    return () => {
      active = false;
    };
  }, [fontId, attempt]);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [ratio, setRatio] = useState(1);
  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    const measure = () => {
      const box = node.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) setRatio(box.height / box.width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [clip.graphic?.kind]);
  if (!g) return null;
  if (g.native) return <NativeGraphicLayer clip={clip} time={time} preparing={preparing} />;
  const elapsed = clip.inPoint + (time - clip.start) * (clip.speed ?? 1);
  const graphicDuration =
    clip.graphicDuration ?? clip.outPoint ?? clip.duration;
  if (isSpatialGraphic(g)) {
    const spatial = spatialGraphicFrame(g, elapsed, graphicDuration);
    return (
      <div
        className="pointer-events-none absolute z-10 aspect-square w-full"
        style={{
          left: `${spatial.x}%`,
          top: `${spatial.y}%`,
          transform: "translate(-50%,-50%)",
          opacity: spatial.opacity,
        }}
      >
        <svg
          viewBox="-3 -3 6 6"
          className="h-full w-full overflow-visible"
          aria-label={`3D ${g.kind.slice(8)}`}
        >
          {spatial.faces.map((face, index) => (
            <path
              key={index}
              d={spatialSvgPath(face.contours)}
              fill={face.color}
              fillRule="nonzero"
            />
          ))}
        </svg>
      </div>
    );
  }
  const f = graphicFrame(g, elapsed, graphicDuration);
  const shapes = graphicShapes(g, elapsed, graphicDuration, ratio);
  const layout = graphicCardLayout(
    f.text,
    g.size,
    g.padding,
    g.secondaryText,
    fontId
  );
  const { lines } = layout;
  const family = fontId
    ? editorFontCssFamily(fontId)
    : "Editor Sans, DejaVu Sans, sans-serif";
  const waiting = !!fontId && loaded !== fontId;
  const primary = ![
    "rectangle",
    "ellipse",
    "star",
    "line",
    "arrow",
    "highlight",
  ].includes(g.kind);
  return (
    <div ref={canvasRef} className="pointer-events-none absolute inset-0 z-10">
      {waiting && failed === fontId && (
        <button
          type="button"
          className="pointer-events-auto absolute inset-0 m-auto h-fit w-fit rounded-lg border border-border bg-background px-3 py-2 text-xs"
          onClick={() => {
            setFailed(undefined);
            setAttempt(n => n + 1);
          }}
        >
          {ui("Retry font")}
        </button>
      )}
      <svg
        visibility={waiting ? "hidden" : undefined}
        viewBox={`0 0 1000 ${1000 * ratio}`}
        className="h-full w-full overflow-visible"
        aria-label={g.text || g.kind}
      >
        <g
          opacity={f.opacity}
          transform={`translate(${f.x * 10} ${f.y * 10 * ratio}) rotate(${f.rotation}) scale(${f.scale})`}
        >
          {shapes.map((shape, index) => (
            <polygon
              key={index}
              points={shape.points
                .map(([x, y]) => `${x * 10},${y * 10}`)
                .join(" ")}
              fill={shape.color}
            />
          ))}
          {g.kind === "arrow" && (
            <path
              fill={g.color}
              d="M-125 -12 H37.5 V-60 L125 0 L37.5 60 V12 H-125 Z"
            />
          )}
          {primary && (
            <text
              fill={g.color}
              fontFamily={family}
              fontWeight={fontId ? 400 : 700}
              fontSize={g.size * 10}
              textAnchor="middle"
              dominantBaseline={fontId ? "alphabetic" : "central"}
            >
              {lines.map((line, index) => (
                <tspan
                  key={index}
                  x={0}
                  y={
                    ((index - (lines.length - 1) / 2) * layout.lineHeight +
                      layout.baseline) *
                    10
                  }
                >
                  {line}
                </tspan>
              ))}
            </text>
          )}
          {g.secondaryText && (
            <text
              fill={g.accent ?? g.color}
              fontFamily={family}
              fontWeight={400}
              fontSize={g.size * 6}
              textAnchor="middle"
              dominantBaseline={fontId ? "alphabetic" : "central"}
            >
              {layout.secondaryLines.map((line, i) => (
                <tspan
                  key={i}
                  x={0}
                  y={
                    (layout.secondaryY +
                      i * layout.secondaryLineHeight +
                      layout.baseline * 0.6) *
                    10
                  }
                >
                  {line}
                </tspan>
              ))}
            </text>
          )}
        </g>
      </svg>
    </div>
  );
}
