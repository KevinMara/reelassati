import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from "react";
import type { Asset, EditProject } from "@contracts/workspace";
import {
  nativeTransitionRecipes,
  type NativeTransitionRecipe,
} from "@contracts/native-transitions";
import { materializeNativeTransition } from "@contracts/native-transition-materialize";

type Ready = {
  url: string;
  width: number;
  height: number;
  duration: number;
  size: number;
};

// Keep URL ownership in the effect. Render reads a stable snapshot, including
// after a seek or a retry that clears an error before a new file is ready.
function previewCache() {
  const ready = new Map<string, Ready>(), errors = new Map<string, string>();
  const listeners = new Set<() => void>();
  let snapshot = { ready: new Map(ready), errors: new Map(errors) };
  return {
    ready, errors,
    subscribe(update: () => void) {
      listeners.add(update);
      return () => { listeners.delete(update); };
    },
    getSnapshot: () => snapshot,
    publish(filesChanged: boolean) {
      snapshot = {
        ready: filesChanged ? new Map(ready) : snapshot.ready,
        errors: new Map(errors),
      };
      for (const update of listeners) update();
    },
  };
}

/** Deterministic, cancellable preview work. No model requests, saved blob URLs,
 * native applications or changes to the durable edit. */
export function useNativeTransitionPreviews(
  source: EditProject,
  sourceAssets: Asset[],
  time: number,
  prepare: boolean | "current"
) {
  const recipes = useMemo(() => {
    try {
      return { items: nativeTransitionRecipes(source), error: "" };
    } catch (error) {
      return {
        items: [] as NativeTransitionRecipe[],
        error:
          error instanceof Error ? error.message : "Invalid native transition",
      };
    }
  }, [source]);
  const work = useMemo(() => recipes.items.map(recipe => ({
    recipe,
    key: JSON.stringify([
      source.id,
      source.aspectRatio,
      source.frameRate,
      recipe,
      sourceAssets
        .filter(a =>
          [recipe.outgoing.assetId, recipe.incoming.assetId].includes(a.id)
        )
        .map(a => [a.id, a.url, a.status, a.size]),
    ]),
  })), [recipes.items, source.id, source.aspectRatio, source.frameRate, sourceAssets]);
  const signature = JSON.stringify(work.map(item => item.key));
  // Avoid queuing distant cuts when a project opens. Keep completed previews
  // valid when seeking or when the export dialog claims the renderer.
  const scheduled = prepare
    ? work.filter(({ recipe }) =>
        time >= recipe.start - (prepare === "current" ? 0 : 2) &&
        time < recipe.start + recipe.duration
      )
    : [];
  const scheduledSignature = JSON.stringify(scheduled.map(item => item.key));
  const latest = useEffectEvent(() => ({ source, sourceAssets, work, scheduled }));
  const [cache] = useState(previewCache);
  const { ready, errors } = useSyncExternalStore(
    cache.subscribe, cache.getSnapshot, cache.getSnapshot
  );
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const { source, sourceAssets, work, scheduled } = latest(),
      wanted = new Set(work.map(item => item.key));
    const previousSize = cache.ready.size;
    for (const [key, value] of cache.ready)
      if (!wanted.has(key)) {
        URL.revokeObjectURL(value.url);
        cache.ready.delete(key);
      }
    if (cache.errors.size || previousSize !== cache.ready.size) {
      cache.errors.clear();
      cache.publish(previousSize !== cache.ready.size);
    }
    const controller = new AbortController();
    void (async () => {
      for (const { recipe, key } of scheduled) {
        if (controller.signal.aborted) return;
        if (cache.ready.has(key)) continue;
        try {
          const { renderVideo } = await import("@/lib/render-video");
          controller.signal.throwIfAborted();
          const scoped = {
            ...source,
            transcript: [],
            clips: [
              { ...recipe.outgoing, shotTransition: undefined },
              recipe.incoming,
            ],
          };
          const result = await renderVideo(scoped, sourceAssets, {
            resolution: 720,
            format: "mp4",
            signal: controller.signal,
            nativePreviewOnly: recipe.key,
            onProgress: () => {},
          });
          controller.signal.throwIfAborted();
          cache.ready.set(key, {
            url: URL.createObjectURL(result.file),
            width: result.width,
            height: result.height,
            duration: result.duration,
            size: result.file.size,
          });
        } catch (error) {
          if (controller.signal.aborted) return;
          cache.errors.set(
            key,
            error instanceof Error
              ? error.message
              : "The transition preview could not load."
          );
        }
        if (!controller.signal.aborted) cache.publish(cache.ready.has(key));
      }
    })();
    return () => controller.abort();
  }, [cache, signature, scheduledSignature, revision]);
  useEffect(
    () => () => {
      if (!cache.ready.size && !cache.errors.size) return;
      for (const value of cache.ready.values())
        URL.revokeObjectURL(value.url);
      cache.ready.clear();
      cache.errors.clear();
      cache.publish(true);
    },
    [cache]
  );
  // Playback time changes must not recreate media-layer objects or restart
  // their transport. Materialize only when the edit or rendered files change.
  const { project, assets, renderIds } = useMemo(() => {
    let project = source,
      assets = sourceAssets;
    const renderIds = new Set<string>();
    for (const { recipe, key } of work) {
      const value = ready.get(key);
      if (!value) continue;
      const materialized = materializeNativeTransition(project, recipe, value);
      project = materialized.project;
      assets = [...assets, { ...materialized.asset, contentType: "video/mp4" }];
      renderIds.add(recipe.key);
    }
    return { project, assets, renderIds };
  }, [source, sourceAssets, work, ready]);
  const active = work.find(
    ({ recipe }) =>
      time >= recipe.start && time < recipe.start + recipe.duration
  );
  const error =
    recipes.error || (active && errors.get(active.key)) || "";
  const blocked = Boolean(
    recipes.error || (active && !ready.has(active.key))
  );
  return {
    project,
    assets,
    renderIds,
    blocked,
    error,
    active: Boolean(active),
    retry: () => setRevision(n => n + 1),
  };
}
