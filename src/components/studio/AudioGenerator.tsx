import { useUiText } from "@/lib/i18n/ui";
import { useState } from "react";
import { CompactSelect } from "@/components/ui/compact-select";
import { platformApi } from "@/lib/platform-api";
import { useWorkspace } from "@/providers/workspace";
import {
  musicSecondsLimit,
  soundEffectCredits,
  SOUND_EFFECT_PROMPT_LIMIT,
} from "../../../contracts/audio-generation";

export function AudioGenerator({
  onGenerate,
  interruption,
}: {
  interruption?: string;
  onGenerate: (input: {
    kind: "music" | "sfx";
    seconds: number;
    text: string;
    acceptedCredits: number;
  }) => Promise<void>;
}) {
  const ui = useUiText();
  const { capabilities } = useWorkspace();
  const musicLimit = musicSecondsLimit(capabilities.specialistModels);
  const [kind, setKind] = useState<"music" | "sfx">("music");
  const [seconds, setSeconds] = useState(15);
  const [text, setText] = useState("");
  const [quote, setQuote] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const ready =
    kind === "music"
      ? capabilities.musicGeneration
      : capabilities.soundGeneration;
  async function submit() {
    setBusy(true);
    setMessage("");
    try {
      if (quote === null) {
        setQuote((await platformApi.quoteAudio(kind, seconds)).credits);
      } else {
        await onGenerate({ kind, seconds, text, acceptedCredits: quote });
        setMessage(
          ui(
            "Generation started. Your audio will appear in Generated files and Library."
          )
        );
        setQuote(null);
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not generate audio.");
      setQuote(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb-4 rounded-xl border border-border bg-background/50 p-3">
      <h3 className="mb-3 text-sm font-medium">
        {ui("Generate music & sound effects with AI")}
      </h3>
      <div className="grid min-w-0 gap-3">
        <CompactSelect
          aria-label={ui("Audio generation type")}
          disabled={busy}
          value={kind}
          onValueChange={value => {
            setKind(value as "music" | "sfx");
            setSeconds(s =>
              Math.min(value === "music" ? musicLimit : 30, Math.max(value === "music" ? 3 : 0.5, s))
            );
            setQuote(null);
          }}
          options={[
            { value: "music", label: "Instrumental music" },
            { value: "sfx", label: "Sound effect" },
          ]}
          className="w-full"
        />
        <textarea
          aria-label={ui("Describe generated audio")}
          disabled={busy}
          value={text}
          maxLength={kind === "sfx" ? SOUND_EFFECT_PROMPT_LIMIT : 4000}
          onChange={e => {
            setText(e.target.value);
            setQuote(null);
          }}
          placeholder={ui(
            "Describe mood, instruments, rhythm, or the sound you need…"
          )}
          rows={2}
          className="rounded-lg border border-border bg-surface p-2 text-sm"
        />
        <label className="text-sm">
          {ui("Seconds")}
          <input
            type="range"
            aria-label={ui("AI audio duration")}
            disabled={busy}
            min={kind === "music" ? 3 : 0.5}
            max={kind === "music" ? musicLimit : 30}
            step={0.5}
            value={seconds}
            onChange={e => {
              setSeconds(Number(e.target.value));
              setQuote(null);
            }}
            className="w-full accent-primary"
          />
          {seconds.toFixed(1)}s
        </label>
      </div>
      <button
        type="button"
        disabled={busy || !ready || !text.trim()}
        onClick={() => void submit()}
        className="mt-3 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-40"
      >
        {busy
          ? ui("Please wait…")
          : quote === null
            ? ui("Get credit quote")
            : kind === "sfx"
              ? ui("Generate · hold up to {{credits}} credits", {
                  credits: quote,
                })
              : ui("Generate · {{credits}} credits", { credits: quote })}
      </button>
      {kind === "sfx" && quote !== null && (
        <p className="mt-2 text-sm text-foreground/70">
          {ui("About")} {soundEffectCredits(seconds)}{" "}
          {ui("credits if the generated effect lasts")} {seconds.toFixed(1)}
          {ui(
            "s. The generator may produce a longer take. Final cost covers the full generated take, including any tail trimmed to your selected length. Unused reserved credits are returned."
          )}
        </p>
      )}
      {!ready && (
        <p className="mt-2 text-sm text-foreground/70">
          {kind === "music"
            ? ui("Music generation")
            : ui("Sound-effect generation")}{" "}
          {ui(
            "is not available yet. You can use the free sounds below or upload audio to Library."
          )}
        </p>
      )}
      {message && (
        <p role="status" className="mt-2 text-sm">
          {interruption || message}
        </p>
      )}
    </div>
  );
}
