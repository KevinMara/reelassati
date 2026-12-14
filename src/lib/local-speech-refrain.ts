import { LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import type { SourceReview } from "@contracts/source-review";
import type { LocalSpeechOutput } from "./local-speech-segments";
import { isItalianSpeech, ITALIAN_RANGE } from "./local-speech-range";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
type Caption = { start: number; end: number; text: string; region: string };
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const token = (word?: Chunk) => word?.text.trim().toLowerCase();
const join = (words: Chunk[]) => words.map(w => w.text).join("");

/** These are visual witnesses, never a decoding prompt or a caption source. */
export function transcriptionWitnesses(review?: SourceReview): Caption[] {
  const view = review?.visualProtection;
  if (review?.captions !== "present" || view?.coverage !== "complete")
    return [];
  return view.observedText.flatMap(t => {
    const region = view.regions.find(
      r =>
        r.id === t.regionId &&
        r.kind === "text" &&
        r.confidence >= 0.85 &&
        r.start <= t.start &&
        r.end >= t.end
    );
    if (
      !region ||
      !(t.confidence >= 0.88) ||
      t.end - t.start > 4 ||
      t.text.length > 100
    )
      return [];
    return [{ start: t.start, end: t.end, text: t.text, region: region.id }];
  });
}

// A single, repeated contraction inside an otherwise identical four-word
// phrase. Exclude digits, names, negations, punctuation and ambiguous lines.
function repeatedMismatch(words: Chunk[], witnesses: Caption[]) {
  const groups = new Map<
    string,
    {
      index: number;
      from: number;
      to: number;
      before: string;
      next: string;
      original: string;
      alternative: string;
      line: Caption;
      conjunction: boolean;
    }[]
  >();
  for (let i = 2; i < words.length - 1; i++) {
    const [a, b, c, d] = words.slice(i - 2, i + 2);
    const from = a.timestamp[0],
      to = d.timestamp[1];
    if (
      from === null ||
      to === null ||
      !(from >= 0 && to > from && to - from < 2) ||
      [a, b, c, d].some(
        w =>
          w.timestamp[0] == null ||
          w.timestamp[1] == null ||
          !(w.timestamp[0] < w.timestamp[1])
      ) ||
      !/^ [a-z]{4,10}$/.test(c.text) ||
      !/^ [a-z]{2,5}$/.test(b.text) ||
      !/^ [a-z]{2,5}$/.test(d.text)
    )
      continue;
    const before = token(a) + " " + token(b),
      next = token(d)!;
    const original = token(c)!;
    const lines = witnesses.filter(
      t =>
        t.start <= from + 0.12 &&
        t.end >= to - 0.12 &&
        t.end > from &&
        t.start < to
    );
    if (lines.length !== 1) continue;
    const line = lines[0];
    const parts = line.text.trim().toLowerCase().split(/\s+/);
    const conjunction =
      parts[0] === "e" && parts.slice(1, 3).join(" ") === before;
    if (conjunction) parts.shift();
    const alternative = parts[2];
    if (
      parts.slice(0, 2).join(" ") !== before ||
      parts[3] !== next ||
      !alternative ||
      !/^[a-z]{6,14}$/.test(alternative) ||
      alternative.length <= original.length ||
      alternative.length > original.length + 4 ||
      !alternative.endsWith(original.slice(-2)) ||
      !alternative.includes(original[0]) ||
      /^(?:nessun|niente|neppure|nemmen|alcun|senza|nessuna)/.test(alternative)
    )
      continue;
    const key = [line.region, before, original, alternative, next].join("|");
    const group = groups.get(key) ?? [];
    group.push({
      index: i,
      from,
      to,
      before,
      next,
      original,
      alternative,
      line,
      conjunction,
    });
    groups.set(key, group);
  }
  const eligible = [...groups.values()].filter(
    g =>
      g.length === 3 &&
      g.every(
        (x, i) =>
          !i ||
          (x.line.start >= g[i - 1].line.end &&
            x.from - g[i - 1].to > 0.5 &&
            x.from - g[i - 1].to < 6)
      )
  );
  return eligible.length === 1 ? eligible[0] : undefined;
}

/** Require two spontaneous, time-aligned acoustic readings of the *full*
 * alternative plus the same ending on the last independent crop. Only words
 * the recognizer produced can enter the transcript. Keep original cut units. */
export async function confirmRepeatedSpeech(
  baseline: LocalSpeechOutput,
  audio: Float32Array,
  language: string,
  witnesses: Caption[] | undefined,
  recognize: (x: Float32Array) => Promise<LocalSpeechOutput>
): Promise<LocalSpeechOutput> {
  const words = baseline.chunks;
  if (
    !isItalianSpeech(language) ||
    !witnesses?.length ||
    !words ||
    audio.length > ITALIAN_RANGE.maxSeconds * rate ||
    join(words) !== baseline.text
  )
    return baseline;
  const rows = repeatedMismatch(words, witnesses);
  if (!rows || rows[0].from < 0.18) return baseline;
  const [first, second, last] = rows;
  const result = words.slice();
  try {
    for (const [group, from, until] of [
      [[first, second], first.from - 0.18, last.from - 0.08],
      [[last], last.from - 0.18, audio.length / rate],
    ] as const) {
      const reading = await recognize(
        audio.subarray(Math.round(from * rate), Math.round(until * rate))
      );
      const w = reading.chunks;
      if (!w || join(w) !== reading.text) return baseline;
      for (const row of group) {
        const { index, alternative, before, next } = row;
        const matches = w.flatMap((v, i) => {
          if (
            i < 2 ||
            token(w[i - 2]) + " " + token(w[i - 1]) !== before ||
            token(w[i + 1]) !== next
          )
            return [];
          const heard = token(v);
          const [a, b] = v.timestamp;
          if (
            !heard ||
            a == null ||
            b == null ||
            b <= a ||
            Math.abs(from + a - words[index].timestamp[0]!) > 0.085 ||
            Math.abs(from + b - words[index].timestamp[1]!) > 0.085
          )
            return [];
          if (
            heard !== alternative &&
            !(
              row === last &&
              heard.length >= 6 &&
              alternative.endsWith(heard) &&
              alternative.length - heard.length <= 2
            )
          )
            return [];
          return [i];
        });
        if (matches.length !== 1) return baseline;
        const i = matches[0];
        result[index] = { ...words[index], text: " " + alternative };
        const previousEnd = words[index - 3]?.timestamp[1];
        const e = w[i - 3];
        if (
          row === last &&
          row.conjunction &&
          token(e) === "e" &&
          token(words[index - 3]) !== "e" &&
          previousEnd != null &&
          e.timestamp[0] != null &&
          e.timestamp[1] != null &&
          e.timestamp[1] - e.timestamp[0] >= 0.08 &&
          Math.abs(from + e.timestamp[1] - row.from) <= 0.04 &&
          Math.abs(from + e.timestamp[0] - previousEnd) <= 0.04 &&
          previousEnd < row.from &&
          /[.!?]$/.test(words[index - 3].text)
        ) {
          result[index - 2] = {
            text: " E " + token(words[index - 2]),
            timestamp: [previousEnd, words[index - 2].timestamp[1]],
          };
        }
      }
    }
    return { text: join(result), chunks: result };
  } catch {
    return baseline;
  }
}
