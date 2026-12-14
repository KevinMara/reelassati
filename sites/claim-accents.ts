import type { EditOperation, EditProject } from "../contracts/workspace";
import {
  catalogSoundPeakSeconds,
  editorAudioCatalog,
  hasMeasuredSoundPeak,
} from "../contracts/editor-audio-catalog";
import { isGraphicLinkedSound } from "../contracts/edit-effect-evidence";
import { buildEditorialSpeechEvidence } from "../contracts/editorial-evidence";
import { normalizeSourceVisualEvidence } from "../contracts/source-visual-evidence";

const confirmation = new Set([
  "check",
  "complete",
  "checkpoint",
  "achievement",
]);
const plain = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐‑‒–—−]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim();
const ranges = (s: string) =>
  new Set(
    [
      ...plain(s).matchAll(/\b(\d{1,3})\s*(?:-|a|to|through)\s*(\d{1,3})\b/gu),
    ].map(m => m[1] + "-" + m[2])
  );

// Two witnesses to the same conditional outcome. No inference about the
// speaker, the subject's health or whether the claim itself is accurate.
function outcome(s: string) {
  const text = plain(s);
  if (/\b(?:not|never|no|non|nessun[ao]?|without|senza)\b/u.test(text)) return;
  const it =
    /\b(?:se\b.{2,85}\b(?:hai|avrai|il tuo|la tua)|(?:punteggio|risultato)\b.{1,70}\b(?:indica|rivela|significa|suggerisce))\b/u.test(
      text
    );
  const en =
    /\b(?:if\b.{2,85}\b(?:you have|you are|you will|your)|(?:score|scoring|result)\b.{1,70}\b(?:indicates?|reveals?|means?|suggests?))\b/u.test(
      text
    );
  if (it === en) return;
  const kind = [
    /\b(?:risk|rischio)\b/u,
    /\b(?:health|healthy|salute)\b/u,
    /\b(?:symptoms?|warning signs?|sintom[oi]|segnali (?:di allarme|d['’]allarme))\b/u,
  ].findIndex(re => re.test(text));
  if (kind >= 0) return { it, kind };
}

/** Before signing a delegated edit only. An accent that names the exact
 * score can imply that the editor confirms the accompanying claim. Protect
 * the existing mix and leave neutral motion and unrelated UI events alone. */
export function claimAccents(project: EditProject, changes: EditOperation[]) {
  const [clip] = project.clips;
  if (
    project.clips.length !== 1 ||
    clip.track !== "video" ||
    !clip.assetId ||
    clip.locked ||
    clip.hidden ||
    clip.muted ||
    clip.graphic ||
    clip.transitionHandle ||
    clip.start !== 0 ||
    clip.inPoint !== 0 ||
    (clip.speed ?? 1) !== 1 ||
    clip.duration !== project.duration ||
    clip.outPoint !== project.duration ||
    project.editStyleTemplate ||
    project.referenceStyleBrief ||
    project.analyzerOptimization ||
    project.proposedChanges?.length ||
    changes.some(
      op => !["style", "caption", "graphic", "sound"].includes(op.type)
    )
  )
    return;
  const candidates = changes.flatMap(op => {
    const p = op.parameters;
    if (
      op.type !== "sound" ||
      op.status !== "proposed" ||
      op.provenance ||
      op.reviewedAt ||
      op.targetClipIds?.length !== 1 ||
      op.targetClipIds[0] !== clip.id ||
      !p?.assetId ||
      p.sourceIn ||
      p.styleSource ||
      p.syncGraphicSourceTime != null ||
      isGraphicLinkedSound(op)
    )
      return [];
    const sound = editorAudioCatalog.find(s => "catalog:" + s.id === p.assetId);
    if (
      !sound ||
      !hasMeasuredSoundPeak(sound) ||
      !sound.tags.includes("ui") ||
      !sound.tags.some(t => confirmation.has(t)) ||
      !(Math.abs(op.end - op.start - sound.duration) <= 0.002)
    )
      return [];
    const labels = ranges(op.label + " " + op.reason);
    if (labels.size !== 1) return [];
    return [{ op, peak: op.start + catalogSoundPeakSeconds(sound), labels }];
  });
  if (!candidates.length) return;
  const sources = project.sourceReviews?.filter(
    r => r.assetId === clip.assetId
  );
  if (sources?.length !== 1) return;
  const view = normalizeSourceVisualEvidence(
    sources[0].visualProtection,
    clip.duration
  );
  if (view.coverage !== "complete") return;
  const speech = buildEditorialSpeechEvidence(project).filter(
    s => !s.partial && s.clipId === clip.id
  );
  const omitted: EditOperation[] = [];
  let italian = false;
  for (const box of view.regions) {
    if (box.kind !== "demonstration" || box.confidence < 0.85) continue;
    const labels = view.observedText.filter(t => t.regionId === box.id);
    const [label] = labels;
    if (
      labels.length !== 1 ||
      label.confidence < 0.85 ||
      label.start < box.start ||
      label.end > box.end ||
      label.end - label.start < 1
    )
      continue;
    const score = plain(label.text).replace(/\s/g, "");
    const matching = candidates.filter(
      c =>
        c.labels.has(score) && c.peak >= box.start - 0.001 && c.peak < label.end
    );
    if (!matching.length) continue;
    const spoken = outcome(
      speech
        .filter(s => s.start >= box.start - 0.2 && s.end <= box.end + 0.2)
        .sort((a, b) => a.start - b.start)
        .map(s => s.text)
        .join(" ")
    );
    if (!spoken) continue;
    // Keep caption fragments together within their own text region. A
    // separate headline or a neighboring answer must not supply a verdict.
    const corroborated = view.regions.some(region => {
      if (region.kind !== "text" || region.confidence < 0.85) return false;
      const line = plain(
        view.observedText
          .filter(
            t =>
              t.regionId === region.id &&
              t.confidence >= 0.85 &&
              t.start >= box.start &&
              t.end <= box.end
          )
          .sort((a, b) => a.start - b.start)
          .map(t => t.text)
          .join(" ")
      );
      const visible = outcome(line);
      return (
        visible?.kind === spoken.kind &&
        visible.it === spoken.it &&
        ranges(line).has(score)
      );
    });
    if (!corroborated) continue;
    italian = spoken.it;
    omitted.push(...matching.map(c => c.op));
  }
  if (!omitted.length) return;
  return {
    omitted: [...new Set(omitted)],
    text: italian
      ? "Ho escluso i suoni di conferma che potevano convalidare il risultato dichiarato."
      : "I left out confirmation sounds that could imply the stated result was verified.",
  };
}
