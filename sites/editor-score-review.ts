import type { EditProject, WorkspaceDocument } from "../contracts/workspace";

type Band = [number, number];

const healthTerms =
  /demen[zt]|clinical|health|brain|medical|salute|cerebr|segnali di allarme|rischio|diagnos/i;
const gapTerms =
  /\b(?:missing|gaps?|omitted|uncovered|mancant[ei]|manca(?:no)?|saltat[ei]|lacune)\b/i;
const bandTerms =
  /\b(?:scores?|bands?|ranges?|punteggi[oa]?|fasce|intervalli)\b/i;
const pickupTerms =
  /\b(?:record|pickups?|reshoot|chat|registrare|ripres[ae])\b/i;

function observedBands(text: string): Band[] {
  const bands: Band[] = [];
  // Read written score labels, excluding e.g. decimal timestamps or a year range in a review.
  const ranges =
    /(?:["'“‘]\s*|(?:\bda|\bfrom|\bscores?|\bpunteggi[oa]?|\bband)\s+)(\d{1,3})\s*(?:[-–—]|\bto\b|\ba\b)\s*(\d{1,3})(?!\d|[.:]\d)\b/gi;
  for (const match of text.matchAll(ranges)) {
    if (
      /^\s*(?:seconds?|minutes?|frames?|years?|secondi|minuti|anni|fps|px)\b/i.test(
        text.slice(match.index! + match[0].length)
      )
    )
      continue;
    const low = Number(match[1]),
      high = Number(match[2]);
    if (low <= high) bands.push([low, high]);
  }
  // An explicitly perfect score covers one point, not the whole preceding interval.
  const perfect =
    /(?:rispondi\s+correttamente\s+a\s+(?:tutte\s+)?(?:queste\s+)?|(?:correctly\s+answer(?:ing)?\s+all|answer(?:ing)?\s+all|(?:a\s+)?perfect\s+score\s+of)\s+)(\d{1,3})\s*(?:domande|questions?|points?)\b/gi;
  for (const match of text.matchAll(perfect))
    bands.push([Number(match[1]), Number(match[1])]);
  return bands.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function coverageGaps(bands: Band[]): Band[] {
  const gaps: Band[] = [];
  let previousEnd = bands[0]?.[1];
  for (const [low, high] of bands.slice(1)) {
    if (low > previousEnd + 1) gaps.push([previousEnd + 1, low - 1]);
    previousEnd = Math.max(previousEnd, high);
  }
  return gaps;
}

function sourceText(
  project: EditProject,
  workspace: WorkspaceDocument
): string {
  const text = project.transcript.map(segment => segment.text);
  const pictures = project.clips.filter(
    clip => clip.assetId && clip.track === "video" && !clip.transitionHandle
  );
  if (pictures.length !== 1) return text.join("\n");
  const clip = pictures[0];
  const asset = workspace.assets.find(item => item.id === clip.assetId);
  if (!asset) return text.join("\n");
  const start = clip.inPoint ?? 0;
  const end = clip.outPoint ?? start + clip.duration;
  const inRange = (piece: { start: number; end: number }) =>
    piece.start >= start - 0.05 && piece.end <= end + 0.05;
  const full =
    start <= 0.05 && asset.duration != null && end >= asset.duration - 0.05;
  // Source records are on the immutable Library asset clock; exclude neighboring footage and other assets.
  for (const candidate of workspace.projects) {
    for (const speech of candidate.sourceSpeech ?? []) {
      if (speech.assetId === asset.id)
        text.push(...speech.segments.filter(inRange).map(s => s.text));
    }
    for (const review of candidate.sourceReviews ?? []) {
      if (review.assetId !== asset.id) continue;
      if (full) text.push(review.summary);
      for (const moment of review.moments.filter(inRange)) {
        const observed = moment.note.split(
          /(?:Editorial interpretation|Suggested edit|Recommendation):/i
        )[0];
        text.push(observed);
      }
      for (const obs of review.observations?.filter(inRange) ?? [])
        text.push(obs.visualEvidence, obs.audioEvidence);
    }
  }
  return [...new Set(text)].join("\n");
}

/** Compose chat-only recording advice from observed intervals. No inferred medical interpretations
 * from a free-form model answer are carried into the script. */
export function groundedScoreGapReply(
  prompt: string,
  project: EditProject,
  workspace: WorkspaceDocument,
  draft: string
): string | undefined {
  if (
    !gapTerms.test(prompt) ||
    !bandTerms.test(prompt) ||
    !pickupTerms.test(prompt)
  )
    return;
  const evidence = sourceText(project, workspace);
  if (!healthTerms.test(evidence) && !healthTerms.test(draft)) return;
  const suppliedKey =
    /(?:scoring (?:key|guide)|approved (?:wording|script)|griglia di valutazione)\s*:\s*[\s\S]*\d\s*[-–—]\s*\d/i.test(
      prompt
    );
  const it = /\b(?:punteggi[oa]?|fasce|mancant[ei]|registrare)\b/i.test(prompt);
  const gaps = coverageGaps(observedBands(evidence));
  const labels = gaps
    .map(([lo, hi]) => (lo === hi ? String(lo) : lo + "–" + hi))
    .join(", ");
  if (it) {
    const result = labels
      ? "Tra i punteggi documentati nella clip restano scoperti " + labels + "."
      : "Le informazioni disponibili non bastano a stabilire tutti gli intervalli mancanti.";
    const guide = suppliedKey
      ? " Usa alla lettera il testo approvato che hai fornito per gli intervalli corrispondenti."
      : " Prima di registrare, verifica nella griglia originale l'interpretazione approvata per ciascun intervallo.";
    return (
      result +
      guide +
      " Registra una breve battuta per intervallo, nella stessa inquadratura e con lo stesso tono: «Per un punteggio da [minimo] a [massimo], [testo verificato]»."
    );
  }
  const result = labels
    ? "The gaps between the score bands documented in the clip are " +
      labels +
      "."
    : "The available source evidence does not establish a complete list of missing bands.";
  const guide = suppliedKey
    ? " Use the approved wording you supplied verbatim for the matching bands."
    : " Check the original scoring guide for the approved meaning of each band.";
  return (
    result +
    guide +
    " Record one short pickup per gap in the same framing and tone: “For scores from [low] to [high], [verified wording].”"
  );
}
