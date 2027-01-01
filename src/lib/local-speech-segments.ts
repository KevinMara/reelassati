import type { TranscriptSegment } from "@contracts/workspace";

export interface LocalSpeechOutput {
  text: string;
  /** Existing word clocks marking a recovered change of language or pause. */
  phraseStarts?: number[];
  chunks?: Array<{ text: string; timestamp: [number | null, number | null] }>;
}

/** Preserve measured word boundaries; never manufacture timestamps for missing words. */
export function localSpeechSegments(
  output: LocalSpeechOutput,
  duration: number
): TranscriptSegment[] {
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Invalid speech source duration.");
  if (
    !output ||
    typeof output.text !== "string" ||
    (output.chunks !== undefined && !Array.isArray(output.chunks))
  ) {
    throw new Error(
      "The local model returned an invalid transcript. No paid fallback was started."
    );
  }
  const chunks = output.chunks ?? [];
  const joined = new Set<{ text: string; start: number; end: number }>();
  const measured = chunks.flatMap((chunk, index) => {
    if (
      !chunk ||
      typeof chunk.text !== "string" ||
      !Array.isArray(chunk.timestamp) ||
      chunk.timestamp.length !== 2
    ) {
      throw new Error(
        `The local model returned speech without usable word timings (word ${index + 1}: malformed timestamp). No paid fallback was started.`
      );
    }
    const text = chunk.text.trim();
    if (!text) return [];
    const [start, rawEnd] = chunk.timestamp;
    const end =
      rawEnd === null || !Number.isFinite(rawEnd)
        ? NaN
        : Math.min(duration, rawEnd);
    if (
      start === null ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start ||
      (end === start && rawEnd !== start)
    ) {
      throw new Error(
        `The local model returned speech without usable word timings (word ${index + 1}: start=${String(start)}, end=${String(rawEnd)}, source=${duration}s). No paid fallback was started.`
      );
    }
    const word = { text, start, end };
    // Keep an explicit boundary in either spelling. Never attach a loose
    // symbol or a bullet just because the two clocks happen to touch.
    if (index && !/^\s/u.test(chunk.text) && !/\s$/u.test(chunks[index - 1].text))
      joined.add(word);
    return [word];
  });
  if (output.text.trim() && !measured.length)
    throw new Error(
      "The local model returned speech without usable word timings. No paid fallback was started."
    );
  // Whisper's word decoder joins chunks into the full transcript. Whitespace
  // can differ across languages, but missing words must never be silently lost.
  const withoutSpacing = (text: string) =>
    text.normalize("NFC").replace(/\s/gu, "");
  if (
    withoutSpacing(measured.map(word => word.text).join("")) !==
    withoutSpacing(output.text)
  ) {
    throw new Error(
      "The local model returned incomplete word timings. No paid fallback was started."
    );
  }
  if (
    measured.some(
      (word, index) =>
        index > 0 &&
        (word.start < measured[index - 1].start ||
          word.end < measured[index - 1].end)
    )
  )
    throw new Error(
      "The local model returned unordered word timings. No paid fallback was started."
    );
  // An entire cue of separate words piled onto one instant, another
  // collapse at a distant tick, and a high fraction of missing durations
  // cannot support timed captions or prose cuts. Count lexical boundaries,
  // never punctuation or the attached pieces of an individual word.
  let run = 0, collapsed = 0, tick = 0;
  let firstPair: number | undefined, firstCue: number | undefined;
  let repeated = false;
  for (const word of measured) {
    if (word.end !== word.start || joined.has(word) ||
        !/^\p{L}[\p{L}\p{M}'’]*[.!?,…।]?$/u.test(word.text)) {
      run = 0;
      continue;
    }
    run = tick === word.start ? run + 1 : 1;
    tick = word.start;
    collapsed++;
    if (run === 2) {
      firstPair ??= tick;
      if (firstCue !== undefined && tick - firstCue >= 1) repeated = true;
    }
    if (run === 7) {
      firstCue ??= tick;
      if (firstPair !== undefined && tick - firstPair >= 1) repeated = true;
    }
  }
  if (repeated && collapsed * 5 >= measured.length)
    throw new Error("The local speech model returned repeated collapsed word timings. No paid fallback was started.");

  // DTW can place several lexical tokens at the same measured instant. Retain
  // every token as one indivisible multiword entry with the adjacent measured
  // interval; never invent an internal boundary or emit a zero-length cut.
  const timed: typeof measured = [];
  let pending: typeof measured = [];
  const joinText = (parts: string[]) =>
    parts.join(" ").replace(/\s+([,.;:!?…])/gu, "$1");
  for (const word of measured) {
    if (word.end === word.start) {
      pending.push(word);
      continue;
    }
    timed.push(
      pending.length
        ? {
            text: joinText([...pending.map(item => item.text), word.text]),
            start: pending[0].start,
            end: word.end,
          }
        : word
    );
    pending = [];
  }
  if (pending.length) {
    const previous = timed.at(-1);
    if (!previous)
      throw new Error(
        "The local model returned speech without usable word timings. No paid fallback was started."
      );
    previous.text = joinText([
      previous.text,
      ...pending.map(item => item.text),
    ]);
    previous.end = pending.at(-1)!.end;
  }
  const segments: TranscriptSegment[] = [];
  const starts = new Set(output.phraseStarts);
  // A decoder chunk like ",000" continues the preceding number. Keep both
  // measured outer edges as one selectable word, including for word captions.
  // Count the original slots so an in-cue join cannot pull in the next phrase.
  const words: typeof timed = [];
  const slots = [0];
  const faithfulSpacing = chunks.map(c => c.text).join("").trim() === output.text.trim();
  const number = /^[+\-−\p{Sc}]?\p{Nd}+(?:[.,٫٬．，]\p{Nd}+)*$/u;
  // A recognizer can emit a single dotted word as several timed pieces.
  // Never add a space or a caption break inside it when both the exact
  // spelling and the touching clocks confirm attachment. No link inference.
  const dotted = (head: string, part: string) => {
    if (!part.startsWith(".") || head.length + part.length > 96) return false;
    const label = /^[a-zA-Z][a-zA-Z0-9-]{0,61}[a-zA-Z0-9]$/;
    return head.split(".").every(piece => label.test(piece)) &&
      part.slice(1).replace(/[.,;:!?]$/u, "").split(".").every(piece =>
        /^[a-z]/.test(piece) && label.test(piece));
  };
  for (const [i, word] of timed.entries()) {
    const previous = words.at(-1);
    const attached = faithfulSpacing && joined.has(word);
    if (
      previous && previous.end === word.start && !starts.has(word.start) &&
      ((number.test(previous.text) &&
        (/^(?:[.,٫٬．，]\p{Nd}+)+[%٪％\p{Sc}]?[.,;:!?…。！？،؟]?$/u.test(word.text) ||
          (attached && /^[%٪％][.,;:!?…。！？،؟]?$/u.test(word.text)))) ||
        (attached && dotted(previous.text, word.text)) ||
        (attached && previous.text.length + word.text.length <= 64 &&
          /^\p{L}[\p{L}\p{M}]*(?:[-‐‑]\p{L}[\p{L}\p{M}]*)*$/u.test(previous.text) &&
          /^[-‐‑]\p{L}[\p{L}\p{M}]*[.,;:!?…。！？،؟]?$/u.test(word.text)))
    ) {
      previous.text += word.text;
      previous.end = word.end;
    } else words.push(word);
    slots[words.length] = i + 1;
  }
  const newPhrase = (i: number) =>
    i === words.length || starts.has(words[i].start) || /[.!?]$/.test(words[i - 1].text);
  const terminalNegative = (text: string) => {
    const word = text.replace(/^[“‘"'«]+|[”’"'».,:;!?…]+$/gu, "");
    return /^(?:no|not|none|never|neither|cannot|[a-z]+n['’]t|non|mai|nessun[ao]?|nulla|niente|neppure|nemmeno|neanche)$/i.test(word);
  };
  for (let index = 0; index < words.length;) {
    let end = index + 1;
    while (
      end < words.length &&
      slots[end + 1] - slots[index] <= 7 &&
      words[end].end - words[index].start < 3.2 &&
      !newPhrase(end)
    )
      end++;
    // When the seven-word limit alone would leave a one-word flash, split
    // the recovered phrase between two measured words instead. Keep a
    // terminal negation at its measured onset: moving it into that earlier
    // line can reveal the opposite of what has been heard so far.
    if (starts.size && !newPhrase(end) && slots[end + 1] - slots[index] > 7 &&
        newPhrase(end + 1) && words[end].end - words[end].start < 0.75 &&
        !terminalNegative(words[end].text))
      end = index + Math.ceil((end - index) / 2);
    const group = words.slice(index, end);
    segments.push({
      id: crypto.randomUUID(),
      text: group.map(w => w.text).join(" "),
      start: group[0].start,
      end: group.at(-1)!.end,
      words: group,
    });
    index = end;
  }
  return segments;
}
