import { useState } from "react";
import type { Asset, EditProject } from "@contracts/workspace";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { useUiText } from "@/lib/i18n/ui";
import {
  twoViewKey, twoViewLayout, type TwoViewRequest, type UpperSide,
} from "@/lib/two-view-copy";
import { TimelinePreview } from "./TimelinePreview";

const action = "min-h-11 min-w-0 rounded-lg border border-border px-2 py-2 text-sm [overflow-wrap:anywhere] disabled:opacity-50 hover:bg-primary/10";
const clock = (t: number) => Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");

export function TwoViewCopy({ project, asset, disabled, onCopy }: {
  project: EditProject;
  asset: Asset;
  disabled: boolean;
  onCopy(id: string, request: TwoViewRequest): void;
}) {
  const ui = useUiText();
  const [open, setOpen] = useState(false);
  const [selection, select] = useState<TwoViewRequest>();
  const [time, setTime] = useState(0);
  const [invalid, setInvalid] = useState<string>();
  const [verified, setVerified] = useState<string>();
  const key = open ? twoViewKey(project, asset) : "";
  const blocked = invalid === key;
  const choice = selection?.expected === key ? selection : undefined;
  const ready = !!choice && verified === key && !blocked;
  const preview = choice
    ? twoViewLayout(project, asset, choice.side, project.clips[0].id + "-preview")
    : project;
  const sides: [UpperSide, string][] = [
    ["left", ui("Left half on top")], ["right", ui("Right half on top")],
  ];
  return (
    <Dialog open={open} onOpenChange={value => {
      setOpen(value);
      select(undefined);
      setTime(0);
      setInvalid(undefined);
      setVerified(undefined);
    }}>
      <DialogTrigger asChild>
        <button type="button" disabled={disabled} title={ui("Two-view copy")}
          aria-label={ui("Two-view copy") + " · " + project.title}
          className="min-h-9 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-primary/10 disabled:opacity-50">
          {ui("Two-view copy")}
        </button>
      </DialogTrigger>
      {open && <DialogContent className="w-[calc(100%-1.5rem)] max-h-[calc(100dvh-1.5rem)] grid-cols-1 auto-rows-max gap-3 overflow-y-auto overscroll-contain p-3 sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="px-8 [overflow-wrap:anywhere]">{ui("Two-view copy")}</DialogTitle>
          <DialogDescription className="text-start [overflow-wrap:anywhere]">
            <span className="block truncate font-medium" title={project.title}>{project.title}</span>
            {ui("Drag the slider to check both halves. Watch for faces or text crossing the middle.")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-2">
          {sides.map(([side, label]) => (
            <button type="button" key={side} title={label} aria-pressed={choice?.side === side}
              className={action + " flex-1 aria-pressed:border-primary aria-pressed:bg-primary/10"}
              onClick={() => select({ side, label, expected: key })}>{label}</button>
          ))}
        </div>
        {blocked && <p role="alert" className="text-sm text-destructive">
          {ui("The source preview could not load. Refresh the Library link.")}
        </p>}
        <div onErrorCapture={() => setInvalid(key)}
          onLoadedMetadataCapture={event => {
            const video = event.target;
            if (!(video instanceof HTMLVideoElement)) return;
            // Accept pixel-aspect correction, but not a stale Library shape.
            if (!video.videoWidth || !video.videoHeight ||
                Math.abs(720 * (video.videoHeight / video.videoWidth - asset.height! / asset.width!)) > 1 ||
                !Number.isFinite(video.duration) || video.duration < project.clips[0].outPoint - .002) {
              setInvalid(key);
            } else {
              setVerified(key);
            }
          }}
          className="pointer-events-none relative mx-auto flex aspect-[9/16] w-full max-w-[16rem] items-center justify-center overflow-hidden bg-black">
          <TimelinePreview key={choice?.side ?? "original"} project={preview} assets={[asset]}
            time={time} seekVersion={time} playing={false} poster prepareNativeTransitions={false} />
        </div>
        <label className="min-w-0 text-xs">
          <span className="flex flex-wrap justify-between gap-1">
            {ui("Preview")}<span dir="ltr">{clock(time)} / {clock(project.duration)}</span>
          </span>
          <input aria-label={ui("Preview")} title={ui("Preview")} type="range" min={0}
            step={1 / (project.frameRate ?? 30)} aria-valuetext={clock(time)}
            className="block h-11 w-full min-w-0 accent-primary" max={project.duration}
            value={time} onChange={event => setTime(Number(event.target.value))} />
        </label>
        {choice && !ready && !blocked && <p role="status" className="text-sm">{ui("Loading preview…")}</p>}
        <button type="button" className={action + " bg-primary text-primary-foreground hover:bg-primary/90"}
          disabled={disabled || !ready} onClick={() => {
            if (!choice || disabled || !ready) return;
            setOpen(false);
            onCopy(project.id, choice);
          }}>{ui("Duplicate project")}</button>
      </DialogContent>}
    </Dialog>
  );
}
