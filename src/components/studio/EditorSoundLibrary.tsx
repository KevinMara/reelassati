import { useUiText } from "@/lib/i18n/ui";
import { useEffect, useRef, useState } from "react";
import { Download, Loader2, Pause, Play, Check, Plus } from "lucide-react";
import type { Asset } from "@contracts/workspace";
import { editorAudioCatalog, editorAudioUrl } from "@/lib/editor-audio-catalog";
import { platformApi } from "@/lib/platform-api";
import { useWorkspace } from "@/providers/workspace";
import { CompactSelect } from "@/components/ui/compact-select";
import { LibraryAssetCard } from "./LibraryAssetCard";
import { resolveChatCatalogAudio } from "@/lib/editor-chat-catalog-audio";

export function EditorSoundLibrary({
  onInsert,
}: {
  onInsert?: (asset: Asset) => Promise<void>;
}) {
  const ui = useUiText();
  const { workspace, updateWorkspace, capabilities } = useWorkspace();
  const [tab, setTab] = useState<"catalog" | "files">("catalog");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [playing, setPlaying] = useState("");
  const [saving, setSaving] = useState("");
  const [message, setMessage] = useState("");
  const insertLock = useRef(false);
  const [insertion, setInsertion] = useState<{
    id: string;
    pending: boolean;
    error?: string;
  }>();
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(
    () => () => {
      audio.current?.pause();
    },
    []
  );
  const categories = [
    ...new Set(editorAudioCatalog.map(entry => entry.category)),
  ];
  const entries = editorAudioCatalog.filter(
    entry =>
      (category === "all" || entry.category === category) &&
      `${entry.name} ${entry.category} ${entry.type}`
        .toLowerCase()
        .includes(query.toLowerCase())
  );
  const files = workspace.assets.filter(
    a =>
      a.kind === "audio" &&
      a.status === "ready" &&
      a.name.toLowerCase().includes(query.toLowerCase())
  );
  function preview(entry: (typeof editorAudioCatalog)[number]) {
    audio.current?.pause();
    if (playing === entry.id) {
      setPlaying("");
      return;
    }
    const player = new Audio(editorAudioUrl(entry));
    audio.current = player;
    player.onended = () => setPlaying("");
    player.onerror = () => {
      setPlaying("");
      setMessage(ui("This preview could not load."));
    };
    setPlaying(entry.id);
    void player.play().catch(() => {
      setPlaying("");
      setMessage(ui("This preview could not play. Try again."));
    });
  }
  async function insert(asset: Asset) {
    if (!onInsert || insertLock.current || asset.status !== "ready") return;
    insertLock.current = true;
    setInsertion({ id: asset.id, pending: true });
    setMessage("");
    try {
      await onInsert(asset);
      setInsertion({ id: asset.id, pending: false });
    } catch (cause) {
      setInsertion({
        id: asset.id,
        pending: false,
        error:
          cause instanceof Error && cause.message
            ? cause.message
            : ui("The file could not be added."),
      });
    } finally {
      insertLock.current = false;
    }
  }
  async function save(entry: (typeof editorAudioCatalog)[number]) {
    if (saving) return;
    setSaving(entry.id);
    setMessage("");
    try {
      const asset = await resolveChatCatalogAudio(
        entry.id,
        workspace.assets,
        file => platformApi.uploadAsset(file, "audio")
      );
      await updateWorkspace(w => ({
        ...w,
        assets: [
          {
            ...asset,
            name: entry.name,
            duration: entry.duration,
            variantGroupId: `builtin-audio:${entry.id}`,
          },
          ...w.assets.filter(a => a.id !== asset.id),
        ],
      }));
      setMessage(
        onInsert
          ? ui("{{name}} saved to Library", { name: entry.name })
          : `${entry.name} saved to Library. Drag it from My audio files to the timeline.`
      );
    } catch (cause) {
      setMessage(
        cause instanceof Error ? cause.message : "Could not save this sound."
      );
    } finally {
      setSaving("");
    }
  }
  return (
    <section aria-label={ui("Sound library")} className="space-y-3">
      <div className="flex gap-1 rounded-lg bg-background/60 p-1">
        <button
          type="button"
          onClick={() => setTab("catalog")}
          className={`flex-1 rounded-md px-2 py-1.5 text-xs ${tab === "catalog" ? "bg-primary/15 text-primary" : "text-foreground/60"}`}
        >
          {ui("Free sounds & music")}
        </button>
        <button
          type="button"
          onClick={() => setTab("files")}
          className={`flex-1 rounded-md px-2 py-1.5 text-xs ${tab === "files" ? "bg-primary/15 text-primary" : "text-foreground/60"}`}
        >
          {ui("My audio files")}
        </button>
      </div>
      <input
        type="search"
        aria-label={ui("Search sounds")}
        value={query}
        onChange={e => setQuery(e.target.value)}
        placeholder={ui("Search sounds…")}
        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-xs"
      />
      {tab === "catalog" ? (
        <>
          <CompactSelect
            aria-label={ui("Sound category")}
            value={category}
            onValueChange={setCategory}
            options={[
              { value: "all", label: "All categories" },
              ...categories.map(value => ({ value, label: value })),
            ]}
            className="w-full"
          />
          <p className="text-[11px] leading-relaxed text-foreground/50">
            {ui("Free to use · no AI credits")}
          </p>
          <div className="space-y-2">
            {entries.map(entry => {
              const saved = workspace.assets.some(
                a => a.variantGroupId === `builtin-audio:${entry.id}`
              );
              return (
                <article
                  key={entry.id}
                  className="rounded-lg border border-border bg-background/40 p-2.5"
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={ui(
                        playing === entry.id
                          ? "Pause {{name}}"
                          : "Preview {{name}}",
                        { name: entry.name }
                      )}
                      onClick={() => preview(entry)}
                      className="rounded-full border border-primary/25 p-2 text-primary"
                    >
                      {playing === entry.id ? (
                        <Pause size={13} />
                      ) : (
                        <Play size={13} />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p
                        className="truncate text-xs font-medium"
                        title={entry.name}
                      >
                        {entry.name}
                      </p>
                      <p className="text-[11px] text-foreground/50">
                        {entry.category} · {entry.duration.toFixed(1)}s
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!!saving || saved || !capabilities.uploads}
                      onClick={() => void save(entry)}
                      aria-label={
                        saved
                          ? ui("{{name}} saved to Library", {
                              name: entry.name,
                            })
                          : ui("Save {{name}} to Library", { name: entry.name })
                      }
                      title={
                        saved ? ui("Saved to Library") : ui("Save to Library")
                      }
                      className="rounded-lg p-2 text-primary disabled:opacity-40"
                    >
                      {saving === entry.id ? (
                        <Loader2 size={15} className="animate-spin" />
                      ) : saved ? (
                        <Check size={15} />
                      ) : (
                        <Download size={15} />
                      )}
                    </button>
                  </div>
                  {entry.license === "CC0-1.0" && (
                    <details className="mt-1 text-[10px] text-foreground/40">
                      <summary className="cursor-pointer">
                        {ui("Source & license")}
                      </summary>
                      <p className="mt-1">
                        {entry.author} · {entry.license} ·{" "}
                        <a
                          href={entry.source}
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          {ui("Source")}
                        </a>
                      </p>
                    </details>
                  )}
                </article>
              );
            })}
          </div>
        </>
      ) : (
        <div className="space-y-2">
          {files.map(asset => (
            <div key={asset.id} className="rounded-lg border border-border p-2">
              <LibraryAssetCard
                asset={asset}
                view="list"
                onRename={async name => {
                  await platformApi.renameAsset(asset.id, name);
                  await updateWorkspace(w => ({
                    ...w,
                    assets: w.assets.map(a =>
                      a.id === asset.id ? { ...a, name } : a
                    ),
                    editorGenerations: w.editorGenerations?.map(g =>
                      g.assetId === asset.id ? { ...g, name } : g
                    ),
                  }));
                }}
              />
              {onInsert && (
                <button
                  type="button"
                  disabled={insertion?.pending}
                  aria-label={ui("Add {{name}} to timeline", {
                    name: asset.name,
                  })}
                  onClick={() => void insert(asset)}
                  className="mt-2 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2 py-2 text-xs font-medium text-primary hover:bg-primary/20 disabled:opacity-40"
                >
                  {insertion?.pending && insertion.id === asset.id ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Plus size={14} />
                  )}
                  {ui("Add to timeline")}
                </button>
              )}
              {insertion?.id === asset.id && !insertion.pending && (
                <p
                  role={insertion.error ? "alert" : "status"}
                  className="mt-1 text-xs"
                >
                  {insertion.error || ui("Added to timeline")}
                </p>
              )}
            </div>
          ))}
          {!files.length && (
            <p className="py-4 text-center text-xs text-foreground/50">
              {ui("Save a free sound, upload audio, or generate a new track.")}
            </p>
          )}
        </div>
      )}
      {message && (
        <p role="status" className="text-xs leading-relaxed text-foreground/65">
          {message}
        </p>
      )}
    </section>
  );
}
