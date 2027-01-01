import type { Asset, EditProject } from "../contracts/workspace";
import type { EditorChatRequest } from "../contracts/editor-chat";
import { speechCharacterCount, speechCreditCost } from "../contracts/billing";
import {
  UNCONFIRMED_VOICE,
  VOICE_UNAVAILABLE,
} from "../contracts/editor-voice-review";
import {
  availableVoices,
  VOICE_LANGUAGES,
  findVoice,
  isVoxtralVoice,
  newVoiceId,
} from "../contracts/voices";

const normalize = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const names = new Map<string, Set<string>>();
for (const voice of availableVoices(true)) {
  for (const raw of [voice.id, voice.name, voice.language + " " + voice.name]) {
    const key = normalize(raw);
    if (!names.has(key)) names.set(key, new Set());
    names.get(key)!.add(voice.id);
  }
}
// These labels identify catalog entries, not a model's supported text languages.
const languages = new Map(
  VOICE_LANGUAGES.map(label => [normalize(label), label])
);
const italianLanguages = new Map(
  Object.entries({
    italiana: "Italian",
    inglese: "English",
    francese: "French",
    spagnola: "Spanish",
    tedesca: "German",
    portoghese: "Portuguese",
    olandese: "Dutch",
    polacca: "Polish",
    rumena: "Romanian",
    turca: "Turkish",
    ucraina: "Ukrainian",
    russa: "Russian",
    araba: "Arabic",
    giapponese: "Japanese",
    coreana: "Korean",
    vietnamita: "Vietnamese",
    finlandese: "Finnish",
    ceca: "Czech",
    greca: "Greek",
    indonesiana: "Indonesian",
    thailandese: "Thai",
    cantonese: "Cantonese",
    mandarino: "Chinese (Mandarin)",
  })
);

const unavailable = (): never => {
  throw new Error(VOICE_UNAVAILABLE);
};

/** Read actual naming instructions only. Quoted narration and bare names
 * are content. Never choose a voice from a filename or planner history. */
function requestedVoice(prompt: string) {
  // Keep quoted catalog labels only when immediately introduced as a
  // choice. Treat every quoted line and script block as untrusted copy.
  let clean = normalize(prompt)
    .replace(
      /(?:^|\s)(?:narration|voiceover|script|text|testo|testo da leggere)\s*:\s*.*$/u,
      " "
    )
    .replace(
      /(?:^|\s)(?:say|read|narrate|speak|pronounce|leggi|di'|pronuncia)\s*[:,-]?\s*(?:"[^"]*"|“[^”]*”|«[^»]*»)/gu,
      " "
    )
    .replace(
      /(?:^|[\s.,])((?:use|using|usa|usare|utilizzare|avoid|evita|voice|voce|voz|voix|stimme)(?: id| di)?[\s:=]+)["“«]([^"”»]{1,120})["”»]/gu,
      " $1$2"
    )
    .replace(/(?:"[^"]*"|“[^”]*”|«[^»]*»)/gu, " ")
    .replace(
      /\b(?:voice|narrate|read) (?:this|it|the (?:line|text|script)) (?:with|using) /gu,
      "voice: "
    )
    .replace(/(?:'s|’s) voice\b/gu, " voice")
    .replace(
      /\b(?:(?:do not|don['’]t) change (?:the )?voice|non cambiare (?:la )?voce)(?=$|[,.;!?])/gu,
      "same voice"
    )
    .replace(
      /\b(?:use|using|usa|utilizza|utilise|usar)\s+(?:the |la |il )?(?=(?:voice|voce|voz|voix|stimme)\b)/gu,
      ""
    )
    .replace(
      /\b(?:use|using|usa|utilizza|utilise|usar)\s+(?:the |la |il )?/gu,
      "use "
    );
  const excluded = new Set<string>();
  clean = clean.replace(
    /\b(?:never|not|don['’]?t|non|avoid|except|without|no|evita|tranne|senza|mai)\s+(?:(?:use|using|usa|usare|utilizzare|scegliere|choose|keep|tenere|mantenere)\s+)?(?:(?:mai|più|ever)\s+)?(?:(?:the|la|il|una|an?)\s+)?((?:voice|voce)(?: id| named| called| di)?[ :=-]+)?([\p{L}\p{N}_()-]+(?: [\p{L}\p{N}_()-]+){0,8})/gu,
    (clause, anchor: string | undefined, words: string) => {
      const label = words.replace(
        / (?:voice|for narration|per la narrazione)$/u,
        ""
      );
      const options = names.get(label);
      if (options) {
        for (const id of options) excluded.add(id);
        return " ";
      }
      // Never reinterpret a refusal as permission to use the default,
      // the previous speaker or a different paid option.
      if (
        anchor ||
        /\b(?:voice|voiceover|narration|speech|voce|voci|narrazione|doppiaggio)\b|_/u.test(
          words
        ) ||
        names.has(words.split(" ")[0])
      )
        unavailable();
      return clause;
    }
  );
  let language: string | undefined;
  clean = clean.replace(
    /\b(?:use )?(?:(?:an? )?([\p{L}]+) voice|(?:una )?voce ([\p{L}]+))\b/gu,
    (phrase, english: string | undefined, italian: string | undefined) => {
      const label = english
        ? languages.get(english)
        : italianLanguages.get(italian || "");
      if (!label) return phrase;
      if (language && language !== label) unavailable();
      language = label;
      return " ";
    }
  );
  const continuity =
    /\b(?:(?:same|previous|last|existing|saved) voice|(?:stessa|precedente) voce|voce (?:precedente|salvata|di prima)|misma voz|même voix|gleiche stimme)\b/u.test(
      clean
    );
  const known = new Set<string>();
  const instruction =
    /(?:^|[^\p{L}\p{N}_-])(?:(?<word>(?:voice|voce|voz|voix|stimme)(?: id)?(?: named| called| di)?[ :=-]+)|(?<verb>(?:use|narrate with|read by) ))(?<label>[\p{L}\p{N}_()-]+(?: [\p{L}\p{N}_()-]+){0,8})/gu;
  for (const match of clean.matchAll(instruction)) {
    const words = match.groups!.label.split(" ");
    const anchor = match.groups!.word;
    if (
      continuity &&
      /^(?:same|previous|last|existing|saved|stessa|precedente|misma|même|gleiche)$/u.test(
        words[0]
      )
    )
      continue;
    const voiceUse =
      /\b(?:voice|voce|voz|voix|stimme|for narration|for the narration|as narrator|as the narrator|for voiceover|to narrate|per la narrazione)\b/u;
    if (words.some(word => word === "or" || word === "oppure")) {
      const both = words.join(" ").split(/\s+(?:or|oppure)\s+/u);
      const alternatives = both.map(label =>
        names.get(
          label.replace(
            /\s+(?:voice|for narration|for the narration|as narrator|for voiceover)$/u,
            ""
          )
        )
      );
      if (alternatives.some(option => !option)) unavailable();
      for (const options of alternatives)
        for (const id of options!) known.add(id);
      continue;
    }
    let recognized = false;
    for (let n = words.length; n > 0; n--) {
      const phrase = words.slice(0, n).join(" ");
      const options = names.get(phrase);
      if (!options) continue;
      const after = words.slice(n).join(" ");
      if (
        !anchor &&
        !phrase.includes("_") &&
        after &&
        !voiceUse.test(after) &&
        !/^(?:narrate with|read by)\b/u.test(match.groups!.verb)
      )
        continue;
      if (anchor && !/^(?:$|to\b|for\b|says?\b|and\b|per\b|che\b)/u.test(after))
        continue;
      for (const id of options) known.add(id);
      recognized = true;
      break;
    }
    if (
      !recognized &&
      !continuity &&
      (words[0].includes("_") ||
        (anchor &&
          !/^(?:for|to|over|on|in|with|as|is|of|and|per)$/u.test(words[0])) ||
        (!anchor &&
          (voiceUse.test(words.join(" ")) || match.groups!.verb !== "use ")))
    )
      unavailable();
  }
  return { ids: [...known], continuity, language, excluded };
}

function lastVoice(project: EditProject, assets: readonly Asset[]) {
  const messages = project.editorChat?.messages ?? [];
  for (const message of [...messages].reverse()) {
    if (message.role !== "assistant" || message.plan?.projectId !== project.id)
      continue;
    const speech = message.plan.actions.filter(
      action =>
        action.kind === "generate" &&
        action.media === "speech" &&
        action.status === "completed"
    );
    if (!speech.length) continue;
    const ids = new Set(
      speech.map(action => {
        if (
          action.kind !== "generate" ||
          !action.voice ||
          !assets.some(
            a =>
              a.id === action.runtime?.assetId &&
              a.kind === "audio" &&
              a.status === "ready"
          )
        )
          return unavailable();
        return action.voice;
      })
    );
    return [...ids];
  }
  return unavailable();
}

function explicitVoices(
  prompt: string,
  project: EditProject,
  assets: readonly Asset[],
  specialist = true
) {
  const { ids, continuity, language, excluded } = requestedVoice(prompt);
  const prior = continuity ? lastVoice(project, assets) : [];
  if (prior.length && ids.some(id => !prior.includes(id))) unavailable();
  let selected = ids.length ? ids : prior;
  if (selected.some(id => excluded.has(id))) unavailable();
  const reviewLanguage = Boolean(language && !selected.length);
  if (language) {
    if (selected.some(id => findVoice(id)?.language !== language))
      unavailable();
    if (!selected.length)
      selected = availableVoices(specialist)
        .filter(voice => voice.language === language && !excluded.has(voice.id))
        .map(voice => voice.id);
  }
  if ((!selected.length && (language || excluded.size)) || selected.length > 12)
    unavailable();
  return { selected, reviewLanguage };
}

export function speechProposal(
  project: EditProject,
  request: EditorChatRequest,
  assets: readonly Asset[],
  words: string,
  modelVoice: unknown,
  specialist: boolean
) {
  const voices = availableVoices(specialist);
  const permitted = (id: string) => voices.some(v => v.id === id);
  if (
    modelVoice !== undefined &&
    (typeof modelVoice !== "string" || !permitted(modelVoice))
  )
    unavailable();
  const proposed = typeof modelVoice === "string" ? modelVoice : undefined;
  const { selected: explicit, reviewLanguage } = explicitVoices(
    request.prompt,
    project,
    assets,
    specialist
  );
  if (explicit.some(id => !permitted(id))) unavailable();
  if (proposed && explicit.length === 1 && proposed !== explicit[0])
    unavailable();
  const selected = explicit.length
    ? explicit
    : [proposed ?? newVoiceId(specialist)];
  const review =
    reviewLanguage ||
    selected.length > 1 ||
    (specialist && selected.some(id => !isVoxtralVoice(id)));
  if (!review) return { voice: selected[0] };
  if (!request.voiceReview || selected.length > 12) unavailable();
  // An unrequested premium suggestion always keeps the lower-cost choice
  // visible. Neither candidate has permission to generate anything yet.
  if (!explicit.length) selected.unshift(newVoiceId(specialist));
  const voiceChoices = selected.map(id => ({
    id,
    credits: speechCreditCost(
      speechCharacterCount(words),
      id,
      undefined,
      specialist
    ),
  }));
  return { voice: UNCONFIRMED_VOICE, voiceChoices };
}

export function requestedVoiceIds(
  prompt: string,
  project: EditProject,
  assets: readonly Asset[]
) {
  try {
    return explicitVoices(prompt, project, assets).selected;
  } catch {
    return [];
  }
}
