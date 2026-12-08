import { normalizeTranscriptWords } from "./transcript-timing";
import type { EditProject, TranscriptSegment, TranscriptWord } from "./workspace";

/** Source-clock observations for the edges of an existing transcribed word. */
export interface SpeechCutBoundary {
  assetId: string;
  wordStart: number;
  wordEnd: number;
  cutIn?: number;
  cutOut?: number;
}

const quietPeak = 0.008;
const audiblePeak = 0.024;
const maxRelease = 0.35;
export const MAX_CHAT_SPEECH_BOUNDARIES = 200;

export function parseSpeechCutBoundaries(raw: unknown): SpeechCutBoundary[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_CHAT_SPEECH_BOUNDARIES).flatMap(row => {
    if (
      !row ||
      typeof row.assetId !== "string" ||
      row.assetId.length > 160 ||
      !Number.isFinite(row.wordStart) ||
      !Number.isFinite(row.wordEnd) ||
      row.wordStart < 0 ||
      row.wordEnd <= row.wordStart ||
      !(Number.isFinite(row.cutIn) || Number.isFinite(row.cutOut))
    )
      return [];
    return [
      {
        assetId: row.assetId,
        wordStart: row.wordStart,
        wordEnd: row.wordEnd,
        ...(Number.isFinite(row.cutIn) ? { cutIn: row.cutIn } : {}),
        ...(Number.isFinite(row.cutOut) ? { cutOut: row.cutOut } : {}),
      },
    ];
  });
}

/** A quiet run corroborates timing, never the meaning or identity of a voice.
 * Busy sound beds and isolated transients leave the original word clock alone. */
export function measureSpeechCutBoundaries(
  assetId: string,
  words: readonly TranscriptWord[],
  waveform: { peaks: Float32Array; duration: number }
): SpeechCutBoundary[] {
  const { peaks, duration } = waveform;
  const step = duration / peaks.length;
  if (!Number.isFinite(step) || step <= 0 || step > 0.035) return [];
  const hints: SpeechCutBoundary[] = [];
  const seconds = (bin: number) => Math.round(bin * step * 1000) / 1000;
  for (const [index, word] of words.entries()) {
    const first = Math.max(0, Math.floor(word.start / step));
    const last = Math.min(peaks.length, Math.ceil(word.end / step));
    if (last <= first || word.end <= word.start) continue;
    const hint: SpeechCutBoundary = {
      assetId,
      wordStart: word.start,
      wordEnd: word.end,
    };
    let onset = first;
    while (onset < last && peaks[onset] <= quietPeak) onset++;
    // Keep a short quiet handle before the first sound. Demand two audible
    // bins within the word so a click alone cannot remove the preceding image.
    if (
      (onset - first) * step >= 0.18 &&
      peaks
        .subarray(onset, Math.min(last, onset + 6))
        .filter(v => v >= audiblePeak).length >= 2
    )
      hint.cutIn = Math.max(word.start, seconds(onset) - 0.06);

    const nextStart = Math.min(duration, words[index + 1]?.start ?? duration);
    if (nextStart - word.end >= 0.18 && peaks[last - 1] > quietPeak) {
      let quiet = last;
      while (
        quiet < peaks.length &&
        seconds(quiet) < Math.min(nextStart, word.end + maxRelease)
      ) {
        if (peaks[quiet] <= quietPeak && peaks[quiet + 1] <= quietPeak) break;
        quiet++;
      }
      let after = quiet;
      while (
        after < peaks.length &&
        peaks[after] <= quietPeak &&
        seconds(after) < nextStart
      )
        after++;
      if (
        quiet > last &&
        seconds(quiet) - word.end < maxRelease &&
        (after - quiet) * step >= 0.12 &&
        peaks.subarray(last - 1, quiet).filter(v => v >= audiblePeak).length >=
          2
      )
        hint.cutOut = Math.min(nextStart, seconds(quiet) + 0.06);
    }
    if (hint.cutIn !== undefined || hint.cutOut !== undefined) hints.push(hint);
  }
  return hints;
}

// A punctuated repair following a distinct pause begins a new caption. A word
// such as "wait" inside an ordinary clause is not evidence of a correction.
const correctionLead = /^(?:wait|sorry|no|actually|correction|i mean|aspetta|scusa|anzi|rettifico|voglio dire|espera|perdón|mejor dicho|attends|pardon|non|je veux dire|warte|nein|korrektur|いや|不对|不對|아니)[,;:!?、。…—–]/u;

function splitSpokenCorrection(
  segment: TranscriptSegment,
  usedIds: Set<string>
): TranscriptSegment[] {
  const words = normalizeTranscriptWords(segment.text, segment.words);
  if (
    !words?.length ||
    segment.start !== words[0].start ||
    segment.end !== words.at(-1)!.end
  )
    return [segment];

  const breaks: number[] = [];
  for (let i = 1; i < words.length - 1; i++) {
    const previous = words[i - 1];
    if (
      words[i].start - previous.end < 0.35 ||
      !/[,;:!?，；：！？、。…—–]$/u.test(previous.text)
    )
      continue;
    const lead = words
      .slice(i, i + 3)
      .map(w => w.text)
      .join(" ")
      .normalize("NFKC")
      .toLowerCase();
    if (correctionLead.test(lead)) breaks.push(i);
  }
  if (!breaks.length) return [segment];

  // Slice the authored display string to preserve spacing, punctuation and
  // scripts written without spaces. Ambiguous text-to-word mapping stays intact.
  const offsets: number[] = [];
  let end = 0;
  for (const word of words) {
    const start = segment.text.indexOf(word.text, end);
    if (start < 0 || segment.text.slice(end, start).trim()) return [segment];
    offsets.push(start);
    end = start + word.text.length;
  }
  if (segment.text.slice(end).trim()) return [segment];
  return [0, ...breaks].map((first, i) => {
    const next = breaks[i] ?? words.length;
    let id = segment.id;
    if (first) {
      id = `${segment.id}-repair-${first}`;
      while (usedIds.has(id)) id += "-";
      usedIds.add(id);
    }
    return {
      ...segment,
      id,
      start: words[first].start,
      end: words[next - 1].end,
      text: segment.text.slice(offsets[first], offsets[next]).trim(),
      words: words.slice(first, next),
    };
  });
}

/** Only newly generated display captions use these corroborated edges. Keep the
 * source transcript and any independently timed caption intact. */
export function waveformAlignedSpeechCaptions(
  assetId: string,
  sourceSegments: TranscriptSegment[],
  waveform?: { peaks: Float32Array; duration: number }
): TranscriptSegment[] {
  const usedIds = new Set(sourceSegments.map(segment => segment.id));
  const segments = sourceSegments.flatMap(segment =>
    splitSpokenCorrection(segment, usedIds)
  );
  if (!waveform) return segments;
  const measured = segments.map(segment =>
    normalizeTranscriptWords(segment.text, segment.words)
  );
  const words = measured.flatMap(group => group ?? []);
  const hints = new Map(
    measureSpeechCutBoundaries(assetId, words, waveform).map(hint => [
      `${hint.wordStart}/${hint.wordEnd}`, hint,
    ])
  );
  if (!hints.size) return segments;
  return segments.map((segment, i) => {
    const group = measured[i];
    if (!group?.length) return segment;
    const first = group[0], last = group[group.length - 1];
    // Wider authored cue intervals may deliberately precede or outlive speech.
    const start = segment.start === first.start
      ? hints.get(`${first.start}/${first.end}`)?.cutIn ?? segment.start
      : segment.start;
    const release = segment.end === last.end
      ? hints.get(`${last.start}/${last.end}`)?.cutOut
      : undefined;
    const end = release === undefined ? segment.end :
      Math.max(segment.end, Math.min(release, segments[i + 1]?.start ?? waveform.duration));
    if (start === segment.start && end === segment.end) return segment;
    return {
      ...segment, start, end,
      words: segment.words!.map((word, index) => ({
        ...word,
        ...(index === 0 && start !== segment.start ? { start } : {}),
        ...(index === group.length - 1 && end !== segment.end ? { end } : {}),
      })),
    };
  });
}

/** Bind browser observations to real words on the server's own source. */
export function verifiedSpeechCutBoundaries(
  project: EditProject,
  raw?: SpeechCutBoundary[]
): SpeechCutBoundary[] {
  if (!raw?.length) return [];
  const sources = new Map(
    (project.sourceSpeech ?? []).map(source => [
      source.assetId,
      source.segments.flatMap(segment => segment.words ?? []),
    ])
  );
  const result: SpeechCutBoundary[] = [];
  for (const row of raw) {
    const words = sources.get(row.assetId);
    const index =
      words?.findIndex(
        w => w.start === row.wordStart && w.end === row.wordEnd
      ) ?? -1;
    if (!words || index < 0) continue;
    const word = words[index];
    const hint: SpeechCutBoundary = {
      assetId: row.assetId,
      wordStart: word.start,
      wordEnd: word.end,
    };
    if (
      row.cutIn !== undefined &&
      Number.isFinite(row.cutIn) &&
      row.cutIn >= word.start &&
      row.cutIn < word.end
    )
      hint.cutIn = row.cutIn;
    if (
      row.cutOut !== undefined &&
      Number.isFinite(row.cutOut) &&
      row.cutOut > word.end &&
      row.cutOut <=
        Math.min(
          word.end + maxRelease + 0.061,
          words[index + 1]?.start ?? Infinity
        )
    )
      hint.cutOut = row.cutOut;
    if (hint.cutIn !== undefined || hint.cutOut !== undefined)
      result.push(hint);
  }
  return result;
}
