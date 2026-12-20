import type { Asset, EditProject, TimelineClip, TranscriptWord } from "./workspace";
import { isAutonomousSpeechSource, type SourceSpeech } from "./source-speech";
import { needsMultilingualReview } from "./analyzer-speech";
import { captionOwner } from "./caption-ownership";
import { normalizeTranscriptWords } from "./transcript-timing";
import { effectiveTimelineClips, timelineTrackGain } from "./timeline-mixer";

export interface EditorialSpeechEvidence {
  clipId: string;
  assetId: string;
  /** Current timeline seconds, including this occurrence's trim and speed. */
  start: number;
  end: number;
  sourceStart: number;
  sourceEnd: number;
  text: string;
  speaker?: string;
  partial: boolean;
  words: TranscriptWord[];
  /** Zero-based slots in this projected row. Never substitute caption
   * text for a measured word or infer a new boundary from display timing. */
  provisionalWords?: { wordIndex: number; reason: string }[];
}

const letters = (s: string) => s.normalize("NFC").toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
// A close spelling or inflection, bounded by two exact words on each side.
// Be conservative about translations, deletions, paraphrases and abbreviations.
function nearbySpelling(a: string, b: string) {
  const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "");
  const x = plain(a), y = plain(b);
  if (x === y || ![x, y].every(s => /^\p{L}{4,32}$/u.test(s))) return false;
  const second = Array.from(y);
  if (x.length === y.length)
    return Array.from(x).filter((letter, i) => letter !== second[i]).length <= 2;
  return Math.abs(x.length - y.length) <= 2 && (x.startsWith(y) || y.startsWith(x));
}

/** Advisory differences on one occurrence. A caption can be translated,
 * condensed or deliberately stylized. Neither track verifies the other. */
export function provisionalSpeechWords(
  project: EditProject, clip: TimelineClip, source: SourceSpeech | undefined, assets: readonly Asset[] = []
) {
  const flags = new Map<number, "wording" | "question">();
  const speed = clip.speed ?? 1;
  if (!project.transcript?.length || !source || !needsMultilingualReview(source) ||
      (!source.provenance && !(source.range && source.parentSpeechRecordId?.trim())) ||
      source.assetId !== clip.assetId || !(speed > 0) || clip.muted || clip.volume === 0 || timelineTrackGain(project, clip) === 0 ||
      project.clips.filter(c => c.id === clip.id).length !== 1) return flags;
  const others = effectiveTimelineClips(project).filter(c => {
    if (c.id === clip.id || !c.assetId || c.graphic || c.muted || c.volume === 0 || !timelineTrackGain(project, c))
      return false;
    // An automatic accent cannot turn its own title into a two-speaker scene.
    // Unknown audio and other takes still require explicit caption ownership.
    const asset = assets.find(a => a.id === c.assetId);
    return !asset || asset.kind !== "audio" || isAutonomousSpeechSource(asset) ||
      project.sourceSpeech?.some(s => s.assetId === c.assetId);
  });
  const sourceTime = (time: number) => clip.inPoint + (time - clip.start) * speed;
  const captions = project.transcript.filter(c =>
    c.start >= clip.start && c.end <= clip.start + clip.duration + 1e-6 &&
    c.end > c.start && c.end - c.start <= 8 && c.text.length <= 240 &&
    captionOwner(project, c)?.id === clip.id &&
    (c.sourceClipId || !others.some(o => o.start < c.end && o.start + o.duration > c.start))
  ).sort((a, b) => a.start - b.start);
  if (!captions.length || captions.some((c, i) => i && c.start < captions[i - 1].end)) return flags;
  const tokens = captions.flatMap(c => {
    const start = sourceTime(c.start), end = sourceTime(c.end);
    if (/[[\]()♪♫]/u.test(c.text)) return [{ text: "", start, end }];
    return letters(c.text).map(text => ({ text, start, end }));
  });
  const words = source.segments.flatMap(s => {
    if (s.start < clip.inPoint - 1e-6 || s.end > clip.outPoint + 1e-6) return [];
    return (normalizeTranscriptWords(s.text, s.words) ?? []).map(w => {
      const parts = letters(w.text);
      return { ...w, key: parts.length === 1 ? parts[0] : "", question: /[¿?]/u.test(s.text) };
    });
  });
  if (!words.length || words.some((w, i) => i && w.start < words[i - 1].end)) return flags;
  let first = 0;
  for (const [i, word] of words.entries()) {
    while (first < tokens.length && tokens[first].end <= word.start) first++;
    const overlaps = (a: number, b: number) => {
      const w = words[a], t = tokens[b];
      return w && t && Math.min(w.end, t.end) - Math.max(w.start, t.start) >= (w.end - w.start) / 2;
    };
    for (let j = first; j < tokens.length && tokens[j].start < word.end; j++) {
      if (!overlaps(i, j) || !nearbySpelling(word.key, tokens[j].text)) continue;
      const same = (a: number, b: number) =>
        overlaps(a, b) && words[a].key && words[a].key === tokens[b].text;
      const before = same(i - 2, j - 2) && same(i - 1, j - 1);
      // The speaker can repeat the last short lead-in after a hesitation.
      const restart = tokens[j - 1]?.text === tokens[j - 2]?.text &&
        same(i - 2, j - 3) && same(i - 1, j - 2);
      if ((before || restart) && same(i + 1, j + 1) && same(i + 2, j + 2))
        flags.set(word.start, "wording");
    }
  }
  // An explicit tag question can change meaning without changing a letter.
  // Require the whole tail and its lead-in in a single fully timed cue.
  let cursor = 0;
  for (const c of captions) {
    const tag = /[,،]\s*¿([^?¿]+)\?\s*$/u.exec(c.text);
    if (!tag || /[[\]()♪♫]/u.test(c.text)) continue;
    const n = letters(tag[1]).length;
    const tail = letters(c.text).slice(-n - 2);
    if (!n || n > 4 || tail.length !== n + 2) continue;
    const start = sourceTime(c.start), end = sourceTime(c.end);
    while (cursor < words.length && words[cursor].start < start - 1e-6) cursor++;
    const from = cursor;
    while (cursor < words.length && words[cursor].end <= end + 1e-6) cursor++;
    const inside = words.slice(Math.max(from, cursor - tail.length), cursor);
    if (tail.every((v, i) => v === inside[i]?.key) && !inside.some(w => w.question || /[¿?]/u.test(w.text)))
      for (const w of inside.slice(-n))
        flags.set(w.start, "question");
  }
  return flags;
}

/** Measured speech is still useful when captions are burned in or disabled.
 * Projecting it once avoids asking the planner to infer a second timeline clock.
 * Gaps in ASR are not returned as silence. No observations or words are invented. */
export function buildEditorialSpeechEvidence(project: EditProject, assets: readonly Asset[] = []) {
  const evidence: EditorialSpeechEvidence[] = [];
  if (!Number.isFinite(project.duration) || project.duration <= 0)
    return evidence;
  for (const clip of effectiveTimelineClips(project)) {
    if (
      !clip.assetId ||
      clip.graphic ||
      clip.transitionHandle ||
      clip.muted ||
      clip.volume === 0 ||
      timelineTrackGain(project, clip) === 0
    )
      continue;
    const speed = clip.speed ?? 1;
    if (
      ![clip.start, clip.duration, clip.inPoint, clip.outPoint, speed].every(
        Number.isFinite
      ) ||
      clip.duration <= 0 ||
      speed <= 0
    )
      continue;
    const sourceEnd = Math.min(
      clip.outPoint,
      clip.inPoint + clip.duration * speed
    );
    const mapTime = (time: number) =>
      clip.start + (time - clip.inPoint) / speed;
    const speech = project.sourceSpeech?.find(
      s => s.assetId === clip.assetId && s.provenance?.humanReview?.status !== "rejected"
    );
    const flags = provisionalSpeechWords(project, clip, speech, assets);
    for (const segment of speech?.segments ?? []) {
      if (
        ![segment.start, segment.end].every(Number.isFinite) ||
        segment.end <= segment.start ||
        !segment.text.trim()
      )
        continue;
      const start = Math.max(0, mapTime(Math.max(clip.inPoint, segment.start)));
      const end = Math.min(
        project.duration,
        mapTime(Math.min(sourceEnd, segment.end))
      );
      if (start >= end) continue;
      const sourceStart = clip.inPoint + (start - clip.start) * speed;
      const sourceOut = clip.inPoint + (end - clip.start) * speed;
      const sourceWords = (segment.words ?? []).filter(
        word =>
          Number.isFinite(word.start) &&
          Number.isFinite(word.end) &&
          word.end > word.start &&
          word.start >= sourceStart - 0.000001 &&
          word.end <= sourceOut + 0.000001
      );
      const words = sourceWords.map(word => ({
        text: word.text,
        start: Math.max(start, mapTime(word.start)),
        end: Math.min(end, mapTime(word.end)),
      }));
      const provisionalWords = sourceWords.flatMap((w, wordIndex) => {
        const reason = flags.get(w.start);
        return reason ? [{
          wordIndex,
          reason: reason === "wording"
            ? "Caption spelling differs. Keep the timing. Verify before quoting or highlighting."
            : "Captions mark a question. Verify before quoting the recognition as a statement.",
        }] : [];
      });
      evidence.push({
        clipId: clip.id,
        assetId: clip.assetId,
        start,
        end,
        sourceStart,
        sourceEnd: sourceOut,
        text: segment.text,
        ...(typeof segment.speaker === "string" && segment.speaker.trim()
          ? { speaker: segment.speaker.trim().slice(0, 100) }
          : {}),
        partial:
          sourceStart > segment.start + 0.000001 ||
          sourceOut < segment.end - 0.000001,
        words,
        ...(provisionalWords.length ? { provisionalWords } : {}),
      });
    }
  }
  return evidence.sort(
    (a, b) =>
      a.start - b.start || a.end - b.end || a.clipId.localeCompare(b.clipId)
  );
}
