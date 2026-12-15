import { delegatesEditChoices } from "./automatic-direction";
import type { SourceEvidence } from "./edit-decision-evidence";
import { labelChanges, type pictureBeats } from "./picture-beats";
import { sourceReviewFacts } from "./source-review";
import type { SourceVisualEvidence } from "./source-visual-evidence";
import { isPrimaryFootage } from "./timeline-layers";
import { effectiveTimelineClips } from "./timeline-mixer";
import type { EditProject } from "./workspace";

/** The server's existing validated picture beats and actual media packet.
 * No new measurements, raw request text or OCR enter the returned hints. */
export interface PairedLabelInput {
  direction: unknown;
  packet: readonly SourceEvidence[];
  beats: ReturnType<typeof pictureBeats>;
}

type Box = SourceVisualEvidence["regions"][number]["rect"];
type Change = { at: number; until: number; source: number; fields: string; anchor: string };
type Hint = { form: "contrast" | "demonstration"; clipId: string; at: number; until: number };

const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x || b.x + b.width <= a.x ||
  a.y + a.height <= b.y || b.y + b.height <= a.y;

function manipulation(visual: string) {
  return visual.normalize("NFC").toLowerCase()
    .replace(/["'“‘«][^"'”’»\n]*["'”’»]/gu, " ")
    .split(/[.;\n]/u)
    .some(s =>
      !/\b(?:no|not|doesn.t|cannot|without|possibly|unclear|appears to|might|non|mai|nessun\w*|senza|sembra|forse|reads?|says?|scritto|subtitle|caption|ocr)\b/u.test(s) &&
      /\b(?:cursor|pointer|cursore|puntatore)\b.{0,94}\b(?:drags?|grabs?|pulls?|trascina|afferra|sposta)\b/u.test(s)
    );
}

/** A synchronised pair under a persistent label is a comparison candidate.
 * One changing subtitle, a moving playhead or a protected prop cannot establish
 * an operation. Check each original placement on its own source clock. */
export function pairedLabelChanges(project: EditProject, input?: PairedLabelInput): Hint[] {
  if (!input || input.beats.length < 2 || input.beats.length > 120 ||
      !delegatesEditChoices(input.direction) || project.editStyleTemplate ||
      project.referenceStyleBrief?.trim() || project.analyzerOptimization) return [];

  const hits: Hint[] = [];
  const visible = effectiveTimelineClips(project).filter(c => !c.hidden && c.track !== "audio");
  const targets = labelChanges(project);
  for (const clip of visible) {
    if (!clip.assetId || clip.track !== "video" || !isPrimaryFootage(clip) ||
        clip.locked || clip.visual || clip.fit === "cover" || clip.shotTransition ||
        clip.graphic || clip.transitionHandle || clip.fadeIn || clip.fadeOut) continue;
    const packet = input.packet.find(row => row.assetId === clip.assetId);
    const reviews = project.sourceReviews?.filter(r => r.assetId === clip.assetId);
    if (!packet || packet.input === "indirect" || reviews?.length !== 1) continue;
    const review = sourceReviewFacts(reviews[0]);
    const view = review.visualProtection;
    const speed = clip.speed ?? 1;
    if (view?.coverage !== "complete" || !view.sourceDuration || !(speed > 0 && speed <= 2) ||
        clip.inPoint < 0 || clip.outPoint > view.sourceDuration + .001 ||
        Math.abs(clip.inPoint + clip.duration * speed - clip.outPoint) > .001 ||
        view.regions.some(r => r.kind === "face" && r.start < clip.outPoint && r.end > clip.inPoint)) continue;

    const fields = targets.filter(t => t.clip.id === clip.id);
    const verified = fields.flatMap(({ text, rect }) => {
      // pictureBeats has already rejected duplicate IDs, wrong clips and
      // out-of-range clocks. Only join an unambiguous text occurrence.
      const beats = input.beats.filter(b => b.clipId === clip.id && b.text === text.text);
      if (beats.length !== 1 || fields.filter(f => f.text.text === text.text).length !== 1) return [];
      const at = beats[0].at;
      const source = clip.inPoint + (at - clip.start) * speed;
      const rows = view.observedText.filter(t => t.regionId === text.regionId);
      const old = rows.filter(t => Math.abs(t.end - text.start) < .001);
      if (old.length !== 1 || Math.min(old[0].confidence, text.confidence) < .9 ||
          Math.abs(source - text.start) > .5 || !Number.isFinite(source)) return [];
      const before = Math.max(clip.inPoint, old[0].start);
      const after = Math.min(clip.outPoint, text.end);
      if (source - before < speed || after - source < speed ||
          (packet.input === "stills" && (!packet.times?.some(t => before <= t && t < source) ||
            !packet.times.some(t => source <= t && t < after)))) return [];
      return [{ at, source, text, rect, old: old[0], after }];
    });

    const pairs: Change[] = [];
    for (const [i, a] of verified.entries()) {
      for (const b of verified.slice(i + 1)) {
        if (Math.abs(a.source - b.source) > .001 || a.text.regionId === b.text.regionId ||
            Math.abs(a.text.start - b.text.start) > .001 || !apart(a.rect, b.rect) ||
            new Set([a.text, b.text, a.old, b.old].map(t => t.text.trim().toLowerCase())).size !== 4) continue;
        const anchor = view.regions.find(r => r.kind === "text" && r.confidence >= .85 &&
          apart(a.rect, r.rect) && apart(b.rect, r.rect) &&
          r.start <= a.source - speed && r.end >= a.source + speed &&
          view.observedText.some(t => t.regionId === r.id && t.confidence >= .9 &&
            t.start <= a.source - speed && t.end >= a.source + speed));
        if (!anchor) continue;
        pairs.push({
          at: a.at, until: clip.start + (Math.min(a.after, b.after) - clip.inPoint) / speed,
          source: a.source, fields: JSON.stringify([a.text.regionId, b.text.regionId].sort()), anchor: anchor.id,
        });
      }
    }
    pairs.sort((a, b) => a.at - b.at);
    const first = pairs[0], last = pairs.at(-1);
    if (!first || !last || pairs.length > 3 ||
        pairs.some((p, i) => p.fields !== first.fields || p.anchor !== first.anchor ||
          (i && p.at - pairs[i - 1].at < 1.5)) ||
        visible.some(c => c.id !== clip.id && c.start < last.until && c.start + c.duration > first.at - 1)) continue;

    const demonstration = pairs.length > 1 &&
      view.regions.some(r => r.kind === "demonstration" && r.confidence >= .8 &&
        r.start <= first.source && r.end >= last.source) &&
      review.observations?.some(o => (o.confidence ?? 0) >= .8 &&
        o.start <= first.source && o.end > first.source && o.end <= last.source + .5 &&
        manipulation(o.visualEvidence));
    if (!demonstration && (review.captions !== "absent" || pairs.length !== 1)) continue;
    if (hits.length + pairs.length > 6) break;
    for (const { at, until } of pairs)
      hits.push({ form: demonstration ? "demonstration" : "contrast", clipId: clip.id, at, until });
  }
  return hits;
}
