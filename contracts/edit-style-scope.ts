import { getCaptionPreset } from "./editor-presets";
import type { EditStyleProfile, EditStyleTemplate, EditStyleTraits } from "./edit-style-template";
import type { EditProject } from "./workspace";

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
  pacing: /^(?:pace|pacing|rhythm|ritmo)\b/u,
  framing: /^(?:framing|inquadratur[ae])\b/u,
  motion: /^(?:motion|movement|movimento)\b/u,
  transitions: /^(?:transitions?|transizion[ei])\b/u,
  sound: /^(?:audio|sound|suono)\b/u,
} satisfies Record<keyof EditStyleTraits, RegExp>;

/** Only an affirmative, restrictive clause can narrow the saved selection.
 * Never infer a direction from a Style name or an example's feedback. */
function requestedTrait(request: string) {
  const match = /^(?:(?:please|per favore)[, ]+)?(?:(?:use|apply|take|borrow|copy|match|usa|applica|prendi|copia) )?(?:only|just|solo|soltanto|esclusivamente) (?:(?:the|my|saved|style['’]s|il|lo|i|la|le) )*(?:l['’])?([^.!?;\n]+)/u.exec(request);
  if (!match) return;
  const clause = match[1];
  if (/\b(?:and|plus|also|e|anche)\b/u.test(clause)) return;
  return (Object.keys(traits) as (keyof EditStyleTraits)[]).find(key => traits[key].test(clause));
}

/** A framing or motion link can carry the donor's full grade. Match a
 * whole-picture instruction, leaving caption, logo and brand colors alone.
 * A later explicit request for the donor grade can reverse a previous hold. */
function preservePictureGrade(direction: string) {
  // Split coordinated instructions, never a shared object such as
  // "the color and font of the captions".
  const clauses = direction.toLowerCase().replace(/’/gu, "'").replace(/\n/gu, ". ").replace(/\s+/gu, " ")
    .split(/[.!?;,:]+| (?:but|ma|però) | (?:and|e) (?=(?:keep|preserve|leave|do|don't|use|apply|copy|match|mantieni|conserva|lascia|non|usa|applica|copia) )| (?=without changing |senza modificare |senza cambiare )/u);
  let preserve = false;
  for (const raw of clauses) {
    const clause = raw.trim().replace(/^(?:please|actually|instead|per favore|anzi|invece) /u, "");
    const english = /^(?:keep|preserve|leave|(?:do not|don't) (?:change|touch|alter|adjust)|without changing) (.+)$/u.exec(clause);
    const italian = /^(?:mantieni|conserva|lascia|(?:non|senza) (?:cambiare|modificare|toccare|alterare)) (.+)$/u.exec(clause);
    if ((english && /^(?:the |my |existing |current |original )*(?:(?:colou?r )?(?:grade|grading)|colou?r correction|colou?rs?)(?: unchanged| alone| (?:exactly )?as (?:is|it is|they are)| intact| untouched)?$/u.test(english[1])) ||
        (italian && /^(?:i |il |la |miei |mio |mia |invariat[iao] )*(?:color[ei]|correzione (?:del )?colore|color grading)(?: (?:original[ei]|attual[ei]|esistent[ei]|invariat[iao]|intatt[iao]|così come (?:sono|è)))*$/u.test(italian[1]))) {
      preserve = true;
      continue;
    }
    const transfer = /^(do not |don't )?(?:use|copy|match|apply|keep) (?:only )?(?:the )?(?:saved |reference |style's )(?:(?:colou?r )?(?:grade|grading)|colou?rs?)$/u.exec(clause)
      ?? /^(non )?(?:usa|usare|applica|applicare|copia|copiare|mantieni) (?:solo )?(?:i |il |la )?(?:color[ei]|correzione (?:del )?colore) (?:dello stile(?: salvato)?|del riferimento)$/u.exec(clause);
    if (transfer) preserve = !!transfer[1];
  }
  return preserve;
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
  const only = requestedTrait(request);
  const allowed = (key: keyof EditStyleTraits) => !only || only === key;
  const native = !!template.blueprint && selected.pacing !== "unknown" &&
    selected.motion !== "unknown" && selected.transitions !== "unknown";
  const preserve = /\b(?:(?:keep|leave|preserve|do not (?:change|touch)|don['’]t (?:change|touch)) (?:my |the |existing |current )*(?:captions?|subtitles?)|(?:lascia|mantieni|conserva|non (?:toccare|cambiare|modificare)) (?:invariat[ie] |i |le |miei |mie )*(?:sottotitoli|didascalie))\b/u.test(request);
  const canTransferCaptions = captionsEnabled && allowed("captions") && !preserve &&
    !profile.disabledTreatments?.includes("captions") &&
    (!!profile.captionTreatment || (template.source === "reference" && selected.captions !== "unknown"));
  const captionSizeOnly = only === "captions" && /\b(?:size|dimension[ei])\b/u.test(request.split(/[.!?;\n]/u)[0]);
  const affirmative = only === "captions" || /^(?:(?:please|per favore)[, ]+)?(?:use|apply|take|borrow|copy|match|usa|applica|prendi|copia) /u.test(request);
  const example = canTransferCaptions && affirmative ? namedCaptionExample(template, request) : undefined;
  const captions = canTransferCaptions && example !== null && (!example || !!example.profile?.captionTreatment);
  const captionTreatment = captions
    ? (example ? example.profile?.captionTreatment : profile.captionTreatment)
    : undefined;
  return {
    captions, captionSizeOnly, captionTreatment,
    color: allowed("color") && !profile.disabledTreatments?.includes("color") && !preservePictureGrade(direction) &&
      (!!profile.grade || selected.color !== "unknown"),
    graphics: allowed("graphics") && !profile.disabledTreatments?.includes("graphics") &&
      (!!profile.graphicTreatment || selected.graphics !== "unknown"),
    motion: allowed("motion") && selected.motion !== "unknown",
    transitions: allowed("transitions") && selected.transitions !== "unknown",
    framing: allowed("framing") && (native || selected.framing !== "unknown"),
    sound: allowed("sound") && (native || selected.sound !== "unknown"),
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
  const { captionTreatment, captionSizeOnly } = editStyleScope(template, direction);
  if (!captionTreatment || !captionSizeOnly) return captionTreatment;
  if (!target) return;
  return {
    preset: getCaptionPreset(target.captionStyle).id,
    appearance: {
      ...target.captionAppearance,
      size: getCaptionPreset(captionTreatment.preset, captionTreatment.appearance).size,
    },
  };
}

/** A reusable profile for a planner is a view, never an archive replacement. */
export function styleProfileForPlan(profile: EditStyleProfile, scope: EditStyleScope, example = false): EditStyleProfile {
  const traits = { ...profile.traits };
  for (const key of Object.keys(traits) as (keyof EditStyleTraits)[])
    if (!scope[key] || (scope.captionSizeOnly && key === "captions")) traits[key] = "unknown";
  if (!example && scope.captionTreatment && !scope.captionSizeOnly) {
    const { preset, appearance } = scope.captionTreatment;
    traits.captions = getCaptionPreset(preset, appearance).animation === "none" ? "phrase" : "word-emphasis";
  }
  return {
    version: 1,
    traits,
    shotSeconds: scope.shotSeconds ? profile.shotSeconds : null,
    graphicsPerMinute: scope.graphics && scope.graphicsPerMinute ? profile.graphicsPerMinute : null,
    ...(scope.color && profile.grade ? { grade: profile.grade } : {}),
    ...(scope.graphics && profile.graphicTreatment ? { graphicTreatment: profile.graphicTreatment } : {}),
    ...(!example && scope.captionTreatment && !scope.captionSizeOnly
      ? { captionTreatment: scope.captionTreatment } : {}),
  };
}
