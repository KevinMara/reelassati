import { useSyncExternalStore } from "react";

// One MediaQueryList for the preset grid. Editors can stay open while a
// system setting changes. Only sample playback should react, never export.
let preference: MediaQueryList | undefined;
function query() {
  return (preference ??= window.matchMedia?.(
    "(prefers-reduced-motion: reduce)"
  ));
}

function subscribe(notify: () => void) {
  const media = query();
  media?.addEventListener?.("change", notify);
  return () => media?.removeEventListener?.("change", notify);
}

export function usePreviewMotion() {
  return useSyncExternalStore(
    subscribe,
    () => !query()?.matches,
    () => false
  );
}
