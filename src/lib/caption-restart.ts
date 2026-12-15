import { sourceRecognitionStamp } from "@contracts/analyzer-speech";
import { captionLines, getCaptionPreset } from "@contracts/editor-presets";
import { MAX_SPEECH_RELEASE } from "@contracts/speech-cut-boundaries";
import type { SourceSpeech } from "@contracts/source-speech";
import type { EditProject, TranscriptSegment } from "@contracts/workspace";
import type { TimelineWaveform } from "./timeline-media";

function exact(row?: TranscriptSegment) {
  if (!row) return false;
  const words = row.words;
  return !!words?.length && !row.speaker && !row.emphasis &&
    row.start === words[0].start && row.end === words.at(-1)!.end &&
    row.text === words.map(w => w.text).join(" ") &&
    words.every((w, i) => w.end > w.start && (!i || w.start >= words[i - 1].end));
}

/** New Auto-edit display captions only. Leave registered source, cut evidence,
 * and previously authored or approved captions on their own clocks. */
export function captionRestarts(source: SourceSpeech, wave?: TimelineWaveform) {
  const { segments } = source;
  if (!wave?.periodicity || wave.peaks.length !== wave.periodicity.length ||
    !automaticEnglish(source)) return segments;

  const { peaks, periodicity, duration } = wave;
  const step = duration / peaks.length;
  if (!(step > 0.016 && step <= 0.017)) return segments;
  const bin = (t: number) => Math.round(t / step);
  const at = (i: number) => Math.round(i * step * 1000) / 1000;
  const pitched = (i: number, threshold: number) =>
    peaks[i] >= 0.025 && periodicity[i] >= threshold;
  const quiet = (i: number, j: number) => peaks.subarray(i, j).every(p => p < 0.025);
  const startOfVoice = (i: number, end: number) => {
    for (; i + 2 < end; i++)
      if (pitched(i, 68) && pitched(i + 1, 68) && pitched(i + 2, 68)) return i;
  };
  const display: TranscriptSegment[] = [];
  for (let i = 0; i < segments.length; i++) {
    const row = segments[i];
    display.push(row);
    if (!exact(row) || row.start < 0 || row.end > duration) continue;
    const words = row.words!;
    // A separated count has independently audible pulses. Require a consistent
    // step and at least two measured restarts. Never move the opening number.
    if (words.length >= 3 && words.every(w => /^\d{1,2}[,.!?]?$/.test(w.text))) {
      const counts = words.map(w => parseInt(w.text, 10));
      const delta = counts[1] - counts[0];
      if (Math.abs(delta) !== 1 || counts.some((n, k) => k && n !== counts[k - 1] + delta)) continue;
      const timed = words.map((w, k) => {
        if (!k || w.start - words[k - 1].end < 0.15 || w.end - w.start > 1.5) return w;
        const from = bin(w.start), to = bin(w.end);
        let edge = from;
        while (edge < to && peaks[edge] < 0.025) edge++;
        if (edge - from < 11 || to - edge < 8 ||
          startOfVoice(edge, Math.min(to, edge + 10)) === undefined) return w;
        return { ...w, start: at(edge - 2) };
      });
      if (timed.filter((w, k) => w !== words[k]).length >= 2)
        display[display.length - 1] = { ...row, words: timed };
      continue;
    }

    const prior = segments[i - 1];
    if (!prior || !/[.!?]$/.test(prior.text) || row.start - prior.end < 0.4 ||
      !/^[A-Z][a-z]{0,3}$/.test(words[0].text)) continue;
    const from = bin(row.start);
    const end = bin(words[0].end);
    // Leading short word stretched through a near-quiet handle followed by
    // a noisy attack. Require a voiced run inside the original interval.
    if (words.length >= 3 && words[0].text.toLowerCase() !== words[1].text.toLowerCase() &&
      end - from >= 90 && end - from <= 300 &&
      quiet(from, end - 36) && words[1].start === words[0].end) {
      const voice = startOfVoice(from, end);
      if (voice !== undefined && end - voice <= 18) {
        const start = at(voice - 4);
        display[display.length - 1] = {
          ...row, start, words: [{ ...words[0], start }, ...words.slice(1)],
        };
      }
      continue;
    }

    // Two isolated short words can span a long noise bed before a clear
    // phrase. Require a level dip, a new sustained periodic signal, and
    // continuation into ordinary word timing. Reject earlier sustained tones.
    const second = segments[i + 1], rest = segments[i + 2];
    if (words.length !== 1 || !exact(second) || !exact(rest) ||
      second.words!.length !== 1 || rest.words!.length < 3 ||
      !/^[a-z]{1,4}$/.test(second.text) || !/^[a-z]/.test(rest.text) ||
      row.text.toLowerCase() === second.text || second.text === rest.words![0].text ||
      second.start !== row.end || second.end !== rest.start || rest.end > duration ||
      row.end - row.start < 2 || second.end - second.start < 2 ||
      rest.start - row.start > 8 || rest.words![0].end - rest.start > 0.6) continue;
    const join = bin(rest.start);
    const voice = startOfVoice(from, join);
    if (voice === undefined || join - voice < 14 || join - voice > 38 ||
      periodicity.subarray(voice, join).filter(v => v >= 80).length < (join - voice) * 0.75 ||
      startOfVoice(join, bin(rest.words![0].end)) === undefined) continue;
    const edge = voice - 2;
    const floor = Math.max(...peaks.subarray(edge - 12, edge));
    if (peaks.subarray(from, edge).filter(p => p > 0.025).length < (edge - from) * 0.8 ||
      periodicity.subarray(from, edge).some(v => v >= 80) ||
      floor > 0.10 || Math.max(...peaks.subarray(edge, edge + 5)) < Math.max(0.08, floor * 4) ||
      peaks.subarray(edge, edge + 12).filter(p => p > floor * 2).length < 8) continue;
    // Keep both words in one display unit. The internal boundary is unknown.
    const lead = row.text + " " + second.text;
    const text = lead + " " + rest.text;
    const start = at(edge - 2);
    if (rest.end - start > 3.2 || text.length > 42) continue;
    display[display.length - 1] = {
      ...rest, text, start,
      words: [{ text: lead, start, end: rest.start }, ...rest.words!],
    };
    i += 2;
  }
  return display.some((row, i) => row !== segments[i]) ? display : segments;
}

function automaticEnglish(source: SourceSpeech) {
  const p = source.provenance;
  return p?.marking?.status === "verified" &&
    (!p.humanReview || p.humanReview.status === "not-reviewed") &&
    !source.parentSpeechRecordId &&
    sourceRecognitionStamp(source).localRecognition?.language === "en";
}

/** Once, at generation, before planning. Work on the new mapped lines only.
 * The display may outlive the last word. Speech evidence never changes. */
export function readableCaptionEnds(
  project: EditProject, source: SourceSpeech,
  original: TranscriptSegment[], cues: TranscriptSegment[],
  protection: { overlaps: (range: { start: number; end: number }) => boolean }
) {
  if (!automaticEnglish(source) || project.transcript.length || project.captionStyle ||
    project.captionAppearance || project.editStyleTemplate || project.referenceStyleBrief ||
    !cues.length || !Number.isFinite(project.duration)) return cues;
  const display = cues.slice();
  const previous = new Map(original.map(c => [c.id, c]));
  const sourceRows = new Map(source.segments.map(s => [s.id, s]));
  const preset = getCaptionPreset(undefined);
  const fps = project.frameRate ?? 30;
  for (const [i, cue] of cues.entries()) {
    const clip = project.clips.find(c => c.id === cue.sourceClipId);
    if (!clip || clip.assetId !== source.assetId || clip.track !== "video" ||
      clip.hidden || clip.muted || clip.locked || clip.transitionHandle || clip.shotTransition ||
      (clip.speed ?? 1) !== 1 || !exact(cue) || cue.start < clip.start ||
      cue.end > clip.start + clip.duration || !cue.id.startsWith("chat-caption-" + clip.id + "-")) continue;
    const old = previous.get(cue.id);
    if (!old || old.text !== cue.text || old.end !== cue.end) continue;
    const uncut = (line: TranscriptSegment) => {
      const key = "chat-caption-" + clip.id + "-";
      const row = sourceRows.get(line.id.slice(key.length));
      return line.id.startsWith(key) && row && row.text === line.text && exact(row) &&
        row.start >= clip.inPoint && row.end <= clip.inPoint + clip.duration;
    };
    if (!uncut(cue)) continue;

    // Recover only time lost by a measured later entrance. Leave the start
    // and every word untouched and stop before the next cue or layer cut.
    if (old.start < cue.start && cue.end - cue.start < 1 &&
      cue.words!.length >= 3 && cue.text.length >= 16) {
      let until = Math.min(project.duration, clip.start + clip.duration,
        cues[i + 1]?.start ?? Infinity, cue.end + MAX_SPEECH_RELEASE,
        cue.end + (cue.start - old.start));
      for (const other of project.clips)
        if (other !== clip && other.start + other.duration > cue.end)
          until = Math.min(until, other.start);
      const end = Math.floor(until * fps) / fps;
      if (end > cue.end && !protection.overlaps({ start: cue.end, end }))
        display[i] = { ...cue, end };
      continue;
    }

    // A seven-word decoder row can strand a single terminal word. Prefer
    // three measured predecessors with it, then two. No cross-pause joins.
    const lead = cues[i - 1];
    if (cue.words!.length !== 1 || cue.end - cue.start >= 0.75 ||
      !/^[a-z]+[.!?]$/.test(cue.text) || !lead || !exact(lead) ||
      lead.sourceClipId !== clip.id || lead.end !== cue.start ||
      lead.words!.length !== 7 || display[i - 1] !== lead ||
      lead.words!.some((w, j, all) => !/^[A-Za-z]+$/.test(w.text) ||
        (j > 0 && w.start !== all[j - 1].end)) ||
      protection.overlaps({ start: lead.start, end: cue.end })) continue;
    if (!uncut(lead)) continue;
    for (const n of [3, 2]) {
      const head = lead.words!.slice(0, -n);
      const tail = [...lead.words!.slice(-n), ...cue.words!];
      const join = tail[0].start;
      if (join - lead.start < 0.75 || cue.end - join < 0.75) continue;
      const [a, b] = [head, tail].map(group => group.map(w => w.text).join(" "));
      if ([a, b].some(text => captionLines(text, preset).includes("\n"))) continue;
      display[i - 1] = { ...lead, words: head, text: a, end: join };
      display[i] = { ...cue, words: tail, text: b, start: join };
      break;
    }
  }
  return display;
}
