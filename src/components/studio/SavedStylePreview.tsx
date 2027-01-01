import { useEffect, useMemo, useState } from "react";
import { Play, Pause } from "lucide-react";
import { useUiText } from "@/lib/i18n/ui";
import {
  projectFromEditBlueprint,
  type EditTemplateBlueprint,
} from "@contracts/edit-template-blueprint";
import type { Asset } from "@contracts/workspace";
import { createTimelinePlaybackClock } from "@/lib/timeline-playback-clock";
import { TimelinePreview } from "./TimelinePreview";

/** A saved style's complete composition plays directly from its durable archive.
 * It does not require an MP4 render, a surviving source project, or inference. */
export function SavedStylePreview({
  blueprint,
  assets,
}: {
  blueprint: EditTemplateBlueprint;
  assets: Asset[];
}) {
  const ui = useUiText();
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [seekVersion, setSeekVersion] = useState(0);
  const project = useMemo(
    () => projectFromEditBlueprint(blueprint, "saved-style-preview", "Preview"),
    [blueprint]
  );
  // Reloaded archives often start with cold media. Hold the timeline while
  // the active picture or audio is loading, including at the next cut.
  const [clock] = useState(() =>
    createTimelinePlaybackClock(0, project.duration, {
      now: () => performance.now(),
      requestFrame: callback => requestAnimationFrame(callback),
      cancelFrame: id => cancelAnimationFrame(id),
      onTime: setTime,
      onEnd: () => setPlaying(false),
    })
  );
  useEffect(() => {
    clock.setDuration(project.duration);
  }, [clock, project.duration]);
  useEffect(() => {
    if (!playing) return;
    clock.start();
    return () => clock.stop();
  }, [clock, playing]);
  function seek(next: number) {
    clock.seek(next);
    setSeekVersion(version => version + 1);
    setTime(next);
  }
  const missing = project.clips.some(
    c => c.assetId && !assets.some(a => a.id === c.assetId && a.url)
  );
  return (
    <section
      aria-label={ui("Preview")}
      className="my-3 overflow-hidden rounded-lg border border-border bg-muted/30"
    >
      <div
        className="mx-auto flex items-center justify-center p-3"
        style={
          project.aspectRatio === "16:9"
            ? {
                aspectRatio: "16 / 9",
                boxSizing: "content-box",
                maxHeight: "calc(min(52vh, 460px) - 1.5rem)",
              }
            : {
                height:
                  project.aspectRatio === "9:16"
                    ? "min(65vh, 620px)"
                    : "min(60vh, 520px)",
                minHeight: 260,
              }
        }
      >
        <TimelinePreview
          project={project}
          assets={assets}
          time={time}
          playing={playing}
          onBufferingChange={clock.setBlocked}
          attachMedia={clock.attachMedia}
          cueClock={clock.cueClock}
          seekVersion={seekVersion}
        />
      </div>
      <div className="flex items-center gap-2 border-t border-border bg-surface p-2">
        <button
          type="button"
          className="rounded p-1.5"
          aria-label={ui(playing ? "Pause preview" : "Play preview")}
          onClick={() => {
            if (playing) clock.pause();
            else if (time >= project.duration) seek(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <input
          type="range"
          className="min-w-0 flex-1"
          min={0}
          max={project.duration}
          step={0.01}
          value={time}
          aria-label={ui("Playhead")}
          onChange={e => {
            clock.stop();
            setPlaying(false);
            seek(Number(e.target.value));
          }}
        />
        <span className="text-[10px] tabular-nums">
          {time.toFixed(1)} / {project.duration.toFixed(1)}s
        </span>
      </div>
      {missing && (
        <p className="p-2 text-xs text-muted-foreground">
          {ui(
            "Some source media is unavailable. The saved design is preserved."
          )}
        </p>
      )}
    </section>
  );
}
