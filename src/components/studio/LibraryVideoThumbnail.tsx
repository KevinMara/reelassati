import { Film } from "lucide-react";
import { useUiText } from "@/lib/i18n/ui";
import { useCallback, useState } from "react";

// A metadata request for a generated movie can trigger full source verification.
// Share one observer and keep the card's actions mounted regardless of visibility.
const targets = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

export function observeLibraryThumbnail(
  host: Element,
  onChange: (visible: boolean) => void
) {
  if (typeof IntersectionObserver === "undefined") {
    onChange(true);
    return;
  }
  observer ??= new IntersectionObserver(
    (entries, source) => {
      if (source !== observer) return;
      for (const entry of entries)
        targets.get(entry.target)?.(entry.isIntersecting);
    },
    { rootMargin: "120px 0px" }
  );
  targets.set(host, onChange);
  observer.observe(host);
  return () => {
    targets.delete(host);
    observer?.unobserve(host);
    if (!targets.size) {
      observer?.disconnect();
      observer = undefined;
    }
  };
}

// Keep the icon visible until there is an actual frame. Detach handlers
// before cancelling work so a scroll or filter never reports a broken movie.
export function attachThumbnailSource(
  video: HTMLVideoElement,
  src: string,
  unavailable: (src: string) => void
) {
  const ready = () => {
    video.style.opacity = "";
  };
  const failed = () => {
    if (video.error?.code !== 1) unavailable(src);
  };
  video.style.opacity = "0";
  video.addEventListener("loadeddata", ready);
  video.addEventListener("error", failed);
  video.src = src;
  return () => {
    video.removeEventListener("loadeddata", ready);
    video.removeEventListener("error", failed);
    video.removeAttribute("src");
    video.load();
  };
}

export function LibraryVideoThumbnail({
  src,
  label,
}: {
  src: string;
  label?: string;
}) {
  const ui = useUiText();
  const [visible, setVisible] = useState(false);
  const [failedSource, setFailedSource] = useState<string>();
  const failed = !src || failedSource === src;
  const observe = useCallback((host: HTMLSpanElement | null) => {
    if (host) return observeLibraryThumbnail(host, setVisible);
  }, []);
  const attach = useCallback(
    (video: HTMLVideoElement | null) => {
      if (video) return attachThumbnailSource(video, src, setFailedSource);
    },
    [src]
  );
  const description = failed ? ui("Preview unavailable") : label;
  return (
    <span
      ref={observe}
      className="relative flex h-full w-full items-center justify-center"
      role={description ? "img" : undefined}
      aria-label={description}
      aria-hidden={description ? undefined : true}
      title={failed ? description : undefined}
    >
      <Film aria-hidden="true" className="h-5 w-5 text-primary" />
      {visible && !failed && (
        <video
          key={src}
          ref={attach}
          aria-hidden="true"
          muted
          playsInline
          preload="metadata"
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </span>
  );
}
