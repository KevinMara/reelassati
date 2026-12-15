import { useId, useRef, useState } from "react";
import { VolumeX } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useUiText } from "@/lib/i18n/ui";
import type { VideoOnlyChoice } from "@/lib/direct-video-import";

/** Keep the file in the in-flight import only, never on a saved error or URL. */
export function useVideoOnlyChoice() {
  const ui = useUiText();
  const id = useId();
  const original = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<{ choose: (choice?: VideoOnlyChoice) => void }>();
  const ask = (signal: AbortSignal) => new Promise<VideoOnlyChoice>(resolve => {
    if (signal.aborted) return resolve(undefined);
    const cancel = () => choose();
    function choose(choice?: VideoOnlyChoice) {
      signal.removeEventListener("abort", cancel);
      setPending(current => current?.choose === choose ? undefined : current);
      resolve(choice);
    }
    signal.addEventListener("abort", cancel, { once: true });
    setPending({ choose });
  });
  const dialog = pending && (
    <Dialog open onOpenChange={open => { if (!open) pending.choose(); }}>
      <DialogContent className="max-w-sm" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <VolumeX aria-hidden className="size-4 shrink-0" />
            {ui("No audio track")}
          </DialogTitle>
          <DialogDescription>
            {ui("This copy has no audio track. If the post has sound, upload the original video to keep it.")}
          </DialogDescription>
        </DialogHeader>
        <input ref={original} id={id} type="file" hidden
          accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
          onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) pending.choose(file);
          }}
        />
        <div className="grid gap-2">
          <button type="button" onClick={() => original.current?.click()} aria-controls={id}
            className="min-h-10 rounded-lg bg-primary px-3 py-2 font-medium text-primary-foreground">
            {ui("Upload original video")}
          </button>
          <button type="button" onClick={() => pending.choose("keep")}
            className="min-h-10 rounded-lg border border-border px-3 py-2 font-medium hover:bg-secondary">
            {ui("Use without audio")}
          </button>
          <button type="button" onClick={() => pending.choose()}
            className="min-h-9 rounded-lg px-3 text-muted-foreground hover:text-foreground">
            {ui("Cancel")}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
  return { ask, dialog };
}
