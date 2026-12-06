import { visualTransitions } from "./clip-visual";
import {
  isNativeTransitionKind,
  type NativeTransitionKind,
} from "./native-transitions";
import {
  nativeTransitionDefinitions,
  nativeTransitionIds,
} from "./native-transition-program";
import type { ShotTransitionKind } from "./shot-transition";
export const shotTransitions = [
  ...visualTransitions.filter(t => t.value !== "none"),
  ...nativeTransitionIds.map(id => ({
    value: `native-${id}` as NativeTransitionKind,
    label: nativeTransitionDefinitions[id].name,
  })),
];
export type TransitionPreset = {
  id: string;
  name: string;
  kind: Exclude<ShotTransitionKind, "none">;
  duration: number;
  description?: string;
};
export const TRANSITION_PRESETS: TransitionPreset[] = [
  ...visualTransitions
    .filter(t => t.value !== "none")
    .flatMap(t =>
      [0.2, 0.45, 0.8].map(duration => ({
        id: `${t.value}-${duration}`,
        name: t.label,
        kind: t.value as TransitionPreset["kind"],
        duration,
      }))
    ),
  ...nativeTransitionIds.map(id => {
    const definition = nativeTransitionDefinitions[id];
    const duration = "defaultDuration" in definition ? definition.defaultDuration : 0.45;
    return {
      id: `native-${id}-${String(duration).replace(".", "_")}`,
      name: definition.name,
      kind: `native-${id}` as NativeTransitionKind,
      duration,
      description: definition.description,
    };
  }),
];
export function normalizeTransitionPresets(value: unknown): TransitionPreset[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  return value.slice(0, 500).flatMap(v => {
    if (
      !v ||
      typeof v !== "object" ||
      typeof v.id !== "string" ||
      !/^[a-z0-9_-]{1,100}$/i.test(v.id) ||
      ids.has(v.id) ||
      typeof v.name !== "string" ||
      !v.name.trim() ||
      v.name.length > 60 ||
      !(
        isNativeTransitionKind(v.kind) ||
        visualTransitions.some(t => t.value === v.kind && t.value !== "none")
      ) ||
      !Number.isFinite(v.duration) ||
      v.duration < 0.05 ||
      v.duration > 5
    )
      return [];
    ids.add(v.id);
    return [
      { id: v.id, name: v.name.trim(), kind: v.kind, duration: v.duration },
    ];
  });
}
