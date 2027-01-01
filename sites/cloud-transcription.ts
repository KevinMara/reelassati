import {
  providerTranscriptSegments,
  type ProviderTranscript,
} from "../contracts/transcript-timing";
import { WRITING_LANGUAGES } from "../src/lib/languages";

/** Auto is an omitted hint, not a provider language. Scribe may return an
 * English name or ISO 639-3 while our selector sends a shorter language tag. */
export function transcriptionLanguage(
  value: unknown
): string | null | undefined {
  if (value === undefined || value === null) return;
  if (typeof value !== "string") return null;
  const name = value.trim().toLowerCase();
  if (!name || name === "auto" || name === "auto-detect") return;
  const selected = WRITING_LANGUAGES.find(
    ({ code, label }) =>
      name === code || label.toLowerCase().split(" — ").includes(name)
  );
  if (selected) return selected.code;
  if (!/^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?$/.test(name))
    return null;
  try {
    const code = new Intl.Locale(name).language;
    if (
      code &&
      new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(
        code
      )
    )
      return code;
  } catch {
    // Invalid/unknown hints never authorize a purchase.
  }
  return null;
}

type Transcript = ProviderTranscript & {
  language?: unknown;
  language_code?: unknown;
};
type TimedText = {
  word?: unknown;
  text?: unknown;
  start?: unknown;
  end?: unknown;
};

/** Compare the provider's full reading with its measured parts. Keep vowel
 * marks and numeric separators even when the provider splits them off.
 * Recompose after joining so a detached combining accent remains meaningful. */
function timedReading(text: string) {
  const folded = text.normalize("NFKC").toLocaleLowerCase("en");
  if (!/[\p{L}\p{N}]/u.test(folded)) return "";
  const parts = folded.match(
    /[\p{L}\p{M}\p{N}]|(?<![\p{L}\p{M}])[.,\u066b\u066c](?=\s*\p{Nd})/gu
  );
  return (parts ?? []).join("").normalize("NFC");
}

/** A paid timestamped transcript needs a complete, measured representation.
 * A segment may still be useful when word timings are unavailable and vice versa. */
export function cloudTranscript(
  result: Transcript,
  duration: number,
  offset: number,
  requested?: string
) {
  const valid = (row: TimedText) =>
    typeof row?.start === "number" &&
    row.start >= 0 &&
    typeof row.end === "number" &&
    row.end > row.start &&
    row.end <= duration + 0.001;
  const words = Array.isArray(result.words) ? result.words : [];
  const segments = Array.isArray(result.segments) ? result.segments : [];
  const text = typeof result.text === "string" ? result.text : "";
  const displayed = (items: TimedText[]) =>
    items
      .map(row =>
        typeof row?.word === "string"
          ? row.word
          : typeof row?.text === "string"
            ? row.text
            : ""
      )
      .join(" ");
  const expected =
    timedReading(text) ||
    timedReading(displayed(segments)) ||
    timedReading(displayed(words));
  if (!expected) return { segments: [] };
  if (
    requested &&
    [result.language, result.language_code].some(label => {
      const reported = transcriptionLanguage(label);
      return reported && reported !== requested;
    })
  )
    return {
      error:
        "The detected speech language differs from your selection. Check the language or use auto-detect.",
    };
  for (const rows of [segments, []]) {
    if (!rows.every(valid)) continue;
    const measured = providerTranscriptSegments(
      { segments: [...rows], words: words.filter(valid) },
      duration,
      offset
    );
    if (
      measured.every((row, i) => !i || row.start >= measured[i - 1].start) &&
      timedReading(displayed(measured)) === expected
    ) {
      // A matching segment can stand on its own without incorrect word highlights.
      for (const row of measured)
        if (
          row.words &&
          timedReading(displayed(row.words)) !== timedReading(row.text)
        )
          delete row.words;
      return { segments: measured };
    }
  }
  return {
    error:
      "The transcription is missing words or reliable timing. Check the recording and try again.",
  };
}
