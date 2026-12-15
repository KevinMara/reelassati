import type { SourceReview } from "@contracts/source-review";
import type { TranscriptSegment } from "@contracts/workspace";
import type { TakeComparison } from "./repeated-picture";
import { findTakeFrames } from "./slated-picture";
import { matchesTakeAudio } from "./repeated-speech";

const normalize = (s: string) => s.normalize("NFC").trim().replace(/\s+/gu, " ");
const slate = /^(TAKE|CIAK|TOMA|PRISE|KLAPPE)\s+0?([1-3])$/iu;
const slateLike = /^(?:TAKE|CIAK|TOMA|PRISE|KLAPPE)\b/iu;
const deliberate = /\b(?:chant|rehearsal|echo|loop|chorus|repeat after|emphasis|pronunciation|exercise|replay|practice|esercizio|enfasi|allenamento|ritornello|pronuncia|ripeti|reprise|repite|repetir)\b/iu;

/** Production slates with the same burned-in sentence are candidates only.
 * Never use text alone to establish that takes are interchangeable. */
export function numberedTakeCandidate(segments: TranscriptSegment[], review?: SourceReview) {
  const vision = review?.visualProtection;
  if (!review || review.captions !== "present" || vision?.coverage !== "complete" ||
      !vision.sourceDuration || segments.length < 5 || segments.length > 256) return;
  const duration = vision.sourceDuration;
  const inside = (r: {start: number; end: number}) =>
    r.start >= 0 && r.end > r.start && r.end <= duration;
  const confidence = (n: number, min: number) => n >= min && n <= 1;
  const labels = vision.observedText;
  if (!Number.isFinite(duration) || !labels?.length || !vision.regions?.length ||
      !vision.reviewedRanges?.length || !review.observations?.length ||
      !segments.every(inside) || !vision.reviewedRanges.every(inside) ||
      !vision.regions.every(r => inside(r) && confidence(r.confidence,0)) ||
      !labels.every(r => inside(r) && confidence(r.confidence,0) && r.text.trim())) return;
  const knownText = (id: string | undefined, min: number) => {
    if (!id) return;
    const matches = vision.regions.filter(r => r.id === id);
    const r = matches[0];
    if (matches.length !== 1 || r.kind !== "text" || !confidence(r.confidence,min)) return;
    const b = r.rect;
    if (b && b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0 &&
        b.x + b.width <= 1.00001 && b.y + b.height <= 1.00001) return r;
  };
  if ([review.summary, review.captionNote, ...labels.map(r => r.text),
      ...segments.map(r => r.text)].some(t => deliberate.test(t))) return;
  const slates = labels.filter(r => slateLike.test(normalize(r.text))).sort((a,b) => a.start-b.start);
  if (slates.length !== 3) return;
  const prefix = normalize(slates[0].text).match(slate)?.[1];
  const region = knownText(slates[0].regionId, .85);
  if (!prefix || !region ||
      slates.some((row, i) => {
        const match = normalize(row.text).match(slate);
        return !match || match[1] !== prefix || Number(match[2]) !== i+1 ||
          row.confidence < .85 || row.regionId !== region.id ||
          row.start < region.start || row.end > region.end ||
          (i && Math.abs(slates[i-1].end - row.start) > .05);
      })) return;

  const approximate = slates.map(r => r.start);
  const [a,b,c] = approximate, period = (c-a)/2;
  if (!(period >= 1.4 && period <= 3 && Math.abs(b-a-period) < .15 &&
      slates[2].end >= c + period - .08)) return;
  // Exactly one speech group per slate, surrounded by other dialogue. In
  // tightly grouped ASR the first timestamp can begin in the preceding gap.
  if (segments.some((s,i) => !(s.start >= (segments[i-1]?.end ?? 0) && s.end > s.start))) return;
  const i = segments.findIndex(s => s.end > a);
  const previous = segments[i-1], after = segments[i+3];
  if (!previous || !after || after.start < c+period-.4) return;
  const rows = segments.slice(i,i+3);
  const line = normalize(rows[0].text);
  if (segments.filter(s => normalize(s.text) === line).length !== 3 ||
      rows.some((s,k) => {
        const w = s.words;
        return s.emphasis || s.speaker !== rows[0].speaker || s.sourceClipId !== rows[0].sourceClipId ||
          normalize(s.text) !== line || !w || w.length < 4 || w.length > 16 ||
          new Set(w.map(t => t.text)).size < 4 ||
          normalize(w.map(t => t.text).join(" ")) !== line ||
          w.some((t,j) => !(t.start >= (w[j-1]?.end ?? s.start) && t.end > t.start && t.end <= s.end)) ||
          Math.abs(s.start-approximate[k]) > .6 ||
          Math.abs(s.end-approximate[k]-period) > .45;
      })) return;
  const before = labels.filter(r => r.end <= a);
  const lead = Math.max(previous.end, ...before.map(r => r.end)) + .30;
  if (!(a-lead >= .2 && a-lead <= 2 && vision.reviewedRanges.some(r =>
      r.start <= lead && r.end >= c+period))) return;
  if (vision.regions.some(r => r.kind !== "text" && r.start < c && r.end > lead)) return;

  const local = labels.filter(r => !slates.includes(r) && r.end > lead &&
    r.start < c+period-.15 && !(r.start <= lead && r.end >= c+period-.05))
    .sort((x,y) => x.start-y.start);
  const captions = knownText(local[0]?.regionId, .8);
  if (local.length !== 3 || !captions || captions.id === region.id ||
      local.some((r,k) => r.confidence < .8 || r.regionId !== local[0].regionId ||
        r.start < captions.start || r.end > captions.end ||
        normalize(r.text) !== normalize(local[0].text) ||
        r.start < approximate[k]-.05 || r.start > approximate[k]+period/2 ||
        r.end < approximate[k]+period*.6 || r.end > approximate[k]+period+.1)) return;
  const end = c+period+.4;
  if (end > vision.sourceDuration || end-lead > 10) return;
  return { approximate, rect: region.rect, lead, end, rows };
}

export async function verifiedTakeCut(
  candidate: NonNullable<ReturnType<typeof numberedTakeCandidate>>,
  audio: AudioBuffer,
  duration: number,
  inspect: (window: readonly [number, number], compare: TakeComparison) => Promise<boolean>
) {
  const { approximate, rect, lead, end, rows } = candidate;
  let result: {start:number;end:number} | undefined;
  const ok = await inspect([lead,end], (pixels,w,h,times) => {
    const m = findTakeFrames(pixels,w,h,times,approximate,rect,lead);
    if (!m || rows[1].end > m.starts[2] || m.starts[2] >= rows[2].words![0].end ||
        !matchesTakeAudio(audio,duration,m.starts,m.cutStart)) return false;
    result = {start:m.cutStart,end:m.starts[2]};
    return true;
  });
  return ok ? result : undefined;
}
