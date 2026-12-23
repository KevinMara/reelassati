import { getCaptionPreset } from "./editor-presets";
import { numberRevealAt } from "./number-reveal";
import { normalizeTranscriptWords, spokenText } from "./transcript-timing";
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
export { maxRelease as MAX_SPEECH_RELEASE };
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

// A restart can leave the corrected answer at the end of one generated row,
// then strand the opening words of the next sentence at the end of another.
// Only rebalance a repeated lead after a measured, explicit correction. Keep
// both outer cue edges and every word clock, including waveform adjustments.
function groupRetakeCaptions(
  segments: TranscriptSegment[],
  permitted: (rows: TranscriptSegment[]) => boolean
) {
  let result = segments;
  for (let i = 2; i < segments.length - 3; i++) {
    const [opening, original, correction] = segments.slice(i - 2, i + 1);
    if (
      !correction.id?.startsWith(original.id + "-repair-") ||
      !correctionLead.test(correction.text.normalize("NFKC").toLowerCase())
    )
      continue;
    const lead = normalizeTranscriptWords(opening.text, opening.words);
    const firstTake = normalizeTranscriptWords(original.text, original.words);
    if (
      !lead ||
      lead.length < 2 ||
      !firstTake ||
      !spokenText(firstTake[0].text)
    )
      continue;

    // Allow a single reset phrase between the correction and the retake.
    for (const j of [i + 1, i + 2]) {
      const rows = segments.slice(j, j + 3);
      if (
        rows.length !== 3 ||
        rows[0].start < correction.end ||
        rows[0].start - correction.end > 5
      )
        continue;
      const [repeat, detail] = rows;
      if (
        segments.slice(i - 2, j + 3).some(s => s.speaker !== opening.speaker) ||
        rows.some(
          s =>
            s.sourceClipId !== repeat.sourceClipId ||
            s.emphasis !== repeat.emphasis
        )
      )
        continue;
      const [a, b, c] = rows.map(s =>
        normalizeTranscriptWords(s.text, s.words)
      );
      if (
        !a ||
        !b ||
        !c ||
        a.length !== lead.length + 1 ||
        !lead.every((w, index) => w.text === a[index].text) ||
        !spokenText(a.at(-1)!.text) ||
        spokenText(a.at(-1)!.text) === spokenText(firstTake[0].text)
      )
        continue;
      const groups = [a, b, c];
      if (
        rows.some(
          (s, k) =>
            groups[k].map(w => w.text).join(" ") !== s.text ||
            groups[k][0].start !== s.start ||
            groups[k].at(-1)!.end !== s.end ||
            (k > 0 && Math.abs(rows[k - 1].end - s.start) > 0.001) ||
            groups[k].some((w, n) => n > 0 && w.start < groups[k][n - 1].end)
        )
      )
        continue;
      const boundary = b.findIndex(
        (w, index) =>
          index > 0 &&
          w.start - b[index - 1].end >= 0.35 &&
          /[,;:.!?…—–]$/u.test(b[index - 1].text)
      );
      if (
        boundary < 1 ||
        b.length - boundary > 2 ||
        /[,;:.!?…—–]$/u.test(detail.text) ||
        !permitted(rows)
      )
        continue;
      const words = [
        a.slice(0, -1),
        [a.at(-1)!, ...b.slice(0, boundary)],
        [...b.slice(boundary), ...c],
      ];
      const changed = words.map((group, k) => ({
        ...rows[k],
        text: group.map(w => w.text).join(" "),
        start: group[0].start,
        end: group.at(-1)!.end,
        words: group,
      }));
      if (changed.some(s => s.text.length > 32 || s.end - s.start < 0.5))
        continue;
      if (result === segments) result = [...segments];
      result.splice(j, 3, ...changed);
      break;
    }
  }
  return result;
}

// Fixed word-count chunks sometimes strand the end of a phrase in a flash
// caption. Only change the breaks when *every* new line has timing support.
// Keep the recognizer's actual words and the outer waveform adjustments.
function groupMeasuredPhrases(
  segments: TranscriptSegment[],
  permitted: (rows: TranscriptSegment[]) => boolean
) {
  let result = segments;
  for (let i = 1; i < segments.length; i++) {
    const tail = segments[i];
    if (
      !tail.words?.length || tail.words.length > 2 ||
      tail.end - tail.start >= 0.75 ||
      !/[.!?…。！？]$/u.test(tail.text)
    ) continue;
    const width = segments[i - 1].words?.length;
    if (!width || width < 4) continue;
    let first = i;
    while (
      first > 0 &&
      segments[first - 1].words?.length === width &&
      Math.abs(segments[first - 1].end - segments[first].start) <= 0.001
    ) first--;
    if (first === i || i - first > 5) continue;
    const rows = segments.slice(first, i + 1);
    if (rows.some(s =>
      s.speaker !== tail.speaker ||
      s.emphasis !== tail.emphasis ||
      s.sourceClipId !== tail.sourceClipId ||
      s.id?.includes("-repair-") ||
      s.words![0].start !== s.start ||
      s.words!.at(-1)!.end !== s.end ||
      s.words!.map(w => w.text).join(" ") !== s.text ||
      !normalizeTranscriptWords(s.text, s.words)
    )) continue;
    const words = rows.flatMap(row => row.words!);
    if (words.some((w, j) => j > 0 && w.start < words[j - 1].end)) continue;
    const starts = [0];
    for (let n = 1; n < words.length; n++) {
      if (
        words[n].start - words[n - 1].end >= 0.25 &&
        /[,;:.!?…—–，、。！？]$/u.test(words[n - 1].text)
      ) starts.push(n);
    }
    if (starts.length !== rows.length || !permitted(rows)) continue;
    const grouped = rows.map((row, index) => {
      const part = words.slice(starts[index], starts[index + 1]);
      return {
        ...row,
        start: part[0].start,
        end: part.at(-1)!.end,
        text: part.map(w => w.text).join(" "),
        words: part,
      };
    });
    if (grouped.some(row =>
      row.words.length < 2 || row.text.length > 42 ||
      row.end - row.start < 0.75 || row.end - row.start > 4
    )) continue;
    if (result === segments) result = [...segments];
    result.splice(first, rows.length, ...grouped);
  }
  return result;
}

/** Let a newly revealed, sentence-final digit settle after its highlight.
 * Display only. The voice, source words and later recorded change stay put. */
function settleCorrection(project: EditProject, rows: TranscriptSegment[]) {
  const row = rows.at(-1);
  const proof = row?.numberReveal?.confirmationAt;
  if (!row || proof == null || !Number.isFinite(proof) || row.captionSide) return rows;
  const at = numberRevealAt(row);
  const words = row.words;
  const last = words?.at(-1);
  const fps = project.frameRate ?? 30;
  if (at == null || !last || words?.[0]?.start !== row.start || last.end !== row.end ||
      !(fps >= 20 && fps <= 60) || (project.transcriptProvenance?.humanReview?.status ?? "not-reviewed") !== "not-reviewed" ||
      project.trackSettings?.some(t => t.soloPicture || t.soloSound) ||
      rows.some(other => other !== row && other.end > row.start)) return rows;
  const preset = getCaptionPreset(project.captionStyle, project.captionAppearance);
  if (preset.animation !== "none" && preset.animation !== "active-word") return rows;

  // Aim for about half a second on the digit. Never borrow more than 300 ms
  // or run into a new shot, caption or the separate confirmation beat.
  const goal = (Math.ceil(at * fps) + Math.round(16 * fps / 30)) / fps;
  if (goal - row.end < 1 / fps - 1e-6 || goal - row.end > .300001 || goal > project.duration) return rows;
  const clip = project.clips.find(c => c.id === row.sourceClipId);
  if (!clip?.assetId || clip.track !== "video" || clip.hidden || clip.locked || clip.muted ||
      clip.graphic || clip.transitionHandle || (clip.speed ?? 1) !== 1 ||
      row.start < clip.start || goal > clip.start + clip.duration + 1e-6) return rows;

  const sources = project.sourceSpeech?.filter(s => s.assetId === clip.assetId);
  const original = sources?.[0]?.segments.at(-1);
  const digit = original?.words?.at(-1);
  if (sources?.length !== 1 || (sources[0].provenance?.humanReview?.status ?? "not-reviewed") !== "not-reviewed" ||
      !digit || original?.text !== row.text || digit.text !== last.text ||
      Math.abs(last.start - clip.start + clip.inPoint - digit.start) > .001 ||
      Math.abs(last.end - clip.start + clip.inPoint - digit.end) > .001) return rows;
  const review = project.sourceReviews?.filter(r => r.assetId === clip.assetId);
  const observed = review?.[0]?.visualProtection?.observedText;
  if (review?.length !== 1 || review[0].captions !== "absent" ||
      !observed?.some(t => Math.abs(t.start - proof) <= .5 && /^\d{1,3}$/.test(t.text) &&
        Number(t.text) === Number(last.text))) return rows;
  const targets = project.clips.filter(c => c.track === "video" && c.assetId === clip.assetId &&
    c.inPoint <= proof && proof < c.outPoint);
  const target = targets[0];
  if (targets.length !== 1 || target.hidden || target.locked || target.graphic ||
      target.transitionHandle || (target.speed ?? 1) !== 1) return rows;
  const event = target.start + proof - target.inPoint;
  if (event < goal + .2 - 1e-6 || event >= project.duration ||
      project.clips.some(c => c !== clip && c.track !== "audio" &&
        c.start < goal - 1e-6 && c.start + c.duration > row.end &&
        !(c.answerPictureId === target.id && c.graphic?.kind === "callout"))) return rows;
  return [...rows.slice(0, -1), { ...row, end: goal }];
}

/** Offer a longer hold as an editable draft. A recorded change is an upper
 * bound for the text. Never retime the recording, the reveal or the words. */
export function numberHoldSuggestion(project: EditProject) {
  const row = project.transcript.at(-1);
  const proof = row?.numberReveal?.confirmationAt;
  if (!row || proof == null || !Number.isFinite(proof)) return;
  // Reuse the automatic checks on timing, review state, independent word
  // evidence, locked picture, original speech, and competing captions.
  const shown = settleCorrection(project, project.transcript);
  if (shown === project.transcript) return;
  const until = shown.at(-1)!.end;
  const clip = project.clips.find(c => c.id === row.sourceClipId);
  if (!clip?.assetId || proof < clip.inPoint || proof >= clip.outPoint) return;
  const end = clip.start + proof - clip.inPoint;
  if (end <= until || end - row.end > 1.5 || end >= clip.start + clip.duration) return;
  const visual = project.sourceReviews?.find(r => r.assetId === clip.assetId)?.visualProtection;
  const digits = visual?.observedText?.filter(t =>
    t.confidence >= .8 && /^\d{1,3}$/.test(t.text)
  );
  const finalWord = row.words!.at(-1)!;
  if (visual?.coverage !== "complete" || !digits?.some(t =>
      Number(t.text) === Number(finalWord.text) && Math.abs(t.start - proof) <= .05 && t.end > proof
    ) || !digits.some(t =>
      Number(t.text) !== Number(finalWord.text) && Math.abs(t.end - proof) <= .05 &&
      t.start <= row.end - clip.start + clip.inPoint
    )) return;
  // A new picture or graphic in the extra interval invalidates the option.
  if (project.clips.some(c => c !== clip && c.track !== "audio" &&
      c.start < end && c.start + c.duration > row.end &&
      !(c.answerPictureId === clip.id && c.graphic?.kind === "callout"))) return;
  return { id: row.id, end, previewAt: (until + end) / 2 };
}

/** Present legacy, machine-generated retakes consistently in preview and export.
 * A saved row must still match its original source words and mapped interior
 * clocks. Manual edits, missing source evidence and independent timings win. */
export function projectDisplayCaptions(project: EditProject) {
  if (!project.sourceSpeech?.length) return project.transcript;
  const matchesSource = (rows: TranscriptSegment[]) => {
    const clip = project.clips.find(c => c.id === rows[0].sourceClipId);
    const speech =
      clip && project.sourceSpeech?.find(s => s.assetId === clip.assetId);
    if (!clip || !speech) return false;
    const sourceTime = (time: number) =>
      clip.inPoint + (time - clip.start) * (clip.speed ?? 1);
    return rows.every((row, i) => {
      if (!row.id?.startsWith("chat-caption-")) return false;
      const origins = speech.segments.filter(s => row.id.endsWith("-" + s.id));
      const [origin] = origins;
      if (
        origins.length !== 1 ||
        origin.text !== row.text ||
        origin.words?.length !== row.words!.length
      )
        return false;
      return row.words!.every((word, k) => {
        const source = origin.words![k];
        // The first onset and last release can have waveform support. Neither
        // exterior edge is changed when moving the two internal breaks.
        return (
          word.text === source.text &&
          ((i === 0 && k === 0) ||
            Math.abs(sourceTime(word.start) - source.start) <= 0.001) &&
          ((i === rows.length - 1 && k === row.words!.length - 1) ||
            Math.abs(sourceTime(word.end) - source.end) <= 0.001)
        );
      });
    });
  };
  return settleCorrection(project, groupMeasuredPhrases(
    groupRetakeCaptions(project.transcript, matchesSource),
    matchesSource
  ));
}

/** Only newly generated display captions use these corroborated edges. Keep the
 * source transcript and any independently timed caption intact. */
export function waveformAlignedSpeechCaptions(
  assetId: string,
  sourceSegments: TranscriptSegment[],
  waveform?: { peaks: Float32Array; duration: number }
): TranscriptSegment[] {
  const usedIds = new Set(sourceSegments.map(segment => segment.id));
  const segments = groupMeasuredPhrases(
    groupRetakeCaptions(
      sourceSegments.flatMap(segment => splitSpokenCorrection(segment, usedIds)),
      () => true
    ),
    () => true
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
