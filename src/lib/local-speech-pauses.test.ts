import { describe, expect, it, vi } from "vitest";
import { LOCAL_PAUSE_RECOGNITION, LOCAL_SPEECH_MODEL } from "@contracts/local-speech-model";
import { sourceRecognitionStamp } from "@contracts/analyzer-speech";
import type { Asset, EditProject } from "@contracts/workspace";
import type { SourceSpeech } from "@contracts/source-speech";
import { confirmSpeechPause } from "./local-speech-pauses";
import { refreshBorrowedSpeech, sourceSpeechCache } from "./local-speech-cache";
import { localSpeechSegments, type LocalSpeechOutput } from "./local-speech-segments";

type Chunk = NonNullable<LocalSpeechOutput["chunks"]>[number];
const rate = LOCAL_SPEECH_MODEL.sampleRate;
const result = (chunks: Chunk[]) => ({ text: chunks.map(c => c.text).join(""), chunks });
function pulse(samples: Float32Array, start: number, end: number, frequency = 190) {
  for (let i = Math.round(start * rate); i < Math.round(end * rate); i++)
    samples[i] = .13 * Math.sin(i * 2 * Math.PI * frequency / rate);
}

function recording(offset = 0, phrase = "we found the shell on the long walk") {
  const edges = [7.28, 7.52, 7.82, 8, 8.4, 9.1, 9.32, 9.66, 10.02].map(t => t + offset);
  const words = phrase.split(" ").map((word, i): Chunk =>
    ({ text: " " + word, timestamp: [edges[i], edges[i + 1]] }));
  const audio = new Float32Array((17 + offset) * rate);
  pulse(audio, 8.06 + offset, 8.68 + offset);
  pulse(audio, 9.04 + offset, 9.22 + offset, 245);
  const read = vi.fn(async (samples: Float32Array): Promise<LocalSpeechOutput> => {
    const at = samples.byteOffset / (4 * rate);
    const right = at > 8 + offset;
    const pass = structuredClone(right ? words.slice(4) : words.slice(0, 4));
    if (right) {
      pass[0].timestamp = [8.98 + offset, 9.16 + offset];
      pass[1].timestamp[0] = 9.16 + offset;
    } else {
      pass[3].timestamp[1] = 8.54 + offset;
      pass[3].text += ".";
    }
    for (const w of pass) w.timestamp = [w.timestamp[0]! - at, w.timestamp[1]! - at];
    return result(pass);
  });
  return { audio, words, read };
}

describe("source-word release and the next attack", () => {
  it.each([[0, "we found the shell on the long walk"],
           [19, "then move the dial by one small step"]] as const)(
    "matches a measured pause at offset %i, preserving wording and outer edges",
    async (offset, line) => {
      const { audio, words, read } = recording(offset, line);
      const full = result(words);
      const before = structuredClone(full);
      const output = await confirmSpeechPause(audio, full, "en", read);
      expect(read.mock.calls.map(([clip]) => clip.length / rate)).toEqual([4, 4, 6, 6]);
      expect(read.mock.calls.every(([clip]) => clip.buffer === audio.buffer)).toBe(true);
      expect(full).toEqual(before);
      expect(output.text).toBe(full.text);
      expect(output.chunks!.slice(0, 3)).toEqual(words.slice(0, 3));
      expect(output.chunks!.slice(6)).toEqual(words.slice(6));
      expect(output.chunks!.slice(3, 6).map(w => w.timestamp)).toEqual([
        [8 + offset, 8.68 + offset], [8.98 + offset, 9.16 + offset], [9.16 + offset, 9.32 + offset],
      ]);
      const segments = localSpeechSegments(output, audio.length / rate);
      expect(segments.map(s => s.text)).toEqual([line.split(" ").slice(0, 4).join(" "), line.split(" ").slice(4).join(" ")]);
    }
  );

  it("does not start extra reads on ordinary, ambiguous, multilingual or edited timing", async () => {
    for (const variant of ["other", "phrase", "silence", "broken", "flat", "quiet", "short",
      "missing", "overlap", "joined", "negation", "number", "name", "long", "repeated", "many"]) {
      const { audio, words, read } = recording(variant === "many" ? 14 : 0);
      if (variant === "silence") audio.fill(0);
      if (variant === "broken") audio.fill(0, rate * 8.42, rate * 8.52);
      if (variant === "flat") pulse(audio, 8, 9.4);
      if (variant === "quiet") audio.fill(0, rate * 8.8);
      if (variant === "short") pulse(audio, 8.86, 9.04);
      if (variant === "missing") words[6].timestamp[0] = null;
      if (variant === "overlap") words[3].timestamp[1] = 8.42;
      if (variant === "joined") words[3].text = "shell";
      if (variant === "negation") words[2].text = " not";
      if (variant === "number") words[5].text = " 3.2";
      if (variant === "name") words[3].text = " Alice";
      if (variant === "long") words[4].text = " indoors";
      if (variant === "repeated") words[4].text = " the";
      if (variant === "many") {
        const first = recording();
        words.unshift(...first.words);
        audio.set(first.audio);
      }
      const full: LocalSpeechOutput = result(words);
      if (variant === "phrase") full.phraseStarts = [8.4];
      expect(await confirmSpeechPause(audio, full, variant === "other" ? "it" : "en", read), variant).toBe(full);
      expect(read, variant).not.toHaveBeenCalled();
    }
  });

  it("requires independent agreement on the word, flanks and next edge in both readings", async () => {
    for (const variant of ["error", "left", "extra", "next", "late", "earlier", "unknown", "omission"]) {
      const { audio, words, read } = recording();
      const full = result(words);
      const heard = async (samples: Float32Array) => {
        const crop = await read(samples);
        const row = crop.chunks!;
        if (read.mock.calls.length === 3) {
          if (variant === "error") throw Error("No crop");
          if (variant === "left") row[2].text = " this";
          if (variant === "extra") row.push({ text: " no", timestamp: [5.78, 5.94] });
        }
        if (read.mock.calls.length === 4) {
          if (variant === "next") row[0].timestamp[1] = row[1].timestamp[0] = .28;
          if (variant === "late") row[0].timestamp[0] = .19;
          if (variant === "earlier") row[0].timestamp[0] = 0;
          if (variant === "unknown") row[0].timestamp[0] = null;
          if (variant === "omission") row.shift();
        }
        return result(row);
      };
      expect(await confirmSpeechPause(audio, full, "en", heard), variant).toBe(full);
    }
  });

  it("accepts only local English stamps and never refreshes attached or borrowed pauses", async () => {
    const project = { id: "new", clips: [], transcript: [] } as unknown as EditProject;
    const saved = {
      assetId: "a", localRecognition: { language: "en", revision: LOCAL_PAUSE_RECOGNITION },
      provenance: { recordId: "local", origin: "ai-assisted", operation: "transcription",
        provider: "Local browser", model: LOCAL_SPEECH_MODEL.id },
      segments: [{ id: "one", text: "the words stay", start: 2, end: 4 }],
    } as SourceSpeech;
    expect(sourceRecognitionStamp(saved)).toEqual({ localRecognition: saved.localRecognition });
    expect(sourceRecognitionStamp({ ...saved, localRecognition: {
      language: "es", revision: LOCAL_PAUSE_RECOGNITION,
    } })).toEqual({});
    for (const duration of [15, 60]) {
      const asset = { id: "a", status: "ready", duration } as Asset;
      const donor = { ...project, id: "prior", sourceSpeech: [saved] };
      expect(sourceSpeechCache(donor, asset)).toEqual({ saved, refresh: false });
      expect(sourceSpeechCache(project, asset, [donor])).toEqual({ saved, refresh: false });
    }
    expect(await refreshBorrowedSpeech(async () => saved)).toBe(saved);
  });
});
