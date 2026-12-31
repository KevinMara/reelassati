import { useEffect, useState } from "react";
import { useUiText } from "@/lib/i18n/ui";
import { captureUploadRequestScope, platformApi } from "@/lib/platform-api";
import { platformApiUrl } from "@/lib/runtime";
import type { Asset } from "@contracts/workspace";

type Preview = Awaited<ReturnType<typeof platformApi.stylePreview>>;
const pending = (status: Preview["status"]) =>
  status === "queued" || status === "rendering" || status === "saving";
const format = "MP4";

export function SavedStyleMp4({ id, asset }: { id: string; asset?: Asset }) {
  const ui = useUiText();
  const [preview, setPreview] = useState<Preview>();
  const [attempt, setAttempt] = useState(0);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (asset) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      try {
        const scope = await captureUploadRequestScope();
        const next = await platformApi.stylePreview(id, {
          scope,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setPreview(next);
        if (pending(next.status)) timer = setTimeout(() => void run(), 5000);
      } catch {
        if (!controller.signal.aborted) setPreview({ status: "failed" });
      }
    };
    void run();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [asset, attempt, id]);

  async function render() {
    if (starting) return;
    setStarting(true);
    try {
      const scope = await captureUploadRequestScope();
      setPreview(await platformApi.stylePreview(id, { scope }, true));
      setAttempt(value => value + 1);
    } catch {
      setPreview({ status: "failed" });
    } finally {
      setStarting(false);
    }
  }

  const ready = asset ?? preview?.asset;
  if (ready?.url) {
    const url = ready.url.startsWith("/") ? platformApiUrl(ready.url) : ready.url;
    return (
      <a href={url} target="_blank" rel="noreferrer" className="text-xs underline">
        {ui("Reference video")} · {format}
      </a>
    );
  }
  if (!preview) return null;
  if (starting || pending(preview.status)) {
    const stage = starting || preview.status === "queued" ? ui("Queued")
      : preview.status === "saving" ? ui("Saving…") : ui("Exporting…");
    return (
      <p role="status" className="text-xs text-muted-foreground">
        {stage} {format}{!starting && preview.percent ? ` · ${preview.percent}%` : ""}
      </p>
    );
  }
  return (
    <button type="button" className="text-xs underline" onClick={() => void render()}>
      {ui("Export video")} · {format}
    </button>
  );
}
