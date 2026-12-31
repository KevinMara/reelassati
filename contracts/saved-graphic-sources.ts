import { requestedEditorialCueLabels } from "./editorial-cue-labels";
import type { AutonomousGraphicDecision } from "./autonomous-execution";
import type { EditStyleTemplate } from "./edit-style-template";
import { editStyleScope } from "./edit-style-scope";
import { savedDesignLayers } from "./edit-template-blueprint";
import { normalizeGraphic, type MotionGraphic } from "./motion-graphics";
import { nativeGraphicTemplate } from "./native-graphics";
import type { EditOperation } from "./workspace";

export interface SavedGraphicSource {
  exampleId: string;
  layerId: string;
  sourceStart?: number;
  sourceDuration?: number;
  nativeId?: string;
  treatment?: { layout: string; motion: string };
  palette: string[];
}

// Only colors used by the renderer count. An unused background on bare text
// (or a field that a native control does not read) cannot establish a match.
function paintedPalette(graphic: MotionGraphic): string[] {
  const template = nativeGraphicTemplate(graphic.native?.id);
  let colors: unknown[];
  if (template && graphic.native) {
    const paired = template.controls.some(
      control => control.type === "text" && control.part
    );
    colors = template.controls
      .filter(control => control.type === "color")
      .map(control => {
        const legacy = /^Text 0([1-4])/.exec(control.label)?.[1];
        const slot =
          control.colorSlot ??
          (legacy && !control.displayLabel
            ? Number(legacy) <= (paired ? 2 : 1)
              ? 0
              : 1
            : undefined);
        if (slot === 0) return graphic.color;
        if (slot === 1) return graphic.accent ?? control.default;
        return graphic.native!.values[control.key] ?? control.default;
      });
  } else {
    colors = [graphic.color];
    if (graphic.kind === "callout") colors.push(graphic.background);
    if (
      ["text", "callout"].includes(graphic.kind) &&
      graphic.secondaryText?.trim()
    )
      colors.push(graphic.accent);
  }
  return [
    ...new Set(
      colors
        .filter(
          (c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)
        )
        .map(c => c.toUpperCase())
    ),
  ];
}

export function savedGraphicSources(
  template?: EditStyleTemplate,
  userDirection = ""
): SavedGraphicSource[] {
  if (!template?.profile || !editStyleScope(template, userDirection).graphics) return [];
  const examples = template.examples?.length
    ? template.examples.filter(example => example.feedback !== "exclude")
    : [template];
  return examples.flatMap(example =>
    (example.blueprint ? savedDesignLayers(example.blueprint) : []).flatMap((clip, index) => {
      if (!clip?.graphic) return [];
      const graphic = normalizeGraphic(clip.graphic);
      if (!graphic) return [];
      const design = nativeGraphicTemplate(graphic.native?.id)?.design;
      return [
        {
          exampleId: example.id,
          layerId: `layer-${index}`,
          sourceStart: clip.start,
          sourceDuration: clip.duration,
          nativeId: graphic.native?.id,
          ...(design
            ? { treatment: { layout: design.layout, motion: design.motion } }
            : {}),
          palette: paintedPalette(graphic),
        },
      ];
    })
  );
}

/** A selected example is one source, even if it supplies many authored layers.
 * Present comparable options together when the human requests distinct cues.
 * The chosen example/layer on the actual operation remains the attribution. */
export function planningCueRoles(request: string) {
  const quotesSpeech = /\b(?:verbatim|word for word|parola per parola|testualmente)\b|\b(?:quote|repeat|use|display|show|ripeti|cita|usa)\s+(?:(?:the|my|their|original|exact|le|il|sue)\s+)*(?:spoken (?:words|lines)|dialogue|captions?|source wording|parole pronunciate|dialogo|sottotitoli)\b/giu;
  for (const match of request.matchAll(quotesSpeech)) {
    const preceding = request.slice(0, match.index);
    if (!/\b(?:do not|don['’]t|never|avoid|without|non|mai|evita|senza)\s+(?:(?:ever|repeat|quote|the|spoken|words|dialogue|copy|text|citare|il|testo)\s+)*$/iu.test(preceding))
      return [];
  }
  return requestedEditorialCueLabels(request);
}

export function savedCuePlanningContext(request: string, sources: readonly SavedGraphicSource[]) {
  const roles = planningCueRoles(request);
  if (!roles.length || !sources.length) return;
  const examples = new Map<string, SavedGraphicSource[]>();
  for (const layer of sources) {
    const example = examples.get(layer.exampleId) ?? [];
    example.push(layer);
    examples.set(layer.exampleId, example);
  }
  const distinct = roles.length > 1 && examples.size > 1 && requestsSavedGraphicDesign(request) &&
    /\b(?:distinct|different|contrasting|distint[oaie]|differen\w*|contrastant\w*)\b/iu.test(request);
  const layers = [...examples.values()];
  const candidates = distinct
    ? Array.from({ length: Math.max(...layers.map(group => group.length)) }, (_, i) =>
        layers.flatMap(group => group[i] ? [group[i]] : [])).flat()
    : undefined;
  return {
    requestedRoleLabels: roles,
    ...(candidates ? { compareSelectedDesigns: candidates.map(({ exampleId, layerId, nativeId }) => ({
      exampleId, layerId, nativeId,
    })) } : {}),
  };
}

// The selector supplies the available sources. Only an affirmative style
// direction in the human brief scopes an unbound freehand graphic for repair.
// A source-language quote from the planning pass supports additional languages.
export function requestsSavedGraphicDesign(
  request: string,
  modelQuote?: unknown
): boolean {
  const sentences = request
    .trim()
    .split(/[.!?;。！？\n]+/u)
    .map(part => part.trim())
    .filter(Boolean);
  const negative =
    /(?:\b(?:not|never|avoid|ignore|without|non|senza|ignora|sans|pas|sin|nein|nicht|geen)\b|don['’]t)/iu;
  const source =
    /\b(?:examples?|references?|templates?|saved style|selected style|esemp[io]+|riferiment[oi]|modell[io]|stile (?:salvato|selezionato)|exemples?|références?|ejemplos?|referencias?|beispiele?|vorlagen?)\b/iu;
  const affirmative =
    /\b(?:use|using|guide|follow|match|adapt|draw|inspire|take|borrow|apply|base[ds]?|usa|usi|segui|ispir\p{L}*|guid\p{L}*|adatt\p{L}*|riprend\p{L}*|utilis\p{L}*|inspir\p{L}*|suis|sigue|utiliza|orient\p{L}*|verwende|nutze)\b/iu;
  const visual =
    /\b(?:design\p{L}*|graphic\p{L}*|visual\p{L}*|cue[s]?|callout[s]?|titles?|look|lower.thirds?|treatment[s]?|grafic\p{L}*|titoli?|aspetto|diseñ\p{L}*|gráfic\p{L}*|visuel\p{L}*|titres?|gestaltung|grafik\p{L}*)\b/iu;
  const selectedSource =
    /(?:amostras?|exemplos?|referências?|voorbeelden?|referenties?|przykład|wzorc|exemplu|örnek|приклад|зразок|пример|образец|مثال|أمثلة|مرجع|उदाहरण|संदर्भ|参考|見本|例|样式|範例|예시|참조|샘플|ví dụ|mẫu|eksempl|exempel|mallar|esimerk|příklad|minta|példá|παράδειγμα|παραδείγμα|דוגמ|contoh|referensi|ตัวอย่าง)/iu;
  const quote =
    typeof modelQuote === "string"
      ? modelQuote.trim().replace(/[.!?。！？]+$/u, "")
      : "";
  // For languages outside the direct affirmative matcher, the model supplies
  // a literal user clause mentioning a reference. Generated wrapper text and
  // generic, unrelated directions are never evidence of this preference.
  let requested = false;
  for (const sentence of sentences) {
    const mention = source.exec(sentence) ?? selectedSource.exec(sentence);
    if (!mention) continue;
    const verb = affirmative.exec(sentence);
    if (
      negative.test(
        sentence.slice(0, Math.max(mention.index, verb?.index ?? 0))
      )
    ) {
      if (visual.test(sentence)) requested = false;
      continue;
    }
    if (
      (verb && visual.test(sentence)) ||
      (quote.length >= 5 &&
        sentence.includes(quote) &&
        (source.test(quote) || selectedSource.test(quote)) &&
        !negative.test(quote))
    )
      requested = true;
  }
  return requested;
}

export function verifiedGraphicSource(
  params: Record<string, unknown>,
  graphic: MotionGraphic | undefined,
  sources: readonly SavedGraphicSource[]
): NonNullable<EditOperation["parameters"]>["styleSource"] {
  if (!graphic) return;
  if (
    params.templateClipId !== undefined ||
    params.templateExampleId !== undefined
  ) {
    const source = sources.find(
      item =>
        item.layerId === params.templateClipId &&
        item.exampleId === params.templateExampleId
    );
    if (source && (!source.nativeId || graphic.native?.id === source.nativeId))
      return { exampleId: source.exampleId, layerId: source.layerId };
    return;
  }
  const claim = params.styleInspiration;
  if (claim !== undefined) {
    if (!claim || typeof claim !== "object" || Array.isArray(claim)) return;
    const { exampleId, layerId, palette } = claim as Record<string, unknown>;
    const source = sources.find(
      item => item.exampleId === exampleId && item.layerId === layerId
    );
    if (!source || !Array.isArray(palette) || palette.length > 12) return;
    const requested = [
      ...new Set(palette.map(color => String(color).toUpperCase())),
    ];
    const painted = paintedPalette(graphic);
    // Shared black/white typography alone does not distinguish a source design.
    if (
      requested.length < 2 ||
      !requested.some(color => !["#000000", "#FFFFFF"].includes(color)) ||
      !requested.every(
        color => source.palette.includes(color) && painted.includes(color)
      )
    )
      return;
    return {
      exampleId: source.exampleId,
      layerId: source.layerId,
      palette: requested,
    };
  }
  const matches =
    graphic.native &&
    sources.filter(source => source.nativeId === graphic.native?.id);
  if (matches?.length === 1)
    return { exampleId: matches[0].exampleId, layerId: matches[0].layerId };
}

export function unboundGraphicDecisions(
  changes: readonly EditOperation[],
  sources: readonly SavedGraphicSource[]
): AutonomousGraphicDecision[] {
  return changes.flatMap(change => {
    if (
      !sources.length ||
      change.type !== "graphic" ||
      change.parameters?.graphicMode === "update"
    )
      return [];
    const source = change.parameters?.styleSource;
    const graphic = change.parameters?.graphic;
    const known =
      source &&
      sources.some(
        layer =>
          layer.exampleId === source.exampleId &&
          layer.layerId === source.layerId
      );
    const valid =
      known &&
      graphic &&
      (source.palette
        ? verifiedGraphicSource({ styleInspiration: source }, graphic, sources)
        : true);
    return valid
      ? []
      : [
          {
            operationId: change.id,
            label: change.label,
            issues: [
              {
                reason: "unverified-style-source" as const,
                detail:
                  "The graphic has no verified design from the requested saved example.",
              },
            ],
          },
        ];
  });
}
