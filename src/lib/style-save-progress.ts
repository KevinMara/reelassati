import { useEffect, useSyncExternalStore } from "react";
import { platformApi, type StylePreview, type UploadRequestScope } from "./platform-api";

type Watch = {
  scope: UploadRequestScope;
  styleId: string;
  jobId: string;
  until: number;
};
export type StyleSaveProgress =
  | { phase: "saving" }
  | { phase: "failed"; error: string }
  | { phase: "preview"; status: "starting" | "queued" | "rendering" | "saving"; watch?: Watch; percent?: number }
  | { phase: "saved"; status?: "ready" | "failed" | "unavailable" };

const states = new Map<string, StyleSaveProgress>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function styleSaveKey(owner: string, brand: string, projectId?: string) {
  return JSON.stringify([owner, brand, projectId ?? "reference"]);
}
export function setStyleSaveProgress(key: string, state: StyleSaveProgress) {
  states.set(key, state);
  listeners.forEach(listener => listener());
}
export function getStyleSaveProgress(key: string) {
  return states.get(key);
}

function previewState(next: StylePreview, watch: Watch, previous = 0): StyleSaveProgress {
  const match = next.status === "ready" ? next.asset?.id : next.jobId;
  if (match !== watch.jobId || (next.jobId && next.jobId !== watch.jobId) || next.status === "missing")
    return { phase: "saved", status: "unavailable" };
  if (next.status === "ready" || next.status === "failed")
    return { phase: "saved", status: next.status };
  const n = next.percent;
  const percent = typeof n === "number" && Number.isInteger(n) && n > previous && n <= 98 ? n : previous;
  return { phase: "preview", status: next.status, watch, percent: percent || undefined };
}

/** The editable archive is already acknowledged. Closing its dialog must not
 * depend on launching or finishing the separate MP4. */
export async function savedStyleArchive(
  key: string, styleId: string, onSaved?: () => void,
  preview?: { scope: UploadRequestScope; signal: AbortSignal }
) {
  const initial: StyleSaveProgress = preview
    ? { phase: "preview", status: "starting" }
    : { phase: "saved" };
  setStyleSaveProgress(key, initial);
  onSaved?.();
  if (!preview) return;
  let state: StyleSaveProgress;
  try {
    const next = await platformApi.stylePreview(styleId, preview, true);
    const jobId = next.jobId ?? next.asset?.id;
    state = jobId ? previewState(next, {
      scope: preview.scope, styleId, jobId, until: Date.now() + 325_000,
    }) : { phase: "saved", status: "unavailable" };
  } catch {
    state = { phase: "saved", status: "failed" };
  }
  if (preview.signal.aborted) state = { phase: "saved", status: "unavailable" };
  if (states.get(key) === initial) setStyleSaveProgress(key, state);
  return state;
}

/** Poll while this editor is visible. Navigating away cancels only the read.
 * Reopening the exact Style in another tab reads the same durable status. */
export function watchStylePreview(key: string, watch: Watch) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout>;
  let failures = 0;
  const poll = async () => {
    const current = states.get(key);
    if (controller.signal.aborted || current?.phase !== "preview" || current.watch !== watch) return;
    let update: StyleSaveProgress;
    try {
      const next = await platformApi.stylePreview(watch.styleId, {
        scope: watch.scope,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
      });
      update = previewState(next, watch, current.percent);
      failures = 0;
    } catch {
      update = ++failures < 3 ? current : { phase: "saved", status: "unavailable" };
    }
    if (controller.signal.aborted || states.get(key) !== current) return;
    if (update.phase === "preview") {
      if (Date.now() >= watch.until) update = { phase: "saved", status: "unavailable" };
      else timer = setTimeout(poll, 4000);
    }
    setStyleSaveProgress(key, update);
  };
  timer = setTimeout(poll, 1500);
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}

export function useStyleSaveProgress(key: string) {
  const state = useSyncExternalStore(
    subscribe,
    () => states.get(key),
    () => undefined
  );
  const watch = state?.phase === "preview" ? state.watch : undefined;
  useEffect(() => {
    if (watch) return watchStylePreview(key, watch);
  }, [key, watch]);
  useEffect(() => {
    if (state?.phase !== "saved" || state.status !== "ready") return;
    const timer = setTimeout(() => {
      if (states.get(key) === state) setStyleSaveProgress(key, { phase: "saved" });
    }, 4000);
    return () => clearTimeout(timer);
  }, [key, state]);
  return state;
}

export function styleSaveLabel(state: StyleSaveProgress | undefined, ui: (key: string) => string) {
  if (!state || (state.phase === "saved" && !state.status))
    return { text: ui("Save style"), title: ui("Save style") };
  if (state.phase === "failed")
    return { text: ui("Save failed"), title: `${ui("Save failed")} · ${state.error}`, failed: true };
  if (state.phase === "saving") return { text: ui("Saving…"), title: ui("Saving…") };
  const saved = ui("Style saved");
  if (state.phase === "saved") {
    if (state.status === "ready") return { text: "MP4 100%", title: `${saved} · MP4 · ${ui("Ready")}` };
    const detail = state.status === "failed" ? ui("Save failed") : `${ui("Status")} · ${ui("Unavailable")}`;
    return { text: `MP4 · ${detail}`, title: `${saved} · MP4 · ${detail}`, failed: true };
  }
  if (state.status === "starting") return { text: saved, title: saved };
  const action = state.status === "queued" ? ui("Queued")
    : state.status === "saving" ? ui("Saving…") : ui("Exporting…");
  const percent = state.percent ? ` ${state.percent}%` : "";
  return { text: `MP4${percent || " · " + action}`, title: `${saved} · MP4 · ${action}${percent}` };
}
