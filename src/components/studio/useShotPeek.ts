import { useLayoutEffect, useState, type ButtonHTMLAttributes } from "react";
import { visualFrame } from "@contracts/clip-visual";
import type { Asset, TimelineClip } from "@contracts/workspace";
import { colorGradeMatrix, colorToneTable } from "@/lib/color-grade";

const identity = colorGradeMatrix({});
const tones = colorToneTable({});

// Restrict bypass to the same visible picture. A mask, crop, transition or LUT
// can hide source pixels or depend on an asynchronously prepared second layer.
export function canPeekShot(
  clip: TimelineClip,
  asset: Asset | undefined,
  time: number
) {
  if (
    !asset ||
    !asset.url ||
    asset.status !== "ready" ||
    asset.id !== clip.assetId ||
    !["video", "image"].includes(asset.kind) ||
    clip.track !== "video" ||
    clip.graphic ||
    clip.hidden ||
    clip.locked ||
    clip.colorLut ||
    clip.fadeIn ||
    clip.fadeOut ||
    !(time >= clip.start && time < clip.start + clip.duration)
  )
    return false;
  const { visual, opacity, x, y, scale, rotation } = visualFrame(clip, time);
  if (
    visual.blendMode !== "normal" ||
    visual.mask !== "none" ||
    visual.flipX ||
    visual.flipY ||
    opacity !== 1 ||
    visual.entrance.kind !== "none" ||
    visual.exit.kind !== "none" ||
    Object.values(visual.crop).some(Boolean)
  )
    return false;
  return (
    x !== 0 ||
    y !== 0 ||
    scale !== 1 ||
    rotation !== 0 ||
    colorGradeMatrix(clip).some((n, i) => n !== identity[i]) ||
    colorToneTable(clip).some((n, i) => n !== tones[i])
  );
}

type Hold = { target: string; input: number | " " | "Enter" | "assistive" };

export function useShotPeek(target: string | null) {
  const [held, setHeld] = useState<Hold | null>(null);
  // Drop the hold synchronously. Seeking away and back never resumes it.
  if (held && held.target !== target) setHeld(null);
  const active = !!held && held.target === target;
  useLayoutEffect(() => {
    if (!active) return;
    const stop = () => setHeld(null);
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", stop);
    };
  }, [active]);

  const release = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (held?.input !== event.pointerId) return;
    setHeld(null);
    // Return Space to the editor after a pointer hold. Keyboard users retain focus.
    event.currentTarget.blur();
  };
  const handlers: ButtonHTMLAttributes<HTMLButtonElement> = {
    onPointerDown(event) {
      if (
        !target ||
        held ||
        event.button !== 0 ||
        !event.isPrimary ||
        event.altKey
      )
        return;
      event.stopPropagation();
      event.preventDefault();
      const button = event.currentTarget;
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // Do not start a hold whose release outside the button could be lost.
        return;
      }
      button.focus({ preventScroll: true });
      setHeld({ target, input: event.pointerId });
    },
    onPointerUp: release,
    onPointerCancel: release,
    onLostPointerCapture: release,
    onContextMenu: event => event.preventDefault(),
    onBlur: () => setHeld(null),
    onKeyDown(event) {
      const key = event.key;
      if (key === "Escape" && held) {
        setHeld(null);
      } else if (target && (key === " " || key === "Enter")) {
        if (!event.repeat && !held) setHeld({ target, input: key });
      } else return;
      event.preventDefault();
      event.stopPropagation();
    },
    onKeyUp(event) {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      event.stopPropagation();
      if (held?.input === event.key) setHeld(null);
    },
    // Assistive activation can dispatch a click without a key or pointer event.
    onClick(event) {
      if (target && event.detail === 0)
        setHeld(current => (current ? null : { target, input: "assistive" }));
    },
  };
  return { active, handlers };
}
