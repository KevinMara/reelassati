import {
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { Eraser, Hand, Redo2, Undo2, Brush } from "lucide-react";
import { useUiText } from "@/lib/i18n/ui";
import type { StillImageInference } from "@/lib/still-image-rendering";
import {
  paintCutoutSegment,
  refinedCutoutPixels,
  type BrushPoint,
  type CutoutStroke,
} from "@/lib/person-cutout-brush";

interface Props {
  source: StillImageInference;
  initial: readonly CutoutStroke[];
  threshold: number;
  softness: number;
  onApply(strokes: readonly CutoutStroke[]): void;
  onCancel(): void;
}

type Tool = CutoutStroke["mode"] | "pan";
type Drag =
  | { id: number; stroke: CutoutStroke }
  | { id: number; left: number; top: number };

const button =
  "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border px-2 text-xs font-medium hover:bg-surface disabled:opacity-40 aria-pressed:border-primary aria-pressed:bg-primary/15";

export function PersonCutoutRefiner({
  source,
  initial,
  threshold,
  softness,
  onApply,
  onCancel,
}: Props) {
  const ui = useUiText();
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const ghost = useRef<HTMLCanvasElement>(null);
  const painted = useRef<ImageData | null>(null);
  const drag = useRef<Drag | null>(null);
  const [tool, setTool] = useState<Tool>("erase");
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [cursor, setCursor] = useState<BrushPoint | null>(null);
  const { width, height } = source;
  const [size, setSize] = useState(
    Math.max(4, Math.round(Math.min(width, height) * 0.06))
  );
  const [strokes, setStrokes] = useState(initial);
  const [end, setEnd] = useState(initial.length);
  const center = useRef<BrushPoint | null>(null);
  const scale = fit * zoom;
  const tools = [
    { mode: "erase", label: ui("Erase"), Icon: Eraser },
    { mode: "restore", label: ui("Restore"), Icon: Brush },
    { mode: "pan", label: ui("Pan"), Icon: Hand },
  ] as const;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    const view = viewport.current!;
    modal.showModal();
    const resize = () =>
      setFit(Math.min(view.clientWidth / width, view.clientHeight / height));
    const observer = new ResizeObserver(resize);
    observer.observe(view);
    resize();
    const original = new ImageData(
      new Uint8ClampedArray(source.rgba),
      width,
      height
    );
    ghost.current!.getContext("2d")!.putImageData(original, 0, 0);
    return () => {
      observer.disconnect();
      modal.close();
    };
  }, [source, width, height]);

  useLayoutEffect(() => {
    const view = viewport.current!;
    if (center.current) {
      view.scrollLeft = center.current.x * width * scale - view.clientWidth / 2;
      view.scrollTop =
        center.current.y * height * scale - view.clientHeight / 2;
      center.current = null;
    }
  }, [width, height, scale]);

  const redraw = useCallback(
    (history: readonly CutoutStroke[]) => {
      const pixels = refinedCutoutPixels(source, threshold, softness, history);
      painted.current = new ImageData(
        new Uint8ClampedArray(pixels),
        width,
        height
      );
      canvas.current!.getContext("2d")!.putImageData(painted.current, 0, 0);
    },
    [source, threshold, softness, width, height]
  );

  useLayoutEffect(() => {
    redraw(initial);
  }, [initial, redraw]);

  function undoTo(next: number) {
    if (drag.current || next < 0 || next > strokes.length) return;
    setEnd(next);
    redraw(strokes.slice(0, next));
  }

  function locate(event: PointerEvent<HTMLCanvasElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(
        0,
        Math.min(width, ((event.clientX - box.left) * width) / box.width)
      ),
      y: Math.max(
        0,
        Math.min(height, ((event.clientY - box.top) * height) / box.height)
      ),
    };
  }

  function paint(stroke: CutoutStroke, point: BrushPoint) {
    const image = painted.current!;
    const last = stroke.points.at(-1);
    if (last && last.x === point.x && last.y === point.y) return;
    const rect = paintCutoutSegment(
      source,
      image.data,
      stroke,
      last ?? point,
      point
    );
    stroke.points.push(point);
    canvas
      .current!.getContext("2d")!
      .putImageData(image, 0, 0, rect.x, rect.y, rect.width, rect.height);
  }

  function commit(stroke: CutoutStroke) {
    setStrokes([...strokes.slice(0, end), stroke]);
    setEnd(end + 1);
  }

  function finish(event: PointerEvent<HTMLCanvasElement>, cancel: boolean) {
    const current = drag.current;
    if (current?.id !== event.pointerId) return;
    drag.current = null;
    setCursor(null);
    if ("stroke" in current) {
      if (cancel) redraw(strokes.slice(0, end));
      else {
        paint(current.stroke, locate(event));
        commit(current.stroke);
      }
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label={ui("Refine edges")}
      className="fixed inset-0 m-auto h-[92dvh] max-h-[92dvh] w-[min(94vw,60rem)] max-w-[94vw] rounded-xl border border-border bg-background text-foreground shadow-xl backdrop:bg-black/70"
      onCancel={event => {
        event.preventDefault();
        onCancel();
      }}
      onKeyDown={event => {
        event.stopPropagation();
        if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "z"
        ) {
          event.preventDefault();
          undoTo(end + (event.shiftKey ? 1 : -1));
        }
      }}
    >
      <div className="flex h-full flex-col gap-3 p-3 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">{ui("Refine edges")}</h2>
          <div className="flex gap-1">
            <button
              type="button"
              className={button}
              aria-label={ui("Undo")}
              title={ui("Undo")}
              onClick={() => undoTo(end - 1)}
              disabled={!end}
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              className={button}
              aria-label={ui("Redo")}
              title={ui("Redo")}
              onClick={() => undoTo(end + 1)}
              disabled={end === strokes.length}
            >
              <Redo2 size={16} />
            </button>
            <button
              type="button"
              className={button}
              disabled={!end}
              onClick={() => undoTo(0)}
            >
              {ui("Reset")}
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {tools.map(({ mode, label, Icon }) => (
            <button
              key={mode}
              type="button"
              className={button}
              aria-pressed={tool === mode}
              onClick={() => setTool(mode)}
            >
              <Icon size={15} />
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <label>
            {ui("Brush size")} · {size} {"px"}
            <input
              className="block w-full"
              type="range"
              min={2}
              max={Math.max(32, Math.round(Math.min(width, height) / 3))}
              value={size}
              onChange={event => setSize(Number(event.target.value))}
            />
          </label>
          <label>
            {ui("Zoom")} · {zoom}×
            <input
              className="block w-full"
              type="range"
              min={1}
              max={8}
              step={0.5}
              value={zoom}
              onChange={event => {
                const view = viewport.current!;
                center.current = {
                  x:
                    (view.scrollLeft + view.clientWidth / 2) /
                    Math.max(view.clientWidth, width * scale),
                  y:
                    (view.scrollTop + view.clientHeight / 2) /
                    Math.max(view.clientHeight, height * scale),
                };
                setZoom(Number(event.target.value));
              }}
            />
          </label>
        </div>
        <div
          ref={viewport}
          dir="ltr"
          className="flex min-h-24 flex-1 overflow-auto overscroll-contain rounded-lg bg-black/50"
        >
          <div
            className="relative m-auto shrink-0"
            style={{
              width: width * scale,
              height: height * scale,
              backgroundImage:
                "conic-gradient(#888 25%, #bbb 0 50%, #888 0 75%, #bbb 0)",
              backgroundSize: "20px 20px",
            }}
          >
            <canvas
              ref={ghost}
              aria-hidden="true"
              width={width}
              height={height}
              className="pointer-events-none absolute inset-0 h-full w-full"
              style={{ opacity: tool === "restore" ? 0.28 : 0 }}
            />
            <canvas
              ref={canvas}
              width={width}
              height={height}
              aria-label={ui("Refine edges")}
              tabIndex={0}
              className="relative block h-full w-full touch-none select-none"
              style={{ cursor: tool === "pan" ? "grab" : "crosshair" }}
              onPointerDown={event => {
                if (drag.current || event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                if (tool === "pan") {
                  drag.current = {
                    id: event.pointerId,
                    left: viewport.current!.scrollLeft + event.clientX,
                    top: viewport.current!.scrollTop + event.clientY,
                  };
                  return;
                }
                const stroke: CutoutStroke = {
                  mode: tool,
                  radius: size / 2,
                  points: [],
                };
                drag.current = { id: event.pointerId, stroke };
                const point = locate(event);
                setCursor(point);
                paint(stroke, point);
              }}
              onPointerMove={event => {
                const current = drag.current;
                if (current && current.id !== event.pointerId) return;
                if (current && "left" in current) {
                  viewport.current!.scrollLeft = current.left - event.clientX;
                  viewport.current!.scrollTop = current.top - event.clientY;
                  return;
                }
                const point = locate(event);
                setCursor(point);
                if (current) paint(current.stroke, point);
              }}
              onPointerLeave={() => setCursor(null)}
              onPointerUp={event => finish(event, false)}
              onPointerCancel={event => finish(event, true)}
              onLostPointerCapture={event => finish(event, true)}
              onKeyDown={event => {
                if (tool === "pan" || drag.current) return;
                const point = cursor ?? { x: width / 2, y: height / 2 };
                if (event.key === " ") {
                  event.preventDefault();
                  const stroke: CutoutStroke = {
                    mode: tool,
                    radius: size / 2,
                    points: [],
                  };
                  paint(stroke, point);
                  commit(stroke);
                  setCursor(point);
                } else if (event.key.startsWith("Arrow")) {
                  event.preventDefault();
                  const step = event.shiftKey ? 10 : 1;
                  setCursor({
                    x: Math.min(
                      width,
                      Math.max(
                        0,
                        point.x +
                          (event.key === "ArrowLeft"
                            ? -step
                            : event.key === "ArrowRight"
                              ? step
                              : 0)
                      )
                    ),
                    y: Math.min(
                      height,
                      Math.max(
                        0,
                        point.y +
                          (event.key === "ArrowUp"
                            ? -step
                            : event.key === "ArrowDown"
                              ? step
                              : 0)
                      )
                    ),
                  });
                }
              }}
            />
            {cursor && tool !== "pan" && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full border border-white ring-1 ring-black"
                style={{
                  left: cursor.x * scale,
                  top: cursor.y * scale,
                  width: size * scale,
                  height: size * scale,
                }}
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="mr-auto text-xs text-foreground/70">
            {ui("Drag to paint, or use the arrow keys and Space.")}
          </span>
          <button type="button" className={button} onClick={onCancel}>
            {ui("Cancel")}
          </button>
          <button
            type="button"
            className="min-h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
            onClick={() => onApply(strokes.slice(0, end))}
          >
            {ui("Apply")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
