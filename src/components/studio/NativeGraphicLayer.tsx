import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { TimelineClip } from "@contracts/workspace";
import { NativeGraphicRenderer } from "@/lib/native-graphic-renderer";
import { useUiText } from "@/lib/i18n/ui";
import {
  nativeGraphicExportActive,
  subscribeNativeGraphicActivity,
} from "@/lib/native-graphic-activity";

type CanvasSize = { width: number; height: number };

export function NativeGraphicLayer({
  clip,
  time,
  preparing = false,
}: {
  clip: TimelineClip;
  time: number;
  preparing?: boolean;
}) {
  const ui = useUiText(),
    canvas = useRef<HTMLCanvasElement>(null),
    renderer = useRef<NativeGraphicRenderer | undefined>(undefined);
  const exporting = useSyncExternalStore(
    subscribeNativeGraphicActivity,
    nativeGraphicExportActive,
    () => false
  );
  const [revision, retry] = useState(0),
    [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const [size, setSize] = useState<CanvasSize>();
  const measured = useRef<CanvasSize | undefined>(undefined);
  const latest = useRef<
      | { clip: TimelineClip; time: number; size: CanvasSize }
      | undefined
    >(undefined),
    busy = useRef<NativeGraphicRenderer | undefined>(undefined);
  useEffect(() => {
    const node = canvas.current?.parentElement;
    if (!node) return;
    const measure = () => {
      const box = node.getBoundingClientRect();
      const scale = Math.min(1, 720 / Math.max(1, box.width));
      const next = box.width < 1 || box.height < 1 ? undefined : {
        width: Math.max(2, Math.round(box.width * scale)),
        height: Math.max(2, Math.round(box.height * scale)),
      };
      if (measured.current?.width === next?.width &&
          measured.current?.height === next?.height) return;
      // Never stretch the previous view (or an assumed landscape frame) into
      // the new canvas while its first correctly sized draw is pending.
      measured.current = next;
      latest.current = undefined;
      setReady(false);
      setSize(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (exporting) return;
    const worker = new NativeGraphicRenderer();
    renderer.current = worker;
    return () => {
      worker.close();
      if (renderer.current === worker) renderer.current = undefined;
    };
  }, [revision, exporting]);
  useEffect(() => {
    if (!size || measured.current !== size) return;
    latest.current = { clip, time, size };
    const worker = renderer.current;
    if (!worker || busy.current === worker) return;
    busy.current = worker;
    void (async () => {
      try {
        while (latest.current && renderer.current === worker) {
          const request = latest.current;
          latest.current = undefined;
          try {
            const c = request.clip,
              elapsed = c.inPoint + (request.time - c.start) * (c.speed ?? 1);
            const frame = await worker.render(
              c.graphic!,
              elapsed,
              c.graphicDuration ?? c.outPoint ?? c.duration,
              request.size.width,
              request.size.height
            );
            if (renderer.current !== worker) return;
            if (measured.current !== request.size) continue;
            const node = canvas.current;
            if (!node) return;
            node.width = frame.width;
            node.height = frame.height;
            node
              .getContext("2d")!
              .putImageData(
                new ImageData(
                  new Uint8ClampedArray(frame.pixels),
                  frame.width,
                  frame.height
                ),
                0,
                0
              );
            setError("");
            setReady(true);
          } catch (e) {
            if (renderer.current === worker && measured.current === request.size && !latest.current)
              setError(e instanceof Error ? e.message : String(e));
          }
        }
      } finally {
        if (busy.current === worker) busy.current = undefined;
      }
    })();
  }, [clip, time, size, revision, exporting]);
  return (
    <div
      className="pointer-events-none absolute inset-0 z-10"
      aria-hidden={preparing || undefined}
      aria-busy={!ready && !error}
    >
      <canvas
        ref={canvas}
        className="h-full w-full"
        style={{ visibility: ready && !preparing ? "visible" : "hidden" }}
        aria-label={clip.graphic?.text || clip.label}
      />
      {!preparing && !ready && !error && (
        <span
          role="status"
          className="absolute left-2 top-2 rounded bg-black/70 px-2 py-1 text-xs text-white"
        >
          {ui("Loading animation…")}
        </span>
      )}
      {!preparing && error && (
        <div
          role="alert"
          className="pointer-events-auto absolute inset-x-2 top-2 rounded bg-background/95 p-2 text-xs"
        >
          <p>{ui(error)}</p>
          <button
            type="button"
            className="mt-1 underline"
            onClick={() => {
              setError("");
              setReady(false);
              retry(v => v + 1);
            }}
          >
            {ui("Try again")}
          </button>
        </div>
      )}
    </div>
  );
}
