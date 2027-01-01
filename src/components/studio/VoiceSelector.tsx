import { useUiText } from "@/lib/i18n/ui";
import { useMemo, useState } from "react";
import { speechCreditRate } from "@contracts/billing";
import { Check, ChevronDown, Mic2 } from "lucide-react";
import {
  filterVoices,
  findVoice,
  availableVoices,
  isVoxtralVoice,
  ELEVENLABS_SPEECH_MODEL,
  speechModelForVoice,
  VOICE_LANGUAGES,
  VOICE_TAGS,
} from "../../../contracts/voices";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { VoicePreview } from "./VoicePreview";

const standards = availableVoices(true).filter(voice => isVoxtralVoice(voice.id));
function voiceProvider(id: string) {
  if (isVoxtralVoice(id)) return "Voxtral";
  return speechModelForVoice(id) === ELEVENLABS_SPEECH_MODEL ? "ElevenLabs" : "MiniMax";
}

export type VoiceSelectorProps = {
  value: string;
  onChange: (voice: string) => void;
  disabled?: boolean;
  id?: string;
  showPreview?: boolean;
  specialist?: boolean;
};

export function VoiceSelector({
  value,
  onChange,
  disabled = false,
  id,
  showPreview = true,
  specialist = false,
}: VoiceSelectorProps) {
  const ui = useUiText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [language, setLanguage] = useState("all");
  const [tag, setTag] = useState("all");
  const selected = findVoice(value);
  const standardOnly = specialist && tag === "standard";
  const matches = useMemo(
    () =>
      filterVoices("", language, standardOnly ? "all" : tag, specialist).filter(voice =>
        (!standardOnly || isVoxtralVoice(voice.id)) &&
        [
          voice.name,
          voice.language,
          ...(specialist ? [voiceProvider(voice.id)] : []),
          ...voice.tags,
          ui(voice.language),
          ...voice.tags.map(item => ui(item)),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase())
      ),
    [query, language, tag, ui, specialist, standardOnly]
  );

  return (
    <div className="min-w-0 space-y-2">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id={id}
            disabled={disabled}
            className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border border-border bg-background px-3 text-left text-sm outline-none transition-colors hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            aria-label={ui("Voice: {{name}}", {
              name: selected?.name || ui("Choose a voice"),
            })}
          >
            <Mic2
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1 truncate">
              {selected?.name || ui("Choose a voice")}
            </span>
            <ChevronDown
              className="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="flex w-[min(380px,calc(100vw-24px))] flex-col overflow-x-hidden overflow-y-auto rounded-xl border-border bg-popover p-0 shadow-xl"
        >
          <div className="shrink-0 border-b border-border px-3 py-2.5">
            <p className="text-sm font-medium">{ui("Find your voice")}</p>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {availableVoices(specialist).length} {ui("voices ·")}{" "}
              {specialist ? ui("Voice · each 1,000 characters") : (
                <>{VOICE_LANGUAGES.length} {ui("native languages")}</>
              )}
            </p>
            <div className="mt-2 flex gap-2">
              <Select value={language} onValueChange={setLanguage}>
                <SelectTrigger
                  size="sm"
                  aria-label={specialist ? ui("Sample language") : ui("Filter voices by native language")}
                  className="min-w-0 flex-[1.25] rounded-md text-xs"
                >
                  <SelectValue placeholder={ui("All languages")} />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-64">
                  <SelectItem value="all">{specialist ? ui("Sample language") : ui("All languages")}</SelectItem>
                  {VOICE_LANGUAGES.map(item => (
                    <SelectItem key={item} value={item}>
                      {ui(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={tag} onValueChange={setTag}>
                <SelectTrigger
                  size="sm"
                  aria-label={ui("Filter voices by description")}
                  className="min-w-0 flex-1 rounded-md text-xs"
                >
                  <SelectValue placeholder={ui("All styles")} />
                </SelectTrigger>
                <SelectContent position="popper" className="max-h-64">
                  <SelectItem value="all">{ui("All styles")}</SelectItem>
                  {specialist && <SelectItem value="standard">{ui("Standard voices")}</SelectItem>}
                  {VOICE_TAGS.map(item => (
                    <SelectItem key={item} value={item}>
                      {ui(item)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <Command shouldFilter={false} className="h-auto min-h-[108px] [&_[data-slot=command-input-wrapper]]:shrink-0">
            <CommandInput
              value={query}
              onValueChange={setQuery}
              placeholder={ui("Search narration, warm, Italian…")}
              aria-label={ui("Search voices")}
            />
            <CommandList
              className="max-h-64 p-1.5"
              aria-label={ui("Available voices")}
            >
              <CommandEmpty>
                {ui("No voices match. Try another language or style.")}
              </CommandEmpty>
              {matches.map(voice => (
                <CommandItem
                  key={voice.id}
                  value={voice.id}
                  onSelect={() => {
                    onChange(voice.id);
                    if (standardOnly) setTag("all");
                    setOpen(false);
                  }}
                  className="cursor-pointer gap-2 rounded-lg px-2.5 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {voice.name}
                    </span>
                    <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
                      {ui(voice.language)} ·{" "}
                      {voice.tags.map(item => ui(item)).join(" · ")}
                    </span>
                  </span>
                  {specialist && (
                    <span className="shrink-0 text-right text-xs tabular-nums">
                      <bdi>{speechCreditRate(voice.id, undefined, true)} cr</bdi>
                      <span className="block text-[10px] text-muted-foreground">{voiceProvider(voice.id)}</span>
                    </span>
                  )}
                  {voice.id === value && (
                    <Check className="size-4 text-primary" aria-hidden="true" />
                  )}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
            <span className={specialist ? "hidden min-[360px]:inline" : undefined}>{matches.length} {matches.length === 1 ? ui("voice") : ui("voices")}</span>
            {specialist ? (
              <button
                type="button"
                aria-pressed={standardOnly}
                onClick={() => {
                  setQuery("");
                  setLanguage("all");
                  setTag(standardOnly ? "all" : "standard");
                }}
                className="rounded py-1 text-start font-medium text-primary hover:underline aria-pressed:underline"
              >
                {ui("Standard voices")} · {standards.map(voice => voice.name).join(", ")}
              </button>
            ) : ui(
              "· ElevenLabs voices support multilingual text at a lower credit cost. Choose one, then listen to its sample."
            )}
          </div>
        </PopoverContent>
      </Popover>
      {selected && (
        <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted-foreground">
          <span>{specialist && <>{ui("Sample language")} · </>}{ui(selected.language)}</span>
          {selected.tags.map(item => (
            <span key={item} className="rounded-md bg-muted px-1.5 py-0.5">
              {ui(item)}
            </span>
          ))}
        </p>
      )}
      {specialist && selected && (
        <p className="text-[11px] text-muted-foreground">
          {voiceProvider(value)} · {isVoxtralVoice(value)
            ? ui("Standard narration · 1,000 characters")
            : ui("Voice · each 1,000 characters")} · <bdi>{speechCreditRate(value, undefined, true)} cr</bdi>
        </p>
      )}
      {!specialist && selected?.tags.includes("multilingual") && !isVoxtralVoice(value) && (
        <p className="text-[11px] text-muted-foreground">
          {ui("Expressive voice in 90+ languages.")}
        </p>
      )}
      {showPreview && selected && (
        <VoicePreview voice={value} disabled={disabled} />
      )}
    </div>
  );
}
