import { getCaptionPreset } from "./editor-presets";
import { solidColorContrast } from "./graphic-readability";
import type { EditStyleProfile, EditStyleTemplate, EditStyleTraits } from "./edit-style-template";
import type { EditOperation, EditProject } from "./workspace";

/** An old or interrupted handoff can contain both inputs. A new selection in
 * the Styles library clears the reference, so a present reference wins here. */
export function projectWithActiveStyle(project: EditProject): EditProject {
  return project.editStyleTemplate && project.referenceStyleBrief?.trim()
    ? { ...project, editStyleTemplate: undefined }
    : project;
}

const traits = {
  color: /^(?:colou?rs?|grading|grade|look|color[ei]|correzione (?:del )?colore)\b/u,
  captions: /^(?:captions?|subtitles?|sottotitol[oi]|didascali[ae]|(?:size|dimension[ei]) (?:of |dei |delle )?(?:the )?(?:captions?|subtitles?|sottotitoli|didascalie))\b/u,
  graphics: /^(?:graphics?|titles?|grafic(?:a|he)|titol[oi])\b/u,
  pacing: /^(?:pace|pacing|rhythm|ritmo|(?:shot |cut |edit )?timing|temp[oi] di montaggio)\b/u,
  framing: /^(?:framing|inquadratur[ae])\b/u,
  motion: /^(?:motion|movement|movimento)\b/u,
  transitions: /^(?:transitions?|transizion[ei])\b/u,
  sound: /^(?:audio|sound|suono)\b/u,
} satisfies Record<keyof EditStyleTraits, RegExp>;

/** Only an affirmative, restrictive clause can narrow the saved selection.
 * Never infer a direction from a Style name or an example's feedback. */
function requestedTrait(request: string): {
  only?: keyof EditStyleTraits;
  captionPart?: "size" | "ink" | "palette" | "timing";
} {
  const match = /^(?:(?:please|per favore)[, ]+)?(?:(?:use|apply|take|borrow|copy|match|usa|applica|prendi|copia) )?(?:only|just|solo|soltanto|esclusivamente) (?:(?:the|my|saved|style['’]s|il|lo|i|la|le) )*(?:l['’])?([^.!?;\n]+)/u.exec(request);
  if (!match) return {};
  const clause = match[1].split(/(?:, | and | e )(?=keep |leave |preserve |mantieni |lascia |conserva )/u)[0];
  if (/\b(?:and|plus|also|e|anche)\b/u.test(clause)) return {};
  // Resolve the object before "color" can be mistaken for a picture grade.
  // A caption clock must never authorize the donor's appearance or shot lengths.
  const part = /^(?:captions?|subtitles?) (?:text )?(colou?rs?|palette|timing|size)\b/u.exec(clause)?.[1]
    ?? /^(colou?rs?|palette|timing|size) of (?:the )?(?:saved )?(?:captions?|subtitles?)\b/u.exec(clause)?.[1]
    ?? /^(color[ei]|palette|temp[oi]|dimension[ei]) (?:dei |delle |del |della )?(?:sottotitol[oi]|didascali[ae])\b/u.exec(clause)?.[1];
  if (part) return {
    only: "captions",
    captionPart: /^(?:colou?r|colore)$/u.test(part) ? "ink"
      : /^(?:timing|temp[oi])$/u.test(part) ? "timing"
      : /^(?:size|dimension[ei])$/u.test(part) ? "size" : "palette",
  };
  const only = (Object.keys(traits) as (keyof EditStyleTraits)[]).find(key => traits[key].test(clause));
  return { only, captionPart: only === "captions" && /\b(?:size|dimension[ei])\b/u.test(clause) ? "size" : undefined };
}

/** A shared clip fade changes both the sound and the picture. Read the
 * creator's instructions only. Keep an exception bound to one named clip. */
function savedAudioHold(direction: string) {
  let hold: { except?: string } | undefined;
  const clauses = direction.toLowerCase().replace(/’/gu, "'").replace(/[“”«»]/gu, '"')
    .replace(/\n/gu, ". ").replace(/\s+/gu, " ")
    .replace(/, (?=(?:except|tranne|eccetto) )/gu, " ")
    .split(/[.!?;,:]+| (?:but|ma|però) | (?:and|e) (?=(?:keep|preserve|leave|do|don't|use|apply|mantieni|conserva|lascia|non|usa|applica) )| (?=without changing |senza modificare |senza cambiare )/u);
  for (const raw of clauses) {
    const clause = raw.trim().replace(/^(?:please|actually|instead|per favore|anzi|invece) /u, "");
    const parts = clause.split(/\b(?:except(?: for)?|tranne|eccetto) /u);
    const instruction = parts[0].trim();
    if (/^(?:keep|preserve|leave|(?:do not|don't) (?:change|touch|alter|adjust)|without changing) (?:the |my |original |source |current |existing )*(?:audio|sound|mix|soundtrack)(?: unchanged| intact| untouched| alone| (?:exactly )?as (?:is|it is))?$/u.test(instruction) ||
        /^(?:mantieni|conserva|lascia|(?:non|senza) (?:cambiare|modificare|toccare|alterare)) (?:il |mio |invariato )*(?:l')?(?:audio|suono|mix)(?: (?:originale|attuale|esistente|invariato|intatto|così com'è))*$/u.test(instruction)) {
      const except = parts.length === 2
        ? /^(?:(?:the|la) )?(?:clip )?"([^"]+)"$/u.exec(parts[1])?.[1]
        : undefined;
      hold = { except };
    }
    // A later explicit request for the Style's sound supersedes a hold.
    if (/^(?:use|apply|copy|match) (?:only )?(?:the )?(?:saved |style's |saved style's )(?:audio|sound|mix)(?: fades)?$/u.test(clause) ||
        /^(?:usa|applica|copia) (?:solo )?(?:(?:l')?audio|il suono|il mix) dello stile(?: salvato)?$/u.test(clause))
      hold = undefined;
  }
  return hold;
}

/** The template stays editable. This decision applies only to the current
 * direction, and only to gain changes on existing media. */
export function protectedStyleLevels(
  project: Pick<EditProject, "clips" | "editStyleTemplate" | "referenceStyleBrief">,
  direction: string,
  changes: readonly EditOperation[]
): EditOperation[] {
  if (!project.editStyleTemplate || project.referenceStyleBrief?.trim()) return [];
  const hold = savedAudioHold(direction);
  if (!hold) return [];
  // A named exception must identify exactly one independent target. A
  // duplicate name or a shared link cannot authorize the other tracks.
  const allowed = hold.except
    ? project.clips.filter(c => c.label?.trim().toLowerCase() === hold.except)
    : [];
  const target = allowed.length === 1 && !allowed[0].linkId && !allowed[0].groupId
    ? allowed[0].id : undefined;
  return changes.filter(op => op.type === "audio" &&
    (!target || op.targetClipIds.length !== 1 || op.targetClipIds[0] !== target));
}

/** A framing or motion link can carry the donor's full grade. Match a
 * whole-picture instruction, leaving caption, logo and brand colors alone.
 * A later request for the saved colors can reverse a whole-grade hold.
 * Only an explicit exposure request can reverse a separate exposure hold. */
function pictureGradeScope(direction: string) {
  // Split coordinated instructions, never a shared object such as
  // "the color and font of the captions".
  const clauses = direction.toLowerCase().replace(/’/gu, "'").replace(/\n/gu, ". ").replace(/\s+/gu, " ")
    .split(/[.!?;,:]+| (?:but|ma|però) | (?:and|e) (?=(?:keep|preserve|leave|do|don't|use|apply|copy|match|mantieni|conserva|lascia|non|usa|applica|copia) )| (?=without changing |senza modificare |senza cambiare )/u);
  let preserveGrade = false, preserveExposure = false;
  for (const raw of clauses) {
    const clause = raw.trim().replace(/^(?:please|actually|instead|per favore|anzi|invece) /u, "");
    const english = /^(?:keep|preserve|leave|(?:do not|don't) (?:change|touch|alter|adjust)|without changing) (.+)$/u.exec(clause);
    const italian = /^(?:mantieni|conserva|lascia|(?:non|senza) (?:cambiare|modificare|toccare|alterare)) (.+)$/u.exec(clause);
    if ((english && /^(?:the |my |existing |current |original )*(?:(?:colou?r )?(?:grade|grading)|colou?r correction|colou?rs?)(?: unchanged| alone| (?:exactly )?as (?:is|it is|they are)| intact| untouched)?$/u.test(english[1])) ||
        (italian && /^(?:i |il |la |miei |mio |mia |invariat[iao] )*(?:color[ei]|correzione (?:del )?colore|color grading)(?: (?:original[ei]|attual[ei]|esistent[ei]|invariat[iao]|intatt[iao]|così come (?:sono|è)))*$/u.test(italian[1]))) {
      preserveGrade = true;
      continue;
    }
    if ((english && /^(?:the |my |existing |current |original )*exposure(?: unchanged| alone| (?:exactly )?as (?:is|it is)| intact| untouched)?$/u.test(english[1])) ||
        (italian && /^(?:la |mia |invariata )*(?:l')?esposizione(?: (?:originale|attuale|esistente|invariata|intatta|così come è))*$/u.test(italian[1]))) {
      preserveExposure = true;
      continue;
    }
    const exposure = /^(do not |don't )?(?:use|copy|match|apply|keep) (?:only )?(?:the )?(?:(?:saved|reference|style's) exposure|exposure (?:from|of) (?:the )?(?:saved style|reference))$/u.exec(clause)
      ?? /^(non )?(?:usa|usare|applica|applicare|copia|copiare|mantieni) (?:solo )?(?:l')?esposizione (?:dello stile(?: salvato)?|del riferimento)$/u.exec(clause);
    if (exposure) preserveExposure = !!exposure[1];
    const transfer = /^(do not |don't )?(?:use|copy|match|apply|keep) (?:only )?(?:the )?(?:saved |reference |style's )(?:(?:colou?r )?(?:grade|grading)|colou?rs?)$/u.exec(clause)
      ?? /^(non )?(?:usa|usare|applica|applicare|copia|copiare|mantieni) (?:solo )?(?:i |il |la )?(?:color[ei]|correzione (?:del )?colore) (?:dello stile(?: salvato)?|del riferimento)$/u.exec(clause);
    if (transfer) preserveGrade = !!transfer[1];
  }
  return { preserveGrade, preserveExposure };
}

function namedCaptionExample(template: EditStyleTemplate, request: string) {
  const from = /\b(?:captions?|subtitles?|sottotitoli|didascalie)\b[^.!?;\n]*?\b(?:from|of|di|da|del|dall['’])\s+([^.!?;\n]+)/u.exec(request);
  if (!from) return;
  const words = (value: string) => value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const requested = new Set(words(from[1]));
  const names = (template.examples ?? []).map(e => new Set(words(e.name)));
  const matches = template.examples?.filter((_, index) =>
    [...names[index]].some(word => word.length >= 3 && requested.has(word) &&
      names.filter(name => name.has(word)).length === 1));
  if (matches?.length === 1 && matches[0].feedback !== "exclude") return matches[0];
  // An excluded or ambiguous example must not silently select the base.
  if (!/^(?:(?:the|my|this|saved|questo|lo|mio) )*(?:style|stile)\b/u.test(from[1])) return null;
}

/** Apply the same exclusions to the base, every example, and layer binding.
 * Legacy native captures had no framing/sound observations. Preserve these
 * details on a complete capture, never on a profile narrowed to one trait. */
export function editStyleScope(template: EditStyleTemplate, direction = "", captionsEnabled = true) {
  const profile = template.profile;
  const selected = profile.traits;
  const request = direction.trim().toLocaleLowerCase().replace(/\s+/gu, " ");
  const { only, captionPart } = requestedTrait(request);
  const { preserveGrade, preserveExposure } = pictureGradeScope(direction);
  const preserveAudio = !!savedAudioHold(direction);
  const allowed = (key: keyof EditStyleTraits) => !only || only === key;
  const native = !!template.blueprint && selected.pacing !== "unknown" &&
    selected.motion !== "unknown" && selected.transitions !== "unknown";
  // "Keep my caption timing" protects a clock, not the ink. Ignore only a
  // single disjoint attribute. A hold on captions, colors or a list still wins.
  const holds = captionPart === "ink" || captionPart === "palette"
    ? request.replace(/\b(?:caption|subtitle) (?:timing|font|size|position|placement|wrapping|case|animation)(?: unchanged| intact| as is)?(?=$|[.!?;])/gu, "")
    : request;
  const preserve = /\b(?:(?:keep|leave|preserve|do not (?:change|touch)|don['’]t (?:change|touch)) (?:my |the |existing |current )*(?:captions?|subtitles?)|(?:lascia|mantieni|conserva|non (?:toccare|cambiare|modificare)) (?:invariat[ie] |i |le |miei |mie )*(?:sottotitoli|didascalie))\b/u.test(holds);
  const canTransferCaptions = captionsEnabled && allowed("captions") && !preserve && captionPart !== "timing" &&
    !profile.disabledTreatments?.includes("captions") &&
    (!!profile.captionTreatment || (template.source === "reference" && selected.captions !== "unknown"));
  const affirmative = only === "captions" || /^(?:(?:please|per favore)[, ]+)?(?:use|apply|take|borrow|copy|match|usa|applica|prendi|copia) /u.test(request);
  const example = canTransferCaptions && affirmative ? namedCaptionExample(template, request) : undefined;
  const captions = canTransferCaptions && example !== null && (!example || !!example.profile?.captionTreatment);
  const captionTreatment = captions
    ? (example ? example.profile?.captionTreatment : profile.captionTreatment)
    : undefined;
  return {
    captions, captionPart, captionTreatment,
    preserveExposure, preserveAudio,
    color: allowed("color") && !profile.disabledTreatments?.includes("color") && !preserveGrade &&
      (!!profile.grade || selected.color !== "unknown"),
    graphics: allowed("graphics") && !profile.disabledTreatments?.includes("graphics") &&
      (!!profile.graphicTreatment || selected.graphics !== "unknown"),
    motion: allowed("motion") && selected.motion !== "unknown",
    transitions: allowed("transitions") && selected.transitions !== "unknown",
    framing: allowed("framing") && (native || selected.framing !== "unknown"),
    sound: !preserveAudio && allowed("sound") && (native || selected.sound !== "unknown"),
    pacing: allowed("pacing") && (selected.pacing !== "unknown" || !!profile.shotSeconds),
    shotSeconds: allowed("pacing") && !!profile.shotSeconds,
    graphicsPerMinute: allowed("graphics") && profile.graphicsPerMinute !== null,
  };
}

export type EditStyleScope = ReturnType<typeof editStyleScope> & {
  editedGrade?: EditStyleProfile["grade"];
};

export function savedStyleCaptionTreatment(
  template?: EditStyleTemplate,
  direction = "",
  target?: Pick<EditProject, "captionStyle" | "captionAppearance" | "referenceStyleBrief">
): EditStyleProfile["captionTreatment"] {
  if (!template || target?.referenceStyleBrief?.trim()) return;
  const { captionTreatment, captionPart } = editStyleScope(template, direction);
  if (!captionTreatment || !captionPart) return captionTreatment;
  if (!target) return;
  const current = getCaptionPreset(target.captionStyle, target.captionAppearance);
  const donor = getCaptionPreset(captionTreatment.preset, captionTreatment.appearance);
  const appearance = { ...target.captionAppearance };
  if (captionPart === "size") appearance.size = donor.size;
  else {
    appearance.color = donor.color;
    if (captionPart === "palette") {
      appearance.outlineColor = donor.outlineColor;
      appearance.activeColor = donor.activeColor;
      // A plate is layout as well as color. Never introduce or remove one.
      if (current.background && donor.background) appearance.background = donor.background;
    }
    // The target may keep a plate or border the donor's ink disappears into.
    // Only check rendered solid pairs. The colors of bare footage are unknown.
    const result = getCaptionPreset(current.id, appearance);
    const backing = result.background ?? (result.outline > 0 ? result.outlineColor : undefined);
    if (backing && (solidColorContrast(result.color, backing) < 3 ||
      (captionPart === "palette" && result.animation !== "none" && solidColorContrast(result.activeColor, backing) < 3))) return;
  }
  return { preset: current.id, appearance };
}

/** A reusable profile for a planner is a view, never an archive replacement. */
export function styleProfileForPlan(profile: EditStyleProfile, scope: EditStyleScope, example = false): EditStyleProfile {
  const traits = { ...profile.traits };
  const grade = scope.color && profile.grade ? { ...profile.grade } : undefined;
  if (grade && scope.preserveExposure) delete grade.exposure;
  for (const key of Object.keys(traits) as (keyof EditStyleTraits)[])
    if (!scope[key] || (scope.captionPart && key === "captions")) traits[key] = "unknown";
  if (!example && scope.captionTreatment && !scope.captionPart) {
    const { preset, appearance } = scope.captionTreatment;
    traits.captions = getCaptionPreset(preset, appearance).animation === "none" ? "phrase" : "word-emphasis";
  }
  return {
    version: 1,
    traits,
    shotSeconds: scope.shotSeconds ? profile.shotSeconds : null,
    graphicsPerMinute: scope.graphics && scope.graphicsPerMinute ? profile.graphicsPerMinute : null,
    ...(grade ? { grade } : {}),
    ...(scope.graphics && profile.graphicTreatment ? { graphicTreatment: profile.graphicTreatment } : {}),
    ...(!example && scope.captionTreatment && !scope.captionPart
      ? { captionTreatment: scope.captionTreatment } : {}),
  };
}
