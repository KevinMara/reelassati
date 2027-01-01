import type { buildEditPlanningContext } from "../contracts/edit-planning-context";
import type { plannerPresetPayload } from "./planner-preset-payload";
import type { EditProject } from "../contracts/workspace";

type Context = ReturnType<typeof buildEditPlanningContext>;
type Catalog = ReturnType<typeof plannerPresetPayload>;

const normalized = (s: string) =>
  " " +
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/gu, " ") +
  " ";

function terms(words: string) {
  return new Set(
    normalized(words)
      .trim()
      .split(" ")
      .filter(t => t.length >= 3)
  );
}

type Item = {
  name: string;
  id?: string;
  assetId?: string;
  description?: string;
  detail?: string;
  kind?: string;
  tags?: readonly string[];
};
const keyOf = (item: Item) => item.id ?? item.assetId ?? "";

/** Reduce the request, never the editable project or the compiler's full
 * allowlist. Preserve explicitly named choices, even at the end of a large
 * catalog. User media, cut clocks, risks and the current Style stay intact. */
export function planningSelection(
  catalog: Catalog,
  context: Context,
  project: EditProject,
  direction: string,
  idea: string,
  captions: boolean,
  active: {
    strikeSounds?: readonly string[];
    graphicIds?: readonly string[];
  } = {}
) {
  const locked = JSON.stringify([
    project.captionStyle,
    project.editStyleTemplate,
    project.clips.map(c => [c.graphic, c.assetId, c.colorLut?.id]),
  ]);
  const explicit = normalized(direction);
  const preferred = terms(direction);
  const clues = terms(idea);

  function pick<T extends Item>(
    items: readonly T[],
    count: number,
    first: readonly string[] = []
  ) {
    const candidates = items.map((item, index) => {
      const key = keyOf(item);
      const required =
        Boolean(
          key &&
          (locked.includes(JSON.stringify(key)) ||
            explicit.includes(normalized(key)))
        ) || Boolean(item.name && explicit.includes(normalized(item.name)));
      const vocabulary = terms(
        [
          item.name,
          key,
          item.kind,
          item.description,
          item.detail,
          ...(item.tags ?? []),
        ].join(" ")
      );
      let score = 0;
      for (const token of vocabulary)
        score += preferred.has(token) ? 6 : clues.has(token) ? 1 : 0;
      return { item, key, index, required, score };
    });
    const retained = new Set(
      candidates
        .filter(c => c.required || first.includes(c.key))
        .map(c => c.key)
    );
    // Keep ties stable. Give real matches a place even when defaults fill
    // the initial list. Avoid rewarding long, generic preset descriptions.
    let available = count;
    for (const c of candidates.sort(
      (a, b) => b.score - a.score || a.index - b.index
    )) {
      if (retained.has(c.key)) continue;
      if (available-- <= 0) break;
      retained.add(c.key);
    }
    return items.filter(row => retained.has(keyOf(row)));
  }

  const allowTransitions = new Set(
    context.transitionCuts.flatMap(c => c.presetIds)
  );
  const usable = context.transitionPresets.filter(p =>
    allowTransitions.has(p.id)
  );
  const transitions = pick(usable, 8, [
    "dissolve-0.2",
    "dissolve-0.45",
    "dissolve-0.8",
    ...catalog.personalTransitions.map(p => p.id),
  ]);
  const ids = new Set(transitions.map(p => p.id));
  const shared = context.freeSounds.filter(s =>
    s.assetId.startsWith("shared:")
  );
  const local = context.freeSounds.filter(
    s => !s.assetId.startsWith("shared:")
  );
  const effects = local.filter(s => s.type !== "music");
  // A run of tied catalog rows used to select seven impacts and no soft
  // responses. Preserve a choice per family and every measured option.
  const families = new Set<string>();
  const anchors = effects
    .filter(s => {
      if (!s.category || families.has(s.category)) return false;
      families.add(s.category);
      return true;
    })
    .map(s => s.assetId);
  if (active.strikeSounds?.length) {
    anchors.push(...active.strikeSounds);
    for (const s of effects)
      if (s.tags?.some(t => ["complete", "checkpoint", "check"].includes(t)))
        anchors.push(s.assetId);
  }
  const keepSounds = new Set(
    [
      ...shared,
      // Keep every bed used by the measured comparison, including the
      // contrasting musical treatments, and retain the original catalog order.
      ...local.filter(s => s.type === "music"),
      ...pick(effects, 6, anchors),
    ].map(s => s.assetId)
  );
  return {
    presetCatalog: {
      ...catalog,
      graphics: pick(catalog.graphics, 10, [
        "nameplate",
        "chapter-rule",
        "stat-proof",
        "quote-credit",
        "shape-rect",
        ...(active.graphicIds ?? []),
      ]),
      captions: captions
        ? pick(catalog.captions, 9, ["motion-rise", "motion-focus", "word-pop"])
        : [],
      looks: pick(catalog.looks, 6, ["original", "clean", "soft"]),
      motionKits: pick(catalog.motionKits, 3),
      transitions: [],
      personalTransitions: [],
    },
    transitionPresets: transitions,
    transitionCuts: context.transitionCuts.map(c => ({
      ...c,
      presetIds: c.presetIds.filter(id => ids.has(id)),
    })),
    freeSounds: context.freeSounds.filter(s => keepSounds.has(s.assetId)),
  };
}
