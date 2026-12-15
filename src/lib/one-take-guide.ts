import type { ScriptDraft } from "@contracts/workspace";
import { withoutTextProvenanceMarker } from "@contracts/compliance";

const clean = (line: string) =>
  withoutTextProvenanceMarker(line).replace(/\s+/gu, " ").trim();

// Only use affirmative directions in the spoken opener. A title alone,
// a checkbox from another draft or an old pack cannot establish a take.
const openers = {
  it: /^(?:ecco (?:il )?risultato|guarda il risultato|il risultato|risultato)\s*[:.!–—-]\s*(?:in )?(?:un[a]? )?(?:piano unico|piano ?sequenza|ripresa (?:unica|continua)|unica ripresa|solo piano)\b/iu,
  en: /^(?:here(?: is|['’]s) the result|see the result|the result|result)\s*[:.!–—-]\s*(?:in )?(?:a )?(?:one|single)(?: continuous| uninterrupted)? (?:take|shot)\b/iu,
};

function impliesCuts(text: string) {
  const rest = text.replace(/\b(?:senza (?:tagli|stacchi|montaggio)|nessun(?:o)? (?:montaggio|taglio|stacco)|(?:no|without) (?:cuts?|edits?|editing|montage))\b/giu, "");
  return /\b(?:tagli|taglia|taglio|montaggio|stacc(?:o|a|hi)|altra (?:angolazione|ripresa)|second[oa] (?:piano|ripresa)|cut(?:s|ting)?|edits?|montage|switch angles|another (?:take|shot)|second (?:take|shot))\b/iu.test(rest);
}

/** Planned reading time only. Keep the existing fields as the single
 * editable source. A mismatch with the complete script is ambiguous. */
export function scriptNarrationOutline(script?: ScriptDraft | null) {
  if (!script || script.writingPack || !Number.isInteger(script.duration) ||
      script.duration < 8 || script.duration > 180 ||
      ![script.hook, script.body, script.cta, script.fullScript]
        .every(s => typeof s === "string" && s.length <= 24_000)) return;
  const [opening, body, cta] = [script.hook, script.body, script.cta].map(clean);
  const parts = cta ? [opening, body, cta] : [opening, body];
  const narration = clean(script.fullScript);
  if (!opening || !body || narration !== parts.join(" ")) return;
  const counts = parts.map(s => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u.test(s)
    ? [...s.replace(/\s/gu, "")].length : s.split(" ").length);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const clock = (n: number) => Math.round(script.duration * 10 * n / total) / 10;
  const times = [0, clock(counts[0])];
  if (cta) times.push(clock(counts[0] + counts[1]));
  times.push(script.duration);
  if (counts.some((_, i) => times[i + 1] - times[i] < 0.4)) return;
  const fields = ["hook", "body", "cta"] as const;
  return {
    narration, duration: script.duration,
    beats: parts.map((spoken, i) => ({
      field: fields[i], start: times[i], end: times[i + 1], spoken,
    })),
  };
}

/** A local shooting proposal based entirely on the current draft. No
 * inferred footage, source timecodes, extra takes or fabricated hook pack.
 * Proposed copy is in the script language, independent of the UI locale. */
export function oneTakeGuide(script?: ScriptDraft | null) {
  const outline = scriptNarrationOutline(script);
  if (!script || !outline || outline.narration.length > 1_200 ||
      typeof script.title !== "string" || typeof script.language !== "string") return;
  const lang = script.language.toLowerCase().split("-")[0];
  if (lang !== "it" && lang !== "en") return;
  const { narration, beats } = outline;
  const opening = beats[0].spoken, body = beats[1].spoken;
  const lead = openers[lang].exec(opening);
  if (!lead || impliesCuts(narration)) return;

  // Suggest a short subject only when the exact phrase is in both the
  // narration and the saved title. Never complete a clipped word by guessing.
  const phrase = /^\s*[,–—:]\s*([\p{L}\p{M}][\p{L}\p{M}'’ -]{1,48})(?=[,.;!?]|$)/u
    .exec(opening.slice(lead[0].length))?.[1].trim();
  const subject = phrase && phrase.split(" ").length <= 6 &&
    clean(script.title).toLowerCase().includes(phrase.toLowerCase()) ? phrase : "";
  const it = lang === "it";
  const label = it ? "Proposta di ripresa ricavata dal testo" : "Shooting proposal from the draft";
  const exits = !/\b(?:non|mai|not|never|doesn't|doesn’t)\b/iu.test(body) &&
    /\b(?:esce (?:di scena|dal quadro|dall['’]inquadratura)|fuori campo|(?:exits?|leaves?) (?:the )?(?:frame|shot))\b/iu.test(body);
  const camera = exits
    ? (it ? "Camera fissa per tutta la ripresa." : "Keep the camera still throughout the take.")
    : "";
  const visuals = it ? [
    "Mostra subito il risultato con il soggetto già in quadro.",
    exits ? "Lascia che il soggetto attraversi il quadro fino all’uscita, senza stacchi."
      : "Segui l’azione nell’ordine del racconto in un’unica ripresa senza inserti né stacchi.",
    exits ? "Resta sullo spazio lasciato libero per tutto l’invito finale, nella stessa ripresa."
      : "Mantieni visibile l’esito durante l’invito finale, nella stessa ripresa.",
  ] : [
    "Show the result immediately with the subject already in frame.",
    exits ? "Let the subject cross and leave the frame without a cut."
      : "Follow the narrated action in sequence in one continuous shot without inserts or cuts.",
    exits ? "Hold on the space the subject left through the final invitation in the same take."
      : "Hold the outcome in the same take through the final invitation.",
  ];
  const title = subject
    ? subject[0].toUpperCase() + subject.slice(1) + (it ? " in piano sequenza" : " in one take")
    : "";
  return {
    label, subject, title, opening, camera,
    beats: beats.map((beat, i) => ({
      ...beat, visual: i === 1 && camera ? camera + " " + visuals[i] : visuals[i],
    })),
    // One production clip. Only describe the cues that are actually spoken.
    shot: {
      start: 0, end: script.duration, spoken: narration,
      visual: (subject ? subject + ". " : "") + visuals.slice(0, beats.length).join(" "), screenText: "",
    },
  };
}
