import { delegatesEditChoices } from "./automatic-direction";
import { buildEditorialSpeechEvidence } from "./editorial-evidence";
import type { EditorialNote } from "./editorial-notes";
import { sourceReviewFacts } from "./source-review";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { EditProject } from "./workspace";

// Two positively identified purposes are needed. A novel name, generic test,
// new sponsor, low word overlap or an unfamiliar language establishes nothing.
const warning =
  /\b(?:(?:early|warning) signs?|segnali (?:precoci|di allarme|d['’]allarme))\b/u;
const risk = /\b(?:risks?|symptoms?|rischi[oi]|sintom[oi])\b/u;
const assessment =
  /\b(?:iq|qi|intelligence|intelligenza|aptitude|attitudinal[ei]|personality|personalita|language proficiency|livello linguistico|typing speed|velocita di battitura)\b/u;
const instruction =
  /^(?:(?:take|try|start) (?:a |an |the |our |your )?.{0,55}\b(?:test|quiz|assessment)|(?:fai|prova|inizia|svolgi) (?:il |un |il nostro )?(?:test|quiz)\b.{0,55})[.!? ]*$/u;
const negated = /\b(?:not|no|never|non|nessun[ao]?|senza|without)\b/u;
const plain = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\b([a-z])\.([a-z])\./gu, "$1$2")
    .replace(/\s+/gu, " ")
    .trim();

/** Source-clock observations become timeline pointers only. Nothing here
 * verifies a claim, evaluates a test, or suggests changing the recorded copy. */
export function endingOfferCheck(
  project: EditProject,
  measured = buildEditorialSpeechEvidence(project),
  visible = effectiveTimelineClips(project)
) {
  if (project.editStyleTemplate || project.referenceStyleBrief?.trim()) return;
  const clip = visible.find(
    c =>
      !c.hidden &&
      !c.graphic &&
      c.assetId &&
      isPrimaryFootage(c) &&
      c.start < project.duration &&
      c.start + c.duration >= project.duration - 0.001
  );
  if (!clip?.assetId || clip.locked) return;
  const raw = project.sourceReviews
    ?.filter(
      r => r.assetId === clip.assetId && typeof r.reviewedAt === "string"
    )
    .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))[0];
  if (!raw) return;
  const { ending, visualProtection: picture } = sourceReviewFacts(raw);
  if (
    !ending?.completed ||
    ending.confidence < 0.75 ||
    ending.trailingContent !== "meaningful" ||
    picture?.coverage !== "complete" ||
    !picture.sourceDuration
  )
    return;
  const speed = clip.speed ?? 1;
  const toTimeline = (t: number) => clip.start + (t - clip.inPoint) / speed;
  const until = project.duration;
  if (
    !(speed > 0) ||
    Math.abs(clip.outPoint - picture.sourceDuration) > 0.001 ||
    Math.abs(toTimeline(picture.sourceDuration) - until) > 0.002
  )
    return;

  const lines = picture.observedText.filter(
    t =>
      t.confidence >= 0.85 &&
      t.start >= ending.time - 0.1 &&
      t.end >= picture.sourceDuration! - 0.1 &&
      t.regionId
  );
  const title = lines.find(
    t => warning.test(plain(t.text)) && !negated.test(plain(t.text))
  );
  const action = lines.find(t => {
    const text = plain(t.text);
    return (
      instruction.test(text) &&
      assessment.test(text) &&
      !negated.test(text) &&
      !risk.test(text) &&
      !warning.test(text)
    );
  });
  if (
    !title ||
    !action ||
    title.id === action.id ||
    title.regionId !== action.regionId ||
    !picture.regions.some(
      r =>
        r.id === title.regionId &&
        r.kind === "text" &&
        r.confidence >= 0.85 &&
        r.start <= Math.min(title.start, action.start) &&
        r.end >= Math.max(title.end, action.end)
    )
  )
    return;
  const at = Math.max(
    clip.start,
    toTimeline(Math.max(title.start, action.start))
  );
  if (
    !(until - at >= 0.6) ||
    visible.some(
      c =>
        c.id !== clip.id &&
        !c.hidden &&
        c.track !== "audio" &&
        c.start < until &&
        c.start + c.duration > at
    )
  )
    return;
  // Corroborate the promise with actual, audible, whole source intervals.
  // An earlier explanation of the assessment can be a deliberate bridge.
  const spoken = measured.filter(
    s => s.assetId === clip.assetId && !s.partial && s.end <= at
  );
  if (
    !spoken.some(
      s => risk.test(plain(s.text)) && !negated.test(plain(s.text))
    ) ||
    !spoken.some(
      s =>
        s.end >= at - 8 &&
        warning.test(plain(s.text)) &&
        !negated.test(plain(s.text))
    ) ||
    measured.some(s => assessment.test(plain(s.text))) ||
    picture.observedText.some(
      t => t.id !== action.id && assessment.test(plain(t.text))
    )
  )
    return;
  return {
    at: Math.round(at * 1000) / 1000,
    until,
    clipId: clip.id,
    headlineTextId: title.id,
    actionTextId: action.id,
    language: /\bsegnali\b/u.test(plain(title.text))
      ? ("it" as const)
      : ("en" as const),
  };
}

export type EndingOffer = NonNullable<ReturnType<typeof endingOfferCheck>>;

export function endingNote(check: EndingOffer): EditorialNote {
  return {
    kind: "limitation",
    text:
      check.language === "it"
        ? "Il cartello parla di segnali di allarme, ma il pulsante propone un altro tipo di test. Verifica la destinazione."
        : "The end card mentions warning signs but offers a different kind of test. Check where the button leads.",
  };
}

/** Recheck the source before retaining this factual note when the rest of
 * the model's draft is withheld. Never restore other draft claims. */
export function confirmedEndingNotes(
  project: EditProject,
  brief: string,
  notes: EditorialNote[] | undefined
): EditorialNote[] | undefined {
  if (!notes?.length || !delegatesEditChoices(brief)) return;
  const check = endingOfferCheck(project);
  if (!check) return;
  const note = endingNote(check);
  return notes.some(n => n.kind === note.kind && n.text === note.text)
    ? [note]
    : undefined;
}
